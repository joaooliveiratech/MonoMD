mod cloud;
mod git_sync;
mod indexer;
mod quick_capture;
mod vault;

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
    is_image_extension, link_unlinked_mention_in_file, parse_headings, toggle_task_in_file,
    update_wikilinks_for_rename, HeadingItem, OrphanAttachment, ReplaceResult, SearchMatch,
    SearchOptions, TaskItem, UnlinkedMention, VaultCache, VaultIndex,
};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WebviewUrl, WebviewWindowBuilder};
use vault::{
    append_quick_capture, copy_attachment_from_path, create_folder, create_note,
    default_vault_path, delete_entry, ensure_starter_vault, get_note_mtime_ms,
    get_writing_activity, list_file_tree, read_note, read_vault_data_file, rename_entry,
    safe_resolve, save_attachment_bytes, write_note, write_vault_data_file, FileNode,
    SavedAttachment, WritingDayActivity,
};

struct ActiveVault(Arc<Mutex<Option<PathBuf>>>);
struct VaultIndexState(Arc<RwLock<Option<VaultCache>>>);
struct CacheBuildLock(Arc<Mutex<()>>);
struct VaultWatcherState(Mutex<Option<RecommendedWatcher>>);
struct RecentSelfWrites(Arc<Mutex<HashMap<String, Instant>>>);
struct MenuLanguage(Mutex<String>);
struct GlobalHotkeyState(Arc<quick_capture::GlobalHotkeyManager>);

fn record_self_write(self_writes: &Arc<Mutex<HashMap<String, Instant>>>, rel_path: &str) {
    let clean = crate::vault::normalize_rel_path(rel_path);
    if clean.is_empty() {
        return;
    }
    if let Ok(mut map) = self_writes.lock() {
        let now = Instant::now();
        if map.len() > 64 {
            map.retain(|_, ts| now.duration_since(*ts) < Duration::from_secs(2));
        }
        map.insert(clean, now);
    }
}

