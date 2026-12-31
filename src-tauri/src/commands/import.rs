use super::run_blocking;
use crate::import::{execute_import, plan_import, ImportPreview, ImportResult};
use crate::state::VaultSession;
use std::path::PathBuf;
use tauri::State;

#[tauri::command]
pub async fn preview_import(
    vault_path: String,
    source_path: String,
    session: State<'_, VaultSession>,
) -> Result<ImportPreview, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Preview import", move || {
        plan_import(&root, &PathBuf::from(source_path), None).map(|plan| plan.preview())
    })
    .await
}

#[tauri::command]
pub async fn run_import(
    vault_path: String,
    source_path: String,
    destination: String,
    session: State<'_, VaultSession>,
) -> Result<ImportResult, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Import", move || {
        let plan = plan_import(&root, &PathBuf::from(source_path), Some(&destination))?;
        let result = execute_import(&root, &plan, |path| session.self_writes.record(path));
        session.index.invalidate();
        result
    })
    .await
}
