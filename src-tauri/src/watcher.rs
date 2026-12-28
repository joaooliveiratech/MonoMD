use crate::indexer::VaultCache;
use crate::state::{paths_equivalent, RecentSelfWrites, VaultIndexState, VaultWatcherState};
use crate::vault::{read_note, safe_resolve};
use notify::{EventKind, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Runtime};

pub fn start_vault_watcher<R: Runtime>(
    app: &AppHandle<R>,
    vault_root: PathBuf,
    watcher_state: &VaultWatcherState,
    active_vault: &Arc<Mutex<Option<PathBuf>>>,
    cache_state: &Arc<RwLock<Option<VaultCache>>>,
    cache_epoch: &Arc<AtomicU64>,
    self_writes: &Arc<Mutex<HashMap<String, Instant>>>,
) {
    // Always tear down any previous watcher before attaching the new one.
    if let Ok(mut guard) = watcher_state.0.lock() {
        *guard = None;
    }

    let pending_paths: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let flush_scheduled = Arc::new(AtomicBool::new(false));
    let handle = app.clone();
    let root_for_cb = vault_root.clone();
    let canon_root = std::fs::canonicalize(&vault_root).unwrap_or_else(|_| vault_root.clone());
    let active_for_cb = active_vault.clone();
    let cache_for_cb = cache_state.clone();
    let epoch_for_cb = cache_epoch.clone();
    let self_writes_for_cb = self_writes.clone();

    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else {
            return;
        };
        if !matches!(
            event.kind,
            EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
        ) {
            return;
        }
        let is_modify = matches!(event.kind, EventKind::Modify(_));

        let should_schedule = if let Ok(mut set) = pending_paths.lock() {
            let mut changed_any = false;
            for p in event.paths {
                // Saving a note inside a folder emits a directory Modify event on macOS/Linux.
                // Ignoring Modify on existing directories prevents spurious full-cache invalidations.
                if is_modify && p.is_dir() {
                    continue;
                }
                let rel_opt = p
                    .strip_prefix(&root_for_cb)
                    .or_else(|_| p.strip_prefix(&canon_root))
                    .ok();
                let Some(rel) = rel_opt else {
                    continue;
                };
                if rel.components().any(|c| {
                    c.as_os_str()
                        .to_str()
                        .map(|s| s.starts_with('.'))
                        .unwrap_or(false)
                }) {
                    continue;
                }
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                if !rel_str.is_empty()
                    && !RecentSelfWrites::is_recent_raw(&self_writes_for_cb, &rel_str)
                {
                    set.insert(rel_str);
                    changed_any = true;
                }
            }
            changed_any && !flush_scheduled.swap(true, Ordering::SeqCst)
        } else {
            false
        };

        if should_schedule {
            let pending_clone = pending_paths.clone();
            let flag_clone = flush_scheduled.clone();
            let handle_clone = handle.clone();
            let active_clone = active_for_cb.clone();
            let cache_clone = cache_for_cb.clone();
            let epoch_clone = epoch_for_cb.clone();
            let root_clone = root_for_cb.clone();

            tauri::async_runtime::spawn_blocking(move || {
                std::thread::sleep(Duration::from_millis(250));
                // Clear flush_scheduled WHILE holding pending_paths lock so no event is ever lost.
                let paths: Vec<String> = match pending_clone.lock() {
                    Ok(mut set) => {
                        let drained: Vec<String> = set.drain().collect();
                        flag_clone.store(false, Ordering::SeqCst);
                        drained
                    }
                    Err(_) => {
                        flag_clone.store(false, Ordering::SeqCst);
                        Vec::new()
                    }
                };
                if paths.is_empty() {
                    return;
                }

                // Abort if the user switched to a different vault while waiting for debounce.
                let still_active = active_clone
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .map(|active| paths_equivalent(&active, &root_clone))
                    .unwrap_or(false);
                if !still_active {
                    return;
                }

                let mut should_invalidate = false;
                let mut updates: Vec<(String, Option<String>)> = Vec::new();
                for rel in &paths {
                    if rel.to_ascii_lowercase().ends_with(".md") {
                        match read_note(&root_clone, rel) {
                            Ok(content) => updates.push((rel.clone(), Some(content))),
                            Err(_) => {
                                // Only treat as deleted if the file truly no longer exists.
                                let missing = safe_resolve(&root_clone, rel)
                                    .map(|p| !p.exists())
                                    .unwrap_or(false);
                                if missing {
                                    updates.push((rel.clone(), None));
                                }
                            }
                        }
                    } else if rel.to_ascii_lowercase().ends_with(".canvas") {
                        // Canvas files are not stored in VaultCache.notes_by_path.
                    } else {
                        should_invalidate = true;
                    }
                }

                if should_invalidate {
                    VaultIndexState::invalidate_raw(&cache_clone, &epoch_clone);
                } else if !updates.is_empty() {
                    VaultIndexState::with_cache_mut_raw(&cache_clone, &root_clone, |cache| {
                        cache.apply_batch(updates);
                    });
                }

                let _ = handle_clone.emit("vault:external-change", paths);
            });
        }
    });

    if let Ok(mut w) = watcher {
        if w.watch(&vault_root, RecursiveMode::Recursive).is_ok() {
            if let Ok(mut guard) = watcher_state.0.lock() {
                *guard = Some(w);
            }
        }
    }
}
