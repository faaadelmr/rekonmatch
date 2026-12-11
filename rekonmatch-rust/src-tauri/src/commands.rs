use crate::db::{compact_row_to_map, map_to_compact_row, Database};
use crate::error::AppError;
use crate::excel::{
    export_to_excel, parse_spreadsheet_bytes_compact, parse_spreadsheet_file_compact,
    scientific_to_full,
};
use crate::matcher::{
    merge_append_compact, run_query, MatcherState, PendingUpload, StoredDataset,
};
use crate::models::{
    AppendSummary, CompactRow, DatasetMeta, DatasetSide, DisplayTemplate, ImportResult,
    InitialStatePayload, Row, ScientificConvertResult, SearchCriterion,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;

fn get_dataset_mutex(
    state: &MatcherState,
    side: DatasetSide,
) -> &std::sync::Mutex<StoredDataset> {
    match side {
        DatasetSide::Primary => &state.primary,
        DatasetSide::Secondary => &state.secondary,
    }
}

fn ensure_dataset_loaded(
    db: &Database,
    state: &MatcherState,
    side: DatasetSide,
) -> Result<(), AppError> {
    let (needs_load, headers) = {
        let ds = get_dataset_mutex(state, side)
            .lock()
            .map_err(|_| AppError::Validation("State lock poisoned".into()))?;
        (!ds.loaded && ds.meta.row_count > 0, ds.meta.headers.clone())
    };

    if !needs_load {
        return Ok(());
    }

    let rows = db.load_dataset_rows_compact(side, &headers)?;
    let mut ds = get_dataset_mutex(state, side)
        .lock()
        .map_err(|_| AppError::Validation("State lock poisoned".into()))?;
    if !ds.loaded {
        let meta = ds.meta.clone();
        *ds = StoredDataset::from_compact(meta, rows);
    }
    Ok(())
}

#[tauri::command]
pub async fn load_initial_state(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
) -> Result<InitialStatePayload, AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    let payload = tauri::async_runtime::spawn_blocking(move || -> Result<InitialStatePayload, AppError> {
        let p_meta = db_arc.load_dataset_meta(DatasetSide::Primary)?;
        let s_meta = db_arc.load_dataset_meta(DatasetSide::Secondary)?;

        {
            let mut p = state_arc
                .primary
                .lock()
                .map_err(|_| AppError::Validation("Primary lock poisoned".into()))?;
            if p.meta.row_count == 0 && p_meta.row_count > 0 {
                *p = StoredDataset::from_meta_unloaded(p_meta.clone());
            }
        }
        {
            let mut s = state_arc
                .secondary
                .lock()
                .map_err(|_| AppError::Validation("Secondary lock poisoned".into()))?;
            if s.meta.row_count == 0 && s_meta.row_count > 0 {
                *s = StoredDataset::from_meta_unloaded(s_meta.clone());
            }
        }

        let payload = InitialStatePayload {
            primary: p_meta,
            secondary: s_meta,
            primary_templates: db_arc.list_templates(DatasetSide::Primary)?,
            secondary_templates: db_arc.list_templates(DatasetSide::Secondary)?,
            settings: db_arc.load_settings()?,
            db_size_bytes: db_arc.db_size_bytes(),
        };

        // Warm-load compressed rows in background so UI opens instantaneously (< 10 ms)
        let bg_db = db_arc.clone();
        let bg_state = state_arc.clone();
        std::thread::spawn(move || {
            let _ = ensure_dataset_loaded(&bg_db, &bg_state, DatasetSide::Primary);
            let _ = ensure_dataset_loaded(&bg_db, &bg_state, DatasetSide::Secondary);
        });

        Ok(payload)
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))??;

    Ok(payload)
}

struct BatchImportItem {
    file_name: String,
    headers: Vec<String>,
    rows: Vec<CompactRow>,
}

