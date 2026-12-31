use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<FileNode>,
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