fn is_recent_self_write(self_writes: &Arc<Mutex<HashMap<String, Instant>>>, rel_path: &str) -> bool {
    let Ok(mut map) = self_writes.lock() else {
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

fn start_vault_watcher<R: Runtime>(
    app: &AppHandle<R>,
    vault_root: PathBuf,
    watcher_state: &State<'_, VaultWatcherState>,
    cache_state: &Arc<RwLock<Option<VaultCache>>>,
    self_writes: &Arc<Mutex<HashMap<String, Instant>>>,
) {
    let pending_paths: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let flush_scheduled = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let handle = app.clone();
    let root_for_cb = vault_root.clone();
    let canon_root = std::fs::canonicalize(&vault_root).unwrap_or_else(|_| vault_root.clone());
    let cache_for_cb = cache_state.clone();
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
        let mut changed_any = false;
        if let Ok(mut set) = pending_paths.lock() {
            for p in event.paths {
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
                if !rel_str.is_empty() && !is_recent_self_write(&self_writes_for_cb, &rel_str) {
                    set.insert(rel_str);
                    changed_any = true;
                }
            }
        }
        if changed_any
            && !flush_scheduled.swap(true, std::sync::atomic::Ordering::SeqCst)
        {
            let pending_clone = pending_paths.clone();
            let flag_clone = flush_scheduled.clone();
            let handle_clone = handle.clone();
            let cache_clone = cache_for_cb.clone();
            let root_clone = root_for_cb.clone();
            tauri::async_runtime::spawn_blocking(move || {
                std::thread::sleep(Duration::from_millis(250));
                let paths: Vec<String> = {
                    let drained = pending_clone
                        .lock()
                        .map(|mut s| s.drain().collect::<Vec<String>>())
                        .unwrap_or_default();
                    flag_clone.store(false, std::sync::atomic::Ordering::SeqCst);
                    drained
                };
                if !paths.is_empty() {
                    let mut should_invalidate = false;
                    let mut updates: Vec<(String, Option<String>)> = Vec::new();
                    for rel in &paths {
                        if rel.ends_with(".md") {
                            match read_note(&root_clone, rel) {
                                Ok(content) => updates.push((rel.clone(), Some(content))),
                                Err(_) => updates.push((rel.clone(), None)),
                            }
                        } else {
                            should_invalidate = true;
                        }
                    }
                    if should_invalidate {
                        invalidate_vault_cache(&cache_clone);
                    } else if let Ok(mut guard) = cache_clone.write() {
                        if let Some(cache) = guard.as_mut() {
                            if cache.vault_root == root_clone {
                                for (rel, maybe_content) in updates {
                                    match maybe_content {
                                        Some(content) => cache.upsert_note(&rel, &content),
                                        None => cache.remove_entry(&rel),
                                    }
                                }
                            }
                        }
                    }
                    let _ = handle_clone.emit("vault:external-change", paths);
                }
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

async fn with_vault_cache<T, F>(
    root: PathBuf,
    cache_state: &State<'_, VaultIndexState>,
    build_lock: &State<'_, CacheBuildLock>,
    f: F,
) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&VaultCache) -> T + Send + 'static,
{
    let cache_arc = cache_state.0.clone();
    let lock_arc = build_lock.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(guard) = cache_arc.read() {
            if let Some(cache) = guard.as_ref() {
                if cache.vault_root == root {
                    return f(cache);
                }
            }
        }
        let _build_guard = lock_arc.lock().ok();
        if let Ok(guard) = cache_arc.read() {
            if let Some(cache) = guard.as_ref() {
                if cache.vault_root == root {
                    return f(cache);
                }
            }
        }
        let built = VaultCache::build(&root);
        let result = f(&built);
        if let Ok(mut guard) = cache_arc.write() {
            *guard = Some(built);
        }
        result
    })
    .await
    .map_err(|e| format!("Vault cache task failed: {}", e))
}

fn invalidate_vault_cache(cache_state: &Arc<RwLock<Option<VaultCache>>>) {
    if let Ok(mut guard) = cache_state.write() {
        *guard = None;
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn image_mime_type(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn tr(lang: &str, en: &'static str, pt: &'static str) -> &'static str {
    if lang == "pt" {
        pt
    } else {
        en
    }
}

fn build_app_menu<R: Runtime>(handle: &AppHandle<R>, lang: &str) -> tauri::Result<Menu<R>> {
    let settings_item =
        MenuItemBuilder::with_id("open-settings", tr(lang, "Settings…", "Configurações…"))
            .accelerator("CmdOrCtrl+,")
            .build(handle)?;

    let app_menu = SubmenuBuilder::new(handle, "MonoMD")
        .about(None)
        .separator()
        .item(&settings_item)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let new_note =
        MenuItemBuilder::with_id("new-note", tr(lang, "New Note", "Nova Nota")).build(handle)?;
    let new_canvas =
        MenuItemBuilder::with_id("new-canvas", tr(lang, "New Canvas", "Novo Canvas"))
            .build(handle)?;
    let quick_capture_item = MenuItemBuilder::with_id(
        "quick-capture",
        tr(lang, "Quick Capture…", "Captura Rápida…"),
    )
    .build(handle)?;
    let flashcards_item = MenuItemBuilder::with_id(
        "open-flashcards",
        tr(lang, "Flashcards Review…", "Revisão de Flashcards…"),
    )
    .build(handle)?;
    let writing_stats_item = MenuItemBuilder::with_id(
        "open-writing-stats",
        tr(lang, "Writing Stats & Goals…", "Estatísticas e Metas de Escrita…"),
    )
    .build(handle)?;
    let daily_note = MenuItemBuilder::with_id(
        "open-daily-note",
        tr(lang, "Today's Daily Note", "Nota Diária de Hoje"),
    )
    .build(handle)?;
    let insert_template = MenuItemBuilder::with_id(
        "insert-template",
        tr(lang, "Insert Template…", "Inserir Template…"),
    )
    .build(handle)?;
    let new_from_template = MenuItemBuilder::with_id(
        "new-from-template",
        tr(
            lang,
            "New Note from Template…",
            "Nova Nota a partir de Template…",
        ),
    )
    .build(handle)?;
    let new_folder = MenuItemBuilder::with_id("new-folder", tr(lang, "New Folder…", "Nova Pasta…"))
        .build(handle)?;
    let rename_note = MenuItemBuilder::with_id(
        "rename-note",
        tr(lang, "Rename Current Note…", "Renomear Nota Atual…"),
    )
    .build(handle)?;
    let open_vault_item =
        MenuItemBuilder::with_id("open-vault", tr(lang, "Open Vault…", "Abrir Vault…"))
            .accelerator("CmdOrCtrl+O")
            .build(handle)?;
    let cloud_vault_item = MenuItemBuilder::with_id(
        "open-cloud-settings",
        tr(lang, "Cloud Vaults…", "Vaults na Nuvem…"),
    )
    .build(handle)?;
    let git_commit_item = MenuItemBuilder::with_id(
        "git-commit-push",
        tr(lang, "Git: Commit & Push…", "Git: Commit e Enviar…"),
    )
    .build(handle)?;
    let export_html_item = MenuItemBuilder::with_id(
        "export-html",
        tr(lang, "Export as Standalone HTML…", "Exportar como HTML Autocontido…"),
    )
    .build(handle)?;
    let export_pdf_item = MenuItemBuilder::with_id(
        "export-pdf",
        tr(lang, "Export as PDF (Print)…", "Exportar como PDF (Imprimir)…"),
    )
    .build(handle)?;
    let export_md_item = MenuItemBuilder::with_id(
        "export-markdown",
        tr(lang, "Export as Clean Markdown…", "Exportar como Markdown Limpo…"),
    )
    .build(handle)?;
    let switcher_item =
        MenuItemBuilder::with_id("open-switcher", "Quick Switcher…").build(handle)?;
    let search_item = MenuItemBuilder::with_id(
        "global-search",
        tr(lang, "Global Vault Search…", "Busca Global no Vault…"),
    )
    .build(handle)?;
    let close_tab_item =
        MenuItemBuilder::with_id("close-tab", tr(lang, "Close Tab", "Fechar Aba")).build(handle)?;
    let toggle_pin_tab_item = MenuItemBuilder::with_id(
        "toggle-pin-tab",
        tr(lang, "Pin / Unpin Tab", "Fixar / Desafixar Aba"),
    )
    .build(handle)?;
    let close_other_tabs_item = MenuItemBuilder::with_id(
        "close-other-tabs",
        tr(lang, "Close Other Tabs", "Fechar Outras Abas"),
    )
    .build(handle)?;
    let close_all_tabs_item = MenuItemBuilder::with_id(
        "close-all-tabs",
        tr(lang, "Close All Tabs", "Fechar Todas as Abas"),
    )
    .build(handle)?;

    let file_menu = SubmenuBuilder::new(handle, tr(lang, "File", "Arquivo"))
        .item(&new_note)
        .item(&new_canvas)
        .item(&quick_capture_item)
        .item(&daily_note)
        .item(&insert_template)
        .item(&new_from_template)
        .item(&new_folder)
        .item(&rename_note)
        .separator()
        .item(&flashcards_item)
        .item(&writing_stats_item)
        .separator()
        .item(&open_vault_item)
        .item(&cloud_vault_item)
        .item(&git_commit_item)
        .separator()
        .item(&export_html_item)
        .item(&export_pdf_item)
        .item(&export_md_item)
        .separator()
        .item(&switcher_item)
        .item(&search_item)
        .separator()
        .item(&toggle_pin_tab_item)
        .item(&close_tab_item)
        .item(&close_other_tabs_item)
        .item(&close_all_tabs_item)
        .build()?;

    let cmd_palette =
        MenuItemBuilder::with_id("open-commands", "Command Palette…").build(handle)?;

    let edit_menu = SubmenuBuilder::new(handle, tr(lang, "Edit", "Editar"))
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&cmd_palette)
        .build()?;

    let mode_live =
        MenuItemBuilder::with_id("mode-live", tr(lang, "Live Mode", "Modo Live")).build(handle)?;
    let mode_raw = MenuItemBuilder::with_id(
        "mode-raw",
        tr(
            lang,
            "Raw Mode (Plain Markdown)",
            "Modo Raw (Markdown Puro)",
        ),
    )
    .build(handle)?;
    let mode_preview = MenuItemBuilder::with_id(
        "mode-preview",
        tr(
            lang,
            "Preview Mode (Read-only)",
            "Modo Preview (Somente Leitura)",
        ),
    )
    .build(handle)?;
    let fold_all = MenuItemBuilder::with_id(
        "fold-all",
        tr(lang, "Collapse All Headings", "Retrair Todos os Títulos"),
    )
    .build(handle)?;
    let unfold_all = MenuItemBuilder::with_id(
        "unfold-all",
        tr(lang, "Expand All Headings", "Expandir Todos os Títulos"),
    )
    .build(handle)?;
    let toggle_left = MenuItemBuilder::with_id(
        "toggle-left",
        tr(lang, "Toggle Left Panel", "Alternar Painel Esquerdo"),
    )
    .build(handle)?;
    let toggle_right = MenuItemBuilder::with_id(
        "toggle-right",
        tr(lang, "Toggle Right Panel", "Alternar Painel Direito"),
    )
    .build(handle)?;
    let open_graph =
        MenuItemBuilder::with_id("open-graph", tr(lang, "Global Graph", "Grafo Global"))
            .build(handle)?;
    let toggle_split = MenuItemBuilder::with_id(
        "toggle-split",
        tr(
            lang,
            "Toggle Split View (Side by Side)",
            "Alternar Split View (Lado a Lado)",
        ),
    )
    .build(handle)?;
    let toggle_zen =
        MenuItemBuilder::with_id("toggle-zen", tr(lang, "Zen Mode", "Modo Zen")).build(handle)?;
    let toggle_focus_mode = MenuItemBuilder::with_id(
        "toggle-focus-mode",
        tr(lang, "Focus / Typewriter Mode", "Modo Foco / Typewriter"),
    )
    .build(handle)?;
    let open_properties_table = MenuItemBuilder::with_id(
        "open-properties-table",
        tr(lang, "Properties / Notes Table…", "Tabela de Propriedades / Notas…"),
    )
    .build(handle)?;
    let toggle_theme = MenuItemBuilder::with_id(
        "toggle-theme",
        tr(
            lang,
            "Toggle Light / Dark Theme",
            "Alternar Tema Claro / Escuro",
        ),
    )
    .build(handle)?;

    let view_menu = SubmenuBuilder::new(handle, tr(lang, "View", "Visualizar"))
        .item(&mode_live)
        .item(&mode_raw)
        .item(&mode_preview)
        .separator()
        .item(&fold_all)
        .item(&unfold_all)
        .separator()
        .item(&toggle_left)
        .item(&toggle_right)
        .item(&toggle_split)
        .item(&open_graph)
        .item(&open_properties_table)
        .item(&toggle_zen)
        .item(&toggle_focus_mode)
        .separator()
        .item(&toggle_theme)
        .build()?;

    let window_menu = SubmenuBuilder::new(handle, tr(lang, "Window", "Janela"))
        .minimize()
        .maximize()
        .fullscreen()
        .separator()
        .item(&PredefinedMenuItem::close_window(handle, None)?)
        .build()?;

    let shortcuts_help = MenuItemBuilder::with_id(
        "open-shortcuts",
        tr(lang, "Keyboard Shortcuts…", "Atalhos de Teclado…"),
    )
    .build(handle)?;
    let help_menu = SubmenuBuilder::new(handle, tr(lang, "Help", "Ajuda"))
        .item(&shortcuts_help)
        .build()?;

    let menu = MenuBuilder::new(handle)
        .items(&[
            &app_menu,
            &file_menu,
            &edit_menu,
            &view_menu,
            &window_menu,
            &help_menu,
        ])
        .build()?;

    Ok(menu)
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
fn get_default_vault(
    app: AppHandle,
    lang: Option<String>,
    state: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    watcher_state: State<'_, VaultWatcherState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let path = default_vault_path();
    ensure_starter_vault(&path, lang.as_deref())?;
    let changed = state
        .0
        .lock()
        .map(|mut g| {
            let diff = g.as_ref() != Some(&path);
            *g = Some(path.clone());
            diff
        })
        .unwrap_or(true);
    let watcher_missing = watcher_state
        .0
        .lock()
        .map(|g| g.is_none())
        .unwrap_or(true);
    if changed {
        invalidate_vault_cache(&cache_state.0);
    }
    if changed || watcher_missing {
        start_vault_watcher(&app, path.clone(), &watcher_state, &cache_state.0, &self_writes.0);
    }
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn open_vault(
    app: AppHandle,
    vault_path: String,
    lang: Option<String>,
    state: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    watcher_state: State<'_, VaultWatcherState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let path = PathBuf::from(&vault_path);
    ensure_starter_vault(&path, lang.as_deref())?;
    let changed = state
        .0
        .lock()
        .map(|mut g| {
            let diff = g.as_ref() != Some(&path);
            *g = Some(path.clone());
            diff
        })
        .unwrap_or(true);
    let watcher_missing = watcher_state
        .0
        .lock()
        .map(|g| g.is_none())
        .unwrap_or(true);
    if changed {
        invalidate_vault_cache(&cache_state.0);
    }
    if changed || watcher_missing {
        start_vault_watcher(&app, path.clone(), &watcher_state, &cache_state.0, &self_writes.0);
    }
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
async fn get_file_tree(vault_path: String) -> Result<Vec<FileNode>, String> {
    tauri::async_runtime::spawn_blocking(move || list_file_tree(&PathBuf::from(vault_path)))
        .await
        .map_err(|e| format!("File tree task failed: {}", e))?
}

#[tauri::command]
async fn get_vault_index(
    vault_path: String,
    cache_state: State<'_, VaultIndexState>,
    build_lock: State<'_, CacheBuildLock>,
) -> Result<VaultIndex, String> {
    with_vault_cache(PathBuf::from(vault_path), &cache_state, &build_lock, |cache| {
        cache.index.clone()
    })
    .await
}

#[tauri::command]
async fn read_note_file(
    vault_path: String,
    rel_path: String,
    cache_state: State<'_, VaultIndexState>,
) -> Result<String, String> {
    let cache_arc = cache_state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let clean_rel = crate::vault::normalize_rel_path(&rel_path);
        let content = read_note(&root, &clean_rel)?;
        let needs_upsert = if let Ok(guard) = cache_arc.read() {
            match guard.as_ref() {
                Some(cache) if cache.vault_root == root => cache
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
            if let Ok(mut guard) = cache_arc.write() {
                if let Some(cache) = guard.as_mut() {
                    if cache.vault_root == root {
                        cache.upsert_note(&clean_rel, &content);
                    }
                }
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
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<(), String> {
    let cache_arc = cache_state.0.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let clean_rel = crate::vault::normalize_rel_path(&rel_path);
        record_self_write(&sw_arc, &clean_rel);
        write_note(&root, &clean_rel, &content)?;
        let needs_upsert = if let Ok(guard) = cache_arc.read() {
            match guard.as_ref() {
                Some(cache) if cache.vault_root == root => cache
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
            if let Ok(mut guard) = cache_arc.write() {
                if let Some(cache) = guard.as_mut() {
                    if cache.vault_root == root {
                        cache.upsert_note(&clean_rel, &content);
                    }
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Save note task failed: {}", e))?
}

#[tauri::command]
async fn get_note_mtime(vault_path: String, rel_path: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        get_note_mtime_ms(&PathBuf::from(vault_path), &rel_path)
    })
    .await
    .map_err(|e| format!("Stat note task failed: {}", e))?
}

#[tauri::command]
async fn create_note_file(
    vault_path: String,
    rel_path: String,
    initial_content: Option<String>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let cache_arc = cache_state.0.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let created_rel = create_note(&root, &rel_path, initial_content.as_deref())?;
        record_self_write(&sw_arc, &created_rel);
        if let Ok(content) = read_note(&root, &created_rel) {
            if let Ok(mut guard) = cache_arc.write() {
                if let Some(cache) = guard.as_mut() {
                    if cache.vault_root == root {
                        cache.upsert_note(&created_rel, &content);
                    }
                }
            }
        }
        Ok(created_rel)
    })
    .await
    .map_err(|e| format!("Create note task failed: {}", e))?
}

#[tauri::command]
async fn create_vault_folder(vault_path: String, rel_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        create_folder(&PathBuf::from(vault_path), &rel_path)
    })
    .await
    .map_err(|e| format!("Create folder task failed: {}", e))?
}

#[tauri::command]
async fn rename_vault_entry(
    vault_path: String,
    old_rel: String,
    new_rel: String,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let cache_arc = cache_state.0.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let clean_old = crate::vault::normalize_rel_path(&old_rel);
        record_self_write(&sw_arc, &clean_old);
        let updated = rename_entry(&root, &clean_old, &new_rel)?;
        record_self_write(&sw_arc, &updated);
        let both_md = clean_old.ends_with(".md") && updated.ends_with(".md");
        let is_dir = root.join(&updated).is_dir();
        if both_md || is_dir {
            let _ = update_wikilinks_for_rename(&root, &clean_old, &updated);
        }
        invalidate_vault_cache(&cache_arc);
        Ok(updated)
    })
    .await
    .map_err(|e| format!("Rename task failed: {}", e))?
}

#[tauri::command]
async fn delete_vault_entry(
    vault_path: String,
    rel_path: String,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<(), String> {
    let cache_arc = cache_state.0.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let clean_rel = crate::vault::normalize_rel_path(&rel_path);
        record_self_write(&sw_arc, &clean_rel);
        delete_entry(&root, &clean_rel)?;
        if let Ok(mut guard) = cache_arc.write() {
            if let Some(cache) = guard.as_mut() {
                if cache.vault_root == root {
                    cache.remove_entry(&clean_rel);
                }
            }
        }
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
    cache_state: State<'_, VaultIndexState>,
    build_lock: State<'_, CacheBuildLock>,
) -> Result<Vec<SearchMatch>, String> {
    with_vault_cache(PathBuf::from(vault_path), &cache_state, &build_lock, move |cache| {
        cache.search(&query, 100)
    })
    .await
}

#[tauri::command]
async fn find_unlinked_mentions(
    vault_path: String,
    target_path: String,
    cache_state: State<'_, VaultIndexState>,
    build_lock: State<'_, CacheBuildLock>,
) -> Result<Vec<UnlinkedMention>, String> {
    with_vault_cache(PathBuf::from(vault_path), &cache_state, &build_lock, move |cache| {
        cache.find_unlinked_mentions(&target_path, 40)
    })
    .await
}

#[tauri::command]
async fn link_unlinked_mention(
    vault_path: String,
    source_path: String,
    line: usize,
    matched_text: String,
    target_name: String,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<(), String> {
    let cache_arc = cache_state.0.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let clean_source = crate::vault::normalize_rel_path(&source_path);
        record_self_write(&sw_arc, &clean_source);
        let updated = link_unlinked_mention_in_file(
            &root,
            &clean_source,
            line,
            &matched_text,
            &target_name,
        )?;
        if let Ok(mut guard) = cache_arc.write() {
            if let Some(cache) = guard.as_mut() {
                if cache.vault_root == root {
                    cache.upsert_note(&clean_source, &updated);
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Link mention task failed: {}", e))?
}

#[tauri::command]
async fn list_vault_tasks(
    vault_path: String,
    cache_state: State<'_, VaultIndexState>,
    build_lock: State<'_, CacheBuildLock>,
) -> Result<Vec<TaskItem>, String> {
    with_vault_cache(PathBuf::from(vault_path), &cache_state, &build_lock, |cache| {
        cache.list_tasks()
    })
    .await
}

#[tauri::command]
async fn toggle_vault_task(
    vault_path: String,
    rel_path: String,
    line: usize,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let cache_arc = cache_state.0.clone();
    let sw_arc = self_writes.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let clean_rel = crate::vault::normalize_rel_path(&rel_path);
        record_self_write(&sw_arc, &clean_rel);
        let updated = toggle_task_in_file(&root, &clean_rel, line)?;
        if let Ok(mut guard) = cache_arc.write() {
            if let Some(cache) = guard.as_mut() {
                if cache.vault_root == root {
                    cache.upsert_note(&clean_rel, &updated);
                }
            }
        }
        Ok(updated)
    })
    .await
    .map_err(|e| format!("Toggle task failed: {}", e))?
}

#[tauri::command]
async fn search_vault_advanced(
    vault_path: String,
    options: SearchOptions,
    cache_state: State<'_, VaultIndexState>,
    build_lock: State<'_, CacheBuildLock>,
) -> Result<Vec<SearchMatch>, String> {
    with_vault_cache(PathBuf::from(vault_path), &cache_state, &build_lock, move |cache| {
        cache.search_advanced(&options)
    })
    .await?
}

#[tauri::command]
async fn replace_in_vault_cmd(
    vault_path: String,
    options: SearchOptions,
    replacement: String,
    cache_state: State<'_, VaultIndexState>,
) -> Result<ReplaceResult, String> {
    let cache_arc = cache_state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let mut guard = cache_arc
            .write()
            .map_err(|_| "Cache lock poisoned".to_string())?;
        let needs_build = guard
            .as_ref()
            .map(|c| c.vault_root != root)
            .unwrap_or(true);
        if needs_build {
            *guard = Some(VaultCache::build(&root));
        }
        guard
            .as_mut()
            .ok_or_else(|| "Vault cache unavailable".to_string())?
            .replace_in_vault(&options, &replacement)
    })
    .await
    .map_err(|e| format!("Replace in vault failed: {}", e))?
}

#[tauri::command]
async fn rename_tag_in_vault_cmd(
    vault_path: String,
    old_tag: String,
    new_tag: String,
    cache_state: State<'_, VaultIndexState>,
) -> Result<ReplaceResult, String> {
    let cache_arc = cache_state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let mut guard = cache_arc
            .write()
            .map_err(|_| "Cache lock poisoned".to_string())?;
        let needs_build = guard
            .as_ref()
            .map(|c| c.vault_root != root)
            .unwrap_or(true);
        if needs_build {
            *guard = Some(VaultCache::build(&root));
        }
        guard
            .as_mut()
            .ok_or_else(|| "Vault cache unavailable".to_string())?
            .rename_tag_in_vault(&old_tag, &new_tag)
    })
    .await
    .map_err(|e| format!("Rename tag failed: {}", e))?
}

#[tauri::command]
async fn find_orphan_attachments_cmd(
    vault_path: String,
    cache_state: State<'_, VaultIndexState>,
    build_lock: State<'_, CacheBuildLock>,
) -> Result<Vec<OrphanAttachment>, String> {
    with_vault_cache(PathBuf::from(vault_path), &cache_state, &build_lock, |cache| {
        cache.find_orphan_attachments()
    })
    .await
}

#[tauri::command]
async fn git_note_history_cmd(
    vault_path: String,
    rel_path: String,
    limit: Option<usize>,
) -> Result<Vec<NoteVersionEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_note_history(&PathBuf::from(vault_path), &rel_path, limit.unwrap_or(40))
    })
    .await
    .map_err(|e| format!("Git note history failed: {}", e))?
}

#[tauri::command]
async fn git_note_diff_cmd(
    vault_path: String,
    rel_path: String,
    commit_hash: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_note_diff(&PathBuf::from(vault_path), &rel_path, &commit_hash)
    })
    .await
    .map_err(|e| format!("Git note diff failed: {}", e))?
}

#[tauri::command]
async fn git_note_content_at_cmd(
    vault_path: String,
    rel_path: String,
    commit_hash: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_note_content_at(&PathBuf::from(vault_path), &rel_path, &commit_hash)
    })
    .await
    .map_err(|e| format!("Git note restore read failed: {}", e))?
}

