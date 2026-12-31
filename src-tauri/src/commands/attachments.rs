use super::run_blocking;
use crate::index::NoteUpdate;
use crate::state::VaultSession;
use crate::vault::{copy_attachment_from_path, save_attachment_bytes, SavedAttachment};
use std::path::Path;
use tauri::State;

fn register_attachment(session: &VaultSession, root: &Path, saved: &SavedAttachment) {
    session.self_writes.record(&saved.rel_path);
    session
        .index
        .apply(root, vec![NoteUpdate::AddAsset(saved.rel_path.clone())]);
}

#[tauri::command]
pub async fn save_attachment_bytes_cmd(
    vault_path: String,
    attachments_folder: String,
    filename: String,
    bytes: Vec<u8>,
    session: State<'_, VaultSession>,
) -> Result<SavedAttachment, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Save attachment", move || {
        let saved = save_attachment_bytes(&root, &attachments_folder, &filename, &bytes)?;
        register_attachment(&session, &root, &saved);
        Ok(saved)
    })
    .await
}

#[tauri::command]
pub async fn copy_attachment_from_path_cmd(
    vault_path: String,
    attachments_folder: String,
    source_path: String,
    session: State<'_, VaultSession>,
) -> Result<SavedAttachment, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Copy attachment", move || {
        let saved = copy_attachment_from_path(&root, &attachments_folder, &source_path)?;
        register_attachment(&session, &root, &saved);
        Ok(saved)
    })
    .await
}
