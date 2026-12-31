use crate::util::extended_path_env;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex, OnceLock};

static CACHED_GIT_VERSION: OnceLock<String> = OnceLock::new();

static CLI_BIN_CACHE: LazyLock<Mutex<HashMap<String, PathBuf>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(super) fn find_cli_binary(name: &str) -> PathBuf {
    if let Ok(cache) = CLI_BIN_CACHE.lock() {
        if let Some(found) = cache.get(name) {
            return found.clone();
        }
    }
    let candidates = [
        PathBuf::from("/opt/homebrew/bin").join(name),
        PathBuf::from("/usr/local/bin").join(name),
        PathBuf::from("/usr/bin").join(name),
    ];
    for c in candidates {
        if c.exists() && c.is_file() {
            if let Ok(mut cache) = CLI_BIN_CACHE.lock() {
                cache.insert(name.to_string(), c.clone());
            }
            return c;
        }
    }
    if let Some(home) = dirs::home_dir() {
        let local_bin = home.join(".local/bin").join(name);
        if local_bin.exists() && local_bin.is_file() {
            if let Ok(mut cache) = CLI_BIN_CACHE.lock() {
                cache.insert(name.to_string(), local_bin.clone());
            }
            return local_bin;
        }
    }
    PathBuf::from(name)
}

pub(super) fn run_git_raw(vault_root: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(find_cli_binary("git"));
    cmd.current_dir(vault_root)
        .args(args)
        .env("PATH", extended_path_env())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C");

    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        cmd.env(
            "GIT_SSH_COMMAND",
            "ssh -o BatchMode=yes -o ConnectTimeout=15",
        );
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to execute git: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if output.status.success() {
        Ok(stdout)
    } else {
        let detail = if !stderr.is_empty() {
            stderr
        } else {
            stdout.trim().to_string()
        };
        Err(detail)
    }
}

pub(super) fn run_git(vault_root: &Path, args: &[&str]) -> Result<String, String> {
    run_git_raw(vault_root, args).map(|s| s.trim().to_string())
}

pub(super) fn git_version() -> Option<String> {
    if let Some(v) = CACHED_GIT_VERSION.get() {
        return Some(v.clone());
    }
    let out = Command::new(find_cli_binary("git"))
        .arg("--version")
        .env("PATH", extended_path_env())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        None
    } else {
        let _ = CACHED_GIT_VERSION.set(text.clone());
        Some(text)
    }
}

pub(super) fn validate_branch_name(branch: &str) -> Result<&str, String> {
    let b = branch.trim();
    if b.is_empty()
        || b.starts_with('-')
        || b.contains("..")
        || b.contains('\0')
        || b.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Invalid Git branch name".to_string());
    }
    Ok(b)
}
