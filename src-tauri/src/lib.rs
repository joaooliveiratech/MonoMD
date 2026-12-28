mod cloud;
mod git_sync;
mod indexer;
mod menu;
mod protocol;
mod quick_capture;
mod related;
mod search_query;
mod state;
mod util;
mod vault;
mod watcher;

use cloud::{
    create_cloud_vault, delete_vault_folder, detect_cloud_providers, get_active_cloud_status,
    migrate_vault_to_cloud, open_external_url, rename_vault_folder, reveal_in_file_manager,
    ActiveCloudStatus, CloudProviderInfo,
};
use git_sync::{
    detect_git_auth, get_git_status, git_commit_and_push, git_configure_remote,
    git_create_and_connect_repo, git_init_repo, git_note_content_at, git_note_diff,
    git_note_history, git_pull, git_set_author, git_start_browser_auth, git_switch_account,
    git_test_connection, GitProviderAuth, GitStatus, GitSyncResult, NoteVersionEntry,
};
use indexer::{
    link_unlinked_mention_in_file, parse_headings, toggle_task_in_file,
    update_wikilinks_for_rename, HeadingItem, OrphanAttachment, ReplaceResult, SearchMatch,
    SearchOptions, TaskItem, UnlinkedMention, VaultIndex, VaultNoteContentItem,
};
use menu::{build_app_menu, tr};
use protocol::serve_vault_asset;
use related::RelatedNote;
use state::{
    paths_equivalent, ActiveVault, GlobalHotkeyState, MenuLanguage, RecentSelfWrites,
    VaultIndexState, VaultWatcherState,
};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WebviewUrl, WebviewWindowBuilder};
use vault::{
    append_quick_capture, copy_attachment_from_path, create_folder, create_note,
    default_vault_path, delete_entry, ensure_starter_vault, get_note_mtime_ms, list_file_tree,
    read_note, read_vault_data_file, rename_entry, safe_resolve, save_attachment_bytes, write_note,
    write_vault_data_file, FileNode, SavedAttachment, WritingDayActivity,
};
use watcher::start_vault_watcher;

async fn activate_vault(
    app: AppHandle,
    path: PathBuf,
    lang: Option<String>,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    watcher_state: State<'_, VaultWatcherState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let path_for_init = path.clone();
    tauri::async_runtime::spawn_blocking(move || ensure_starter_vault(&path_for_init, lang.as_deref()))
        .await
        .map_err(|e| format!("Vault init task failed: {}", e))??;

    let changed = active_vault.set(Some(path.clone()));
    let watcher_missing = watcher_state
        .0
        .lock()
        .map(|g| g.is_none())
        .unwrap_or(true);
    if changed {
        cache_state.invalidate();
    }
    if changed || watcher_missing {
        start_vault_watcher(
            &app,
            path.clone(),
            &watcher_state,
            &active_vault.0,
            &cache_state.cache,
            &cache_state.epoch,
            &self_writes.0,
        );
    }
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn set_menu_language(
    app: AppHandle,
    lang: String,
    state: State<'_, MenuLanguage>,
) -> Result<(), String> {
    let lang = if lang.starts_with("pt") { "pt" } else { "en" }.to_string();
    if let Ok(mut guard) = state.0.lock() {
        *guard = lang.clone();
    }
    let menu = build_app_menu(&app, &lang).map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn get_default_vault(
    app: AppHandle,
    lang: Option<String>,
    state: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    watcher_state: State<'_, VaultWatcherState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let path = default_vault_path();
    activate_vault(app, path, lang, state, cache_state, watcher_state, self_writes).await
}

#[tauri::command]
async fn open_vault(
    app: AppHandle,
    vault_path: String,
    lang: Option<String>,
    state: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    watcher_state: State<'_, VaultWatcherState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let path = PathBuf::from(&vault_path);
    activate_vault(app, path, lang, state, cache_state, watcher_state, self_writes).await
}

#[tauri::command]
async fn get_file_tree(
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
) -> Result<Vec<FileNode>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || list_file_tree(&root))
        .await
        .map_err(|e| format!("File tree task failed: {}", e))?
}

#[tauri::command]
async fn get_vault_index(
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Arc<VaultIndex>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    cache_state
        .with_vault_cache(root, |cache| Arc::clone(&cache.index))
        .await
}

