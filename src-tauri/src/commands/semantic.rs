use super::run_blocking;
use crate::semantic::{SemanticResponse, SemanticSearch};
use crate::state::VaultSession;
use tauri::State;

const DEFAULT_RESULTS: usize = 20;

#[tauri::command]
pub async fn semantic_search(
    vault_path: String,
    query: String,
    limit: Option<usize>,
    session: State<'_, VaultSession>,
    semantic: State<'_, SemanticSearch>,
) -> Result<SemanticResponse, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    let semantic = semantic.inner().clone();
    run_blocking("Semantic search", move || {
        Ok(semantic.search(&root, &index, &query, limit.unwrap_or(DEFAULT_RESULTS)))
    })
    .await
}
