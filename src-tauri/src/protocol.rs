use crate::util::{image_mime_type, is_image_extension, percent_decode};
use crate::vault::safe_resolve;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

const MAX_ASSET_BYTES: u64 = 50 * 1024 * 1024;

fn empty_response(status: u16) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .body(Vec::new())
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

pub fn etag_matches(if_none_match: &str, current_etag: &str) -> bool {
    let trimmed = if_none_match.trim();
    if trimmed == "*" {
        return true;
    }
    let clean_current = current_etag.trim().trim_start_matches("W/");
    trimmed.split(',').any(|part| {
        let candidate = part.trim().trim_start_matches("W/");
        candidate == clean_current
    })
}

pub fn serve_vault_asset(
    protocol_vault: &Arc<Mutex<Option<PathBuf>>>,
    method: &str,
    raw_path: &str,
    if_none_match: Option<&str>,
) -> tauri::http::Response<Vec<u8>> {
    let is_head = method.eq_ignore_ascii_case("HEAD");
    if !is_head && !method.eq_ignore_ascii_case("GET") {
        return empty_response(405);
    }

    let decoded_rel = percent_decode(raw_path);
    let vault_opt = protocol_vault.lock().ok().and_then(|g| g.clone());
    let Some(vault_root) = vault_opt else {
        return empty_response(404);
    };

    let Ok(full_path) = safe_resolve(&vault_root, &decoded_rel) else {
        return empty_response(403);
    };

    let ext = full_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    if !is_image_extension(&ext) {
        return empty_response(403);
    }

    let Ok(meta) = std::fs::metadata(&full_path) else {
        return empty_response(404);
    };
    if !meta.is_file() {
        return empty_response(403);
    }
    if meta.len() > MAX_ASSET_BYTES {
        return empty_response(413);
    }

    let mtime_nanos = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let cur_etag = format!("\"{:x}-{:x}\"", meta.len(), mtime_nanos);

    if let Some(req_etag) = if_none_match {
        if etag_matches(req_etag, &cur_etag) {
            return tauri::http::Response::builder()
                .status(304)
                .header("ETag", cur_etag.as_str())
                .header("Cache-Control", "no-cache")
                .body(Vec::new())
                .unwrap_or_else(|_| empty_response(304));
        }
    }

    let body = if is_head {
        Vec::new()
    } else {
        match std::fs::read(&full_path) {
            Ok(bytes) => bytes,
            Err(_) => return empty_response(404),
        }
    };

    let mut builder = tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", image_mime_type(&ext))
        .header("Content-Length", meta.len().to_string())
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-cache")
        .header("ETag", cur_etag.as_str());
    if ext.eq_ignore_ascii_case("svg") {
        builder = builder.header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'",
        );
    }
    builder.body(body).unwrap_or_else(|_| empty_response(500))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_strong_weak_list_and_wildcard_etags() {
        assert!(etag_matches("\"a-b\"", "\"a-b\""));
        assert!(etag_matches("W/\"a-b\"", "\"a-b\""));
        assert!(etag_matches("\"x-y\", W/\"a-b\"", "\"a-b\""));
        assert!(etag_matches("*", "\"a-b\""));
        assert!(!etag_matches("\"other\"", "\"a-b\""));
    }

    #[test]
    fn enforces_vault_confinement_and_image_allowlist() {
        let dir = std::env::temp_dir().join("monomd_test_protocol");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(dir.join("assets/pic.png"), b"\x89PNG\r\n").unwrap();
        std::fs::write(dir.join("secret.md"), b"# Secret").unwrap();

        let active = Arc::new(Mutex::new(Some(dir.clone())));

        let ok = serve_vault_asset(&active, "GET", "assets/pic.png", None);
        assert_eq!(ok.status(), 200);
        assert_eq!(ok.body(), b"\x89PNG\r\n");

        let etag = ok
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .unwrap()
            .to_string();
        let not_mod = serve_vault_asset(&active, "GET", "assets/pic.png", Some(&etag));
        assert_eq!(not_mod.status(), 304);

        let head = serve_vault_asset(&active, "HEAD", "assets/pic.png", None);
        assert_eq!(head.status(), 200);
        assert!(head.body().is_empty());

        assert_eq!(serve_vault_asset(&active, "POST", "assets/pic.png", None).status(), 405);
        assert_eq!(serve_vault_asset(&active, "GET", "secret.md", None).status(), 403);
        assert_eq!(serve_vault_asset(&active, "GET", "../etc/passwd.png", None).status(), 403);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