#[tauri::command]
async fn read_note_file(
    vault_path: String,
    rel_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<String, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clean_rel = vault::normalize_rel_path(&rel_path);
        let content = read_note(&root, &clean_rel)?;
        if clean_rel.to_ascii_lowercase().ends_with(".md") {
            let needs_upsert = if let Ok(guard) = cache_arc.read() {
                match guard.as_ref() {
                    Some(cache) if paths_equivalent(&cache.vault_root, &root) => cache
                        .notes_by_path
                        .get(&clean_rel)
                        .map(|e| e.content != content)
                        .unwrap_or(true),
                    _ => false,
                }
            } else {
                false
            };
            if needs_upsert {
                VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
                    cache.upsert_note(&clean_rel, &content);
                });
            }
        }
        Ok(content)
    })
    .await
    .map_err(|e| format!("Read note task failed: {}", e))?
}

#[tauri::command]
async fn save_note_file(
    vault_path: String,
    rel_path: String,
    content: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<u64, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clean_rel = vault::normalize_rel_path(&rel_path);
        RecentSelfWrites::record_raw(&sw_arc, &clean_rel);
        write_note(&root, &clean_rel, &content)?;
        let mtime = get_note_mtime_ms(&root, &clean_rel).unwrap_or(0);
        if clean_rel.to_ascii_lowercase().ends_with(".md") {
            let needs_upsert = if let Ok(guard) = cache_arc.read() {
                match guard.as_ref() {
                    Some(cache) if paths_equivalent(&cache.vault_root, &root) => cache
                        .notes_by_path
                        .get(&clean_rel)
                        .map(|e| e.content != content)
                        .unwrap_or(true),
                    _ => false,
                }
            } else {
                false
            };
            if needs_upsert {
                VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
                    cache.upsert_note(&clean_rel, &content);
                });
            }
        }
        Ok(mtime)
    })
    .await
    .map_err(|e| format!("Save note task failed: {}", e))?
}

#[tauri::command]
async fn get_note_mtime(
    vault_path: String,
    rel_path: String,
    active_vault: State<'_, ActiveVault>,
) -> Result<u64, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || get_note_mtime_ms(&root, &rel_path))
        .await
        .map_err(|e| format!("Stat note task failed: {}", e))?
}

#[tauri::command]
async fn create_note_file(
    vault_path: String,
    rel_path: String,
    initial_content: Option<String>,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clean_input = vault::normalize_rel_path(&rel_path);
        let predicted = if clean_input.ends_with(".md") || clean_input.ends_with(".canvas") {
            clean_input
        } else {
            format!("{}.md", clean_input)
        };
        RecentSelfWrites::record_raw(&sw_arc, &predicted);
        let created_rel = create_note(&root, &rel_path, initial_content.as_deref())?;
        RecentSelfWrites::record_raw(&sw_arc, &created_rel);
        if created_rel.to_ascii_lowercase().ends_with(".md") {
            if let Ok(content) = read_note(&root, &created_rel) {
                VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
                    cache.upsert_note(&created_rel, &content);
                });
            }
        }
        Ok(created_rel)
    })
    .await
    .map_err(|e| format!("Create note task failed: {}", e))?
}

#[tauri::command]
async fn create_vault_folder(
    vault_path: String,
    rel_path: String,
    active_vault: State<'_, ActiveVault>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<(), String> {
    let root = active_vault.validate_path(&vault_path)?;
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        RecentSelfWrites::record_raw(&sw_arc, &rel_path);
        create_folder(&root, &rel_path)
    })
    .await
    .map_err(|e| format!("Create folder task failed: {}", e))?
}

#[tauri::command]
async fn rename_vault_entry(
    vault_path: String,
    old_rel: String,
    new_rel: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let epoch_arc = cache_state.epoch.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clean_old = vault::normalize_rel_path(&old_rel);
        RecentSelfWrites::record_raw(&sw_arc, &clean_old);
        let updated = rename_entry(&root, &clean_old, &new_rel)?;
        RecentSelfWrites::record_raw(&sw_arc, &updated);
        let both_md = clean_old.ends_with(".md") && updated.ends_with(".md");
        let is_dir = root.join(&updated).is_dir();
        if both_md || is_dir {
            let _ = update_wikilinks_for_rename(&root, &clean_old, &updated);
        }
        VaultIndexState::invalidate_raw(&cache_arc, &epoch_arc);
        Ok(updated)
    })
    .await
    .map_err(|e| format!("Rename task failed: {}", e))?
}

