use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static ATOMIC_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<FileNode>,
}

pub fn default_vault_path() -> PathBuf {
    dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("MonoMdVault")
}

const PT0: &str = r#"# Bem-vindo ao MonoMD

O **MonoMD** é o seu **Segundo Cérebro** em Markdown puro — rápido, minimalista e 100% controlável pelo teclado (com suporte completo a mouse).

## Tudo se conecta
- Use wikilinks como [[Segundo Cérebro]] ou [[Atalhos de Teclado]] para conectar ideias.
- Links para notas que ainda não existem (ex.: [[Minha Primeira Ideia]]) criam a nota automaticamente ao abrir.
- Organize com tags como #monomd #produtividade #conhecimento.

## Modos de Edição
- **Live Preview (padrão):** o texto aparece formatado e revela o Markdown apenas na linha onde o cursor está.
- **Markdown Puro:** pressione `Cmd + E` a qualquer momento para alternar instantaneamente.

## Próximos passos
- [x] Abrir seu primeiro Vault local
- [ ] Pressionar `Cmd + P` para testar o **Quick Switcher**
- [ ] Pressionar `Cmd + K` para abrir a **Command Palette**
- [ ] Pressionar `Cmd + G` para explorar o **Grafo de Conexões**
- [ ] Digitar `/` em uma linha vazia para testar os **Slash Commands**

> Dica: pressione `Cmd + Enter` com o cursor sobre [[Atalhos de Teclado]] (ou `Cmd + Clique`) para navegar direto!
"#;

const PT1: &str = r#"# Segundo Cérebro

Um **Segundo Cérebro** transforma notas soltas em uma rede viva de conhecimento.

## Princípios no MonoMD
1. **Arquivos locais `.md`:** seus dados são seus, sem formato proprietário.
2. **Conexões bidirecionais:** veja no painel direito os *Backlinks* de [[Bem-vindo ao MonoMD]].
3. **Captura sem atrito:** use `Cmd + N` para criar notas ou `[[Novo Termo]]` enquanto escreve.

Veja também: [[Atalhos de Teclado]]

#conhecimento #segundo-cerebro
"#;

const PT2: &str = r#"# Atalhos de Teclado

O **MonoMD** foi desenhado para você nunca precisar tirar as mãos do teclado.