fn apply_batch_import(
    db: &Database,
    state: &MatcherState,
    side: DatasetSide,
    items: Vec<BatchImportItem>,
    append_initial: bool,
    append_id_col: Option<String>,
) -> Result<ImportResult, AppError> {
    if items.is_empty() {
        return Err(AppError::Validation("Tidak ada berkas untuk diimpor.".into()));
    }

    if append_initial {
        ensure_dataset_loaded(db, state, side)?;
    }

    let ds_mutex = get_dataset_mutex(state, side);
    let mut ds = ds_mutex
        .lock()
        .map_err(|_| AppError::Validation("State lock poisoned".into()))?;

    let mut total_added = 0usize;
    let mut total_updated = 0usize;
    let mut total_duplicates = 0usize;
    let mut did_append = false;

    for (idx, item) in items.into_iter().enumerate() {
        if item.headers.is_empty() || item.rows.is_empty() {
            return Err(AppError::Validation(format!(
                "Berkas '{}' kosong atau tidak memiliki baris data yang valid.",
                item.file_name
            )));
        }

        let is_append = (append_initial || idx > 0) && !ds.meta.headers.is_empty();
        if is_append {
            if ds.meta.headers != item.headers {
                // Persist any earlier files in the batch before pausing for mismatch confirmation
                if idx > 0 {
                    db.save_dataset_compact(side, &ds.meta, &ds.rows)?;
                }
                let mut pending_guard = state
                    .pending_upload
                    .lock()
                    .map_err(|_| AppError::Validation("Pending lock poisoned".into()))?;
                *pending_guard = Some(PendingUpload {
                    side,
                    file_name: item.file_name,
                    headers: item.headers.clone(),
                    rows: item.rows,
                });
                return Ok(ImportResult {
                    meta: ds.meta.clone(),
                    headers_mismatch: true,
                    expected_headers: ds.meta.headers.clone(),
                    incoming_headers: item.headers,
                    append_summary: None,
                });
            }

            let target_headers = ds.meta.headers.clone();
            let summary = merge_append_compact(
                &mut ds.rows,
                &target_headers,
                item.rows,
                &item.headers,
                append_id_col.as_deref(),
            );
            total_added += summary.added;
            total_updated += summary.updated;
            total_duplicates += summary.duplicates;
            did_append = true;

            if !ds.meta.file_list.contains(&item.file_name) {
                ds.meta.file_list.push(item.file_name);
            }
            ds.meta.file_name = Some(ds.meta.file_list.join(", "));
            ds.meta.row_count = ds.rows.len();
            ds.invalidate_indexes();
        } else {
            let meta = DatasetMeta {
                file_name: Some(item.file_name.clone()),
                file_list: vec![item.file_name],
                headers: item.headers,
                row_count: item.rows.len(),
            };
            *ds = StoredDataset::from_compact(meta, item.rows);
        }
    }

    // Write compressed chunks to SQLite ONCE for the entire batch
    db.save_dataset_compact(side, &ds.meta, &ds.rows)?;

    Ok(ImportResult {
        meta: ds.meta.clone(),
        headers_mismatch: false,
        expected_headers: Vec::new(),
        incoming_headers: Vec::new(),
        append_summary: if did_append {
            Some(AppendSummary {
                added: total_added,
                updated: total_updated,
                duplicates: total_duplicates,
                total_rows: ds.rows.len(),
            })
        } else {
            None
        },
    })
}

#[tauri::command]
pub async fn import_files_from_paths(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
    side: DatasetSide,
    file_paths: Vec<String>,
    append: bool,
    append_id_col: Option<String>,
) -> Result<ImportResult, AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let mut items = Vec::with_capacity(file_paths.len());
        for raw_path in file_paths {
            let path = PathBuf::from(&raw_path);
            let file_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_string();
            let (headers, rows) = parse_spreadsheet_file_compact(&path)?;
            items.push(BatchImportItem {
                file_name,
                headers,
                rows,
            });
        }
        apply_batch_import(&db_arc, &state_arc, side, items, append, append_id_col)
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn import_file_from_path(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
    side: DatasetSide,
    file_path: String,
    append: bool,
    append_id_col: Option<String>,
) -> Result<ImportResult, AppError> {
    import_files_from_paths(db, state, side, vec![file_path], append, append_id_col).await
}

