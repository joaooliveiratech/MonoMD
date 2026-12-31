use crate::index::NoteUpdate;
use crate::state::VaultSession;
use crate::util::is_image_extension;
use crate::vault::{read_note, safe_resolve};
use notify::event::ModifyKind;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime};

const DEBOUNCE: Duration = Duration::from_millis(250);

#[derive(Default)]
struct PendingChanges {
    paths: Mutex<HashSet<String>>,
    flush_scheduled: AtomicBool,
}

impl PendingChanges {
    fn add(&self, changed: Vec<String>) -> bool {
        if changed.is_empty() {
            return false;
        }
        let Ok(mut paths) = self.paths.lock() else {
            return false;
        };
        paths.extend(changed);
        !self.flush_scheduled.swap(true, Ordering::SeqCst)
    }

    fn drain(&self) -> Vec<String> {
        let mut guard = self.paths.lock();
        self.flush_scheduled.store(false, Ordering::SeqCst);
        guard
            .as_mut()
            .map_or_else(|_| Vec::new(), |paths| paths.drain().collect())
    }
}

enum ExternalChange {
    Ignored,
    Notify,
    Update(NoteUpdate),
    Rebuild,
}

fn visible_relative_path(path: &Path, roots: &[PathBuf]) -> Option<String> {
    let rel = roots.iter().find_map(|root| path.strip_prefix(root).ok())?;
    let is_hidden = rel
        .components()
        .any(|c| c.as_os_str().to_string_lossy().starts_with('.'));
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    (!is_hidden && !rel_str.is_empty()).then_some(rel_str)
}

fn is_stale_case_variant(full: &Path) -> bool {
    let Ok(canonical) = std::fs::canonicalize(full) else {
        return false;
    };
    match (full.file_name(), canonical.file_name()) {
        (Some(requested), Some(actual)) => {
            requested != actual
                && requested.to_string_lossy().to_lowercase()
                    == actual.to_string_lossy().to_lowercase()
        }
        _ => false,
    }
}

fn classify_change(root: &Path, rel_path: &str, session: &VaultSession) -> ExternalChange {
    let Ok(full) = safe_resolve(root, rel_path) else {
        return ExternalChange::Ignored;
    };
    let is_self_write = session.self_writes.is_recent(rel_path);
    let extension = full
        .extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();

    if !full.exists() || is_stale_case_variant(&full) {
        return if is_self_write && !session.index.contains_note(root, rel_path) {
            ExternalChange::Ignored
        } else {
            ExternalChange::Update(NoteUpdate::Remove(rel_path.to_string()))
        };
    }
    if full.is_dir() {
        return if is_self_write {
            ExternalChange::Ignored
        } else {
            ExternalChange::Rebuild
        };
    }
    if extension == "md" {
        return match read_note(root, rel_path) {
            Ok(content) if is_self_write && session.index.is_current(root, rel_path, &content) => {
                ExternalChange::Ignored
            }
            Ok(content) => ExternalChange::Update(NoteUpdate::changed(rel_path, content)),
            Err(_) => ExternalChange::Notify,
        };
    }
    if is_self_write {
        ExternalChange::Ignored
    } else if is_image_extension(&extension) {
        ExternalChange::Update(NoteUpdate::AddAsset(rel_path.to_string()))
    } else {
        ExternalChange::Notify
    }
}

fn flush_changes<R: Runtime>(
    app: &AppHandle<R>,
    root: &Path,
    session: &VaultSession,
    paths: Vec<String>,
) {
    let mut updates = Vec::new();
    let mut external_paths = Vec::new();
    let mut needs_rebuild = false;
    for path in paths {
        match classify_change(root, &path, session) {
            ExternalChange::Ignored => continue,
            ExternalChange::Notify => {}
            ExternalChange::Update(update) => updates.push(update),
            ExternalChange::Rebuild => needs_rebuild = true,
        }
        external_paths.push(path);
    }
    if external_paths.is_empty() {
        return;
    }
    if needs_rebuild {
        session.index.invalidate();
    } else {
        session.index.apply(root, updates);
    }
    let _ = app.emit("vault:external-change", external_paths);
}

pub fn start_vault_watcher<R: Runtime>(
    app: &AppHandle<R>,
    vault_root: PathBuf,
    session: &VaultSession,
) -> Option<RecommendedWatcher> {
    let canonical_root = std::fs::canonicalize(&vault_root).unwrap_or_else(|_| vault_root.clone());
    let roots = [vault_root.clone(), canonical_root];
    let pending = Arc::new(PendingChanges::default());
    let app = app.clone();
    let session = session.without_watcher();

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else {
            return;
        };
        let is_content_change = match event.kind {
            EventKind::Modify(ModifyKind::Name(_))
            | EventKind::Create(_)
            | EventKind::Remove(_) => false,
            EventKind::Modify(_) => true,
            _ => return,
        };
        let changed = event
            .paths
            .iter()
            .filter(|path| !(is_content_change && path.is_dir()))
            .filter_map(|path| visible_relative_path(path, &roots))
            .collect();
        if !pending.add(changed) {
            return;
        }

        let app = app.clone();
        let root = roots[0].clone();
        let pending = pending.clone();
        let session = session.clone();
        tauri::async_runtime::spawn_blocking(move || {
            std::thread::sleep(DEBOUNCE);
            let paths = pending.drain();
            if session.active.is(&root) {
                flush_changes(&app, &root, &session, paths);
            }
        });
    })
    .ok()?;

    watcher.watch(&vault_root, RecursiveMode::Recursive).ok()?;
    Some(watcher)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn vault(name: &str, notes: &[(&str, &str)]) -> (PathBuf, VaultSession) {
        let dir = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        for (path, content) in notes {
            fs::write(dir.join(path), content).unwrap();
        }
        let session = VaultSession::default();
        session.index.read(&dir, |_| ());
        (dir, session)
    }

    #[test]
    fn external_edit_right_after_our_own_write_is_not_lost() {
        let (dir, session) = vault("monomd_test_watch_external", &[("Note.md", "ours")]);
        session.self_writes.record("Note.md");
        assert!(matches!(
            classify_change(&dir, "Note.md", &session),
            ExternalChange::Ignored
        ));

        fs::write(dir.join("Note.md"), "theirs").unwrap();
        assert!(matches!(
            classify_change(&dir, "Note.md", &session),
            ExternalChange::Update(_)
        ));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unindexed_files_do_not_rebuild_the_index() {
        let (dir, session) = vault("monomd_test_watch_other", &[("doc.pdf", "x")]);
        assert!(matches!(
            classify_change(&dir, "doc.pdf", &session),
            ExternalChange::Notify
        ));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn case_only_rename_does_not_duplicate_the_note() {
        let (dir, session) = vault("monomd_test_watch_case", &[("Note.md", "text")]);
        fs::rename(dir.join("Note.md"), dir.join("note.md")).unwrap();
        assert!(matches!(
            classify_change(&dir, "Note.md", &session),
            ExternalChange::Update(NoteUpdate::Remove(_))
        ));
        assert!(matches!(
            classify_change(&dir, "note.md", &session),
            ExternalChange::Update(NoteUpdate::Changed { .. })
        ));
        let _ = fs::remove_dir_all(&dir);
    }
}