#[tauri::command]
async fn delete_vault_entry(
    vault_path: String,
    rel_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<(), String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clean_rel = vault::normalize_rel_path(&rel_path);
        RecentSelfWrites::record_raw(&sw_arc, &clean_rel);
        delete_entry(&root, &clean_rel)?;
        VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
            cache.remove_entry(&clean_rel);
        });
        Ok(())
    })
    .await
    .map_err(|e| format!("Delete task failed: {}", e))?
}

#[tauri::command]
fn get_note_headings(content: String) -> Vec<HeadingItem> {
    parse_headings(&content)
}

#[tauri::command]
async fn search_vault(
    vault_path: String,
    query: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Vec<SearchMatch>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    cache_state
        .with_vault_cache(root, move |cache| cache.search(&query, 100))
        .await
}

#[tauri::command]
async fn find_unlinked_mentions(
    vault_path: String,
    target_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Vec<UnlinkedMention>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    cache_state
        .with_vault_cache(root, move |cache| {
            cache.find_unlinked_mentions(&target_path, 40)
        })
        .await
}

#[tauri::command]
async fn find_related_notes(
    vault_path: String,
    target_path: String,
    limit: Option<usize>,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Vec<RelatedNote>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let max_items = limit.unwrap_or(8);
    cache_state
        .with_vault_cache(root, move |cache| {
            cache.find_related_notes(&target_path, max_items)
        })
        .await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn link_unlinked_mention(
    vault_path: String,
    source_path: String,
    line: usize,
    matched_text: String,
    target_name: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<(), String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clean_source = vault::normalize_rel_path(&source_path);
        RecentSelfWrites::record_raw(&sw_arc, &clean_source);
        let updated = link_unlinked_mention_in_file(
            &root,
            &clean_source,
            line,
            &matched_text,
            &target_name,
        )?;
        VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
            cache.upsert_note(&clean_source, &updated);
        });
        Ok(())
    })
    .await
    .map_err(|e| format!("Link mention task failed: {}", e))?
}

#[tauri::command]
async fn list_vault_tasks(
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Vec<TaskItem>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    cache_state
        .with_vault_cache(root, |cache| cache.list_tasks())
        .await
}

#[tauri::command]
async fn toggle_vault_task(
    vault_path: String,
    rel_path: String,
    line: usize,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clean_rel = vault::normalize_rel_path(&rel_path);
        RecentSelfWrites::record_raw(&sw_arc, &clean_rel);
        let updated = toggle_task_in_file(&root, &clean_rel, line)?;
        VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
            cache.upsert_note(&clean_rel, &updated);
        });
        Ok(updated)
    })
    .await
    .map_err(|e| format!("Toggle task failed: {}", e))?
}

#[tauri::command]
async fn search_vault_advanced(
    vault_path: String,
    options: SearchOptions,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Vec<SearchMatch>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    cache_state
        .with_vault_cache(root, move |cache| cache.search_advanced(&options))
        .await?
}

async fn apply_planned_bulk_writes(
    root: PathBuf,
    planned: Vec<(String, String)>,
    replacements: usize,
    cache_state: &VaultIndexState,
    self_writes: &RecentSelfWrites,
) -> Result<ReplaceResult, String> {
    let cache_arc = cache_state.cache.clone();
    let sw_arc = self_writes.0.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let mut files_updated = 0usize;
        let mut updated_paths = Vec::with_capacity(planned.len());
        let mut batch_updates: Vec<(String, Option<String>)> = Vec::with_capacity(planned.len());
        let mut write_err: Option<String> = None;

        for (rel_path, next_content) in planned {
            let full = match safe_resolve(&root, &rel_path) {
                Ok(p) => p,
                Err(e) => {
                    write_err = Some(e);
                    break;
                }
            };
            RecentSelfWrites::record_raw(&sw_arc, &rel_path);
            if let Err(e) = vault::write_atomic(&full, &next_content) {
                write_err = Some(format!("Failed to update {}: {}", rel_path, e));
                break;
            }
            files_updated += 1;
            updated_paths.push(rel_path.clone());
            batch_updates.push((rel_path, Some(next_content)));
        }

        if !batch_updates.is_empty() {
            VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
                cache.apply_batch(batch_updates);
            });
        }

        if let Some(err) = write_err {
            return Err(err);
        }

        Ok(ReplaceResult {
            files_updated,
            replacements,
            updated_paths,
        })
    })
    .await
    .map_err(|e| format!("Bulk update task failed: {}", e))?
}

