use std::fs;
use std::path::{Component, Path, PathBuf};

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
        let canon_root =
            fs::canonicalize(vault_root).map_err(|_| "Invalid vault root".to_string())?;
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
                let canon_cur =
                    fs::canonicalize(cur).map_err(|_| "Invalid path outside vault".to_string())?;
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
