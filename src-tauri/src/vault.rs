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
    let rel = Path::new(&clean);
    for comp in rel.components() {
        if matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err("Invalid path outside vault".to_string());
        }
    }
    let candidate = vault_root.join(rel);
    if vault_root.exists() {
        let canon_root = fs::canonicalize(vault_root)
            .map_err(|_| "Invalid vault root".to_string())?;
        // Check every path component prefix to catch both valid and dangling symlinks
        let mut prefix = vault_root.to_path_buf();
        for comp in rel.components() {
            prefix.push(comp);
            if let Ok(meta) = fs::symlink_metadata(&prefix) {
                if meta.file_type().is_symlink() {
                    let canon_target = fs::canonicalize(&prefix)
                        .map_err(|_| "Invalid symlink outside vault".to_string())?;
                    if !canon_target.starts_with(&canon_root) {
                        return Err("Invalid path outside vault".to_string());
                    }
                }
            }
        }
        // Verify deepest existing ancestor stays within canonical vault root
        let mut cur = candidate.as_path();
        loop {
            if cur.exists() {
                let canon_cur = fs::canonicalize(cur)
                    .map_err(|_| "Invalid path outside vault".to_string())?;
                if !canon_cur.starts_with(&canon_root) {
                    return Err("Invalid path outside vault".to_string());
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

        let is_symlink = entry
            .file_type()
            .map(|ft| ft.is_symlink())
            .unwrap_or(false);
        if is_symlink {
            // Only follow symlinks that resolve inside the vault and do not form cycles
            let Ok(canon_target) = fs::canonicalize(&path) else {
                continue;
            };
            if !canon_target.starts_with(canon_root) {
                continue;
            }
        }

        let is_dir = match entry.file_type() {
            Ok(ft) if ft.is_symlink() => path.is_dir(),
            Ok(ft) => ft.is_dir(),
            Err(_) => path.is_dir(),
        };

        if is_dir {
            let Ok(canon_dir) = fs::canonicalize(&path) else {
                continue;
            };
            if !canon_dir.starts_with(canon_root) || !visited.insert(canon_dir.clone()) {
                continue;
            }
            let children = match build_tree_recursive(root, canon_root, &path, visited, depth + 1) {
                Ok(c) => c,
                Err(_) => {
                    visited.remove(&canon_dir);
                    continue;
                }
            };
            visited.remove(&canon_dir);
            dirs_vec.push(FileNode {
                name: file_name,
                path: rel_path,
                is_dir: true,
                children,
            });
        } else if path.extension().and_then(|s| s.to_str()) == Some("md") {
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
    if let Some(parent) = target.parent() {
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
        if fs::write(&tmp, content).is_ok() {
            if fs::rename(&tmp, target).is_ok() {
                return Ok(());
            }
            let _ = fs::remove_file(&tmp);
        }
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
    let normalized = if clean.ends_with(".md") {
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
            .unwrap_or("Nova Nota");
        let default_body = format!("# {}\n\n", title);
        let body = initial_content.unwrap_or(&default_body);
        fs::write(&full, body).map_err(|e| e.to_string())?;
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
    let is_md_file = old_full.is_file()
        && old_full.extension().and_then(|s| s.to_str()) == Some("md");
    let target_rel = if is_md_file && !trimmed_new.ends_with(".md") {
        format!("{}.md", trimmed_new)
    } else {
        trimmed_new
    };
    let new_full = safe_resolve(vault_root, &target_rel)?;
    let same_case_insensitive = clean_old.to_lowercase() == target_rel.to_lowercase();
    if new_full.exists() && !same_case_insensitive {
        return Err(format!("Destination already exists: {}", target_rel));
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

    // Prefer moving to native OS Trash (fast, cross-platform, no Finder automation prompt)
    if trash::delete(&full).is_ok() && !full.exists() {
        return Ok(());
    }

    if full.is_dir() {
        fs::remove_dir_all(&full).map_err(|e| e.to_string())
    } else {
        fs::remove_file(&full).map_err(|e| e.to_string())
    }
}

fn sanitize_attachment_filename(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("imagem.png");
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "imagem.png".to_string()
    } else {
        trimmed.to_string()
    }
}

fn unique_attachment_path(dir: &Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("imagem");
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    for idx in 2..10000 {
        let next_name = if ext.is_empty() {
            format!("{}_{}", stem, idx)
        } else {
            format!("{}_{}.{}", stem, idx, ext)
        };
        let next_path = dir.join(next_name);
        if !next_path.exists() {
            return next_path;
        }
    }
    let now_nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let fallback_name = if ext.is_empty() {
        format!("{}_{}_{}", stem, std::process::id(), now_nanos)
    } else {
        format!("{}_{}_{}.{}", stem, std::process::id(), now_nanos, ext)
    };
    dir.join(fallback_name)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedAttachment {
    pub rel_path: String,
    pub file_name: String,
}

pub fn save_attachment_bytes(
    vault_root: &Path,
    attachments_folder: &str,
    filename: &str,
    bytes: &[u8],
) -> Result<SavedAttachment, String> {
    let clean_folder = attachments_folder.trim().trim_matches('/');
    let target_dir = if clean_folder.is_empty() {
        vault_root.to_path_buf()
    } else {
        safe_resolve(vault_root, clean_folder)?
    };
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create attachments folder: {}", e))?;

    let safe_name = sanitize_attachment_filename(filename);
    let final_path = unique_attachment_path(&target_dir, &safe_name);
    fs::write(&final_path, bytes).map_err(|e| format!("Failed to write attachment: {}", e))?;

    let rel_path = final_path
        .strip_prefix(vault_root)
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    let file_name = final_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&safe_name)
        .to_string();

    Ok(SavedAttachment {
        rel_path,
        file_name,
    })
}

const ALLOWED_IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif",
];

pub fn copy_attachment_from_path(
    vault_root: &Path,
    attachments_folder: &str,
    source_path: &str,
) -> Result<SavedAttachment, String> {
    let src = PathBuf::from(source_path);
    if !src.exists() || !src.is_file() {
        return Err(format!("Source file does not exist: {}", source_path));
    }
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "Unsupported attachment file type: .{}",
            if ext.is_empty() { "unknown" } else { &ext }
        ));
    }
    let bytes = fs::read(&src).map_err(|e| format!("Failed to read source image: {}", e))?;
    let filename = src
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("imagem.png");
    save_attachment_bytes(vault_root, attachments_folder, filename, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal() {
        let root = PathBuf::from("/tmp/fake_vault");
        assert!(safe_resolve(&root, "../secret.md").is_err());
        assert!(safe_resolve(&root, "Conceitos/nota.md").is_ok());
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
}
