use crate::indexer::VaultCache;
use crate::quick_capture::GlobalHotkeyManager;
use notify::RecommendedWatcher;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

pub struct ActiveVault(pub Arc<Mutex<Option<PathBuf>>>);

impl ActiveVault {
    pub fn get(&self) -> Option<PathBuf> {
        self.0.lock().ok().and_then(|g| g.clone())
    }

    pub fn set(&self, path: Option<PathBuf>) -> bool {
        let Ok(mut guard) = self.0.lock() else {
            return true;
        };
        let changed = match (&*guard, &path) {
            (Some(a), Some(b)) => !paths_equivalent(a, b),
            (None, None) => false,
            _ => true,
        };
        *guard = path;
        changed
    }

    pub fn validate_path(&self, requested: &str) -> Result<PathBuf, String> {
        let req_path = PathBuf::from(requested);
        let active = self
            .get()
            .ok_or_else(|| "No active vault is currently open".to_string())?;
        if !paths_equivalent(&active, &req_path) {
            return Err("Requested path does not match the active vault".to_string());
        }
        Ok(active)
    }
}

pub fn paths_equivalent(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

pub struct VaultIndexState {
    pub cache: Arc<RwLock<Option<VaultCache>>>,
    pub epoch: Arc<AtomicU64>,
    pub build_lock: Arc<Mutex<()>>,
}

impl VaultIndexState {
    pub fn new() -> Self {
        Self {
            cache: Arc::new(RwLock::new(None)),
            epoch: Arc::new(AtomicU64::new(1)),
            build_lock: Arc::new(Mutex::new(())),
        }
    }

    pub fn invalidate(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = self.cache.write() {
            *guard = None;
        }
    }

    pub fn invalidate_raw(cache: &Arc<RwLock<Option<VaultCache>>>, epoch: &Arc<AtomicU64>) {
        epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = cache.write() {
            *guard = None;
        }
    }

    pub fn with_cache_mut_raw<F>(cache_arc: &Arc<RwLock<Option<VaultCache>>>, root: &Path, f: F)
    where
        F: FnOnce(&mut VaultCache),
    {
        if let Ok(mut guard) = cache_arc.write() {
            if let Some(cache) = guard.as_mut() {
                if paths_equivalent(&cache.vault_root, root) {
                    f(cache);
                }
            }
        }
    }

    pub async fn with_vault_cache<T, F>(&self, root: PathBuf, f: F) -> Result<T, String>
    where
        T: Send + 'static,
        F: FnOnce(&VaultCache) -> T + Send + 'static,
    {
        let cache_arc = self.cache.clone();
        let epoch_arc = self.epoch.clone();
        let lock_arc = self.build_lock.clone();

        tauri::async_runtime::spawn_blocking(move || {
            if let Ok(guard) = cache_arc.read() {
                if let Some(cache) = guard.as_ref() {
                    if paths_equivalent(&cache.vault_root, &root) {
                        return f(cache);
                    }
                }
            }

            let _build_guard = lock_arc.lock().ok();
            let build_epoch = epoch_arc.load(Ordering::SeqCst);

            if let Ok(guard) = cache_arc.read() {
                if let Some(cache) = guard.as_ref() {
                    if paths_equivalent(&cache.vault_root, &root) {
                        return f(cache);
                    }
                }
            }

            let built = VaultCache::build(&root);
            let result = f(&built);

            if epoch_arc.load(Ordering::SeqCst) == build_epoch {
                if let Ok(mut guard) = cache_arc.write() {
                    *guard = Some(built);
                }
            }
            result
        })
        .await
        .map_err(|e| format!("Vault cache task failed: {}", e))
    }
}

pub struct VaultWatcherState(pub Mutex<Option<RecommendedWatcher>>);

pub struct RecentSelfWrites(pub Arc<Mutex<HashMap<String, Instant>>>);

impl RecentSelfWrites {
    pub fn record_raw(map_arc: &Arc<Mutex<HashMap<String, Instant>>>, rel_path: &str) {
        let clean = crate::vault::normalize_rel_path(rel_path);
        if clean.is_empty() {
            return;
        }
        if let Ok(mut map) = map_arc.lock() {
            let now = Instant::now();
            if map.len() > 64 {
                map.retain(|_, ts| now.duration_since(*ts) < Duration::from_secs(2));
            }
            map.insert(clean, now);
        }
    }

    pub fn is_recent_raw(map_arc: &Arc<Mutex<HashMap<String, Instant>>>, rel_path: &str) -> bool {
        let Ok(mut map) = map_arc.lock() else {
            return false;
        };
        let now = Instant::now();
        if let Some(ts) = map.get(rel_path) {
            if now.duration_since(*ts) < Duration::from_millis(850) {
                return true;
            }
            map.remove(rel_path);
        }
        false
    }
}

pub struct MenuLanguage(pub Arc<Mutex<String>>);

impl MenuLanguage {
    pub fn get(&self) -> String {
        self.0
            .lock()
            .ok()
            .map(|g| g.clone())
            .unwrap_or_else(|| "en".to_string())
    }
}

pub struct GlobalHotkeyState(pub Arc<GlobalHotkeyManager>);