| Atalho | Ação |
| --- | --- |
| `Cmd + P` | Quick Switcher (buscar ou criar nota) |
| `Cmd + K` | Command Palette (todos os comandos) |
| `Cmd + E` | Alternar Live Preview / Markdown Puro |
| `Cmd + Shift + F` | Busca global no Vault |
| `Cmd + G` | Abrir Grafo de Conexões |
| `Cmd + B` | Mostrar/ocultar Sidebar esquerda |
| `Cmd + Shift + B` | Mostrar/ocultar Painel direito (Backlinks & Outline) |
| `Cmd + \` | Alternar foco (Sidebar ↔ Editor) |
| `Cmd + N` / `Cmd + W` | Nova nota / Fechar aba |
| `Cmd + [` / `Cmd + ]` | Voltar / Avançar histórico |
| `Cmd + Enter` | Seguir `[[wikilink]]` sob o cursor |
| `Cmd + Shift + Z` | Modo Zen (foco total) |

Voltar para [[Bem-vindo ao MonoMD]] ou explorar [[Segundo Cérebro]].

#atalhos #monomd
"#;

const EN0: &str = r#"# Welcome to MonoMD

**MonoMD** is your **Second Brain** in plain Markdown — fast, minimalist and 100% keyboard-driven (with full mouse support).

## Everything connects
- Use wikilinks like [[Second Brain]] or [[Keyboard Shortcuts]] to connect ideas.
- Links to notes that don't exist yet (e.g. [[My First Idea]]) create the note automatically when opened.
- Organize with tags like #monomd #productivity #knowledge.

## Editing Modes
- **Live Preview (default):** text is shown formatted and reveals Markdown only on the line where the cursor is.
- **Plain Markdown:** press `Cmd + E` at any time to switch instantly.

## Next steps
- [x] Open your first local Vault
- [ ] Press `Cmd + P` to try the **Quick Switcher**
- [ ] Press `Cmd + K` to open the **Command Palette**
- [ ] Press `Cmd + G` to explore the **Connection Graph**
- [ ] Type `/` on an empty line to try the **Slash Commands**

> Tip: press `Cmd + Enter` with the cursor on [[Keyboard Shortcuts]] (or `Cmd + Click`) to navigate straight there!
"#;

const EN1: &str = r#"# Second Brain

A **Second Brain** turns loose notes into a living network of knowledge.

## Principles in MonoMD
1. **Local `.md` files:** your data is yours, no proprietary format.
2. **Bidirectional connections:** see the *Backlinks* of [[Welcome to MonoMD]] in the right panel.
3. **Frictionless capture:** use `Cmd + N` to create notes or `[[New Term]]` while writing.

See also: [[Keyboard Shortcuts]]

#knowledge #second-brain
"#;

const EN2: &str = r#"# Keyboard Shortcuts

**MonoMD** was designed so you never have to take your hands off the keyboard.

| Shortcut | Action |
| --- | --- |
| `Cmd + P` | Quick Switcher (find or create note) |
| `Cmd + K` | Command Palette (all commands) |
| `Cmd + E` | Toggle Live Preview / Plain Markdown |
| `Cmd + Shift + F` | Global Vault search |
| `Cmd + G` | Open Connection Graph |
| `Cmd + B` | Show/hide left Sidebar |
| `Cmd + Shift + B` | Show/hide right Panel (Backlinks & Outline) |
| `Cmd + \` | Switch focus (Sidebar ↔ Editor) |
| `Cmd + N` / `Cmd + W` | New note / Close tab |
| `Cmd + [` / `Cmd + ]` | Back / Forward history |
| `Cmd + Enter` | Follow `[[wikilink]]` under cursor |
| `Cmd + Shift + Z` | Zen Mode (full focus) |

Back to [[Welcome to MonoMD]] or explore [[Second Brain]].

#shortcuts #monomd
"#;

pub fn ensure_starter_vault(vault_root: &Path, lang: Option<&str>) -> Result<(), String> {
    let pt = matches!(lang, Some(l) if l.starts_with("pt"));
    if !vault_root.exists() {
        let msg = if pt {
            "Falha ao criar vault"
        } else {
            "Failed to create vault"
        };
        fs::create_dir_all(vault_root).map_err(|e| format!("{}: {}", msg, e))?;
    }

    let is_empty = fs::read_dir(vault_root)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .all(|e| e.file_name().to_string_lossy().starts_with('.'));

    if is_empty {
        let (dir, welcome_name, second_name, shortcuts_name, welcome, second, shortcuts) = if pt {
            (
                "Conceitos",
                "Bem-vindo ao MonoMD.md",
                "Segundo Cérebro.md",
                "Atalhos de Teclado.md",
                PT0,
                PT1,
                PT2,
            )
        } else {
            (
                "Concepts",
                "Welcome to MonoMD.md",
                "Second Brain.md",
                "Keyboard Shortcuts.md",
                EN0,
                EN1,
                EN2,
            )
        };
        fs::create_dir_all(vault_root.join(dir)).map_err(|e| e.to_string())?;
        fs::write(vault_root.join(welcome_name), welcome).map_err(|e| e.to_string())?;
        fs::write(vault_root.join(dir).join(second_name), second).map_err(|e| e.to_string())?;
        fs::write(vault_root.join(dir).join(shortcuts_name), shortcuts)
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

pub fn normalize_rel_path(rel_path: &str) -> String {
    rel_path
        .trim()
        .replace('\\', "/")
        .trim_start_matches('/')
        .to_string()
}

pub fn safe_resolve(vault_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let clean = normalize_rel_path(rel_path);
    if clean.is_empty() {
        return Err("Path cannot be empty or point to vault root".to_string());
    }
    let rel = Path::new(&clean);
    let mut normal_components = 0usize;
    for comp in rel.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Invalid path outside vault".to_string());
            }
            Component::Normal(_) => {
                normal_components += 1;
            }
            Component::CurDir => {}
        }
    }
    if normal_components == 0 {
        return Err("Path cannot point to vault root".to_string());
    }

    let candidate = vault_root.join(rel);
    if vault_root.exists() {
        let canon_root = fs::canonicalize(vault_root)
            .map_err(|_| "Invalid vault root".to_string())?;
        let mut prefix = vault_root.to_path_buf();
        for comp in rel.components() {
            prefix.push(comp);
            if let Ok(meta) = fs::symlink_metadata(&prefix) {
                if meta.file_type().is_symlink() {
                    let canon_target = fs::canonicalize(&prefix)
                        .map_err(|_| "Invalid symlink outside vault".to_string())?;
                    if !canon_target.starts_with(&canon_root) || canon_target == canon_root {
                        return Err("Invalid path outside vault".to_string());
                    }
                }
            }
        }
        let mut cur = candidate.as_path();
        loop {
            if cur.exists() {
                let canon_cur = fs::canonicalize(cur)
                    .map_err(|_| "Invalid path outside vault".to_string())?;
                if !canon_cur.starts_with(&canon_root) {
                    return Err("Invalid path outside vault".to_string());
                }
                if cur == candidate.as_path() && canon_cur == canon_root {
                    return Err("Path cannot point to vault root".to_string());
                }
                break;
            }
            match cur.parent() {
                Some(p) if !p.as_os_str().is_empty() => cur = p,
                _ => break,
            }
        }
    }
    Ok(candidate)
}

pub fn list_file_tree(vault_root: &Path) -> Result<Vec<FileNode>, String> {
    let canon_root = fs::canonicalize(vault_root).unwrap_or_else(|_| vault_root.to_path_buf());
    let mut visited = std::collections::HashSet::new();
    visited.insert(canon_root.clone());
    build_tree_recursive(vault_root, &canon_root, vault_root, &mut visited, 0)
}

const MAX_TREE_DEPTH: usize = 64;

fn build_tree_recursive(
    root: &Path,
    canon_root: &Path,
    dir: &Path,
    visited: &mut std::collections::HashSet<PathBuf>,
    depth: usize,
) -> Result<Vec<FileNode>, String> {
    if depth >= MAX_TREE_DEPTH {
        return Ok(Vec::new());
    }
    let mut dirs_vec = Vec::new();
    let mut files_vec = Vec::new();

    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().to_string();
        if file_name.starts_with('.') {
            continue;
        }
        let rel_path = path
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");

        let ft = entry.file_type().ok();
        let is_symlink = ft.map(|t| t.is_symlink()).unwrap_or(false);
        let mut canon_symlink: Option<PathBuf> = None;
        if is_symlink {
            let Ok(canon_target) = fs::canonicalize(&path) else {
                continue;
            };
            if !canon_target.starts_with(canon_root) {
                continue;
            }
            canon_symlink = Some(canon_target);
        }

        let is_dir = match ft {
            Some(t) if t.is_symlink() => path.is_dir(),
            Some(t) => t.is_dir(),
            None => path.is_dir(),
        };

        if is_dir {
            let inserted_canon = if let Some(canon_dir) = canon_symlink {
                if !visited.insert(canon_dir.clone()) {
                    continue;
                }
                Some(canon_dir)
            } else {
                None
            };
            let children = match build_tree_recursive(root, canon_root, &path, visited, depth + 1) {
                Ok(c) => c,
                Err(_) => {
                    if let Some(ref c) = inserted_canon {
                        visited.remove(c);
                    }
                    continue;
                }
            };
            if let Some(ref c) = inserted_canon {
                visited.remove(c);
            }
            dirs_vec.push(FileNode {
                name: file_name,
                path: rel_path,
                is_dir: true,
                children,
            });
        } else if matches!(
            path.extension().and_then(|s| s.to_str()),
            Some("md") | Some("canvas")
        ) {
            let display_name = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&file_name)
                .to_string();
            files_vec.push(FileNode {
                name: display_name,
                path: rel_path,
                is_dir: false,
                children: vec![],
            });
        }
    }

    dirs_vec.sort_by_cached_key(|a| a.name.to_lowercase());
    files_vec.sort_by_cached_key(|a| a.name.to_lowercase());
    dirs_vec.extend(files_vec);
    Ok(dirs_vec)
}

pub fn read_note(vault_root: &Path, rel_path: &str) -> Result<String, String> {
    let full = safe_resolve(vault_root, rel_path)?;
    fs::read_to_string(&full).map_err(|e| format!("Failed to read note: {}", e))
}

pub fn write_atomic(target: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = target.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let seq = ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let tmp = parent.join(format!(
            ".monomd-tmp-{}-{}-{}",
            std::process::id(),
            nanos,
            seq
        ));
        if let Err(e) = fs::write(&tmp, content) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("Failed to write note: {}", e));
        }
        if let Err(e) = fs::rename(&tmp, target) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("Failed to finalize note write: {}", e));
        }
        return Ok(());
    }
    fs::write(target, content).map_err(|e| format!("Failed to write note: {}", e))
}

pub fn write_note(vault_root: &Path, rel_path: &str, content: &str) -> Result<(), String> {
    let full = safe_resolve(vault_root, rel_path)?;
    write_atomic(&full, content)
}

pub fn get_note_mtime_ms(vault_root: &Path, rel_path: &str) -> Result<u64, String> {
    let full = safe_resolve(vault_root, rel_path)?;
    let meta = fs::metadata(&full).map_err(|e| format!("Failed to stat note: {}", e))?;
    let modified = meta
        .modified()
        .map_err(|e| format!("Failed to read modified time: {}", e))?;
    let ms = modified
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(ms)
}

pub fn create_note(
    vault_root: &Path,
    rel_path: &str,
    initial_content: Option<&str>,
) -> Result<String, String> {
    let clean = normalize_rel_path(rel_path);
    if clean.is_empty() {
        return Err("Note path cannot be empty".to_string());
    }
    let is_canvas = clean.ends_with(".canvas");
    let normalized = if clean.ends_with(".md") || is_canvas {
        clean
    } else {
        format!("{}.md", clean)
    };
    let full = safe_resolve(vault_root, &normalized)?;
    if !full.exists() {
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let title = full
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled");
        let default_body = if is_canvas {
            "{\n  \"nodes\": [],\n  \"edges\": []\n}\n".to_string()
        } else {
            format!("# {}\n\n", title)
        };
        let body = initial_content.unwrap_or(&default_body);
        match fs::OpenOptions::new().write(true).create_new(true).open(&full) {
            Ok(mut file) => {
                use std::io::Write;
                file.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(normalized)
}

pub fn create_folder(vault_root: &Path, rel_path: &str) -> Result<(), String> {
    let full = safe_resolve(vault_root, rel_path)?;
    fs::create_dir_all(&full).map_err(|e| e.to_string())
}

pub fn rename_entry(vault_root: &Path, old_rel: &str, new_rel: &str) -> Result<String, String> {
    let clean_old = normalize_rel_path(old_rel);
    let old_full = safe_resolve(vault_root, &clean_old)?;
    let trimmed_new = normalize_rel_path(new_rel);
    if trimmed_new.is_empty() {
        return Err("Target name cannot be empty".to_string());
    }
    let old_ext = old_full
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let is_md_file = old_full.is_file() && old_ext == "md";
    let is_canvas_file = old_full.is_file() && old_ext == "canvas";
    let target_rel = if is_md_file && !trimmed_new.ends_with(".md") {
        format!("{}.md", trimmed_new)
    } else if is_canvas_file && !trimmed_new.ends_with(".canvas") {
        format!("{}.canvas", trimmed_new)
    } else {
        trimmed_new
    };
    let new_full = safe_resolve(vault_root, &target_rel)?;
    let same_case_insensitive = clean_old.to_lowercase() == target_rel.to_lowercase();
    if new_full.exists() {
        let same_underlying = same_case_insensitive
            && fs::canonicalize(&old_full).ok() == fs::canonicalize(&new_full).ok();
        if !same_underlying {
            return Err(format!("Destination already exists: {}", target_rel));
        }
    }
    if let Some(parent) = new_full.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(&old_full, &new_full).map_err(|e| e.to_string())?;
    Ok(target_rel)
}

pub fn delete_entry(vault_root: &Path, rel_path: &str) -> Result<(), String> {
    let full = safe_resolve(vault_root, rel_path)?;
    if !full.exists() {
        return Ok(());
    }

    trash::delete(&full)
        .map_err(|e| format!("Failed to move item to Trash (permanent deletion aborted): {}", e))?;
    if full.exists() {
        return Err("Item could not be moved to Trash".to_string());
    }
    Ok(())
}

fn sanitize_attachment_filename(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("image.png");
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "image.png".to_string()
    } else {
        trimmed.to_string()
    }
}

fn create_unique_attachment_file(
    dir: &Path,
    filename: &str,
) -> Result<(PathBuf, fs::File), String> {
    let try_open = |p: &Path| {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(p)
    };
    let candidate = dir.join(filename);
    match try_open(&candidate) {
        Ok(file) => return Ok((candidate, file)),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(format!("Failed to create attachment: {}", e)),
    }

    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("image");
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    for idx in 2..10000 {
        let next_name = if ext.is_empty() {
            format!("{}_{}", stem, idx)
        } else {
            format!("{}_{}.{}", stem, idx, ext)
        };
        let next_path = dir.join(next_name);
        match try_open(&next_path) {
            Ok(file) => return Ok((next_path, file)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Failed to create attachment: {}", e)),
        }
    }
    let now_nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let fallback_name = if ext.is_empty() {
        format!("{}_{}_{}", stem, std::process::id(), now_nanos)
    } else {
        format!("{}_{}_{}.{}", stem, std::process::id(), now_nanos, ext)
    };
    let fallback_path = dir.join(fallback_name);
    let file = try_open(&fallback_path)
        .map_err(|e| format!("Failed to create attachment: {}", e))?;
    Ok((fallback_path, file))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedAttachment {
    pub rel_path: String,
    pub file_name: String,
}

fn resolve_attachments_dir(vault_root: &Path, attachments_folder: &str) -> Result<PathBuf, String> {
    let clean_folder = normalize_rel_path(attachments_folder);
    let clean_trimmed = clean_folder.trim_matches('/');
    let target_dir = if clean_trimmed.is_empty() {
        vault_root.to_path_buf()
    } else {
        safe_resolve(vault_root, clean_trimmed)?
    };
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create attachments folder: {}", e))?;
    Ok(target_dir)
}

fn validate_image_filename(filename: &str) -> Result<String, String> {
    let safe_name = sanitize_attachment_filename(filename);
    let ext = Path::new(&safe_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if !crate::util::is_image_extension(ext) {
        return Err(format!(
            "Unsupported attachment file type: .{}",
            if ext.is_empty() { "unknown" } else { ext }
        ));
    }
    Ok(safe_name)
}

fn saved_attachment_from_path(
    vault_root: &Path,
    final_path: &Path,
    fallback_name: &str,
) -> Result<SavedAttachment, String> {
    let rel_path = final_path
        .strip_prefix(vault_root)
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    let file_name = final_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(fallback_name)
        .to_string();
    Ok(SavedAttachment {
        rel_path,
        file_name,
    })
}

pub fn save_attachment_bytes(
    vault_root: &Path,
    attachments_folder: &str,
    filename: &str,
    bytes: &[u8],
) -> Result<SavedAttachment, String> {
    use std::io::Write;
    let safe_name = validate_image_filename(filename)?;
    let target_dir = resolve_attachments_dir(vault_root, attachments_folder)?;
    let (final_path, mut file) = create_unique_attachment_file(&target_dir, &safe_name)?;
    if let Err(e) = file.write_all(bytes) {
        let _ = fs::remove_file(&final_path);
        return Err(format!("Failed to write attachment: {}", e));
    }
    saved_attachment_from_path(vault_root, &final_path, &safe_name)
}

pub fn copy_attachment_from_path(
    vault_root: &Path,
    attachments_folder: &str,
    source_path: &str,
) -> Result<SavedAttachment, String> {
    let src = PathBuf::from(source_path);
    if !src.exists() || !src.is_file() {
        return Err(format!("Source file does not exist: {}", source_path));
    }
    let filename = src
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("image.png");
    let safe_name = validate_image_filename(filename)?;
    let target_dir = resolve_attachments_dir(vault_root, attachments_folder)?;
    let (final_path, mut dst_file) = create_unique_attachment_file(&target_dir, &safe_name)?;
    let mut src_file =
        fs::File::open(&src).map_err(|e| format!("Failed to open source attachment: {}", e))?;
    if let Err(e) = std::io::copy(&mut src_file, &mut dst_file) {
        let _ = fs::remove_file(&final_path);
        return Err(format!("Failed to copy attachment: {}", e));
    }
    saved_attachment_from_path(vault_root, &final_path, &safe_name)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WritingDayActivity {
    pub date: String,
    pub notes_count: usize,
    pub words: usize,
}

pub fn unix_secs_to_ymd(secs: i64) -> String {
    // Civil date from days since Unix epoch (Howard Hinnant's algorithm)
    let days = secs.div_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", year, m, d)
}

pub fn extract_ymd_from_name(name: &str) -> Option<String> {
    let bytes = name.as_bytes();
    if bytes.len() < 10 {
        return None;
    }
    for i in 0..=bytes.len() - 10 {
        let s = &bytes[i..i + 10];
        if s[4] == b'-'
            && s[7] == b'-'
            && s[0..4].iter().all(|b| b.is_ascii_digit())
            && s[5..7].iter().all(|b| b.is_ascii_digit())
            && s[8..10].iter().all(|b| b.is_ascii_digit())
        {
            if let Ok(cand) = std::str::from_utf8(s) {
                let year: u32 = cand[0..4].parse().ok()?;
                let month: u32 = cand[5..7].parse().ok()?;
                let day: u32 = cand[8..10].parse().ok()?;
                if (1970..=2100).contains(&year)
                    && (1..=12).contains(&month)
                    && (1..=31).contains(&day)
                {
                    return Some(cand.to_string());
                }
            }
        }
    }
    None
}

#[cfg(test)]
pub fn get_writing_activity(
    vault_root: &Path,
    days: u32,
) -> Result<Vec<WritingDayActivity>, String> {
    use std::collections::BTreeMap;
    let clamped_days = days.clamp(2, 365) as i64;
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let today_ymd = unix_secs_to_ymd(now_secs);
    let cutoff_ymd = unix_secs_to_ymd(now_secs - clamped_days * 86_400);

    let mut by_date: BTreeMap<String, (usize, usize)> = BTreeMap::new();

    for entry in crate::util::walk_visible_entries(vault_root) {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("md") {
            continue;
        }
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let date_str = extract_ymd_from_name(stem).or_else(|| {
            entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| unix_secs_to_ymd(d.as_secs() as i64))
        });
        let Some(ymd) = date_str else {
            continue;
        };
        if ymd < cutoff_ymd || ymd > today_ymd {
            continue;
        }
        let words = fs::read_to_string(path)
            .map(|c| c.split_whitespace().count())
            .unwrap_or(0);
        let slot = by_date.entry(ymd).or_insert((0, 0));
        slot.0 += 1;
        slot.1 += words;
    }

    Ok(by_date
        .into_iter()
        .map(|(date, (notes_count, words))| WritingDayActivity {
            date,
            notes_count,
            words,
        })
        .collect())
}

pub fn append_quick_capture(
    vault_root: &Path,
    rel_path: &str,
    entry_text: &str,
    header_if_new: Option<&str>,
) -> Result<String, String> {
    let clean = normalize_rel_path(rel_path);
    if clean.is_empty() {
        return Err("Capture target path cannot be empty".to_string());
    }
    let normalized = if clean.ends_with(".md") {
        clean
    } else {
        format!("{}.md", clean)
    };
    let full = safe_resolve(vault_root, &normalized)?;
    let trimmed_entry = entry_text.trim_end();
    if trimmed_entry.is_empty() {
        return Err("Capture text cannot be empty".to_string());
    }

    let next_content = if full.exists() {
        let existing = fs::read_to_string(&full).map_err(|e| format!("Failed to read target note: {}", e))?;
        if existing.is_empty() {
            format!("{}\n", trimmed_entry)
        } else if existing.ends_with('\n') {
            format!("{}{}\n", existing, trimmed_entry)
        } else {
            format!("{}\n{}\n", existing, trimmed_entry)
        }
    } else {
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let header = header_if_new.unwrap_or("# Inbox\n\n");
        if header.is_empty() {
            format!("{}\n", trimmed_entry)
        } else if header.ends_with('\n') {
            format!("{}{}\n", header, trimmed_entry)
        } else {
            format!("{}\n\n{}\n", header, trimmed_entry)
        }
    };

    write_atomic(&full, &next_content)?;
    Ok(normalized)
}

fn validate_vault_data_filename(file_name: &str) -> Result<&str, String> {
    let trimmed = file_name.trim();
    if !trimmed.starts_with(".monomd-")
        || !trimmed.ends_with(".json")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        return Err("Invalid vault data filename".to_string());
    }
    Ok(trimmed)
}

pub fn read_vault_data_file(vault_root: &Path, file_name: &str) -> Result<Option<String>, String> {
    let clean = validate_vault_data_filename(file_name)?;
    let full = safe_resolve(vault_root, clean)?;
    if !full.exists() {
        return Ok(None);
    }
    fs::read_to_string(&full)
        .map(Some)
        .map_err(|e| format!("Failed to read vault data file: {}", e))
}

pub fn write_vault_data_file(
    vault_root: &Path,
    file_name: &str,
    content: &str,
) -> Result<(), String> {
    let clean = validate_vault_data_filename(file_name)?;
    let full = safe_resolve(vault_root, clean)?;
    write_atomic(&full, content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal() {
        let root = PathBuf::from("/tmp/fake_vault");
        assert!(safe_resolve(&root, "../secret.md").is_err());
        assert!(safe_resolve(&root, "").is_err());
        assert!(safe_resolve(&root, ".").is_err());
        assert!(safe_resolve(&root, "/").is_err());
        assert!(safe_resolve(&root, "Conceitos/nota.md").is_ok());
    }

    #[test]
    fn delete_entry_refuses_vault_root() {
        let dir = std::env::temp_dir().join("monomd_test_delete_root_guard");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert!(delete_entry(&dir, "").is_err());
        assert!(delete_entry(&dir, ".").is_err());
        assert!(delete_entry(&dir, "/").is_err());
        assert!(dir.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_non_image_attachment_bytes() {
        let dir = std::env::temp_dir().join("monomd_test_att_bytes_ext");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert!(save_attachment_bytes(&dir, "assets", "evil.html", b"<script>").is_err());
        assert!(save_attachment_bytes(&dir, "assets", "ok.png", b"png").is_ok());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prevents_rename_overwrite_of_existing_note() {
        let dir = std::env::temp_dir().join("monomd_test_rename_guard");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("A.md"), "# A").unwrap();
        fs::write(dir.join("B.md"), "# B").unwrap();

        let err = rename_entry(&dir, "A.md", "B");
        assert!(err.is_err());
        assert_eq!(fs::read_to_string(dir.join("B.md")).unwrap(), "# B");

        let ok = rename_entry(&dir, "A.md", "C");
        assert_eq!(ok.unwrap(), "C.md");
        assert!(dir.join("C.md").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn saves_and_deduplicates_attachments() {
        let dir = std::env::temp_dir().join("monomd_test_attachments");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let first =
            save_attachment_bytes(&dir, "assets", "imagem_2026-12-03.png", b"png1").unwrap();
        assert_eq!(first.rel_path, "assets/imagem_2026-12-03.png");
        assert_eq!(first.file_name, "imagem_2026-12-03.png");

        let second =
            save_attachment_bytes(&dir, "assets", "imagem_2026-12-03.png", b"png2").unwrap();
        assert_eq!(second.rel_path, "assets/imagem_2026-12-03_2.png");
        assert_eq!(second.file_name, "imagem_2026-12-03_2.png");

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_dangling_symlink_escape() {
        let dir = std::env::temp_dir().join("monomd_test_dangling_symlink");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let link = dir.join("escape_dir");
        std::os::unix::fs::symlink("/tmp/nonexistent_outside_monomd_target", &link).unwrap();

        assert!(safe_resolve(&dir, "escape_dir/pwn.md").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_non_image_attachment_copy() {
        let dir = std::env::temp_dir().join("monomd_test_att_ext");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let secret = dir.join("secret.txt");
        fs::write(&secret, "top secret").unwrap();

        let res = copy_attachment_from_path(&dir, "assets", secret.to_str().unwrap());
        assert!(res.is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn creates_lists_and_renames_canvas_files() {
        let dir = std::env::temp_dir().join("monomd_test_canvas");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let created = create_note(&dir, "Architecture.canvas", None).unwrap();
        assert_eq!(created, "Architecture.canvas");
        let content = read_note(&dir, "Architecture.canvas").unwrap();
        assert!(content.contains("\"nodes\""));

        let tree = list_file_tree(&dir).unwrap();
        assert_eq!(tree.len(), 1);
        assert_eq!(tree[0].path, "Architecture.canvas");
        assert_eq!(tree[0].name, "Architecture");

        let renamed = rename_entry(&dir, "Architecture.canvas", "SystemMap").unwrap();
        assert_eq!(renamed, "SystemMap.canvas");
        assert!(dir.join("SystemMap.canvas").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn appends_quick_capture_and_computes_writing_activity() {
        let dir = std::env::temp_dir().join("monomd_test_qc_stats");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let target = append_quick_capture(
            &dir,
            "Inbox.md",
            "- First captured idea",
            Some("# Inbox\n\n"),
        )
        .unwrap();
        assert_eq!(target, "Inbox.md");
        append_quick_capture(&dir, "Inbox.md", "- Second captured idea", None).unwrap();

        let body = read_note(&dir, "Inbox.md").unwrap();
        assert!(body.contains("- First captured idea"));
        assert!(body.contains("- Second captured idea"));

        let activity = get_writing_activity(&dir, 90).unwrap();
        assert!(!activity.is_empty());
        assert!(activity.iter().any(|d| d.notes_count >= 1 && d.words >= 6));

        write_vault_data_file(&dir, ".monomd-flashcards.json", "{\"cards\":{}}").unwrap();
        let stored = read_vault_data_file(&dir, ".monomd-flashcards.json").unwrap();
        assert_eq!(stored.as_deref(), Some("{\"cards\":{}}"));
        assert!(read_vault_data_file(&dir, "../evil.json").is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
