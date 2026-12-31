use crate::index::{is_note_path, NoteUpdate, VaultCache};
use crate::platform::quick_capture::GlobalHotkeyManager;
use crate::platform::watcher::start_vault_watcher;
use crate::vault::normalize_rel_path;
use notify::RecommendedWatcher;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Runtime};

const SELF_WRITE_WINDOW: Duration = Duration::from_millis(1500);

pub fn paths_equivalent(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

#[derive(Clone, Default)]
pub struct ActiveVault(Arc<Mutex<Option<PathBuf>>>);

impl ActiveVault {
    pub fn get(&self) -> Option<PathBuf> {
        self.0.lock().ok().and_then(|guard| guard.clone())
    }

    fn set(&self, path: Option<PathBuf>) -> bool {
        let changed = match (self.get(), &path) {
            (Some(current), Some(next)) => !paths_equivalent(&current, next),
            (None, None) => false,
            _ => true,
        };
        if let Ok(mut guard) = self.0.lock() {
            *guard = path;
        }
        changed
    }

    pub fn is(&self, path: &Path) -> bool {
        self.get()
            .is_some_and(|active| paths_equivalent(&active, path))
    }

    pub fn validate(&self, requested: &str) -> Result<PathBuf, String> {
        let active = self
            .get()
            .ok_or_else(|| "No active vault is currently open".to_string())?;
        if !paths_equivalent(&active, Path::new(requested)) {
            return Err("Requested path does not match the active vault".to_string());
        }
        Ok(active)
    }
}

#[derive(Clone, Default)]
pub struct VaultIndexState {
    cache: Arc<RwLock<Option<VaultCache>>>,
    epoch: Arc<AtomicU64>,
    build_lock: Arc<Mutex<()>>,
}

impl VaultIndexState {
    pub fn invalidate(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = self.cache.write() {
            *guard = None;
        }
    }

    fn read_if_ready<T>(&self, root: &Path, read: impl FnOnce(&VaultCache) -> T) -> Option<T> {
        let guard = self.cache.read().ok()?;
        let cache = guard
            .as_ref()
            .filter(|cache| paths_equivalent(&cache.vault_root, root))?;
        Some(read(cache))
    }

    pub fn read<T>(&self, root: &Path, read: impl Fn(&VaultCache) -> T) -> T {
        if let Some(result) = self.read_if_ready(root, &read) {
            return result;
        }
        let _build_guard = self.build_lock.lock();
        if let Some(result) = self.read_if_ready(root, &read) {
            return result;
        }

        let build_epoch = self.epoch.load(Ordering::SeqCst);
        let built = VaultCache::build(root);
        let result = read(&built);
        if let Ok(mut guard) = self.cache.write() {
            if self.epoch.load(Ordering::SeqCst) == build_epoch {
                *guard = Some(built);
            }
        }
        result
    }

    pub fn update(&self, root: &Path, change: impl FnOnce(&mut VaultCache)) {
        let Ok(mut guard) = self.cache.write() else {
            return;
        };
        match guard.as_mut() {
            Some(cache) if paths_equivalent(&cache.vault_root, root) => change(cache),
            _ => {
                self.epoch.fetch_add(1, Ordering::SeqCst);
            }
        }
    }

    pub fn apply(&self, root: &Path, updates: Vec<NoteUpdate>) {
        if updates.is_empty() {
            return;
        }
        let parsed = updates
            .into_iter()
            .map(|update| update.into_parsed(root))
            .collect();
        self.update(root, |cache| cache.apply(parsed));
    }

    pub fn store_note(&self, root: &Path, rel_path: &str, content: &str) {
        if !is_note_path(rel_path) || self.is_current(root, rel_path, content) {
            return;
        }
        self.apply(root, vec![NoteUpdate::changed(rel_path, content)]);
    }

    pub fn contains_note(&self, root: &Path, rel_path: &str) -> bool {
        self.read_if_ready(root, |cache| cache.contains_note(rel_path))
            .unwrap_or(false)
    }

    pub fn is_current(&self, root: &Path, rel_path: &str, content: &str) -> bool {
        self.read_if_ready(root, |cache| cache.has_note_with_content(rel_path, content))
            .unwrap_or(false)
    }
}

#[derive(Clone, Default)]
pub struct RecentSelfWrites(Arc<Mutex<HashMap<String, Instant>>>);

impl RecentSelfWrites {
    pub fn record(&self, rel_path: &str) {
        let clean = normalize_rel_path(rel_path);
        if clean.is_empty() {
            return;
        }
        if let Ok(mut writes) = self.0.lock() {
            if writes.len() > 64 {
                writes.retain(|_, at| at.elapsed() < SELF_WRITE_WINDOW);
            }
            writes.insert(clean, Instant::now());
        }
    }

    pub fn is_recent(&self, rel_path: &str) -> bool {
        self.0.lock().is_ok_and(|writes| {
            writes
                .get(rel_path)
                .is_some_and(|at| at.elapsed() < SELF_WRITE_WINDOW)
        })
    }
}

#[derive(Clone, Default)]
pub struct VaultSession {
    pub active: ActiveVault,
    pub index: VaultIndexState,
    pub self_writes: RecentSelfWrites,
    watcher: Arc<Mutex<Option<RecommendedWatcher>>>,
}

impl VaultSession {
    pub fn without_watcher(&self) -> Self {
        Self {
            watcher: Arc::default(),
            ..self.clone()
        }
    }

    pub fn activate<R: Runtime>(&self, app: &AppHandle<R>, path: PathBuf) {
        let changed = self.active.set(Some(path.clone()));
        if changed {
            self.index.invalidate();
        }
        let is_watching = self.watcher.lock().is_ok_and(|guard| guard.is_some());
        if changed || !is_watching {
            self.restart_watcher(app, path);
        }
    }

    pub fn replace_root<R: Runtime>(&self, app: &AppHandle<R>, path: PathBuf) {
        self.active.set(Some(path.clone()));
        self.index.invalidate();
        self.restart_watcher(app, path);
    }

    pub fn deactivate(&self) {
        self.stop_watcher();
        self.active.set(None);
        self.index.invalidate();
    }

    pub fn stop_watcher(&self) {
        if let Ok(mut guard) = self.watcher.lock() {
            *guard = None;
        }
    }

    pub fn restart_watcher<R: Runtime>(&self, app: &AppHandle<R>, root: PathBuf) {
        self.stop_watcher();
        let watcher = start_vault_watcher(app, root, self);
        if let Ok(mut guard) = self.watcher.lock() {
            *guard = watcher;
        }
    }
}

#[derive(Clone)]
pub struct MenuLanguage(Arc<Mutex<String>>);

impl Default for MenuLanguage {
    fn default() -> Self {
        Self(Arc::new(Mutex::new("en".to_string())))
    }
}

impl MenuLanguage {
    pub fn get(&self) -> String {
        self.0
            .lock()
            .map_or_else(|_| "en".to_string(), |guard| guard.clone())
    }

    pub fn set(&self, lang: &str) {
        if let Ok(mut guard) = self.0.lock() {
            *guard = lang.to_string();
        }
    }
}

#[derive(Default)]
pub struct GlobalHotkeyState(pub GlobalHotkeyManager);

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn write_during_index_build_prevents_caching_a_stale_snapshot() {
        let dir = std::env::temp_dir().join("monomd_test_build_race");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("Note.md"), "before").unwrap();
        let index = VaultIndexState::default();

        index.read(&dir, |_| {
            fs::write(dir.join("Note.md"), "after").unwrap();
            index.store_note(&dir, "Note.md", "after");
        });

        assert!(index.read(&dir, |cache| cache
            .has_note_with_content("Note.md", "after")));
        let _ = fs::remove_dir_all(&dir);
    }
}
