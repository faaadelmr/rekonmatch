use crate::error::AppError;
use crate::models::{
    BackupDataset, BackupPayload, CompactRow, DatasetMeta, DatasetSide, DisplayTemplate, Row,
};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const CHUNK_SIZE: usize = 5_000;

pub struct Database {
    conn: Mutex<Connection>,
    path: PathBuf,
}

pub fn compact_row_to_map(headers: &[String], vals: &[Value]) -> Row {
    let mut map = Row::with_capacity(headers.len());
    for (idx, h) in headers.iter().enumerate() {
        let v = vals
            .get(idx)
            .cloned()
            .unwrap_or_else(|| Value::String(String::new()));
        map.insert(h.clone(), v);
    }
    map
}

pub fn map_to_compact_row(headers: &[String], row: &Row) -> CompactRow {
    headers
        .iter()
        .map(|h| {
            row.get(h)
                .cloned()
                .unwrap_or_else(|| Value::String(String::new()))
        })
        .collect()
}

impl Database {
    pub fn open(path: PathBuf) -> Result<Self, AppError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&path)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA temp_store = MEMORY;
            PRAGMA auto_vacuum = INCREMENTAL;

            CREATE TABLE IF NOT EXISTS datasets (
                side TEXT PRIMARY KEY,
                file_name TEXT,
                file_list_json TEXT NOT NULL,
                headers_json TEXT NOT NULL,
                row_count INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS dataset_chunks (
                side TEXT NOT NULL,
                chunk_idx INTEGER NOT NULL,
                payload BLOB NOT NULL,
                PRIMARY KEY (side, chunk_idx)
            );

            CREATE TABLE IF NOT EXISTS dataset_rows (
                side TEXT NOT NULL,
                row_idx INTEGER NOT NULL,
                row_json TEXT NOT NULL,
                PRIMARY KEY (side, row_idx)
            );

            CREATE TABLE IF NOT EXISTS templates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                side TEXT NOT NULL,
                name TEXT NOT NULL,
                columns_json TEXT NOT NULL,
                column_types_json TEXT NOT NULL,
                column_colors_json TEXT NOT NULL,
                UNIQUE(side, name)
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            ",
        )?;

        Ok(Self {
            conn: Mutex::new(conn),
            path,
        })
    }

    pub fn db_size_bytes(&self) -> u64 {
        let main_len = std::fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
        let wal_path = PathBuf::from(format!("{}-wal", self.path.display()));
        let wal_len = std::fs::metadata(wal_path).map(|m| m.len()).unwrap_or(0);
        main_len.saturating_add(wal_len)
    }

    fn checkpoint_and_reclaim(conn: &Connection) {
        let _ = conn.execute_batch(
            "PRAGMA wal_checkpoint(TRUNCATE); PRAGMA incremental_vacuum;",
        );
    }

    pub fn save_dataset_compact(
        &self,
        side: DatasetSide,
        meta: &DatasetMeta,
        rows: &[CompactRow],
    ) -> Result<(), AppError> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        let tx = conn.transaction()?;
        let side_str = side.as_str();

        tx.execute("DELETE FROM dataset_chunks WHERE side = ?1", params![side_str])?;
        tx.execute("DELETE FROM dataset_rows WHERE side = ?1", params![side_str])?;
        tx.execute("DELETE FROM datasets WHERE side = ?1", params![side_str])?;

        tx.execute(
            "INSERT INTO datasets (side, file_name, file_list_json, headers_json, row_count)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                side_str,
                meta.file_name,
                serde_json::to_string(&meta.file_list)?,
                serde_json::to_string(&meta.headers)?,
                rows.len() as i64,
            ],
        )?;

        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO dataset_chunks (side, chunk_idx, payload) VALUES (?1, ?2, ?3)",
            )?;

            for (chunk_idx, chunk_rows) in rows.chunks(CHUNK_SIZE).enumerate() {
                let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
                serde_json::to_writer(&mut encoder, chunk_rows)?;
                let compressed = encoder.finish()?;

                stmt.execute(params![side_str, chunk_idx as i64, compressed])?;
            }
        }

        tx.commit()?;
        Self::checkpoint_and_reclaim(&conn);
        Ok(())
    }

    pub fn load_dataset_meta(&self, side: DatasetSide) -> Result<DatasetMeta, AppError> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        let row = conn
            .query_row(
                "SELECT file_name, file_list_json, headers_json, row_count FROM datasets WHERE side = ?1",
                params![side.as_str()],
                |r| {
                    let file_name: Option<String> = r.get(0)?;
                    let file_list_json: String = r.get(1)?;
                    let headers_json: String = r.get(2)?;
                    let row_count: i64 = r.get(3)?;
                    Ok((file_name, file_list_json, headers_json, row_count))
                },
            )
            .optional()?;

        match row {
            Some((file_name, file_list_json, headers_json, row_count)) => Ok(DatasetMeta {
                file_name,
                file_list: serde_json::from_str(&file_list_json)?,
                headers: serde_json::from_str(&headers_json)?,
                row_count: row_count.max(0) as usize,
            }),
            None => Ok(DatasetMeta::default()),
        }
    }

    pub fn load_dataset_rows_compact(
        &self,
        side: DatasetSide,
        headers: &[String],
    ) -> Result<Vec<CompactRow>, AppError> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;

        let mut chunk_stmt = conn.prepare(
            "SELECT payload FROM dataset_chunks WHERE side = ?1 ORDER BY chunk_idx ASC",
        )?;
        let chunk_iter = chunk_stmt.query_map(params![side.as_str()], |r| r.get::<_, Vec<u8>>(0))?;

        let mut rows = Vec::new();
        let mut found_chunks = false;

        for item in chunk_iter {
            found_chunks = true;
            let compressed = item?;
            let decoder = GzDecoder::new(compressed.as_slice());
            let mut chunk_rows: Vec<CompactRow> = serde_json::from_reader(decoder)?;
            rows.append(&mut chunk_rows);
        }

        if found_chunks {
            return Ok(rows);
        }

        // Fallback to legacy uncompressed dataset_rows for backward compatibility
        let mut stmt = conn.prepare(
            "SELECT row_json FROM dataset_rows WHERE side = ?1 ORDER BY row_idx ASC",
        )?;
        let rows_iter = stmt.query_map(params![side.as_str()], |r| r.get::<_, String>(0))?;

        for item in rows_iter {
            let json_str = item?;
            let map: Row = serde_json::from_str(&json_str)?;
            rows.push(map_to_compact_row(headers, &map));
        }
        Ok(rows)
    }

    pub fn clear_all_datasets(&self) -> Result<(), AppError> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM dataset_chunks", [])?;
        tx.execute("DELETE FROM dataset_rows", [])?;
        tx.execute("DELETE FROM datasets", [])?;
        tx.commit()?;
        let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
        Ok(())
    }

    pub fn swap_datasets(&self) -> Result<(), AppError> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        let tx = conn.transaction()?;
        for table in ["datasets", "dataset_chunks", "dataset_rows"] {
            let sql1 = format!(
                "UPDATE {table} SET side = CASE side WHEN 'primary' THEN '__swap_tmp' WHEN 'secondary' THEN 'primary' ELSE side END"
            );
            let sql2 = format!(
                "UPDATE {table} SET side = 'secondary' WHERE side = '__swap_tmp'"
            );
            tx.execute(&sql1, [])?;
            tx.execute(&sql2, [])?;
        }
        tx.commit()?;
        Self::checkpoint_and_reclaim(&conn);
        Ok(())
    }

    pub fn save_template(&self, side: DatasetSide, tpl: &DisplayTemplate) -> Result<(), AppError> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        conn.execute(
            "INSERT INTO templates (side, name, columns_json, column_types_json, column_colors_json)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(side, name) DO UPDATE SET
               columns_json = excluded.columns_json,
               column_types_json = excluded.column_types_json,
               column_colors_json = excluded.column_colors_json",
            params![
                side.as_str(),
                tpl.name,
                serde_json::to_string(&tpl.columns)?,
                serde_json::to_string(&tpl.column_types)?,
                serde_json::to_string(&tpl.column_colors)?,
            ],
        )?;
        Ok(())
    }

    pub fn list_templates(&self, side: DatasetSide) -> Result<Vec<DisplayTemplate>, AppError> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        let mut stmt = conn.prepare(
            "SELECT name, columns_json, column_types_json, column_colors_json
             FROM templates WHERE side = ?1 ORDER BY name ASC",
        )?;
        let rows = stmt.query_map(params![side.as_str()], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;

        let mut list = Vec::new();
        for item in rows {
            let (name, cols, types, colors) = item?;
            list.push(DisplayTemplate {
                name,
                columns: serde_json::from_str(&cols)?,
                column_types: serde_json::from_str(&types)?,
                column_colors: serde_json::from_str(&colors)?,
            });
        }
        Ok(list)
    }

    pub fn delete_template(&self, side: DatasetSide, name: &str) -> Result<(), AppError> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        conn.execute(
            "DELETE FROM templates WHERE side = ?1 AND name = ?2",
            params![side.as_str(), name],
        )?;
        Ok(())
    }

    pub fn save_settings(&self, settings: &HashMap<String, Value>) -> Result<(), AppError> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        let tx = conn.transaction()?;
        for (k, v) in settings {
            tx.execute(
                "INSERT INTO app_settings (key, value_json) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                params![k, serde_json::to_string(v)?],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn load_settings(&self) -> Result<HashMap<String, Value>, AppError> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        let mut stmt = conn.prepare("SELECT key, value_json FROM app_settings")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut map = HashMap::new();
        for item in rows {
            let (k, v_str) = item?;
            map.insert(k, serde_json::from_str(&v_str)?);
        }
        Ok(map)
    }

    pub fn clear_settings(&self) -> Result<(), AppError> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Validation("Database lock poisoned".into()))?;
        conn.execute("DELETE FROM app_settings", [])?;
        Ok(())
    }

    pub fn export_backup_to_path(&self, path: &Path) -> Result<(), AppError> {
        let primary_meta = self.load_dataset_meta(DatasetSide::Primary)?;
        let secondary_meta = self.load_dataset_meta(DatasetSide::Secondary)?;

        let primary = if primary_meta.row_count > 0 {
            let compact = self.load_dataset_rows_compact(DatasetSide::Primary, &primary_meta.headers)?;
            let rows = compact
                .iter()
                .map(|r| compact_row_to_map(&primary_meta.headers, r))
                .collect();
            Some(BackupDataset {
                meta: primary_meta,
                rows,
            })
        } else {
            None
        };

        let secondary = if secondary_meta.row_count > 0 {
            let compact = self.load_dataset_rows_compact(DatasetSide::Secondary, &secondary_meta.headers)?;
            let rows = compact
                .iter()
                .map(|r| compact_row_to_map(&secondary_meta.headers, r))
                .collect();
            Some(BackupDataset {
                meta: secondary_meta,
                rows,
            })
        } else {
            None
        };

        let payload = BackupPayload {
            version: 1,
            exported_at: chrono::Utc::now().to_rfc3339(),
            primary,
            secondary,
            primary_templates: self.list_templates(DatasetSide::Primary)?,
            secondary_templates: self.list_templates(DatasetSide::Secondary)?,
            settings: self.load_settings()?,
        };

        let file = std::fs::File::create(path)?;
        serde_json::to_writer(file, &payload)?;
        Ok(())
    }

    pub fn import_backup_from_path(&self, path: &Path) -> Result<BackupPayload, AppError> {
        let file = std::fs::File::open(path)?;
        let payload: BackupPayload = serde_json::from_reader(file)?;

        self.clear_all_datasets()?;
        self.clear_settings()?;

        if let Some(ref p) = payload.primary {
            let compact: Vec<CompactRow> = p
                .rows
                .iter()
                .map(|r| map_to_compact_row(&p.meta.headers, r))
                .collect();
            self.save_dataset_compact(DatasetSide::Primary, &p.meta, &compact)?;
        }
        if let Some(ref s) = payload.secondary {
            let compact: Vec<CompactRow> = s
                .rows
                .iter()
                .map(|r| map_to_compact_row(&s.meta.headers, r))
                .collect();
            self.save_dataset_compact(DatasetSide::Secondary, &s.meta, &compact)?;
        }
        for tpl in &payload.primary_templates {
            self.save_template(DatasetSide::Primary, tpl)?;
        }
        for tpl in &payload.secondary_templates {
            self.save_template(DatasetSide::Secondary, tpl)?;
        }
        self.save_settings(&payload.settings)?;

        Ok(payload)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_sqlite_compressed_compact_roundtrip() {
        let tmp_dir = std::env::temp_dir().join(format!("rekonmatch_test_{}", std::process::id()));
        let db_path = tmp_dir.join("test.db");
        let db = Database::open(db_path).expect("open db");

        let meta = DatasetMeta {
            file_name: Some("test.xlsx".into()),
            file_list: vec!["test.xlsx".into()],
            headers: vec!["ID".into(), "Amount".into()],
            row_count: 2,
        };
        let rows = vec![vec![json!("A001"), json!(15000)], vec![json!("A002"), json!(25000)]];

        db.save_dataset_compact(DatasetSide::Primary, &meta, &rows)
            .expect("save dataset");

        let loaded_meta = db.load_dataset_meta(DatasetSide::Primary).expect("load meta");
        assert_eq!(loaded_meta.row_count, 2);

        let loaded_rows = db
            .load_dataset_rows_compact(DatasetSide::Primary, &loaded_meta.headers)
            .expect("load rows");
        assert_eq!(loaded_rows.len(), 2);
        assert_eq!(loaded_rows[0][0], json!("A001"));
        assert_eq!(loaded_rows[1][1], json!(25000));

        db.swap_datasets().expect("swap");
        let swapped_sec = db
            .load_dataset_rows_compact(DatasetSide::Secondary, &loaded_meta.headers)
            .expect("load sec");
        assert_eq!(swapped_sec.len(), 2);
        assert_eq!(swapped_sec[0][0], json!("A001"));

        db.clear_all_datasets().expect("clear");
        assert_eq!(
            db.load_dataset_rows_compact(DatasetSide::Secondary, &loaded_meta.headers)
                .unwrap()
                .len(),
            0
        );

        let _ = std::fs::remove_dir_all(tmp_dir);
    }
}