#[tauri::command]
async fn list_cloud_providers(
    active_vault_path: Option<String>,
) -> Result<Vec<CloudProviderInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        detect_cloud_providers(active_vault_path.as_deref())
    })
    .await
    .map_err(|e| format!("Cloud detection failed: {}", e))
}

#[tauri::command]
async fn get_cloud_status(vault_path: String) -> Result<ActiveCloudStatus, String> {
    tauri::async_runtime::spawn_blocking(move || get_active_cloud_status(&vault_path))
        .await
        .map_err(|e| format!("Cloud status check failed: {}", e))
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
    let new_path = tauri::async_runtime::spawn_blocking(move || rename_vault_folder(&vault_path, &new_name))
        .await
        .map_err(|e| format!("Vault rename failed: {}", e))??;
    let new_root = PathBuf::from(&new_path);
    let mut was_active = false;
    if let Ok(mut guard) = active_vault.0.lock() {
        if guard.as_ref() == Some(&old_root) {
            *guard = Some(new_root.clone());
            was_active = true;
        }
    }
    if let Ok(mut guard) = cache_state.0.write() {
        if guard.as_ref().map(|c| &c.vault_root) == Some(&old_root) {
            *guard = None;
        }
    }
    if was_active {
        start_vault_watcher(&app, new_root, &watcher_state, &cache_state.0, &self_writes.0);
    }
    Ok(new_path)
}