#[tauri::command]
async fn replace_in_vault_cmd(
    vault_path: String,
    options: SearchOptions,
    replacement: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<ReplaceResult, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let (planned, replacements) = cache_state
        .with_vault_cache(root.clone(), move |cache| {
            cache.plan_replace_in_vault(&options, &replacement)
        })
        .await??;
    apply_planned_bulk_writes(root, planned, replacements, &cache_state, &self_writes).await
}

#[tauri::command]
async fn rename_tag_in_vault_cmd(
    vault_path: String,
    old_tag: String,
    new_tag: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<ReplaceResult, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let (planned, replacements) = cache_state
        .with_vault_cache(root.clone(), move |cache| {
            cache.plan_rename_tag_in_vault(&old_tag, &new_tag)
        })
        .await??;
    apply_planned_bulk_writes(root, planned, replacements, &cache_state, &self_writes).await
}

#[tauri::command]
async fn find_orphan_attachments_cmd(
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Vec<OrphanAttachment>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    cache_state
        .with_vault_cache(root, |cache| cache.find_orphan_attachments())
        .await
}

#[tauri::command]
async fn git_note_history_cmd(
    vault_path: String,
    rel_path: String,
    limit: Option<usize>,
    active_vault: State<'_, ActiveVault>,
) -> Result<Vec<NoteVersionEntry>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        git_note_history(&root, &rel_path, limit.unwrap_or(40))
    })
    .await
    .map_err(|e| format!("Git note history failed: {}", e))?
}

#[tauri::command]
async fn git_note_diff_cmd(
    vault_path: String,
    rel_path: String,
    commit_hash: String,
    active_vault: State<'_, ActiveVault>,
) -> Result<String, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || git_note_diff(&root, &rel_path, &commit_hash))
        .await
        .map_err(|e| format!("Git note diff failed: {}", e))?
}

#[tauri::command]
async fn git_note_content_at_cmd(
    vault_path: String,
    rel_path: String,
    commit_hash: String,
    active_vault: State<'_, ActiveVault>,
) -> Result<String, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        git_note_content_at(&root, &rel_path, &commit_hash)
    })
    .await
    .map_err(|e| format!("Git note content failed: {}", e))?
}

#[tauri::command]
async fn list_cloud_providers(
    active_vault_path: Option<String>,
) -> Result<Vec<CloudProviderInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        detect_cloud_providers(active_vault_path.as_deref())
    })
    .await
    .map_err(|e| format!("Cloud detection task failed: {}", e))
}

#[tauri::command]
async fn get_cloud_status(vault_path: String) -> Result<ActiveCloudStatus, String> {
    tauri::async_runtime::spawn_blocking(move || get_active_cloud_status(&vault_path))
        .await
        .map_err(|e| format!("Cloud status task failed: {}", e))
}

#[tauri::command]
async fn create_cloud_vault_cmd(
    provider_root: String,
    vault_name: String,
    lang: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        create_cloud_vault(&provider_root, &vault_name, lang.as_deref())
    })
    .await
    .map_err(|e| format!("Cloud vault creation failed: {}", e))?
}

#[tauri::command]
async fn migrate_vault_to_cloud_cmd(
    source_vault: String,
    provider_root: String,
    vault_name: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        migrate_vault_to_cloud(&source_vault, &provider_root, &vault_name)
    })
    .await
    .map_err(|e| format!("Cloud migration failed: {}", e))?
}

