mod commands;
mod db;
mod error;
mod excel;
mod matcher;
mod models;

use db::Database;
use matcher::MatcherState;
use std::sync::Arc;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            let db_path = app_data_dir.join("rekonmatch.db");
            let database =
                Database::open(db_path).map_err(|e| std::io::Error::other(e.to_string()))?;

            app.manage(Arc::new(database));
            app.manage(Arc::new(MatcherState::default()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_initial_state,
            commands::import_files_from_paths,
            commands::import_file_from_path,
            commands::import_file_from_bytes,
            commands::confirm_append_rows,
            commands::cancel_pending_upload,
            commands::swap_datasets,
            commands::reset_all_data,
            commands::query_dataset,
            commands::get_dataset_rows,
            commands::convert_scientific_notation,
            commands::export_excel_file,
            commands::save_template,
            commands::delete_template,
            commands::save_ui_settings,
            commands::export_backup_file,
            commands::import_backup_file,
            commands::get_storage_stats,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RekonMatch Tauri application");
}
