use super::run_blocking;
use crate::index::VaultIndex;
use crate::platform::cloud::{delete_vault_folder, rename_vault_folder};
use crate::state::VaultSession;
use crate::vault::{
    default_vault_path, ensure_starter_vault, list_file_tree, read_vault_data_file,
    write_vault_data_file, FileNode,
};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, State};

async fn activate_vault(
    app: AppHandle,
    session: VaultSession,
    path: PathBuf,
    lang: Option<String>,
) -> Result<String, String> {
    run_blocking("Vault init", move || {
        ensure_starter_vault(&path, lang.as_deref())?;
        let opened = path.to_string_lossy().to_string();
        session.activate(&app, path);
        Ok(opened)
    })
    .await
}

#[tauri::command]
pub async fn get_default_vault(
    app: AppHandle,
    lang: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    activate_vault(app, session.inner().clone(), default_vault_path(), lang).await
}

#[tauri::command]
pub async fn open_vault(
    app: AppHandle,
    vault_path: String,
    lang: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    activate_vault(
        app,
        session.inner().clone(),
        PathBuf::from(vault_path),
        lang,
    )
    .await
}

#[tauri::command]
pub fn get_active_vault_path_cmd(session: State<'_, VaultSession>) -> Option<String> {
    session
        .active
        .get()
        .map(|path| path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn get_file_tree(
    vault_path: String,
    session: State<'_, VaultSession>,
) -> Result<Vec<FileNode>, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("File tree", move || list_file_tree(&root)).await
}

#[tauri::command]
pub async fn get_vault_index(
    vault_path: String,
    known_revision: Option<u64>,
    session: State<'_, VaultSession>,
) -> Result<Option<Arc<VaultIndex>>, String> {
    let root = session.active.validate(&vault_path)?;
    let index_state = session.index.clone();
    run_blocking("Vault index", move || {
        let index = index_state.read(&root, |cache| Arc::clone(&cache.index));
        Ok((known_revision != Some(index.revision)).then_some(index))
    })
    .await
}

#[tauri::command]
pub async fn rename_vault_folder_cmd(
    app: AppHandle,
    vault_path: String,
    new_name: String,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let session = session.inner().clone();
    run_blocking("Vault rename", move || {
        let was_active = session.active.is(Path::new(&vault_path));
        if was_active {
            session.stop_watcher();
        }
        let result = rename_vault_folder(&vault_path, &new_name);
        if was_active {
            match &result {
                Ok(renamed) => session.replace_root(&app, PathBuf::from(renamed)),
                Err(_) => session.restart_watcher(&app, PathBuf::from(&vault_path)),
            }
        }
        result
    })
    .await
}

#[tauri::command]
pub async fn delete_vault_folder_cmd(
    app: AppHandle,
    vault_path: String,
    session: State<'_, VaultSession>,
) -> Result<(), String> {
    let session = session.inner().clone();
    run_blocking("Vault deletion", move || {
        let was_active = session.active.is(Path::new(&vault_path));
        if was_active {
            session.stop_watcher();
        }
        let result = delete_vault_folder(&vault_path);
        if was_active {
            match &result {
                Ok(()) => session.deactivate(),
                Err(_) => session.restart_watcher(&app, PathBuf::from(&vault_path)),
            }
        }
        result
    })
    .await
}

#[tauri::command]
pub async fn read_vault_data_file_cmd(
    vault_path: String,
    file_name: String,
    session: State<'_, VaultSession>,
) -> Result<Option<String>, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Read vault data", move || {
        read_vault_data_file(&root, &file_name)
    })
    .await
}

#[tauri::command]
pub async fn write_vault_data_file_cmd(
    vault_path: String,
    file_name: String,
    content: String,
    session: State<'_, VaultSession>,
) -> Result<(), String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Write vault data", move || {
        write_vault_data_file(&root, &file_name, &content)
    })
    .await
}