#[tauri::command]
async fn rename_vault_folder_cmd(
    app: AppHandle,
    vault_path: String,
    new_name: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    watcher_state: State<'_, VaultWatcherState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let old_root = PathBuf::from(&vault_path);
    let was_active = active_vault
        .get()
        .map(|a| paths_equivalent(&a, &old_root))
        .unwrap_or(false);

    // Release OS directory handle BEFORE renaming the folder.
    if was_active {
        if let Ok(mut guard) = watcher_state.0.lock() {
            *guard = None;
        }
    }

    let rename_res =
        tauri::async_runtime::spawn_blocking(move || rename_vault_folder(&vault_path, &new_name))
            .await
            .map_err(|e| format!("Vault rename failed: {}", e))?;

    match rename_res {
        Ok(new_path) => {
            let new_root = PathBuf::from(&new_path);
            if was_active {
                active_vault.set(Some(new_root.clone()));
                cache_state.invalidate();
                start_vault_watcher(
                    &app,
                    new_root,
                    &watcher_state,
                    &active_vault.0,
                    &cache_state.cache,
                    &cache_state.epoch,
                    &self_writes.0,
                );
            }
            Ok(new_path)
        }
        Err(e) => {
            if was_active {
                start_vault_watcher(
                    &app,
                    old_root,
                    &watcher_state,
                    &active_vault.0,
                    &cache_state.cache,
                    &cache_state.epoch,
                    &self_writes.0,
                );
            }
            Err(e)
        }
    }
}

#[tauri::command]
async fn delete_vault_folder_cmd(
    app: AppHandle,
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    watcher_state: State<'_, VaultWatcherState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<(), String> {
    let old_root = PathBuf::from(&vault_path);
    let was_active = active_vault
        .get()
        .map(|a| paths_equivalent(&a, &old_root))
        .unwrap_or(false);

    if was_active {
        if let Ok(mut guard) = watcher_state.0.lock() {
            *guard = None;
        }
    }

    let delete_res = tauri::async_runtime::spawn_blocking(move || delete_vault_folder(&vault_path))
        .await
        .map_err(|e| format!("Vault deletion failed: {}", e))?;

    match delete_res {
        Ok(()) => {
            if was_active {
                active_vault.set(None);
                cache_state.invalidate();
            }
            Ok(())
        }
        Err(e) => {
            if was_active {
                start_vault_watcher(
                    &app,
                    old_root,
                    &watcher_state,
                    &active_vault.0,
                    &cache_state.cache,
                    &cache_state.epoch,
                    &self_writes.0,
                );
            }
            Err(e)
        }
    }
}

#[tauri::command]
async fn reveal_in_file_manager_cmd(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || reveal_in_file_manager(&path))
        .await
        .map_err(|e| format!("Reveal in file manager failed: {}", e))?
}

#[tauri::command]
async fn open_external_url_cmd(url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_external_url(&url))
        .await
        .map_err(|e| format!("Failed to open URL: {}", e))?
}

#[tauri::command]
async fn detect_git_auth_cmd() -> Result<Vec<GitProviderAuth>, String> {
    tauri::async_runtime::spawn_blocking(detect_git_auth)
        .await
        .map_err(|e| format!("Git auth detection failed: {}", e))
}

#[tauri::command]
async fn git_switch_account_cmd(
    provider: String,
    username: String,
    host: Option<String>,
) -> Result<Vec<GitProviderAuth>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_switch_account(&provider, &username, host.as_deref())
    })
    .await
    .map_err(|e| format!("Git account switch failed: {}", e))?
}

#[tauri::command]
async fn git_start_browser_auth_cmd(
    provider: String,
    suggested_repo_name: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_start_browser_auth(&provider, suggested_repo_name.as_deref())
    })
    .await
    .map_err(|e| format!("Git browser auth failed: {}", e))?
}

#[tauri::command]
async fn git_create_and_connect_repo_cmd(
    vault_path: String,
    provider: String,
    repo_name: String,
    is_private: bool,
    branch: Option<String>,
    active_vault: State<'_, ActiveVault>,
) -> Result<GitStatus, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        git_create_and_connect_repo(&root, &provider, &repo_name, is_private, branch.as_deref())
    })
    .await
    .map_err(|e| format!("Git repo creation failed: {}", e))?
}