#[tauri::command]
pub async fn import_file_from_bytes(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
    side: DatasetSide,
    file_name: String,
    bytes: Vec<u8>,
    append: bool,
    append_id_col: Option<String>,
) -> Result<ImportResult, AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let (headers, rows) = parse_spreadsheet_bytes_compact(&file_name, &bytes)?;
        apply_batch_import(
            &db_arc,
            &state_arc,
            side,
            vec![BatchImportItem {
                file_name,
                headers,
                rows,
            }],
            append,
            append_id_col,
        )
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn confirm_append_rows(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
    append_id_col: Option<String>,
) -> Result<(DatasetSide, DatasetMeta, AppendSummary), AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let pending = {
            let mut guard = state_arc
                .pending_upload
                .lock()
                .map_err(|_| AppError::Validation("Pending lock poisoned".into()))?;
            guard
                .take()
                .ok_or_else(|| AppError::Validation("Tidak ada unggahan tertunda.".into()))?
        };

        ensure_dataset_loaded(&db_arc, &state_arc, pending.side)?;

        let ds_mutex = get_dataset_mutex(&state_arc, pending.side);
        let mut ds = ds_mutex
            .lock()
            .map_err(|_| AppError::Validation("State lock poisoned".into()))?;

        let mut merged_headers = ds.meta.headers.clone();
        let existing_set: HashSet<String> = merged_headers.iter().cloned().collect();
        for h in &pending.headers {
            if !existing_set.contains(h) {
                merged_headers.push(h.clone());
            }
        }

        let summary = merge_append_compact(
            &mut ds.rows,
            &merged_headers,
            pending.rows,
            &pending.headers,
            append_id_col.as_deref(),
        );
        let mut file_list = ds.meta.file_list.clone();
        if !file_list.contains(&pending.file_name) {
            file_list.push(pending.file_name);
        }
        let merged_meta = DatasetMeta {
            file_name: Some(file_list.join(", ")),
            file_list,
            headers: merged_headers,
            row_count: ds.rows.len(),
        };

        ds.meta = merged_meta.clone();
        ds.invalidate_indexes();
        db_arc.save_dataset_compact(pending.side, &merged_meta, &ds.rows)?;

        Ok((pending.side, merged_meta, summary))
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub fn cancel_pending_upload(state: State<'_, Arc<MatcherState>>) -> Result<(), AppError> {
    let mut guard = state
        .pending_upload
        .lock()
        .map_err(|_| AppError::Validation("Pending lock poisoned".into()))?;
    *guard = None;
    Ok(())
}

