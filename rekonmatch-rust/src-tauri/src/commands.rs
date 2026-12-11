use crate::db::Database;
use crate::error::AppError;
use crate::excel::{
    export_to_excel, parse_spreadsheet_bytes, parse_spreadsheet_file, scientific_to_full,
};
use crate::matcher::{
    merge_append_rows, run_query, MatcherState, PendingUpload, StoredDataset,
};
use crate::models::{
    AppendSummary, DatasetMeta, DatasetSide, DisplayTemplate, ImportResult, InitialStatePayload,
    Row, ScientificConvertResult, SearchCriterion,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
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

#[tauri::command]
pub fn load_initial_state(
    db: State<'_, Database>,
    state: State<'_, MatcherState>,
) -> Result<InitialStatePayload, AppError> {
    let p_meta = db.load_dataset_meta(DatasetSide::Primary)?;
    let s_meta = db.load_dataset_meta(DatasetSide::Secondary)?;

    if p_meta.row_count > 0 {
        let p_rows = db.load_dataset_rows(DatasetSide::Primary)?;
        let mut guard = state
            .primary
            .lock()
            .map_err(|_| AppError::Validation("State lock poisoned".into()))?;
        *guard = StoredDataset::from_rows(p_meta.clone(), p_rows);
    }
    if s_meta.row_count > 0 {
        let s_rows = db.load_dataset_rows(DatasetSide::Secondary)?;
        let mut guard = state
            .secondary
            .lock()
            .map_err(|_| AppError::Validation("State lock poisoned".into()))?;
        *guard = StoredDataset::from_rows(s_meta.clone(), s_rows);
    }

    Ok(InitialStatePayload {
        primary: p_meta,
        secondary: s_meta,
        primary_templates: db.list_templates(DatasetSide::Primary)?,
        secondary_templates: db.list_templates(DatasetSide::Secondary)?,
        settings: db.load_settings()?,
        db_size_bytes: db.db_size_bytes(),
    })
}

struct ImportRequest {
    file_name: String,
    headers: Vec<String>,
    rows: Vec<Row>,
    append: bool,
    append_id_col: Option<String>,
}

fn process_imported_rows(
    db: &Database,
    state: &MatcherState,
    side: DatasetSide,
    req: ImportRequest,
) -> Result<ImportResult, AppError> {
    let ImportRequest {
        file_name,
        headers,
        rows,
        append,
        append_id_col,
    } = req;

    if headers.is_empty() || rows.is_empty() {
        return Err(AppError::Validation(
            "File kosong atau tidak memiliki baris data yang valid.".into(),
        ));
    }

    let ds_mutex = get_dataset_mutex(state, side);
    let mut ds = ds_mutex
        .lock()
        .map_err(|_| AppError::Validation("State lock poisoned".into()))?;

    if append && !ds.meta.headers.is_empty() {
        let same_headers = ds.meta.headers == headers;
        if !same_headers {
            let mut pending_guard = state
                .pending_upload
                .lock()
                .map_err(|_| AppError::Validation("Pending lock poisoned".into()))?;
            *pending_guard = Some(PendingUpload {
                side,
                file_name,
                headers: headers.clone(),
                rows,
            });
            return Ok(ImportResult {
                meta: ds.meta.clone(),
                headers_mismatch: true,
                expected_headers: ds.meta.headers.clone(),
                incoming_headers: headers,
                append_summary: None,
            });
        }

        let summary = merge_append_rows(&mut ds.rows, rows, append_id_col.as_deref());
        let mut file_list = ds.meta.file_list.clone();
        if !file_list.contains(&file_name) {
            file_list.push(file_name);
        }
        let merged_meta = DatasetMeta {
            file_name: Some(file_list.join(", ")),
            file_list,
            headers: ds.meta.headers.clone(),
            row_count: ds.rows.len(),
        };
        let rebuilt = StoredDataset::from_rows(merged_meta.clone(), std::mem::take(&mut ds.rows));
        *ds = rebuilt;
        db.save_dataset(side, &merged_meta, &ds.rows)?;

        return Ok(ImportResult {
            meta: merged_meta,
            headers_mismatch: false,
            expected_headers: Vec::new(),
            incoming_headers: Vec::new(),
            append_summary: Some(summary),
        });
    }

    let meta = DatasetMeta {
        file_name: Some(file_name.clone()),
        file_list: vec![file_name],
        headers: headers.clone(),
        row_count: rows.len(),
    };
    let stored = StoredDataset::from_rows(meta.clone(), rows);
    db.save_dataset(side, &meta, &stored.rows)?;
    *ds = stored;

    Ok(ImportResult {
        meta,
        headers_mismatch: false,
        expected_headers: Vec::new(),
        incoming_headers: Vec::new(),
        append_summary: None,
    })
}

#[tauri::command]
pub fn import_file_from_path(
    db: State<'_, Database>,
    state: State<'_, MatcherState>,
    side: DatasetSide,
    file_path: String,
    append: bool,
    append_id_col: Option<String>,
) -> Result<ImportResult, AppError> {
    let path = PathBuf::from(&file_path);
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown")
        .to_string();
    let (headers, rows) = parse_spreadsheet_file(&path)?;
    process_imported_rows(
        &db,
        &state,
        side,
        ImportRequest {
            file_name,
            headers,
            rows,
            append,
            append_id_col,
        },
    )
}

#[tauri::command]
pub fn import_file_from_bytes(
    db: State<'_, Database>,
    state: State<'_, MatcherState>,
    side: DatasetSide,
    file_name: String,
    bytes: Vec<u8>,
    append: bool,
    append_id_col: Option<String>,
) -> Result<ImportResult, AppError> {
    let (headers, rows) = parse_spreadsheet_bytes(&file_name, &bytes)?;
    process_imported_rows(
        &db,
        &state,
        side,
        ImportRequest {
            file_name,
            headers,
            rows,
            append,
            append_id_col,
        },
    )
}

#[tauri::command]
pub fn confirm_append_rows(
    db: State<'_, Database>,
    state: State<'_, MatcherState>,
    append_id_col: Option<String>,
) -> Result<(DatasetSide, DatasetMeta, AppendSummary), AppError> {
    let pending = {
        let mut guard = state
            .pending_upload
            .lock()
            .map_err(|_| AppError::Validation("Pending lock poisoned".into()))?;
        guard
            .take()
            .ok_or_else(|| AppError::Validation("Tidak ada unggahan tertunda.".into()))?
    };

    let ds_mutex = get_dataset_mutex(&state, pending.side);
    let mut ds = ds_mutex
        .lock()
        .map_err(|_| AppError::Validation("State lock poisoned".into()))?;

    let mut merged_headers = ds.meta.headers.clone();
    let existing_set: HashSet<String> = merged_headers.iter().cloned().collect();
    for h in pending.headers {
        if !existing_set.contains(&h) {
            merged_headers.push(h);
        }
    }

    let summary = merge_append_rows(&mut ds.rows, pending.rows, append_id_col.as_deref());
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

    let rebuilt = StoredDataset::from_rows(merged_meta.clone(), std::mem::take(&mut ds.rows));
    *ds = rebuilt;
    db.save_dataset(pending.side, &merged_meta, &ds.rows)?;

    Ok((pending.side, merged_meta, summary))
}

#[tauri::command]
pub fn cancel_pending_upload(state: State<'_, MatcherState>) -> Result<(), AppError> {
    let mut guard = state
        .pending_upload
        .lock()
        .map_err(|_| AppError::Validation("Pending lock poisoned".into()))?;
    *guard = None;
    Ok(())
}

#[tauri::command]
pub fn swap_datasets(
    db: State<'_, Database>,
    state: State<'_, MatcherState>,
) -> Result<(DatasetMeta, DatasetMeta), AppError> {
    db.swap_datasets()?;

    let mut p = state
        .primary
        .lock()
        .map_err(|_| AppError::Validation("Primary lock poisoned".into()))?;
    let mut s = state
        .secondary
        .lock()
        .map_err(|_| AppError::Validation("Secondary lock poisoned".into()))?;

    std::mem::swap(&mut *p, &mut *s);
    Ok((p.meta.clone(), s.meta.clone()))
}

#[tauri::command]
pub fn reset_all_data(
    db: State<'_, Database>,
    state: State<'_, MatcherState>,
) -> Result<(), AppError> {
    db.clear_all_datasets()?;
    db.clear_settings()?;

    if let Ok(mut p) = state.primary.lock() {
        p.clear();
    }
    if let Ok(mut s) = state.secondary.lock() {
        s.clear();
    }
    if let Ok(mut pending) = state.pending_upload.lock() {
        *pending = None;
    }
    Ok(())
}

#[tauri::command]
pub fn query_dataset(
    state: State<'_, MatcherState>,
    side: DatasetSide,
    criteria: HashMap<String, SearchCriterion>,
    include_empty_rows: bool,
) -> Result<Vec<Row>, AppError> {
    let ds_mutex = get_dataset_mutex(&state, side);
    let mut ds = ds_mutex
        .lock()
        .map_err(|_| AppError::Validation("State lock poisoned".into()))?;
    Ok(run_query(&mut ds, &criteria, include_empty_rows))
}

#[tauri::command]
pub fn get_dataset_rows(
    state: State<'_, MatcherState>,
    side: DatasetSide,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<Vec<Row>, AppError> {
    let ds_mutex = get_dataset_mutex(&state, side);
    let ds = ds_mutex
        .lock()
        .map_err(|_| AppError::Validation("State lock poisoned".into()))?;

    let start = offset.unwrap_or(0).min(ds.rows.len());
    let end = match limit {
        Some(l) => (start.saturating_add(l)).min(ds.rows.len()),
        None => ds.rows.len(),
    };
    Ok(ds.rows[start..end].to_vec())
}

#[tauri::command]
pub fn convert_scientific_notation(
    db: State<'_, Database>,
    state: State<'_, MatcherState>,
    side: DatasetSide,
    columns: Vec<String>,
) -> Result<ScientificConvertResult, AppError> {
    let ds_mutex = get_dataset_mutex(&state, side);
    let mut ds = ds_mutex
        .lock()
        .map_err(|_| AppError::Validation("State lock poisoned".into()))?;

    let mut converted_cells = 0usize;
    let mut updated_rows = 0usize;

    for row in &mut ds.rows {
        let mut row_changed = false;
        for col in &columns {
            if let Some(val) = row.get_mut(col) {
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
        let meta = ds.meta.clone();
        let rebuilt = StoredDataset::from_rows(meta.clone(), std::mem::take(&mut ds.rows));
        *ds = rebuilt;
        db.save_dataset(side, &meta, &ds.rows)?;
    }

    Ok(ScientificConvertResult {
        converted_cells,
        updated_rows,
    })
}

#[tauri::command]
pub fn export_excel_file(
    file_path: String,
    sheet_name: String,
    headers: Vec<String>,
    rows: Vec<Row>,
) -> Result<(), AppError> {
    export_to_excel(&PathBuf::from(file_path), &sheet_name, &headers, &rows)
}

#[tauri::command]
pub fn save_template(
    db: State<'_, Database>,
    side: DatasetSide,
    template: DisplayTemplate,
) -> Result<Vec<DisplayTemplate>, AppError> {
    db.save_template(side, &template)?;
    db.list_templates(side)
}

#[tauri::command]
pub fn delete_template(
    db: State<'_, Database>,
    side: DatasetSide,
    name: String,
) -> Result<Vec<DisplayTemplate>, AppError> {
    db.delete_template(side, &name)?;
    db.list_templates(side)
}

#[tauri::command]
pub fn save_ui_settings(
    db: State<'_, Database>,
    settings: HashMap<String, Value>,
) -> Result<(), AppError> {
    db.save_settings(&settings)
}

#[tauri::command]
pub fn export_backup_file(db: State<'_, Database>, file_path: String) -> Result<(), AppError> {
    db.export_backup_to_path(&PathBuf::from(file_path))
}

#[tauri::command]
pub fn import_backup_file(
    db: State<'_, Database>,
    state: State<'_, MatcherState>,
    file_path: String,
) -> Result<InitialStatePayload, AppError> {
    let payload = db.import_backup_from_path(&PathBuf::from(file_path))?;

    {
        let mut p = state
            .primary
            .lock()
            .map_err(|_| AppError::Validation("Primary lock poisoned".into()))?;
        if let Some(ref p_data) = payload.primary {
            *p = StoredDataset::from_rows(p_data.meta.clone(), p_data.rows.clone());
        } else {
            p.clear();
        }
    }

    {
        let mut s = state
            .secondary
            .lock()
            .map_err(|_| AppError::Validation("Secondary lock poisoned".into()))?;
        if let Some(ref s_data) = payload.secondary {
            *s = StoredDataset::from_rows(s_data.meta.clone(), s_data.rows.clone());
        } else {
            s.clear();
        }
    }

    load_initial_state(db, state)
}

#[tauri::command]
pub fn get_storage_stats(db: State<'_, Database>) -> Result<u64, AppError> {
    Ok(db.db_size_bytes())
}
