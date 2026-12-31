mod commands;
mod git;
mod import;
mod index;
mod platform;
mod semantic;
mod state;
mod util;
mod vault;

use platform::capture_window::toggle_quick_capture_window;
use platform::menu::build_app_menu;
use platform::protocol::serve_vault_asset;
use semantic::SemanticSearch;
use state::{GlobalHotkeyState, MenuLanguage, VaultSession};
use tauri::Emitter;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let session = VaultSession::default();
    let asset_vault = session.active.clone();

    tauri::Builder::default()
        .manage(session)
        .manage(SemanticSearch::default())
        .manage(MenuLanguage::default())
        .manage(GlobalHotkeyState::default())
        .register_asynchronous_uri_scheme_protocol(
            "vault-asset",
            move |_ctx, request, responder| {
                let active_vault = asset_vault.get();
                tauri::async_runtime::spawn_blocking(move || {
                    let if_none_match = request
                        .headers()
                        .get("if-none-match")
                        .and_then(|value| value.to_str().ok());
                    responder.respond(serve_vault_asset(
                        active_vault,
                        request.method().as_str(),
                        request.uri().path().trim_start_matches('/'),
                        if_none_match,
                    ));
                });
            },
        )
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.set_menu(build_app_menu(app.handle(), "en")?)?;
            app.on_menu_event(|app_handle, event| {
                let id = event.id().as_ref();
                if id == "quick-capture" {
                    let _ = toggle_quick_capture_window(app_handle);
                    return;
                }
                let _ = app_handle.emit("menu-action", id);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault::get_default_vault,
            commands::vault::open_vault,
            commands::vault::get_file_tree,
            commands::vault::get_vault_index,
            commands::notes::read_note_file,
            commands::notes::save_note_file,
            commands::notes::get_note_mtime,
            commands::notes::create_note_file,
            commands::notes::create_vault_folder,
            commands::notes::rename_vault_entry,
            commands::notes::delete_vault_entry,
            commands::search::find_unlinked_mentions,
            commands::search::find_related_notes,
            commands::search::link_unlinked_mention,
            commands::tasks::list_vault_tasks,
            commands::tasks::toggle_vault_task,
            commands::search::search_vault_advanced,
            commands::search::replace_in_vault_cmd,
            commands::search::rename_tag_in_vault_cmd,
            commands::search::find_orphan_attachments_cmd,
            commands::git::git_note_history_cmd,
            commands::git::git_note_diff_cmd,
            commands::git::git_note_content_at_cmd,
            commands::attachments::save_attachment_bytes_cmd,
            commands::attachments::copy_attachment_from_path_cmd,
            commands::system::read_persisted_state,
            commands::system::write_persisted_state,
            commands::system::write_export_file,
            commands::system::set_menu_language,
            commands::cloud::list_cloud_providers,
            commands::cloud::get_cloud_status,
            commands::cloud::create_cloud_vault_cmd,
            commands::cloud::migrate_vault_to_cloud_cmd,
            commands::vault::rename_vault_folder_cmd,
            commands::vault::delete_vault_folder_cmd,
            commands::system::reveal_in_file_manager_cmd,
            commands::system::open_external_url_cmd,
            commands::git::detect_git_auth_cmd,
            commands::git::git_switch_account_cmd,
            commands::git::git_start_browser_auth_cmd,
            commands::git::git_create_and_connect_repo_cmd,
            commands::git::git_status_cmd,
            commands::git::git_init_cmd,
            commands::git::git_configure_remote_cmd,
            commands::git::git_set_author_cmd,
            commands::git::git_test_connection_cmd,
            commands::git::git_commit_push_cmd,
            commands::git::git_pull_cmd,
            commands::vault::get_active_vault_path_cmd,
            commands::quick_capture::toggle_quick_capture_window_cmd,
            commands::quick_capture::set_quick_capture_hotkey_cmd,
            commands::quick_capture::append_quick_capture_cmd,
            commands::notes::get_writing_activity_cmd,
            commands::vault::read_vault_data_file_cmd,
            commands::vault::write_vault_data_file_cmd,
            commands::notes::list_vault_markdown_contents_cmd,
            commands::semantic::semantic_search,
            commands::import::preview_import,
            commands::import::run_import,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MonoMD");
}