#[tauri::command]
async fn delete_vault_folder_cmd(
    vault_path: String,
    active_vault: State<'_, ActiveVault>,
    cache_state: State<'_, VaultIndexState>,
    watcher_state: State<'_, VaultWatcherState>,
) -> Result<(), String> {
    let old_root = PathBuf::from(&vault_path);
    tauri::async_runtime::spawn_blocking(move || delete_vault_folder(&vault_path))
        .await
        .map_err(|e| format!("Vault deletion failed: {}", e))??;
    let mut was_active = false;
    if let Ok(mut guard) = active_vault.0.lock() {
        if guard.as_ref() == Some(&old_root) {
            *guard = None;
            was_active = true;
        }
    }
    if let Ok(mut guard) = cache_state.0.write() {
        if guard.as_ref().map(|c| &c.vault_root) == Some(&old_root) {
            *guard = None;
        }
    }
    if was_active {
        if let Ok(mut guard) = watcher_state.0.lock() {
            *guard = None;
        }
    }
    Ok(())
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
) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_create_and_connect_repo(
            &PathBuf::from(vault_path),
            &provider,
            &repo_name,
            is_private,
            branch.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Git repo creation failed: {}", e))?
}

#[tauri::command]
async fn git_status_cmd(vault_path: String) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || get_git_status(&PathBuf::from(vault_path)))
        .await
        .map_err(|e| format!("Git status task failed: {}", e))
}

