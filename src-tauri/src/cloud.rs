use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use crate::vault::ensure_starter_vault;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudProviderInfo {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub root_path: String,
    pub available: bool,
    pub is_active: bool,
    pub suggested_vault_path: String,
    pub existing_vaults: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActiveCloudStatus {
    pub is_cloud: bool,
    pub provider_kind: String,
    pub provider_name: String,
    pub root_path: Option<String>,
    pub evicted_icloud_count: usize,
}

fn find_candidate_vaults(root: &Path) -> Vec<String> {
    let mut results = Vec::new();
    let Ok(entries) = fs::read_dir(root) else {
        return results;
    };

    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let lower = name.to_lowercase();
        let looks_like_vault = lower.contains("monomd")
            || lower.contains("vault")
            || lower.contains("obsidian")
            || lower.contains("notes")
            || lower.contains("notas")
            || has_markdown_files_shallow(&path);

        if looks_like_vault {
            results.push(path.to_string_lossy().to_string());
        }
    }

    results.sort_by_key(|a| a.to_lowercase());
    results.truncate(12);
    results
}

fn has_markdown_files_shallow(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    for entry in entries.filter_map(|e| e.ok()).take(40) {
        let p = entry.path();
        if p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("md") {
            return true;
        }
    }
    false
}

fn path_is_inside(vault_path: Option<&Path>, root: &Path) -> bool {
    let Some(vp) = vault_path else {
        return false;
    };
    vp.starts_with(root)
}

fn make_provider(
    id: String,
    kind: &str,
    name: String,
    root: PathBuf,
    active_vault: Option<&Path>,
) -> CloudProviderInfo {
    let available = root.exists() && root.is_dir();
    let is_active = available && path_is_inside(active_vault, &root);
    let existing_vaults = if available {
        find_candidate_vaults(&root)
    } else {
        Vec::new()
    };
    let suggested_vault_path = root.join("MonoMdVault").to_string_lossy().to_string();
    CloudProviderInfo {
        id,
        kind: kind.to_string(),
        name,
        root_path: root.to_string_lossy().to_string(),
        available,
        is_active,
        suggested_vault_path,
        existing_vaults,
    }
}

fn resolve_google_drive_content_dir(base: &Path) -> PathBuf {
    for sub in ["My Drive", "Meu Drive", "Mon Drive", "Mi unidad", "Meine Ablage"] {
        let candidate = base.join(sub);
        if candidate.exists() && candidate.is_dir() {
            return candidate;
        }
    }
    base.to_path_buf()
}

