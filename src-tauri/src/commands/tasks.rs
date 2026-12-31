use super::run_blocking;
use crate::index::{toggle_task_in_file, TaskItem};
use crate::state::VaultSession;
use crate::vault::normalize_rel_path;
use tauri::State;

#[tauri::command]
pub async fn list_vault_tasks(
    vault_path: String,
    session: State<'_, VaultSession>,
) -> Result<Vec<TaskItem>, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("List tasks", move || {
        Ok(index.read(&root, |cache| cache.list_tasks()))
    })
    .await
}

#[tauri::command]
pub async fn toggle_vault_task(
    vault_path: String,
    rel_path: String,
    line: usize,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Toggle task", move || {
        let rel_path = normalize_rel_path(&rel_path);
        session.self_writes.record(&rel_path);
        let updated = toggle_task_in_file(&root, &rel_path, line)?;
        session.index.store_note(&root, &rel_path, &updated);
        Ok(updated)
    })
    .await
}