#[tauri::command]
async fn git_init_cmd(vault_path: String, branch: Option<String>) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_init_repo(&PathBuf::from(vault_path), branch.as_deref())
    })
    .await
    .map_err(|e| format!("Git init task failed: {}", e))?
}

#[tauri::command]
async fn git_configure_remote_cmd(
    vault_path: String,
    remote_url: String,
    branch: Option<String>,
) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_configure_remote(&PathBuf::from(vault_path), &remote_url, branch.as_deref())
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
) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_set_author(
            &PathBuf::from(vault_path),
            &name,
            &email,
            signing_key.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Git author config failed: {}", e))?
}

#[tauri::command]
async fn git_test_connection_cmd(vault_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git_test_connection(&PathBuf::from(vault_path)))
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
    cache_state: State<'_, VaultIndexState>,
) -> Result<GitSyncResult, String> {
    let cache_arc = cache_state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let res = git_commit_and_push(
            &PathBuf::from(vault_path),
            &message,
            push,
            pull_before_push,
            branch.as_deref(),
            author_name.as_deref(),
            author_email.as_deref(),
            signing_key.as_deref(),
        )?;
        if res.pulled {
            invalidate_vault_cache(&cache_arc);
        }
        Ok(res)
    })
    .await
    .map_err(|e| format!("Git sync task failed: {}", e))?
}