pub fn detect_cloud_providers(active_vault_path: Option<&str>) -> Vec<CloudProviderInfo> {
    let active_vp = active_vault_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let active_ref = active_vp.as_deref();

    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };

    let mut providers: Vec<CloudProviderInfo> = Vec::new();

    // 1. iCloud Drive (macOS)
    let icloud_root = home
        .join("Library")
        .join("Mobile Documents")
        .join("com~apple~CloudDocs");
    providers.push(make_provider(
        "icloud".to_string(),
        "icloud",
        "iCloud Drive".to_string(),
        icloud_root,
        active_ref,
    ));

    // Scan macOS File Provider ~/Library/CloudStorage
    let cloud_storage = home.join("Library").join("CloudStorage");
    let mut found_gdrive = false;
    let mut found_onedrive = false;
    let mut found_dropbox = false;
    let mut found_box = false;
    let mut found_proton = false;

    if let Ok(entries) = fs::read_dir(&cloud_storage) {
        let mut dir_entries: Vec<(String, PathBuf)> = entries
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            .collect();
        dir_entries.sort_by_key(|a| a.0.to_lowercase());

        for (name, path) in dir_entries {
            if let Some(account) = name.strip_prefix("GoogleDrive-") {
                found_gdrive = true;
                let root = resolve_google_drive_content_dir(&path);
                let label = if account.is_empty() {
                    "Google Drive".to_string()
                } else {
                    format!("Google Drive ({})", account)
                };
                providers.push(make_provider(
                    format!("google_drive:{}", account),
                    "google_drive",
                    label,
                    root,
                    active_ref,
                ));
            } else if let Some(account) = name.strip_prefix("OneDrive-") {
                found_onedrive = true;
                let label = if account.is_empty() || account.eq_ignore_ascii_case("Personal") {
                    "OneDrive".to_string()
                } else {
                    format!("OneDrive ({})", account)
                };
                providers.push(make_provider(
                    format!("onedrive:{}", account),
                    "onedrive",
                    label,
                    path,
                    active_ref,
                ));
            } else if name == "Dropbox" || name.starts_with("Dropbox-") {
                found_dropbox = true;
                let label = if name == "Dropbox" {
                    "Dropbox".to_string()
                } else {
                    name.replace('-', " ")
                };
                providers.push(make_provider(
                    format!("dropbox:{}", name),
                    "dropbox",
                    label,
                    path,
                    active_ref,
                ));
            } else if name.starts_with("Box-") || name == "Box" {
                found_box = true;
                providers.push(make_provider(
                    format!("box:{}", name),
                    "box",
                    "Box".to_string(),
                    path,
                    active_ref,
                ));
            } else if name.starts_with("ProtonDrive") {
                found_proton = true;
                providers.push(make_provider(
                    format!("proton_drive:{}", name),
                    "proton_drive",
                    "Proton Drive".to_string(),
                    path,
                    active_ref,
                ));
            }
        }
    }

    // Legacy / cross-platform fallbacks
    if !found_gdrive {
        let gdrive_legacy = home.join("Google Drive");
        providers.push(make_provider(
            "google_drive".to_string(),
            "google_drive",
            "Google Drive".to_string(),
            resolve_google_drive_content_dir(&gdrive_legacy),
            active_ref,
        ));
    }

    if !found_onedrive {
        providers.push(make_provider(
            "onedrive".to_string(),
            "onedrive",
            "OneDrive".to_string(),
            home.join("OneDrive"),
            active_ref,
        ));
    }

    if !found_dropbox {
        providers.push(make_provider(
            "dropbox".to_string(),
            "dropbox",
            "Dropbox".to_string(),
            home.join("Dropbox"),
            active_ref,
        ));
    }

    if !found_box {
        let box_path = home.join("Box");
        if box_path.exists() {
            providers.push(make_provider(
                "box".to_string(),
                "box",
                "Box".to_string(),
                box_path,
                active_ref,
            ));
        }
    }

    if !found_proton {
        let proton_path = home.join("Proton Drive");
        if proton_path.exists() {
            providers.push(make_provider(
                "proton_drive".to_string(),
                "proton_drive",
                "Proton Drive".to_string(),
                proton_path,
                active_ref,
            ));
        }
    }

    // Additional popular cloud sync folders (shown if installed on disk)
    for (kind, label, folder_name) in [
        ("pcloud", "pCloud Drive", "pCloud Drive"),
        ("mega", "MEGA", "MEGA"),
        ("nextcloud", "Nextcloud", "Nextcloud"),
        ("syncthing", "Syncthing", "Sync"),
    ] {
        let p = home.join(folder_name);
        if p.exists() && p.is_dir() {
            providers.push(make_provider(
                kind.to_string(),
                kind,
                label.to_string(),
                p,
                active_ref,
            ));
        }
    }

    providers
}