#[tauri::command]
async fn git_status_cmd(
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
) -> Result<GitStatus, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || get_git_status(&root))
        .await
        .map_err(|e| format!("Git status task failed: {}", e))
}

#[tauri::command]
async fn git_init_cmd(
    vault_path: String,
    branch: Option<String>,
    active_vault: State<'_, ActiveVault>,
) -> Result<GitStatus, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || git_init_repo(&root, branch.as_deref()))
        .await
        .map_err(|e| format!("Git init task failed: {}", e))?
}

#[tauri::command]
async fn git_configure_remote_cmd(
    vault_path: String,
    remote_url: String,
    branch: Option<String>,
    active_vault: State<'_, ActiveVault>,
) -> Result<GitStatus, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        git_configure_remote(&root, &remote_url, branch.as_deref())
    })
    .await
    .map_err(|e| format!("Git remote config failed: {}", e))?
}

#[tauri::command]
async fn git_set_author_cmd(
    vault_path: String,
    name: String,
    email: String,
    signing_key: Option<String>,
    active_vault: State<'_, ActiveVault>,
) -> Result<GitStatus, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || {
        git_set_author(&root, &name, &email, signing_key.as_deref())
    })
    .await
    .map_err(|e| format!("Git author config failed: {}", e))?
}

#[tauri::command]
async fn git_test_connection_cmd(
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
) -> Result<String, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || git_test_connection(&root))
        .await
        .map_err(|e| format!("Git test task failed: {}", e))?
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn git_commit_push_cmd(
    vault_path: String,
    message: String,
    push: bool,
    pull_before_push: bool,
    branch: Option<String>,
    author_name: Option<String>,
    author_email: Option<String>,
    signing_key: Option<String>,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<GitSyncResult, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let epoch_arc = cache_state.epoch.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let res = git_commit_and_push(
            &root,
            &message,
            push,
            pull_before_push,
            branch.as_deref(),
            author_name.as_deref(),
            author_email.as_deref(),
            signing_key.as_deref(),
        );
        if pull_before_push || res.as_ref().map(|r| r.pulled).unwrap_or(false) {
            VaultIndexState::invalidate_raw(&cache_arc, &epoch_arc);
        }
        res
    })
    .await
    .map_err(|e| format!("Git sync task failed: {}", e))?
}

#[tauri::command]
async fn git_pull_cmd(
    vault_path: String,
    branch: Option<String>,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<GitSyncResult, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let epoch_arc = cache_state.epoch.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let res = git_pull(&root, branch.as_deref());
        VaultIndexState::invalidate_raw(&cache_arc, &epoch_arc);
        res
    })
    .await
    .map_err(|e| format!("Git pull task failed: {}", e))?
}

#[tauri::command]
async fn save_attachment_bytes_cmd(
    vault_path: String,
    attachments_folder: String,
    filename: String,
    bytes: Vec<u8>,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<SavedAttachment, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let saved = save_attachment_bytes(&root, &attachments_folder, &filename, &bytes)?;
        RecentSelfWrites::record_raw(&sw_arc, &saved.rel_path);
        VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
            cache.register_asset(&saved.rel_path);
        });
        Ok(saved)
    })
    .await
    .map_err(|e| format!("Save attachment task failed: {}", e))?
}

#[tauri::command]
async fn copy_attachment_from_path_cmd(
    vault_path: String,
    attachments_folder: String,
    source_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<SavedAttachment, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let saved = copy_attachment_from_path(&root, &attachments_folder, &source_path)?;
        RecentSelfWrites::record_raw(&sw_arc, &saved.rel_path);
        VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
            cache.register_asset(&saved.rel_path);
        });
        Ok(saved)
    })
    .await
    .map_err(|e| format!("Copy attachment task failed: {}", e))?
}

fn persisted_state_path() -> PathBuf {
    dirs::data_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("com.joaooliveira.monomd")
        .join("state.json")
}

#[tauri::command]
async fn read_persisted_state() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = persisted_state_path();
        if !path.exists() {
            return Ok(None);
        }
        std::fs::read_to_string(&path)
            .map(Some)
            .map_err(|e| format!("Failed to read persisted state: {}", e))
    })
    .await
    .map_err(|e| format!("Read state task failed: {}", e))?
}