#[tauri::command]
async fn git_pull_cmd(
    vault_path: String,
    branch: Option<String>,
    cache_state: State<'_, VaultIndexState>,
) -> Result<GitSyncResult, String> {
    let cache_arc = cache_state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let res = git_pull(&PathBuf::from(vault_path), branch.as_deref())?;
        invalidate_vault_cache(&cache_arc);
        Ok(res)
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
    cache_state: State<'_, VaultIndexState>,
) -> Result<SavedAttachment, String> {
    let cache_arc = cache_state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let saved = save_attachment_bytes(&root, &attachments_folder, &filename, &bytes)?;
        if let Ok(mut guard) = cache_arc.write() {
            if let Some(cache) = guard.as_mut() {
                if cache.vault_root == root {
                    cache.register_asset(&saved.rel_path);
                }
            }
        }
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
    cache_state: State<'_, VaultIndexState>,
) -> Result<SavedAttachment, String> {
    let cache_arc = cache_state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let saved = copy_attachment_from_path(&root, &attachments_folder, &source_path)?;
        if let Ok(mut guard) = cache_arc.write() {
            if let Some(cache) = guard.as_mut() {
                if cache.vault_root == root {
                    cache.register_asset(&saved.rel_path);
                }
            }
        }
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
fn read_persisted_state() -> Result<Option<String>, String> {
    let path = persisted_state_path();
    if !path.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("Failed to read persisted state: {}", e))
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
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create folder: {}", e))?;
        }
        crate::vault::write_atomic(&path, &content)
            .map_err(|e| format!("Failed to write export file: {}", e))
    })
    .await
    .map_err(|e| format!("Export task failed: {}", e))?
}

