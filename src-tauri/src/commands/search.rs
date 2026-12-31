use super::run_blocking;
use crate::index::{
    link_unlinked_mention_in_file, BulkPlan, OrphanAttachment, RelatedNote, ReplaceResult,
    SearchMatch, SearchOptions, UnlinkedMention,
};
use crate::state::VaultSession;
use crate::vault::normalize_rel_path;
use std::path::Path;
use tauri::State;

const MAX_MENTIONS: usize = 40;
const DEFAULT_RELATED_NOTES: usize = 8;

fn execute_bulk_plan(
    session: &VaultSession,
    root: &Path,
    plan: BulkPlan,
) -> Result<ReplaceResult, String> {
    let replacements = plan.replacements;
    let (updates, error) = plan.execute(root, |path| session.self_writes.record(path));
    let updated_paths: Vec<String> = updates
        .iter()
        .map(|update| update.rel_path().to_string())
        .collect();
    session.index.apply(root, updates);
    match error {
        Some(e) => Err(e),
        None => Ok(ReplaceResult {
            files_updated: updated_paths.len(),
            replacements,
            updated_paths,
        }),
    }
}

#[tauri::command]
pub async fn search_vault_advanced(
    vault_path: String,
    options: SearchOptions,
    session: State<'_, VaultSession>,
) -> Result<Vec<SearchMatch>, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("Search", move || {
        index.read(&root, |cache| cache.search_advanced(&options))
    })
    .await
}

#[tauri::command]
pub async fn replace_in_vault_cmd(
    vault_path: String,
    options: SearchOptions,
    replacement: String,
    session: State<'_, VaultSession>,
) -> Result<ReplaceResult, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Replace", move || {
        let plan = session.index.read(&root, |cache| {
            cache.plan_replace_in_vault(&options, &replacement)
        })?;
        execute_bulk_plan(&session, &root, plan)
    })
    .await
}

#[tauri::command]
pub async fn rename_tag_in_vault_cmd(
    vault_path: String,
    old_tag: String,
    new_tag: String,
    session: State<'_, VaultSession>,
) -> Result<ReplaceResult, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Tag rename", move || {
        let plan = session.index.read(&root, |cache| {
            cache.plan_rename_tag_in_vault(&old_tag, &new_tag)
        })?;
        execute_bulk_plan(&session, &root, plan)
    })
    .await
}

#[tauri::command]
pub async fn find_unlinked_mentions(
    vault_path: String,
    target_path: String,
    session: State<'_, VaultSession>,
) -> Result<Vec<UnlinkedMention>, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("Unlinked mentions", move || {
        Ok(index.read(&root, |cache| {
            cache.find_unlinked_mentions(&target_path, MAX_MENTIONS)
        }))
    })
    .await
}

#[tauri::command]
pub async fn link_unlinked_mention(
    vault_path: String,
    source_path: String,
    line: usize,
    matched_text: String,
    target_name: String,
    session: State<'_, VaultSession>,
) -> Result<(), String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Link mention", move || {
        let source = normalize_rel_path(&source_path);
        session.self_writes.record(&source);
        let updated =
            link_unlinked_mention_in_file(&root, &source, line, &matched_text, &target_name)?;
        session.index.store_note(&root, &source, &updated);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn find_related_notes(
    vault_path: String,
    target_path: String,
    limit: Option<usize>,
    session: State<'_, VaultSession>,
) -> Result<Vec<RelatedNote>, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("Related notes", move || {
        Ok(index.read(&root, |cache| {
            cache.find_related_notes(&target_path, limit.unwrap_or(DEFAULT_RELATED_NOTES))
        }))
    })
    .await
}

#[tauri::command]
pub async fn find_orphan_attachments_cmd(
    vault_path: String,
    session: State<'_, VaultSession>,
) -> Result<Vec<OrphanAttachment>, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("Orphan attachments", move || {
        Ok(index.read(&root, |cache| cache.find_orphan_attachments()))
    })
    .await
}
