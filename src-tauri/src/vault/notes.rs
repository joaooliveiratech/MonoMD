use super::path::{normalize_rel_path, safe_resolve};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static ATOMIC_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

pub fn read_note(vault_root: &Path, rel_path: &str) -> Result<String, String> {
    let full = safe_resolve(vault_root, rel_path)?;
    fs::read_to_string(&full).map_err(|e| format!("Failed to read note: {}", e))
}

pub fn write_atomic(target: &Path, content: &str) -> Result<(), String> {
    let is_symlink = fs::symlink_metadata(target).is_ok_and(|meta| meta.is_symlink());
    let destination = if is_symlink {
        fs::canonicalize(target).map_err(|e| format!("Failed to resolve symlink: {}", e))?
    } else {
        target.to_path_buf()
    };
    let parent = destination
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Failed to write note: missing parent folder".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let seq = ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = parent.join(format!(
        ".monomd-tmp-{}-{}-{}",
        std::process::id(),
        nanos,
        seq
    ));
    let result = fs::write(&tmp, content)
        .and_then(|()| match fs::metadata(&destination) {
            Ok(meta) => fs::set_permissions(&tmp, meta.permissions()),
            Err(_) => Ok(()),
        })
        .and_then(|()| fs::rename(&tmp, &destination));
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Failed to write note: {}", e)
    })
}

pub fn write_note(vault_root: &Path, rel_path: &str, content: &str) -> Result<(), String> {
    let full = safe_resolve(vault_root, rel_path)?;
    write_atomic(&full, content)
}

pub fn find_conflicting_content(
    vault_root: &Path,
    rel_path: &str,
    next_content: &str,
    expected: &[String],
) -> Result<Option<String>, String> {
    let full = safe_resolve(vault_root, rel_path)?;
    let bytes = match fs::read(&full) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Failed to check note before saving: {}", e)),
    };
    let is_known = |known: &str| known.as_bytes() == bytes;
    if is_known(next_content) || expected.iter().any(|known| is_known(known)) {
        return Ok(None);
    }
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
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
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&full)
        {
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
    let old_ext = old_full.extension().and_then(|s| s.to_str()).unwrap_or("");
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

    trash::delete(&full).map_err(|e| {
        format!(
            "Failed to move item to Trash (permanent deletion aborted): {}",
            e
        )
    })?;
    if full.exists() {
        return Err("Item could not be moved to Trash".to_string());
    }
    Ok(())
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
        let existing =
            fs::read_to_string(&full).map_err(|e| format!("Failed to read target note: {}", e))?;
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