#[derive(Debug, Clone, serde::Serialize)]
struct VaultNoteContentItem {
    path: String,
    name: String,
    content: String,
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
            let _ = app.emit("quick-capture:open", ());
        }
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        app,
        "quick-capture",
        WebviewUrl::App("index.html?mode=quick-capture".into()),
    )
    .title("MonoMD Quick Capture")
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
    let _ = app.emit("quick-capture:open", ());
    Ok(())
}

#[tauri::command]
fn get_active_vault_path_cmd(active_vault: State<'_, ActiveVault>) -> Result<Option<String>, String> {
    Ok(active_vault
        .0
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|p| p.to_string_lossy().to_string())))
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

#[tauri::command]
async fn append_quick_capture_cmd(
    app: AppHandle,
    vault_path: String,
    rel_path: String,
    entry_text: String,
    header_if_new: Option<String>,
    cache_state: State<'_, VaultIndexState>,
    self_writes: State<'_, RecentSelfWrites>,
) -> Result<String, String> {
    let cache_arc = cache_state.0.clone();
    let self_writes_arc = self_writes.0.clone();
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let written_rel = append_quick_capture(
            &root,
            &rel_path,
            &entry_text,
            header_if_new.as_deref(),
        )?;
        record_self_write(&self_writes_arc, &written_rel);
        if let Ok(content) = read_note(&root, &written_rel) {
            if let Ok(mut guard) = cache_arc.write() {
                if let Some(cache) = guard.as_mut() {
                    if cache.vault_root == root {
                        cache.upsert_note(&written_rel, &content);
                    }
                }
            }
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
) -> Result<Vec<WritingDayActivity>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        get_writing_activity(&PathBuf::from(vault_path), days.unwrap_or(90))
    })
    .await
    .map_err(|e| format!("Writing activity task failed: {}", e))?
}