/// Fast path: matches `vault_path` directly against known cloud roots without scanning all
/// providers or listing candidate vaults across disk.
fn match_active_cloud_provider(vp: &Path) -> Option<(String, String, PathBuf)> {
    let home = dirs::home_dir()?;

    // 1. iCloud Drive (macOS)
    let icloud_root = home
        .join("Library")
        .join("Mobile Documents")
        .join("com~apple~CloudDocs");
    if vp.starts_with(&icloud_root) {
        return Some(("icloud".to_string(), "iCloud Drive".to_string(), icloud_root));
    }

    // 2. macOS File Provider ~/Library/CloudStorage/<Provider>
    let cloud_storage = home.join("Library").join("CloudStorage");
    if let Ok(rel) = vp.strip_prefix(&cloud_storage) {
        if let Some(first_comp) = rel.components().next() {
            let folder_name = first_comp.as_os_str().to_string_lossy();
            let folder_path = cloud_storage.join(first_comp.as_os_str());
            if let Some(account) = folder_name.strip_prefix("GoogleDrive-") {
                let root = resolve_google_drive_content_dir(&folder_path);
                let label = if account.is_empty() {
                    "Google Drive".to_string()
                } else {
                    format!("Google Drive ({})", account)
                };
                return Some(("google_drive".to_string(), label, root));
            } else if let Some(account) = folder_name.strip_prefix("OneDrive-") {
                let label = if account.is_empty() || account.eq_ignore_ascii_case("Personal") {
                    "OneDrive".to_string()
                } else {
                    format!("OneDrive ({})", account)
                };
                return Some(("onedrive".to_string(), label, folder_path));
            } else if folder_name == "Dropbox" || folder_name.starts_with("Dropbox-") {
                let label = if folder_name == "Dropbox" {
                    "Dropbox".to_string()
                } else {
                    folder_name.replace('-', " ")
                };
                return Some(("dropbox".to_string(), label, folder_path));
            } else if folder_name == "Box" || folder_name.starts_with("Box-") {
                return Some(("box".to_string(), "Box".to_string(), folder_path));
            } else if folder_name.starts_with("ProtonDrive") {
                return Some((
                    "proton_drive".to_string(),
                    "Proton Drive".to_string(),
                    folder_path,
                ));
            }
        }
    }

    // 3. Legacy / cross-platform direct folders under $HOME
    let gdrive_legacy = resolve_google_drive_content_dir(&home.join("Google Drive"));
    if vp.starts_with(&gdrive_legacy) {
        return Some((
            "google_drive".to_string(),
            "Google Drive".to_string(),
            gdrive_legacy,
        ));
    }

    for (kind, label, folder_name) in [
        ("onedrive", "OneDrive", "OneDrive"),
        ("dropbox", "Dropbox", "Dropbox"),
        ("box", "Box", "Box"),
        ("proton_drive", "Proton Drive", "Proton Drive"),
        ("pcloud", "pCloud Drive", "pCloud Drive"),
        ("mega", "MEGA", "MEGA"),
        ("nextcloud", "Nextcloud", "Nextcloud"),
        ("syncthing", "Syncthing", "Sync"),
    ] {
        let root = home.join(folder_name);
        if vp.starts_with(&root) {
            return Some((kind.to_string(), label.to_string(), root));
        }
    }

    None
}

pub fn get_active_cloud_status(vault_path: &str) -> ActiveCloudStatus {
    let vp = Path::new(vault_path);
    let matched = match_active_cloud_provider(vp);

    let mut evicted_icloud_count = 0usize;
    if matched
        .as_ref()
        .map(|(kind, _, _)| kind == "icloud")
        .unwrap_or(false)
        && vp.exists()
    {
        for entry in WalkDir::new(vp)
            .max_depth(5)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if entry.file_type().is_file() {
                let name = entry.file_name().to_string_lossy();
                if name.starts_with('.') && name.ends_with(".md.icloud") {
                    evicted_icloud_count += 1;
                }
            }
        }
    }

    if let Some((kind, name, root)) = matched {
        ActiveCloudStatus {
            is_cloud: true,
            provider_kind: kind,
            provider_name: name,
            root_path: Some(root.to_string_lossy().to_string()),
            evicted_icloud_count,
        }
    } else {
        ActiveCloudStatus {
            is_cloud: false,
            provider_kind: "local".to_string(),
            provider_name: "Local".to_string(),
            root_path: None,
            evicted_icloud_count: 0,
        }
    }
}

