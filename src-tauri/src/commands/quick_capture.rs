use super::run_blocking;
use crate::platform::capture_window::toggle_quick_capture_window;
use crate::state::{GlobalHotkeyState, VaultSession};
use crate::vault::{append_quick_capture, read_note};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub fn toggle_quick_capture_window_cmd(app: AppHandle) -> Result<(), String> {
    toggle_quick_capture_window(&app)
}

#[tauri::command]
pub fn set_quick_capture_hotkey_cmd(
    app: AppHandle,
    enabled: bool,
    shortcut: String,
    hotkey_state: State<'_, GlobalHotkeyState>,
) -> Result<(), String> {
    let on_trigger = move || {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let _ = toggle_quick_capture_window(&handle);
        });
    };
    hotkey_state
        .0
        .set_hotkey(enabled, &shortcut, Arc::new(on_trigger))
}

#[tauri::command]
pub async fn append_quick_capture_cmd(
    app: AppHandle,
    vault_path: String,
    rel_path: String,
    entry_text: String,
    header_if_new: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Quick capture", move || {
        let written =
            append_quick_capture(&root, &rel_path, &entry_text, header_if_new.as_deref())?;
        session.self_writes.record(&written);
        if let Ok(content) = read_note(&root, &written) {
            session.index.store_note(&root, &written, &content);
        }
        let _ = app.emit("vault:external-change", vec![written.clone()]);
        Ok(written)
    })
    .await
}