#[tauri::command]
async fn read_vault_data_file_cmd(
    vault_path: String,
    file_name: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_vault_data_file(&PathBuf::from(vault_path), &file_name)
    })
    .await
    .map_err(|e| format!("Read vault data task failed: {}", e))?
}

#[tauri::command]
async fn write_vault_data_file_cmd(
    vault_path: String,
    file_name: String,
    content: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_vault_data_file(&PathBuf::from(vault_path), &file_name, &content)
    })
    .await
    .map_err(|e| format!("Write vault data task failed: {}", e))?
}

#[tauri::command]
async fn list_vault_markdown_contents_cmd(
    vault_path: String,
) -> Result<Vec<VaultNoteContentItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&vault_path);
        let mut items = Vec::new();
        for entry in walkdir::WalkDir::new(&root)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                !e.file_name().to_string_lossy().starts_with('.')
            })
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("md") {
                continue;
            }
            let Ok(rel) = path.strip_prefix(&root) else {
                continue;
            };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            let name = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&rel_str)
                .to_string();
            if let Ok(content) = std::fs::read_to_string(path) {
                items.push(VaultNoteContentItem {
                    path: rel_str,
                    name,
                    content,
                });
            }
        }
        items.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(items)
    })
    .await
    .map_err(|e| format!("List markdown contents task failed: {}", e))?
}

#[tauri::command]
async fn write_persisted_state(json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = persisted_state_path();
        crate::vault::write_atomic(&path, &json)
            .map_err(|e| format!("Failed to write state: {}", e))
    })
    .await
    .map_err(|e| format!("Write state task failed: {}", e))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let active_vault = Arc::new(Mutex::new(None::<PathBuf>));
    let vault_cache = Arc::new(RwLock::new(None::<VaultCache>));
    let protocol_vault = active_vault.clone();

    tauri::Builder::default()
        .manage(ActiveVault(active_vault))
        .manage(VaultIndexState(vault_cache))
        .manage(CacheBuildLock(Arc::new(Mutex::new(()))))
        .manage(VaultWatcherState(Mutex::new(None)))
        .manage(RecentSelfWrites(Arc::new(Mutex::new(HashMap::new()))))
        .manage(MenuLanguage(Mutex::new("en".to_string())))
        .manage(GlobalHotkeyState(Arc::new(
            quick_capture::GlobalHotkeyManager::new(),
        )))
        .register_asynchronous_uri_scheme_protocol("vault-asset", move |_ctx, request, responder| {
            let raw_path = request.uri().path().trim_start_matches('/').to_string();
            let if_none_match = request
                .headers()
                .get("if-none-match")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            let protocol_vault = protocol_vault.clone();

            tauri::async_runtime::spawn_blocking(move || {
                let empty_response = |status: u16| {
                    tauri::http::Response::builder()
                        .status(status)
                        .body(Vec::new())
                        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
                };

                let decoded_rel = percent_decode(&raw_path);
                let vault_opt = protocol_vault.lock().ok().and_then(|g| g.clone());

                let Some(vault_root) = vault_opt else {
                    responder.respond(empty_response(404));
                    return;
                };

                let Ok(full_path) = safe_resolve(&vault_root, &decoded_rel) else {
                    responder.respond(empty_response(403));
                    return;
                };

                let ext = full_path
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_string();
                if !is_image_extension(&ext) {
                    responder.respond(empty_response(403));
                    return;
                }

                let etag = std::fs::metadata(&full_path).ok().map(|meta| {
                    let mtime_nanos = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_nanos())
                        .unwrap_or(0);
                    format!("\"{:x}-{:x}\"", meta.len(), mtime_nanos)
                });

                if let (Some(ref req_etag), Some(ref cur_etag)) = (&if_none_match, &etag) {
                    if req_etag == cur_etag {
                        let resp = tauri::http::Response::builder()
                            .status(304)
                            .header("ETag", cur_etag.as_str())
                            .header("Cache-Control", "no-cache")
                            .body(Vec::new())
                            .unwrap_or_else(|_| empty_response(304));
                        responder.respond(resp);
                        return;
                    }
                }

                match std::fs::read(&full_path) {
                    Ok(bytes) => {
                        let mut builder = tauri::http::Response::builder()
                            .status(200)
                            .header("Content-Type", image_mime_type(&ext))
                            .header("X-Content-Type-Options", "nosniff")
                            .header("Cache-Control", "no-cache");
                        if ext.eq_ignore_ascii_case("svg") {
                            builder = builder.header(
                                "Content-Security-Policy",
                                "default-src 'none'; style-src 'unsafe-inline'",
                            );
                        }
                        if let Some(ref cur_etag) = etag {
                            builder = builder.header("ETag", cur_etag.as_str());
                        }
                        responder.respond(
                            builder
                                .body(bytes)
                                .unwrap_or_else(|_| empty_response(500)),
                        );
                    }
                    Err(_) => {
                        responder.respond(empty_response(404));
                    }
                }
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
