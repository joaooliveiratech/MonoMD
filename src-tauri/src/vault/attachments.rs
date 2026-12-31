use super::path::{normalize_rel_path, safe_resolve};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedAttachment {
    pub rel_path: String,
    pub file_name: String,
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
    let try_open = |p: &Path| fs::OpenOptions::new().write(true).create_new(true).open(p);
    let candidate = dir.join(filename);
    match try_open(&candidate) {
        Ok(file) => return Ok((candidate, file)),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(format!("Failed to create attachment: {}", e)),
    }

    let path = Path::new(filename);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("image");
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
    let file =
        try_open(&fallback_path).map_err(|e| format!("Failed to create attachment: {}", e))?;
    Ok((fallback_path, file))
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