fn sanitize_vault_folder_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Vault name cannot be empty".to_string());
    }
    if trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed == "."
    {
        return Err("Invalid vault folder name".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn create_cloud_vault(
    provider_root: &str,
    vault_name: &str,
    lang: Option<&str>,
) -> Result<String, String> {
    let root = PathBuf::from(provider_root);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Cloud folder does not exist: {}", provider_root));
    }
    let clean_name = sanitize_vault_folder_name(vault_name)?;
    let target = root.join(clean_name);
    ensure_starter_vault(&target, lang)?;
    Ok(target.to_string_lossy().to_string())
}

pub fn migrate_vault_to_cloud(
    source_vault: &str,
    provider_root: &str,
    vault_name: &str,
) -> Result<String, String> {
    let src = PathBuf::from(source_vault);
    if !src.exists() || !src.is_dir() {
        return Err(format!("Source vault does not exist: {}", source_vault));
    }
    let root = PathBuf::from(provider_root);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Cloud folder does not exist: {}", provider_root));
    }
    let clean_name = sanitize_vault_folder_name(vault_name)?;
    let dst = root.join(clean_name);

    if dst == src {
        return Err("Destination vault is the same as the current vault".to_string());
    }
    if dst.starts_with(&src) {
        return Err("Destination cannot be inside the current vault".to_string());
    }

    fs::create_dir_all(&dst).map_err(|e| format!("Failed to create destination folder: {}", e))?;

    for entry in WalkDir::new(&src)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            e.depth() == 0 || !name.starts_with('.')
        })
        .filter_map(|e| e.ok())
    {
        let path = entry.path();
        if path == src {
            continue;
        }
        let rel = match path.strip_prefix(&src) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let target_path = dst.join(rel);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&target_path).map_err(|e| e.to_string())?;
        } else if entry.file_type().is_file() {
            if let Some(parent) = target_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            if !target_path.exists() {
                fs::copy(path, &target_path).map_err(|e| {
                    format!("Failed to copy {} to cloud: {}", rel.display(), e)
                })?;
            }
        }
    }

    Ok(dst.to_string_lossy().to_string())
}

pub fn rename_vault_folder(vault_path: &str, new_name: &str) -> Result<String, String> {
    let src = PathBuf::from(vault_path);
    if !src.exists() || !src.is_dir() {
        return Err(format!("Vault folder does not exist: {}", vault_path));
    }
    let clean_name = sanitize_vault_folder_name(new_name)?;
    let parent = src
        .parent()
        .ok_or_else(|| "Cannot rename root directory".to_string())?;
    let dst = parent.join(&clean_name);

    let same_case_insensitive = src
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.eq_ignore_ascii_case(&clean_name))
        .unwrap_or(false);

    if dst.exists() && !same_case_insensitive {
        return Err(format!("A folder named '{}' already exists", clean_name));
    }

    fs::rename(&src, &dst).map_err(|e| format!("Failed to rename vault: {}", e))?;
    Ok(dst.to_string_lossy().to_string())
}

pub fn delete_vault_folder(vault_path: &str) -> Result<(), String> {
    let target = PathBuf::from(vault_path);
    if !target.exists() || !target.is_dir() {
        return Err(format!("Vault folder does not exist: {}", vault_path));
    }
    let canon_target = fs::canonicalize(&target).unwrap_or_else(|_| target.clone());

    // Safety guard: refuse to delete home directory, protected system dirs, root, or a cloud provider root itself
    if let Some(home) = dirs::home_dir() {
        let canon_home = fs::canonicalize(&home).unwrap_or(home);
        let protected = [
            canon_home.clone(),
            canon_home.join("Documents"),
            canon_home.join("Desktop"),
            canon_home.join("Downloads"),
            canon_home.join("Library"),
            canon_home.join(".ssh"),
            canon_home.join(".gnupg"),
            canon_home.join(".config"),
            canon_home.join(".aws"),
            PathBuf::from("/Applications"),
            PathBuf::from("/Users"),
        ];
        if protected.iter().any(|p| {
            let cp = fs::canonicalize(p).unwrap_or_else(|_| p.clone());
            canon_target == cp
        }) {
            return Err("Refusing to delete a protected system folder".to_string());
        }
        // Also refuse to delete hidden dot-directories directly inside $HOME
        if canon_target.parent() == Some(canon_home.as_path())
            && canon_target
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.starts_with('.'))
                .unwrap_or(false)
        {
            return Err("Refusing to delete a hidden home directory".to_string());
        }
    }
    if canon_target.parent().is_none() {
        return Err("Refusing to delete filesystem root".to_string());
    }
    let providers = detect_cloud_providers(None);
    if providers.iter().any(|p| {
        let cp = fs::canonicalize(&p.root_path).unwrap_or_else(|_| PathBuf::from(&p.root_path));
        cp == canon_target
    }) {
        return Err("Refusing to delete a cloud provider root folder".to_string());
    }

    // Prefer native OS Trash (fast, cross-platform, no Finder automation prompt), fallback to remove_dir_all
    if trash::delete(&canon_target).is_ok() && !target.exists() {
        return Ok(());
    }

    fs::remove_dir_all(&target).map_err(|e| format!("Failed to remove vault folder: {}", e))
}

