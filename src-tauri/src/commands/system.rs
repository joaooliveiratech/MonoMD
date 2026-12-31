use super::run_blocking;
use crate::platform::cloud::{open_external_url, reveal_in_file_manager};
use crate::platform::menu::build_app_menu;
use crate::state::MenuLanguage;
use crate::vault;
use std::path::PathBuf;
use tauri::{AppHandle, State};

fn persisted_state_path() -> PathBuf {
    dirs::data_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("com.joaooliveira.monomd")
        .join("state.json")
}

#[tauri::command]
pub fn set_menu_language(
    app: AppHandle,
    lang: String,
    state: State<'_, MenuLanguage>,
) -> Result<(), String> {
    let lang = if lang.starts_with("pt") { "pt" } else { "en" };
    state.set(lang);
    let menu = build_app_menu(&app, lang).map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn reveal_in_file_manager_cmd(path: String) -> Result<(), String> {
    run_blocking("Reveal in file manager", move || {
        reveal_in_file_manager(&path)
    })
    .await
}

#[tauri::command]
pub async fn open_external_url_cmd(url: String) -> Result<(), String> {
    run_blocking("Open URL", move || open_external_url(&url)).await
}

#[tauri::command]
pub async fn read_persisted_state() -> Result<Option<String>, String> {
    run_blocking("Read persisted state", move || {
        let path = persisted_state_path();
        if !path.exists() {
            return Ok(None);
        }
        std::fs::read_to_string(&path)
            .map(Some)
            .map_err(|e| format!("Failed to read persisted state: {}", e))
    })
    .await
}

#[tauri::command]
pub async fn write_export_file(target_path: String, content: String) -> Result<(), String> {
    run_blocking("Export", move || {
        let path = PathBuf::from(&target_path);
        if path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("Invalid export path".to_string());
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "html" | "htm" | "md" | "txt" | "pdf") {
            return Err(format!("Unsupported export file extension: .{}", ext));
        }
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create folder: {}", e))?;
        }
        vault::write_atomic(&path, &content)
            .map_err(|e| format!("Failed to write export file: {}", e))
    })
    .await
}

#[tauri::command]
pub async fn write_persisted_state(json: String) -> Result<(), String> {
    run_blocking("Write state", move || {
        let path = persisted_state_path();
        vault::write_atomic(&path, &json).map_err(|e| format!("Failed to write state: {}", e))
    })
    .await
}
