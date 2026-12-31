pub mod dates;

use std::ffi::{OsStr, OsString};
use std::path::Path;
use std::process::Command;
use std::sync::LazyLock;
use walkdir::WalkDir;

pub const ALLOWED_IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico",
];

pub fn is_image_extension(ext: &str) -> bool {
    let lower = ext.to_ascii_lowercase();
    ALLOWED_IMAGE_EXTENSIONS.contains(&lower.as_str())
}

pub fn image_mime_type(ext: &str) -> &'static str {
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

pub fn percent_decode(input: &str) -> String {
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

pub fn walk_visible_entries(root: &Path) -> impl Iterator<Item = walkdir::DirEntry> {
    WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            !e.file_name().to_string_lossy().starts_with('.')
        })
        .filter_map(|e| e.ok())
}

pub fn spawn_and_reap(cmd: &mut Command, err_prefix: &str) -> Result<(), String> {
    let mut child = cmd.spawn().map_err(|e| format!("{}: {}", err_prefix, e))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

static EXTENDED_PATH: LazyLock<OsString> = LazyLock::new(|| {
    let base = std::env::var_os("PATH").unwrap_or_default();
    let mut paths: Vec<std::path::PathBuf> = std::env::split_paths(&base).collect();

    #[cfg(unix)]
    {
        let extras = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
        let mut prefix = Vec::new();
        for extra in extras {
            let candidate = std::path::PathBuf::from(extra);
            if !paths.iter().any(|p| p == &candidate) {
                prefix.push(candidate);
            }
        }
        if !prefix.is_empty() {
            prefix.extend(paths);
            paths = prefix;
        }
    }

    std::env::join_paths(paths).unwrap_or(base)
});

pub fn extended_path_env() -> &'static OsStr {
    EXTENDED_PATH.as_os_str()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_decodes_utf8_and_spaces() {
        assert_eq!(
            percent_decode("gr%C3%A1fico%202026.png"),
            "gráfico 2026.png"
        );
        assert_eq!(percent_decode("plain.png"), "plain.png");
        assert_eq!(percent_decode("100%ZZ.png"), "100%ZZ.png");
    }

    #[test]
    fn recognizes_all_supported_image_extensions() {
        for ext in [
            "png", "JPG", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico",
        ] {
            assert!(is_image_extension(ext), "expected {} to be allowed", ext);
        }
        for bad in ["md", "html", "js", "sh", "txt", ""] {
            assert!(!is_image_extension(bad), "expected {} to be rejected", bad);
        }
    }
}