#[tauri::command]
pub async fn swap_datasets(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
) -> Result<(DatasetMeta, DatasetMeta), AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        db_arc.swap_datasets()?;

        let mut p = state_arc
            .primary
            .lock()
            .map_err(|_| AppError::Validation("Primary lock poisoned".into()))?;
        let mut s = state_arc
            .secondary
            .lock()
            .map_err(|_| AppError::Validation("Secondary lock poisoned".into()))?;

        std::mem::swap(&mut *p, &mut *s);
        Ok((p.meta.clone(), s.meta.clone()))
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn reset_all_data(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
) -> Result<(), AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        db_arc.clear_all_datasets()?;
        db_arc.clear_settings()?;

        if let Ok(mut p) = state_arc.primary.lock() {
            p.clear();
        }
        if let Ok(mut s) = state_arc.secondary.lock() {
            s.clear();
        }
        if let Ok(mut pending) = state_arc.pending_upload.lock() {
            *pending = None;
        }
        Ok(())
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn query_dataset(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
    side: DatasetSide,
    criteria: HashMap<String, SearchCriterion>,
    include_empty_rows: bool,
) -> Result<Vec<Row>, AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        ensure_dataset_loaded(&db_arc, &state_arc, side)?;
        let ds_mutex = get_dataset_mutex(&state_arc, side);
        let mut ds = ds_mutex
            .lock()
            .map_err(|_| AppError::Validation("State lock poisoned".into()))?;
        Ok(run_query(&mut ds, &criteria, include_empty_rows))
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn get_dataset_rows(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
    side: DatasetSide,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<Vec<Row>, AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        ensure_dataset_loaded(&db_arc, &state_arc, side)?;
        let ds_mutex = get_dataset_mutex(&state_arc, side);
        let ds = ds_mutex
            .lock()
            .map_err(|_| AppError::Validation("State lock poisoned".into()))?;

        let start = offset.unwrap_or(0).min(ds.rows.len());
        let end = match limit {
            Some(l) => start.saturating_add(l).min(ds.rows.len()),
            None => ds.rows.len(),
        };
        Ok(ds.rows[start..end]
            .iter()
            .map(|r| compact_row_to_map(&ds.meta.headers, r))
            .collect())
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn convert_scientific_notation(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
    side: DatasetSide,
    columns: Vec<String>,
) -> Result<ScientificConvertResult, AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        ensure_dataset_loaded(&db_arc, &state_arc, side)?;
        let ds_mutex = get_dataset_mutex(&state_arc, side);
        let mut ds = ds_mutex
            .lock()
            .map_err(|_| AppError::Validation("State lock poisoned".into()))?;

        let col_indices: Vec<usize> = columns
            .iter()
            .filter_map(|c| ds.col_index.get(c).copied())
            .collect();

        let mut converted_cells = 0usize;
        let mut updated_rows = 0usize;

        for row in &mut ds.rows {
            let mut row_changed = false;
            for &col_idx in &col_indices {
                if let Some(val) = row.get_mut(col_idx) {
                    let next_val = scientific_to_full(val);
                    if &next_val != val {
                        *val = next_val;
                        converted_cells += 1;
                        row_changed = true;
                    }
                }
            }
            if row_changed {
                updated_rows += 1;
            }
        }

        if converted_cells > 0 {
            ds.invalidate_indexes();
            let meta = ds.meta.clone();
            db_arc.save_dataset_compact(side, &meta, &ds.rows)?;
        }

        Ok(ScientificConvertResult {
            converted_cells,
            updated_rows,
        })
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn export_excel_file(
    file_path: String,
    sheet_name: String,
    headers: Vec<String>,
    rows: Vec<Row>,
) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        export_to_excel(&PathBuf::from(file_path), &sheet_name, &headers, &rows)
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub fn save_template(
    db: State<'_, Arc<Database>>,
    side: DatasetSide,
    template: DisplayTemplate,
) -> Result<Vec<DisplayTemplate>, AppError> {
    db.save_template(side, &template)?;
    db.list_templates(side)
}

#[tauri::command]
pub fn delete_template(
    db: State<'_, Arc<Database>>,
    side: DatasetSide,
    name: String,
) -> Result<Vec<DisplayTemplate>, AppError> {
    db.delete_template(side, &name)?;
    db.list_templates(side)
}

#[tauri::command]
pub fn save_ui_settings(
    db: State<'_, Arc<Database>>,
    settings: HashMap<String, Value>,
) -> Result<(), AppError> {
    db.save_settings(&settings)
}

#[tauri::command]
pub async fn export_backup_file(
    db: State<'_, Arc<Database>>,
    file_path: String,
) -> Result<(), AppError> {
    let db_arc = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        db_arc.export_backup_to_path(&PathBuf::from(file_path))
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub async fn import_backup_file(
    db: State<'_, Arc<Database>>,
    state: State<'_, Arc<MatcherState>>,
    file_path: String,
) -> Result<InitialStatePayload, AppError> {
    let db_arc = db.inner().clone();
    let state_arc = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let payload = db_arc.import_backup_from_path(&PathBuf::from(file_path))?;

        {
            let mut p = state_arc
                .primary
                .lock()
                .map_err(|_| AppError::Validation("Primary lock poisoned".into()))?;
            if let Some(ref p_data) = payload.primary {
                let compact = p_data
                    .rows
                    .iter()
                    .map(|r| map_to_compact_row(&p_data.meta.headers, r))
                    .collect();
                *p = StoredDataset::from_compact(p_data.meta.clone(), compact);
            } else {
                p.clear();
            }
        }

        {
            let mut s = state_arc
                .secondary
                .lock()
                .map_err(|_| AppError::Validation("Secondary lock poisoned".into()))?;
            if let Some(ref s_data) = payload.secondary {
                let compact = s_data
                    .rows
                    .iter()
                    .map(|r| map_to_compact_row(&s_data.meta.headers, r))
                    .collect();
                *s = StoredDataset::from_compact(s_data.meta.clone(), compact);
            } else {
                s.clear();
            }
        }

        Ok(InitialStatePayload {
            primary: db_arc.load_dataset_meta(DatasetSide::Primary)?,
            secondary: db_arc.load_dataset_meta(DatasetSide::Secondary)?,
            primary_templates: db_arc.list_templates(DatasetSide::Primary)?,
            secondary_templates: db_arc.list_templates(DatasetSide::Secondary)?,
            settings: db_arc.load_settings()?,
            db_size_bytes: db_arc.db_size_bytes(),
        })
    })
    .await
    .map_err(|e| AppError::Validation(e.to_string()))?
}

#[tauri::command]
pub fn get_storage_stats(db: State<'_, Arc<Database>>) -> Result<u64, AppError> {
    Ok(db.db_size_bytes())
}
