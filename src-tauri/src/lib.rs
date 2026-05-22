// Cashsense Tauri v2 entry point.
//
// Owns the database pool (see `db.rs`) and registers Tauri plugins plus
// the typed command boundary (`commands::*`).
//
// Note: we intentionally do NOT register `tauri-plugin-sql`. Cashsense
// owns its own `sqlx::SqlitePool` so it can control migrations, foreign
// keys, and the schema lifecycle; the frontend talks to the database
// exclusively through typed Tauri commands — never direct SQL.

pub mod ai;
pub mod claude_cli;
pub mod commands;
pub mod db;
pub mod dto;
pub mod repo;
pub mod rpc_error;
pub mod scan;

#[cfg(feature = "desktop")]
use db::Db;
#[cfg(feature = "desktop")]
use tauri::Manager;

/// Tauri desktop entry point.
///
/// Compiled only when the `desktop` feature is on (the default). The
/// `cashsense-server` binary builds with `--no-default-features
/// --features server`, which skips this function entirely — that way
/// the server doesn't pull in `tauri-plugin-dialog` (Linux GTK) or
/// trigger the capability validation that references `dialog:default`.
#[cfg(feature = "desktop")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    let builder = builder.plugin(tauri_plugin_dialog::init());
    builder
        // AI supports three providers: the local Claude Code CLI
        // (no key), Anthropic Messages API, and OpenAI Chat
        // Completions. API keys for the HTTP providers live in
        // <app_data>/secrets/ai.json with chmod 0600 (Unix).
        // Scanning uses the local CLI too — see crate::claude_cli for
        // shared subprocess plumbing.
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("resolving app data dir");
            let db = tauri::async_runtime::block_on(Db::open(&app_data_dir))
                .expect("opening Cashsense database");
            app.manage(db);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::health::health_check,
            commands::transactions::tx_list,
            commands::transactions::tx_get,
            commands::transactions::tx_create,
            commands::transactions::tx_update,
            commands::transactions::tx_delete,
            commands::transactions::tx_search,
            commands::transactions::summary_day,
            commands::transactions::summary_month,
            commands::transactions::summary_year,
            commands::transactions::recent_transactions,
            commands::transactions::category_breakdown,
            commands::categories::category_list,
            commands::categories::category_create,
            commands::categories::category_update,
            commands::categories::category_delete,
            commands::categories::category_reassign_and_delete,
            commands::attachments::attachment_save,
            commands::attachments::attachment_get,
            commands::attachments::attachment_list,
            commands::attachments::read_picked_file,
            commands::insights::insight_generate,
            commands::insights::insight_get_cached,
            commands::insights::ai_set_api_key,
            commands::settings::settings_get,
            commands::settings::settings_set,
            commands::recurring::recurring_list_active,
            commands::recurring::recurring_upcoming,
            commands::recurring::recurring_advance,
            commands::recurring::recurring_create,
            commands::recurring::recurring_delete,
            commands::recurring::recurring_update,
            commands::scan::scan_extract_receipt,
            commands::scan::scan_extract_income_doc,
            commands::scan::scan_extract_auto,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cashsense Tauri application");
}