#[tauri::command]
async fn write_export_file(target_path: String, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(&target_path);
        if path.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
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
    .map_err(|e| format!("Export task failed: {}", e))?
}

fn toggle_quick_capture_window<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("quick-capture") {
        let visible = win.is_visible().unwrap_or(false);
        if visible {
            let _ = win.hide();
        } else {
            let _ = win.center();
            let _ = win.show();
            let _ = win.set_focus();
            let _ = win.emit("quick-capture:open", ());
        }
        return Ok(());
    }

    let lang = app
        .try_state::<MenuLanguage>()
        .map(|s| s.get())
        .unwrap_or_else(|| "en".to_string());
    let title = tr(&lang, "MonoMD Quick Capture", "MonoMD Captura Rápida");

    let win = WebviewWindowBuilder::new(
        app,
        "quick-capture",
        WebviewUrl::App("index.html?mode=quick-capture".into()),
    )
    .title(title)
    .inner_size(560.0, 290.0)
    .min_inner_size(440.0, 220.0)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .center()
    .build()
    .map_err(|e| format!("Failed to create Quick Capture window: {}", e))?;

    let win_clone = win.clone();
    win.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_clone.hide();
        }
    });

    let _ = win.show();
    let _ = win.set_focus();
    let _ = win.emit("quick-capture:open", ());
    Ok(())
}

#[tauri::command]
fn get_active_vault_path_cmd(active_vault: State<'_, ActiveVault>) -> Result<Option<String>, String> {
    Ok(active_vault
        .get()
        .map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
fn toggle_quick_capture_window_cmd(app: AppHandle) -> Result<(), String> {
    toggle_quick_capture_window(&app)
}

#[tauri::command]
fn set_quick_capture_hotkey_cmd(
    app: AppHandle,
    enabled: bool,
    shortcut: String,
    hotkey_state: State<'_, GlobalHotkeyState>,
) -> Result<(), String> {
    let app_handle = app.clone();
    hotkey_state.0.set_hotkey(
        enabled,
        &shortcut,
        Arc::new(move || {
            let h = app_handle.clone();
            let _ = app_handle.run_on_main_thread(move || {
                let _ = toggle_quick_capture_window(&h);
            });
        }),
    )
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn append_quick_capture_cmd(
    app: AppHandle,
    vault_path: String,
    rel_path: String,
    entry_text: String,
    header_if_new: Option<String>,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let cache_arc = cache_state.cache.clone();
    let self_writes_arc = self_writes.0.clone();
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let clean_input = vault::normalize_rel_path(&rel_path);
        let predicted = if clean_input.ends_with(".md") {
            clean_input
        } else {
            format!("{}.md", clean_input)
        };
        RecentSelfWrites::record_raw(&self_writes_arc, &predicted);
        let written_rel = append_quick_capture(
            &root,
            &rel_path,
            &entry_text,
            header_if_new.as_deref(),
        )?;
        RecentSelfWrites::record_raw(&self_writes_arc, &written_rel);
        if let Ok(content) = read_note(&root, &written_rel) {
            VaultIndexState::with_cache_mut_raw(&cache_arc, &root, |cache| {
                cache.upsert_note(&written_rel, &content);
            });
        }
        let _ = app_clone.emit("vault:external-change", vec![written_rel.clone()]);
        Ok(written_rel)
    })
    .await
    .map_err(|e| format!("Quick capture task failed: {}", e))?
}

#[tauri::command]
async fn get_writing_activity_cmd(
    vault_path: String,
    days: Option<u32>,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Vec<WritingDayActivity>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    let window = days.unwrap_or(90);
    cache_state
        .with_vault_cache(root, move |cache| cache.get_writing_activity(window))
        .await
}

#[tauri::command]
async fn read_vault_data_file_cmd(
    vault_path: String,
    file_name: String,
    active_vault: State<'_, ActiveVault>,
) -> Result<Option<String>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || read_vault_data_file(&root, &file_name))
        .await
        .map_err(|e| format!("Read vault data task failed: {}", e))?
}