pub fn reveal_in_file_manager(path: &str) -> Result<(), String> {
    let target = PathBuf::from(path);
    if !target.exists() {
        return Err(format!("Path does not exist: {}", path));
    }
    #[cfg(target_os = "macos")]
    {
        // Use `open -R` for files and macOS bundles (.app, .pkg, etc.) so items are revealed in Finder, never executed.
        let is_plain_dir = target.is_dir() && target.extension().is_none();
        let mut cmd = std::process::Command::new("open");
        if !is_plain_dir {
            cmd.arg("-R");
        }
        cmd.arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {}", e))?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer");
        if target.is_file() {
            cmd.arg(format!("/select,{}", target.display()));
        } else {
            cmd.arg(&target);
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let open_dir = if target.is_dir() {
            target.as_path()
        } else {
            target.parent().unwrap_or(target.as_path())
        };
        std::process::Command::new("xdg-open")
            .arg(open_dir)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {}", e))?;
        return Ok(());
    }
}

pub fn validate_external_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("URL cannot be empty".to_string());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL contains invalid whitespace or control characters".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let allowed = lower.starts_with("https://")
        || lower.starts_with("http://")
        || (lower.starts_with("mailto:") && trimmed.len() > "mailto:".len());
    if !allowed {
        return Err("Only http, https, and mailto URLs are allowed".to_string());
    }
    Ok(trimmed)
}

pub fn open_external_url(url: &str) -> Result<(), String> {
    let trimmed = validate_external_url(url)?;
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
        return Ok(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_and_migrates_cloud_vault_safely() {
        let base = std::env::temp_dir().join("monomd_test_cloud");
        let _ = fs::remove_dir_all(&base);
        let src = base.join("LocalVault");
        let cloud_root = base.join("FakeCloud");
        fs::create_dir_all(src.join("Notes")).unwrap();
        fs::create_dir_all(&cloud_root).unwrap();
        fs::write(src.join("Notes/Hello.md"), "# Hello").unwrap();

        let created = create_cloud_vault(
            cloud_root.to_str().unwrap(),
            "FreshVault",
            Some("en"),
        )
        .unwrap();
        assert!(Path::new(&created).join("Welcome to MonoMD.md").exists());

        let migrated = migrate_vault_to_cloud(
            src.to_str().unwrap(),
            cloud_root.to_str().unwrap(),
            "MigratedVault",
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(Path::new(&migrated).join("Notes/Hello.md")).unwrap(),
            "# Hello"
        );

        assert!(create_cloud_vault(cloud_root.to_str().unwrap(), "../escape", Some("en")).is_err());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn validates_external_urls_strictly() {
        assert_eq!(
            validate_external_url(" https://example.com/path?a=1&b=2 ").unwrap(),
            "https://example.com/path?a=1&b=2"
        );
        assert!(validate_external_url("http://localhost:3000").is_ok());
        assert!(validate_external_url("mailto:user@example.com").is_ok());
        assert!(validate_external_url("").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("https://example.com/a b").is_err());
        assert!(validate_external_url("https://example.com\nopen /Applications/Calculator.app").is_err());
    }
}
