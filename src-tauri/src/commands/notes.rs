use super::run_blocking;
use crate::index::{NoteUpdate, VaultNoteContentItem};
use crate::state::VaultSession;
use crate::vault::{
    create_folder, create_note, delete_entry, find_conflicting_content, get_note_mtime_ms,
    normalize_rel_path, read_note, rename_entry, safe_resolve, write_note, WritingDayActivity,
};
use serde::Serialize;
use tauri::State;

#[derive(Debug, Serialize)]
pub struct SaveOutcome {
    mtime_ms: u64,
    conflicting_content: Option<String>,
}

#[tauri::command]
pub async fn read_note_file(
    vault_path: String,
    rel_path: String,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("Read note", move || {
        let rel_path = normalize_rel_path(&rel_path);
        let content = read_note(&root, &rel_path)?;
        index.store_note(&root, &rel_path, &content);
        Ok(content)
    })
    .await
}

#[tauri::command]
pub async fn save_note_file(
    vault_path: String,
    rel_path: String,
    content: String,
    expected: Option<Vec<String>>,
    session: State<'_, VaultSession>,
) -> Result<SaveOutcome, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Save note", move || {
        let rel_path = normalize_rel_path(&rel_path);
        if let Some(expected) = expected {
            let conflict = find_conflicting_content(&root, &rel_path, &content, &expected)?;
            if conflict.is_some() {
                return Ok(SaveOutcome {
                    mtime_ms: 0,
                    conflicting_content: conflict,
                });
            }
        }
        session.self_writes.record(&rel_path);
        write_note(&root, &rel_path, &content)?;
        session.index.store_note(&root, &rel_path, &content);
        Ok(SaveOutcome {
            mtime_ms: get_note_mtime_ms(&root, &rel_path).unwrap_or(0),
            conflicting_content: None,
        })
    })
    .await
}

#[tauri::command]
pub async fn get_note_mtime(
    vault_path: String,
    rel_path: String,
    session: State<'_, VaultSession>,
) -> Result<u64, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Stat note", move || get_note_mtime_ms(&root, &rel_path)).await
}

#[tauri::command]
pub async fn create_note_file(
    vault_path: String,
    rel_path: String,
    initial_content: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Create note", move || {
        let created = create_note(&root, &rel_path, initial_content.as_deref())?;
        session.self_writes.record(&created);
        if let Ok(content) = read_note(&root, &created) {
            session.index.store_note(&root, &created, &content);
        }
        Ok(created)
    })
    .await
}

#[tauri::command]
pub async fn create_vault_folder(
    vault_path: String,
    rel_path: String,
    session: State<'_, VaultSession>,
) -> Result<(), String> {
    let root = session.active.validate(&vault_path)?;
    let self_writes = session.self_writes.clone();
    run_blocking("Create folder", move || {
        self_writes.record(&rel_path);
        create_folder(&root, &rel_path)
    })
    .await
}

#[tauri::command]
pub async fn rename_vault_entry(
    vault_path: String,
    old_rel: String,
    new_rel: String,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Rename", move || {
        let old_rel = normalize_rel_path(&old_rel);
        let old_rel = old_rel.trim_end_matches('/');
        let is_dir = safe_resolve(&root, old_rel)?.is_dir();
        let is_note = old_rel.ends_with(".md");
        session.index.read(&root, |_| ());

        session.self_writes.record(old_rel);
        let renamed = rename_entry(&root, old_rel, &new_rel)?;
        let renamed = renamed.trim_end_matches('/').to_string();
        session.self_writes.record(&renamed);

        let link_updates = if is_dir || is_note {
            session
                .index
                .read(&root, |cache| cache.plan_rename(old_rel, &renamed, is_dir))
                .rewrite_links(&root, |path| session.self_writes.record(path))
        } else {
            Vec::new()
        };
        session
            .index
            .update(&root, |cache| cache.rename_tree(old_rel, &renamed));
        session.index.apply(&root, link_updates);
        Ok(renamed)
    })
    .await
}

#[tauri::command]
pub async fn delete_vault_entry(
    vault_path: String,
    rel_path: String,
    session: State<'_, VaultSession>,
) -> Result<(), String> {
    let root = session.active.validate(&vault_path)?;
    let session = session.inner().clone();
    run_blocking("Delete", move || {
        let rel_path = normalize_rel_path(&rel_path);
        session.self_writes.record(&rel_path);
        delete_entry(&root, &rel_path)?;
        session
            .index
            .apply(&root, vec![NoteUpdate::Remove(rel_path)]);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn get_writing_activity_cmd(
    vault_path: String,
    days: Option<u32>,
    session: State<'_, VaultSession>,
) -> Result<Vec<WritingDayActivity>, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("Writing activity", move || {
        Ok(index.read(&root, |cache| {
            cache.get_writing_activity(days.unwrap_or(90))
        }))
    })
    .await
}

#[tauri::command]
pub async fn list_vault_markdown_contents_cmd(
    vault_path: String,
    session: State<'_, VaultSession>,
) -> Result<Vec<VaultNoteContentItem>, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("List notes", move || {
        Ok(index.read(&root, |cache| cache.list_markdown_contents()))
    })
    .await
}