#[tauri::command]
async fn write_vault_data_file_cmd(
    vault_path: String,
    file_name: String,
    content: String,
    active_vault: State<'_, ActiveVault>,
) -> Result<(), String> {
    let root = active_vault.validate_path(&vault_path)?;
    tauri::async_runtime::spawn_blocking(move || write_vault_data_file(&root, &file_name, &content))
        .await
        .map_err(|e| format!("Write vault data task failed: {}", e))?
}

#[tauri::command]
async fn list_vault_markdown_contents_cmd(
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<Vec<VaultNoteContentItem>, String> {
    let root = active_vault.validate_path(&vault_path)?;
    cache_state
        .with_vault_cache(root, |cache| cache.list_markdown_contents())
        .await
}

#[tauri::command]
async fn write_persisted_state(json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = persisted_state_path();
        vault::write_atomic(&path, &json)
            .map_err(|e| format!("Failed to write state: {}", e))
    })
    .await
    .map_err(|e| format!("Write state task failed: {}", e))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let active_vault = Arc::new(Mutex::new(None::<PathBuf>));
    let protocol_vault = active_vault.clone();

    tauri::Builder::default()
        .manage(ActiveVault(active_vault))
        .manage(VaultIndexState::new())
        .manage(VaultWatcherState(Mutex::new(None)))
        .manage(RecentSelfWrites(Arc::new(Mutex::new(HashMap::new()))))
        .manage(MenuLanguage(Arc::new(Mutex::new("en".to_string()))))
        .manage(GlobalHotkeyState(Arc::new(
            quick_capture::GlobalHotkeyManager::new(),
        )))
        .register_asynchronous_uri_scheme_protocol("vault-asset", move |_ctx, request, responder| {
            let method = request.method().as_str().to_string();
            let raw_path = request.uri().path().trim_start_matches('/').to_string();
            let if_none_match = request
                .headers()
                .get("if-none-match")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            let protocol_vault = protocol_vault.clone();

            tauri::async_runtime::spawn_blocking(move || {
                let resp = serve_vault_asset(
                    &protocol_vault,
                    &method,
                    &raw_path,
                    if_none_match.as_deref(),
                );
                responder.respond(resp);
            });
        })
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle();
            app.set_menu(build_app_menu(handle, "en")?)?;
            app.on_menu_event(|app_handle, event| {
                let id = event.id().as_ref().to_string();
                if id == "quick-capture" {
                    let _ = toggle_quick_capture_window(app_handle);
                    return;
                }
                let _ = app_handle.emit("menu-action", id);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_default_vault,
            open_vault,
            get_file_tree,
            get_vault_index,
            read_note_file,
            save_note_file,
            get_note_mtime,
            create_note_file,
            create_vault_folder,
            rename_vault_entry,
            delete_vault_entry,
            get_note_headings,
            search_vault,
            find_unlinked_mentions,
            find_related_notes,
            link_unlinked_mention,
            list_vault_tasks,
            toggle_vault_task,
            search_vault_advanced,
            replace_in_vault_cmd,
            rename_tag_in_vault_cmd,
            find_orphan_attachments_cmd,
            git_note_history_cmd,
            git_note_diff_cmd,
            git_note_content_at_cmd,
            save_attachment_bytes_cmd,
            copy_attachment_from_path_cmd,
            read_persisted_state,
            write_persisted_state,
            write_export_file,
            set_menu_language,
            list_cloud_providers,
            get_cloud_status,
            create_cloud_vault_cmd,
            migrate_vault_to_cloud_cmd,
            rename_vault_folder_cmd,
            delete_vault_folder_cmd,
            reveal_in_file_manager_cmd,
            open_external_url_cmd,
            detect_git_auth_cmd,
            git_switch_account_cmd,
            git_start_browser_auth_cmd,
            git_create_and_connect_repo_cmd,
            git_status_cmd,
            git_init_cmd,
            git_configure_remote_cmd,
            git_set_author_cmd,
            git_test_connection_cmd,
            git_commit_push_cmd,
            git_pull_cmd,
            get_active_vault_path_cmd,
            toggle_quick_capture_window_cmd,
            set_quick_capture_hotkey_cmd,
            append_quick_capture_cmd,
            get_writing_activity_cmd,
            read_vault_data_file_cmd,
            write_vault_data_file_cmd,
            list_vault_markdown_contents_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MonoMD");
}
