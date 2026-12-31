use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use crate::util::spawn_and_reap;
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
        let is_dir = entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false);
        if !is_dir {
            continue;
        }
        let path = entry.path();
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

    results.sort_by_cached_key(|a| a.to_lowercase());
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
    if vp.starts_with(root) {
        return true;
    }
    match (fs::canonicalize(vp), fs::canonicalize(root)) {
        (Ok(cvp), Ok(croot)) => cvp.starts_with(croot),
        _ => false,
    }
}

const LEGACY_CLOUD_PROVIDERS: &[(&str, &str, &str, bool)] = &[
    // (kind, label, home_folder_name, always_show)
    ("onedrive", "OneDrive", "OneDrive", true),
    ("dropbox", "Dropbox", "Dropbox", true),
    ("box", "Box", "Box", false),
    ("proton_drive", "Proton Drive", "Proton Drive", false),
    ("pcloud", "pCloud Drive", "pCloud Drive", false),
    ("mega", "MEGA", "MEGA", false),
    ("nextcloud", "Nextcloud", "Nextcloud", false),
    ("syncthing", "Syncthing", "Sync", false),
];

fn classify_cloud_storage_entry(
    name: &str,
    path: &Path,
) -> Option<(String, &'static str, String, PathBuf)> {
    if let Some(account) = name.strip_prefix("GoogleDrive-") {
        let root = resolve_google_drive_content_dir(path);
        let label = if account.is_empty() {
            "Google Drive".to_string()
        } else {
            format!("Google Drive ({})", account)
        };
        Some((
            format!("google_drive:{}", account),
            "google_drive",
            label,
            root,
        ))
    } else if let Some(account) = name.strip_prefix("OneDrive-") {
        let label = if account.is_empty() || account.eq_ignore_ascii_case("Personal") {
            "OneDrive".to_string()
        } else {
            format!("OneDrive ({})", account)
        };
        Some((
            format!("onedrive:{}", account),
            "onedrive",
            label,
            path.to_path_buf(),
        ))
    } else if name == "Dropbox" || name.starts_with("Dropbox-") {
        let label = if name == "Dropbox" {
            "Dropbox".to_string()
        } else {
            name.replace('-', " ")
        };
        Some((
            format!("dropbox:{}", name),
            "dropbox",
            label,
            path.to_path_buf(),
        ))
    } else if name.starts_with("Box-") || name == "Box" {
        Some((
            format!("box:{}", name),
            "box",
            "Box".to_string(),
            path.to_path_buf(),
        ))
    } else if name.starts_with("ProtonDrive") {
        Some((
            format!("proton_drive:{}", name),
            "proton_drive",
            "Proton Drive".to_string(),
            path.to_path_buf(),
        ))
    } else {
        None
    }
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
    for sub in [
        "My Drive",
        "Meu Drive",
        "Mon Drive",
        "Mi unidad",
        "Meine Ablage",
    ] {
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

    let cloud_storage = home.join("Library").join("CloudStorage");
    let mut found_kinds = std::collections::HashSet::<&'static str>::new();

    if let Ok(entries) = fs::read_dir(&cloud_storage) {
        let mut dir_entries: Vec<(String, PathBuf)> = entries
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            .collect();
        dir_entries.sort_by_key(|a| a.0.to_lowercase());

        for (name, path) in dir_entries {
            if let Some((id, kind, label, root)) = classify_cloud_storage_entry(&name, &path) {
                found_kinds.insert(kind);
                providers.push(make_provider(id, kind, label, root, active_ref));
            }
        }
    }

    if !found_kinds.contains("google_drive") {
        let gdrive_legacy = home.join("Google Drive");
        providers.push(make_provider(
            "google_drive".to_string(),
            "google_drive",
            "Google Drive".to_string(),
            resolve_google_drive_content_dir(&gdrive_legacy),
            active_ref,
        ));
    }

    for &(kind, label, folder_name, always_show) in LEGACY_CLOUD_PROVIDERS {
        if found_kinds.contains(kind) {
            continue;
        }
        let p = home.join(folder_name);
        if always_show || (p.exists() && p.is_dir()) {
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

fn match_active_cloud_provider(vp: &Path) -> Option<(String, String, PathBuf)> {
    let home = dirs::home_dir()?;
    let canon_vp = fs::canonicalize(vp).unwrap_or_else(|_| vp.to_path_buf());
    let matches_root = |root: &Path| {
        if vp.starts_with(root) || canon_vp.starts_with(root) {
            return true;
        }
        fs::canonicalize(root)
            .map(|cr| canon_vp.starts_with(&cr))
            .unwrap_or(false)
    };

    let icloud_root = home
        .join("Library")
        .join("Mobile Documents")
        .join("com~apple~CloudDocs");
    if matches_root(&icloud_root) {
        return Some((
            "icloud".to_string(),
            "iCloud Drive".to_string(),
            icloud_root,
        ));
    }

    let cloud_storage = home.join("Library").join("CloudStorage");
    let canon_cloud_storage =
        fs::canonicalize(&cloud_storage).unwrap_or_else(|_| cloud_storage.clone());
    if let Ok(rel) = vp
        .strip_prefix(&cloud_storage)
        .or_else(|_| canon_vp.strip_prefix(&canon_cloud_storage))
    {
        if let Some(first_comp) = rel.components().next() {
            let folder_name = first_comp.as_os_str().to_string_lossy();
            let folder_path = cloud_storage.join(first_comp.as_os_str());
            if let Some((_, kind, label, root)) =
                classify_cloud_storage_entry(&folder_name, &folder_path)
            {
                return Some((kind.to_string(), label, root));
            }
        }
    }

    let gdrive_legacy = resolve_google_drive_content_dir(&home.join("Google Drive"));
    if matches_root(&gdrive_legacy) {
        return Some((
            "google_drive".to_string(),
            "Google Drive".to_string(),
            gdrive_legacy,
        ));
    }

    for &(kind, label, folder_name, _) in LEGACY_CLOUD_PROVIDERS {
        let root = home.join(folder_name);
        if matches_root(&root) {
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
            .filter_entry(|e| e.depth() == 0 || e.file_name() != ".git")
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
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") || trimmed == "." {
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
    let canon_src = fs::canonicalize(&src).unwrap_or_else(|_| src.clone());
    let canon_root = fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
    let dst = root.join(&clean_name);
    let canon_dst = canon_root.join(&clean_name);

    if dst == src || canon_dst == canon_src {
        return Err("Destination vault is the same as the current vault".to_string());
    }
    if dst.starts_with(&src) || canon_dst.starts_with(&canon_src) {
        return Err("Destination cannot be inside the current vault".to_string());
    }

    fs::create_dir_all(&dst).map_err(|e| format!("Failed to create destination folder: {}", e))?;

    for entry in WalkDir::new(&src).into_iter().filter_entry(|e| {
        let name = e.file_name().to_string_lossy();
        if e.depth() == 0 {
            return true;
        }
        if !name.starts_with('.') {
            return true;
        }
        // Preserve MonoMD vault-local JSON data files (e.g. .monomd-flashcards.json)
        e.depth() == 1 && name.starts_with(".monomd-") && name.ends_with(".json")
    }) {
        let entry = entry.map_err(|e| format!("Failed to read vault during migration: {}", e))?;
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
                fs::copy(path, &target_path)
                    .map_err(|e| format!("Failed to copy {} to cloud: {}", rel.display(), e))?;
            }
        }
    }

    Ok(dst.to_string_lossy().to_string())
}

fn ensure_not_protected_folder(canon_target: &Path, action: &str) -> Result<(), String> {
    if canon_target.parent().is_none() {
        return Err(format!("Refusing to {} filesystem root", action));
    }
    let system_protected = [
        "/Applications",
        "/Users",
        "/System",
        "/Library",
        "/etc",
        "/usr",
        "/bin",
        "/sbin",
        "/var",
        "/opt",
        "/tmp",
    ];
    for p in system_protected {
        let cp = fs::canonicalize(p).unwrap_or_else(|_| PathBuf::from(p));
        if canon_target == cp {
            return Err(format!("Refusing to {} a protected system folder", action));
        }
    }
    if let Some(home) = dirs::home_dir() {
        let canon_home = fs::canonicalize(&home).unwrap_or(home);
        let protected = [
            canon_home.clone(),
            canon_home.join("Documents"),
            canon_home.join("Desktop"),
            canon_home.join("Downloads"),
            canon_home.join("Library"),
            canon_home.join("Movies"),
            canon_home.join("Music"),
            canon_home.join("Pictures"),
            canon_home.join(".ssh"),
            canon_home.join(".gnupg"),
            canon_home.join(".config"),
            canon_home.join(".aws"),
        ];
        if protected.iter().any(|p| {
            let cp = fs::canonicalize(p).unwrap_or_else(|_| p.clone());
            canon_target == cp
        }) {
            return Err(format!("Refusing to {} a protected system folder", action));
        }
        if canon_target.parent() == Some(canon_home.as_path())
            && canon_target
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.starts_with('.'))
                .unwrap_or(false)
        {
            return Err(format!("Refusing to {} a hidden home directory", action));
        }
    }
    if let Some((_, _, provider_root)) = match_active_cloud_provider(canon_target) {
        let cp = fs::canonicalize(&provider_root).unwrap_or(provider_root);
        if cp == canon_target {
            return Err(format!(
                "Refusing to {} a cloud provider root folder",
                action
            ));
        }
    }
    Ok(())
}

pub fn rename_vault_folder(vault_path: &str, new_name: &str) -> Result<String, String> {
    let src = PathBuf::from(vault_path);
    if !src.exists() || !src.is_dir() {
        return Err(format!("Vault folder does not exist: {}", vault_path));
    }
    let canon_src = fs::canonicalize(&src).unwrap_or_else(|_| src.clone());
    ensure_not_protected_folder(&canon_src, "rename")?;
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

    if dst.exists() {
        let same_underlying =
            same_case_insensitive && fs::canonicalize(&src).ok() == fs::canonicalize(&dst).ok();
        if !same_underlying {
            return Err(format!("A folder named '{}' already exists", clean_name));
        }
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
    ensure_not_protected_folder(&canon_target, "delete")?;

    trash::delete(&canon_target).map_err(|e| {
        format!(
            "Failed to move vault to Trash (permanent deletion aborted): {}",
            e
        )
    })?;
    if target.exists() {
        return Err("Vault folder could not be moved to Trash".to_string());
    }
    Ok(())
}

pub fn reveal_in_file_manager(path: &str) -> Result<(), String> {
    let target = PathBuf::from(path);
    if !target.exists() {
        return Err(format!("Path does not exist: {}", path));
    }
    #[cfg(target_os = "macos")]
    {
        let ext_lower = target
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let is_bundle = matches!(
            ext_lower.as_str(),
            "app" | "bundle" | "framework" | "pkg" | "kext" | "plugin"
        );
        let is_plain_dir = target.is_dir() && !is_bundle;
        let mut cmd = std::process::Command::new("open");
        if !is_plain_dir {
            cmd.arg("-R");
        }
        cmd.arg(&target);
        spawn_and_reap(&mut cmd, "Failed to open Finder")
    }
    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer");
        if target.is_file() {
            cmd.arg(format!("/select,{}", target.display()));
        } else {
            cmd.arg(&target);
        }
        return spawn_and_reap(&mut cmd, "Failed to open Explorer");
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let open_dir = if target.is_dir() {
            target.as_path()
        } else {
            target.parent().unwrap_or(target.as_path())
        };
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(open_dir);
        return spawn_and_reap(&mut cmd, "Failed to open file manager");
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
        let mut cmd = std::process::Command::new("open");
        cmd.arg(trimmed);
        spawn_and_reap(&mut cmd, "Failed to open browser")
    }
    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("rundll32");
        cmd.args(["url.dll,FileProtocolHandler", trimmed]);
        return spawn_and_reap(&mut cmd, "Failed to open browser");
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(trimmed);
        return spawn_and_reap(&mut cmd, "Failed to open browser");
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
        fs::write(src.join(".monomd-flashcards.json"), "{\"cards\":{}}").unwrap();

        let created =
            create_cloud_vault(cloud_root.to_str().unwrap(), "FreshVault", Some("en")).unwrap();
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
        assert_eq!(
            fs::read_to_string(Path::new(&migrated).join(".monomd-flashcards.json")).unwrap(),
            "{\"cards\":{}}"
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
        assert!(
            validate_external_url("https://example.com\nopen /Applications/Calculator.app")
                .is_err()
        );
    }
}
