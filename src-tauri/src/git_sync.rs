use crate::util::extended_path_env;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex, OnceLock};

static CACHED_GIT_VERSION: OnceLock<String> = OnceLock::new();
static CLI_BIN_CACHE: LazyLock<Mutex<HashMap<String, PathBuf>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteRepoItem {
    pub name: String,
    pub full_name: String,
    pub url: String,
    pub is_private: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GitAccountInfo {
    pub username: String,
    pub host: String,
    pub active: bool,
    pub protocol: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitProviderAuth {
    pub provider: String,
    pub cli_installed: bool,
    pub authenticated: bool,
    pub username: Option<String>,
    pub protocol: Option<String>,
    pub author_name: Option<String>,
    pub author_email: Option<String>,
    pub signing_keys: Vec<String>,
    pub suggested_signing_key: Option<String>,
    pub accounts: Vec<GitAccountInfo>,
    pub repos: Vec<RemoteRepoItem>,
}

fn find_cli_binary(name: &str) -> PathBuf {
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitFileChange {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitCommitInfo {
    pub hash: String,
    pub message: String,
    pub date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitStatus {
    pub git_available: bool,
    pub git_version: Option<String>,
    pub is_repo: bool,
    pub branch: String,
    pub remote_url: Option<String>,
    pub provider: String,
    pub has_remote: bool,
    pub changed_files: Vec<GitFileChange>,
    pub ahead: usize,
    pub behind: usize,
    pub local_author_name: Option<String>,
    pub local_author_email: Option<String>,
    pub local_signing_key: Option<String>,
    pub recent_commits: Vec<GitCommitInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitSyncResult {
    pub committed: bool,
    pub pushed: bool,
    pub pulled: bool,
    pub commit_hash: Option<String>,
    pub summary: String,
}

pub fn detect_git_provider(url: &str) -> String {
    let lower = url.trim().to_lowercase();
    if lower.is_empty() {
        return "none".to_string();
    }
    if lower.contains("github.com") {
        "github".to_string()
    } else if lower.contains("gitlab.com") || lower.contains("gitlab.") {
        "gitlab".to_string()
    } else if lower.contains("bitbucket.org") || lower.contains("bitbucket.") {
        "bitbucket".to_string()
    } else if lower.contains("codeberg.org") {
        "codeberg".to_string()
    } else if lower.contains("gitea") || lower.contains("forgejo") {
        "gitea".to_string()
    } else {
        "custom".to_string()
    }
}

fn run_git_raw(vault_root: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(find_cli_binary("git"));
    cmd.current_dir(vault_root)
        .args(args)
        .env("PATH", extended_path_env())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C");

    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=15");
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

fn run_git(vault_root: &Path, args: &[&str]) -> Result<String, String> {
    run_git_raw(vault_root, args).map(|s| s.trim().to_string())
}

fn git_version() -> Option<String> {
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

struct ParsedPorcelainV2 {
    branch: String,
    ahead: usize,
    behind: usize,
    has_upstream: bool,
    changed_files: Vec<GitFileChange>,
}

fn classify_xy_status(xy: &str) -> &'static str {
    if xy.contains('U') {
        "conflict"
    } else if xy.contains('A') {
        "added"
    } else if xy.contains('D') {
        "deleted"
    } else if xy.contains('R') {
        "renamed"
    } else {
        "modified"
    }
}

fn parse_porcelain_v2_status(raw: &str) -> ParsedPorcelainV2 {
    let mut branch = String::new();
    let mut ahead = 0usize;
    let mut behind = 0usize;
    let mut has_upstream = false;
    let mut changed_files = Vec::new();

    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("# branch.head ") {
            let b = rest.trim();
            branch = if b == "(detached)" {
                "HEAD".to_string()
            } else {
                b.to_string()
            };
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            has_upstream = true;
            for part in rest.split_whitespace() {
                if let Some(a) = part.strip_prefix('+') {
                    ahead = a.parse::<usize>().unwrap_or(0);
                } else if let Some(b) = part.strip_prefix('-') {
                    behind = b.parse::<usize>().unwrap_or(0);
                }
            }
        } else if let Some(rest) = line.strip_prefix("1 ") {
            let mut parts = rest.splitn(8, ' ');
            let xy = parts.next().unwrap_or("..");
            if let Some(path) = parts.nth(6) {
                changed_files.push(GitFileChange {
                    status: classify_xy_status(xy).to_string(),
                    path: path.trim().trim_matches('"').to_string(),
                });
            }
        } else if let Some(rest) = line.strip_prefix("2 ") {
            let mut parts = rest.splitn(9, ' ');
            let xy = parts.next().unwrap_or("R.");
            if let Some(paths) = parts.nth(7) {
                let target_path = paths.split('\t').next().unwrap_or(paths);
                changed_files.push(GitFileChange {
                    status: classify_xy_status(xy).to_string(),
                    path: target_path.trim().trim_matches('"').to_string(),
                });
            }
        } else if let Some(rest) = line.strip_prefix("u ") {
            let mut parts = rest.splitn(10, ' ');
            if let Some(path) = parts.nth(9) {
                changed_files.push(GitFileChange {
                    status: "conflict".to_string(),
                    path: path.trim().trim_matches('"').to_string(),
                });
            }
        } else if let Some(rest) = line.strip_prefix("? ") {
            changed_files.push(GitFileChange {
                status: "untracked".to_string(),
                path: rest.trim().trim_matches('"').to_string(),
            });
        }
    }

    if branch.is_empty() {
        branch = "main".to_string();
    }

    ParsedPorcelainV2 {
        branch,
        ahead,
        behind,
        has_upstream,
        changed_files,
    }
}

fn read_local_git_config(vault_root: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(out) = run_git(vault_root, &["config", "--local", "--list"]) else {
        return map;
    };
    for line in out.lines() {
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if !val.is_empty() {
                map.insert(key, val.to_string());
            }
        }
    }
    map
}

fn parse_ahead_behind(vault_root: &Path, branch: &str, has_remote: bool) -> (usize, usize) {
    if !has_remote {
        return (0, 0);
    }

    let parse_counts = |out: &str| -> Option<(usize, usize)> {
        let parts: Vec<&str> = out.split_whitespace().collect();
        if parts.len() == 2 {
            let ahead = parts[0].parse::<usize>().unwrap_or(0);
            let behind = parts[1].parse::<usize>().unwrap_or(0);
            Some((ahead, behind))
        } else {
            None
        }
    };

    let remote_ref = format!("HEAD...origin/{}", branch);
    if let Ok(out) = run_git(vault_root, &["rev-list", "--left-right", "--count", &remote_ref]) {
        if let Some(res) = parse_counts(&out) {
            return res;
        }
    }

    if let Ok(out) = run_git(vault_root, &["rev-list", "--count", "HEAD"]) {
        if let Ok(count) = out.trim().parse::<usize>() {
            return (count, 0);
        }
    }

    (0, 0)
}

fn read_recent_commits(vault_root: &Path) -> Vec<GitCommitInfo> {
    let Ok(out) = run_git(
        vault_root,
        &["log", "-n", "5", "--pretty=format:%h\t%s\t%cr"],
    ) else {
        return Vec::new();
    };
    out.lines()
        .filter_map(|line| {
            let mut parts = line.splitn(3, '\t');
            let hash = parts.next()?.trim().to_string();
            let message = parts.next()?.trim().to_string();
            let date = parts.next().unwrap_or("").trim().to_string();
            if hash.is_empty() {
                None
            } else {
                Some(GitCommitInfo {
                    hash,
                    message,
                    date,
                })
            }
        })
        .collect()
}

pub fn get_git_status(vault_root: &Path) -> GitStatus {
    let version = git_version();
    if version.is_none() {
        return GitStatus {
            git_available: false,
            git_version: None,
            is_repo: false,
            branch: String::new(),
            remote_url: None,
            provider: "none".to_string(),
            has_remote: false,
            changed_files: Vec::new(),
            ahead: 0,
            behind: 0,
            local_author_name: None,
            local_author_email: None,
            local_signing_key: None,
            recent_commits: Vec::new(),
        };
    }

    let is_repo = vault_root.join(".git").exists()
        || run_git(vault_root, &["rev-parse", "--is-inside-work-tree"])
            .map(|s| s == "true")
            .unwrap_or(false);

    if !is_repo {
        return GitStatus {
            git_available: true,
            git_version: version,
            is_repo: false,
            branch: "main".to_string(),
            remote_url: None,
            provider: "none".to_string(),
            has_remote: false,
            changed_files: Vec::new(),
            ahead: 0,
            behind: 0,
            local_author_name: None,
            local_author_email: None,
            local_signing_key: None,
            recent_commits: Vec::new(),
        };
    }

    let status_raw = run_git(
        vault_root,
        &["-c", "core.quotepath=false", "status", "--porcelain=v2", "--branch"],
    )
    .unwrap_or_default();
    let parsed_status = parse_porcelain_v2_status(&status_raw);
    let branch = parsed_status.branch;
    let changed_files = parsed_status.changed_files;

    let local_cfg = read_local_git_config(vault_root);
    let remote_url = local_cfg.get("remote.origin.url").cloned();
    let provider = remote_url
        .as_deref()
        .map(detect_git_provider)
        .unwrap_or_else(|| "none".to_string());
    let has_remote = remote_url.is_some();

    let (ahead, behind) = if parsed_status.has_upstream {
        (parsed_status.ahead, parsed_status.behind)
    } else if has_remote {
        parse_ahead_behind(vault_root, &branch, true)
    } else {
        (0, 0)
    };

    let local_author_name = local_cfg.get("user.name").cloned();
    let local_author_email = local_cfg.get("user.email").cloned();
    let local_signing_key = local_cfg.get("user.signingkey").cloned();
    let recent_commits = read_recent_commits(vault_root);

    GitStatus {
        git_available: true,
        git_version: version,
        is_repo: true,
        branch,
        has_remote,
        remote_url,
        provider,
        changed_files,
        ahead,
        behind,
        local_author_name,
        local_author_email,
        local_signing_key,
        recent_commits,
    }
}

fn ensure_gitignore(vault_root: &Path) -> Result<(), String> {
    let gitignore_path = vault_root.join(".gitignore");
    let required = [".DS_Store", "Thumbs.db", ".monomd-tmp-*", "*.icloud"];
    let mut existing = fs::read_to_string(&gitignore_path).unwrap_or_default();
    let mut added = false;
    for entry in required {
        if !existing.lines().any(|l| l.trim() == entry) {
            if !existing.is_empty() && !existing.ends_with('\n') {
                existing.push('\n');
            }
            existing.push_str(entry);
            existing.push('\n');
            added = true;
        }
    }
    if added || !gitignore_path.exists() {
        fs::write(&gitignore_path, existing)
            .map_err(|e| format!("Failed to write .gitignore: {}", e))?;
    }
    Ok(())
}

fn validate_branch_name(branch: &str) -> Result<&str, String> {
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

fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

#[cfg(target_os = "macos")]
fn shell_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

pub fn git_init_repo(vault_root: &Path, branch: Option<&str>) -> Result<GitStatus, String> {
    let raw_branch = branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("main");
    let branch_name = validate_branch_name(raw_branch)?;

    if run_git(vault_root, &["init", "-b", branch_name]).is_err() {
        run_git(vault_root, &["init"])?;
        let _ = run_git(vault_root, &["checkout", "-B", branch_name]);
    }
    ensure_gitignore(vault_root)?;
    Ok(get_git_status(vault_root))
}

pub fn git_configure_remote(
    vault_root: &Path,
    remote_url: &str,
    branch: Option<&str>,
) -> Result<GitStatus, String> {
    let url = remote_url.trim();
    if url.is_empty() {
        return Err("Remote URL cannot be empty".to_string());
    }
    if url.starts_with('-') || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid remote URL".to_string());
    }
    let lower_url = url.to_ascii_lowercase();
    let allowed_scheme = lower_url.starts_with("https://")
        || lower_url.starts_with("http://")
        || lower_url.starts_with("ssh://")
        || lower_url.starts_with("git@");
    if !allowed_scheme {
        return Err("Remote URL must use https://, ssh://, or git@".to_string());
    }

    if !vault_root.join(".git").exists() {
        git_init_repo(vault_root, branch)?;
    } else {
        ensure_gitignore(vault_root)?;
    }

    let has_origin = run_git(vault_root, &["remote", "get-url", "origin"]).is_ok();
    if has_origin {
        run_git(vault_root, &["remote", "set-url", "origin", url])?;
    } else {
        run_git(vault_root, &["remote", "add", "origin", url])?;
    }

    if let Some(b) = branch.map(str::trim).filter(|s| !s.is_empty()) {
        let valid_branch = validate_branch_name(b)?;
        let cur = run_git(vault_root, &["symbolic-ref", "--short", "HEAD"]).unwrap_or_default();
        if cur != valid_branch {
            let _ = run_git(vault_root, &["branch", "-M", valid_branch]);
        }
    }

    Ok(get_git_status(vault_root))
}

fn apply_local_signing_key(vault_root: &Path, signing_key: Option<&str>) {
    let Some(raw) = signing_key else {
        return;
    };
    let clean = raw.trim();
    if clean.is_empty() {
        let _ = run_git(vault_root, &["config", "--local", "--unset", "user.signingkey"]);
        let _ = run_git(vault_root, &["config", "--local", "--unset", "commit.gpgsign"]);
        let _ = run_git(vault_root, &["config", "--local", "--unset", "gpg.format"]);
        return;
    }
    if clean.starts_with('-') {
        return;
    }
    let _ = run_git(vault_root, &["config", "--local", "user.signingkey", clean]);
    if clean.ends_with(".pub") || clean.contains("/.ssh/") || clean.starts_with("ssh-") {
        let _ = run_git(vault_root, &["config", "--local", "gpg.format", "ssh"]);
    } else {
        let _ = run_git(vault_root, &["config", "--local", "--unset", "gpg.format"]);
    }
    let _ = run_git(vault_root, &["config", "--local", "commit.gpgsign", "true"]);
}

pub fn git_set_author(
    vault_root: &Path,
    name: &str,
    email: &str,
    signing_key: Option<&str>,
) -> Result<GitStatus, String> {
    let clean_name = name.trim();
    let clean_email = email.trim();
    if clean_name.is_empty() || clean_email.is_empty() {
        return Err("Author name and email are required".to_string());
    }
    if clean_name.starts_with('-') || clean_email.starts_with('-') {
        return Err("Invalid author name or email".to_string());
    }
    if !vault_root.join(".git").exists() {
        git_init_repo(vault_root, None)?;
    }
    run_git(vault_root, &["config", "--local", "user.name", clean_name])?;
    run_git(vault_root, &["config", "--local", "user.email", clean_email])?;
    apply_local_signing_key(vault_root, signing_key);
    Ok(get_git_status(vault_root))
}

pub fn git_test_connection(vault_root: &Path) -> Result<String, String> {
    let out = run_git(vault_root, &["ls-remote", "--heads", "origin"])?;
    let count = out.lines().filter(|l| !l.trim().is_empty()).count();
    Ok(format!("Connected ({} remote branch(es))", count))
}

pub fn git_pull(vault_root: &Path, branch: Option<&str>) -> Result<GitSyncResult, String> {
    let status = get_git_status(vault_root);
    if !status.is_repo {
        return Err("Vault is not a Git repository".to_string());
    }
    if !status.has_remote {
        return Err("No Git remote configured".to_string());
    }
    let raw_branch = branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&status.branch);
    let target_branch = validate_branch_name(raw_branch)?;

    let out = run_git(
        vault_root,
        &["pull", "--rebase", "--autostash", "origin", target_branch],
    )?;

    Ok(GitSyncResult {
        committed: false,
        pushed: false,
        pulled: true,
        commit_hash: None,
        summary: if out.is_empty() {
            "Up to date".to_string()
        } else {
            out
        },
    })
}

#[allow(clippy::too_many_arguments)]
pub fn git_commit_and_push(
    vault_root: &Path,
    message: &str,
    push: bool,
    pull_before_push: bool,
    branch_override: Option<&str>,
    author_name: Option<&str>,
    author_email: Option<&str>,
    signing_key: Option<&str>,
) -> Result<GitSyncResult, String> {
    let status = get_git_status(vault_root);
    if !status.is_repo {
        return Err("Vault is not a Git repository".to_string());
    }

    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message cannot be empty".to_string());
    }

    if let (Some(name), Some(email)) = (
        author_name.map(str::trim).filter(|s| !s.is_empty() && !s.starts_with('-')),
        author_email.map(str::trim).filter(|s| !s.is_empty() && !s.starts_with('-')),
    ) {
        let _ = run_git(vault_root, &["config", "--local", "user.name", name]);
        let _ = run_git(vault_root, &["config", "--local", "user.email", email]);
    }
    apply_local_signing_key(vault_root, signing_key);

    let raw_branch = branch_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&status.branch);
    let target_branch = validate_branch_name(raw_branch)?;

    let mut committed = false;
    let mut commit_hash: Option<String> = None;

    run_git(vault_root, &["add", "-A"])?;
    let staged = run_git(vault_root, &["status", "--porcelain"])?;
    if !staged.trim().is_empty() {
        run_git(vault_root, &["commit", "-m", clean_msg])?;
        committed = true;
        commit_hash = run_git(vault_root, &["rev-parse", "--short", "HEAD"]).ok();
    }

    let mut pulled = false;
    let mut pushed = false;

    if push {
        if !status.has_remote {
            return Err(
                "Committed locally, but no remote (origin) is configured to push".to_string(),
            );
        }

        if pull_before_push {
            let remote_has_branch = run_git(
                vault_root,
                &["ls-remote", "--heads", "origin", target_branch],
            )
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);

            if remote_has_branch {
                run_git(
                    vault_root,
                    &["pull", "--rebase", "--autostash", "origin", target_branch],
                )?;
                pulled = true;
                if committed {
                    commit_hash = run_git(vault_root, &["rev-parse", "--short", "HEAD"]).ok();
                }
            }
        }

        run_git(vault_root, &["push", "-u", "origin", target_branch])?;
        pushed = true;
    }

    let summary = match (committed, pushed) {
        (true, true) => "Committed and pushed".to_string(),
        (true, false) => "Committed locally".to_string(),
        (false, true) => "Pushed existing commits".to_string(),
        (false, false) => "Nothing to commit".to_string(),
    };

    Ok(GitSyncResult {
        committed,
        pushed,
        pulled,
        commit_hash,
        summary,
    })
}

fn sanitize_gh_token(raw: &str) -> String {
    raw.trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '_' && c != '.')
        .to_string()
}

pub fn parse_gh_auth_status(output: &str) -> Vec<GitAccountInfo> {
    let mut accounts: Vec<GitAccountInfo> = Vec::new();
    let mut current_host = "github.com".to_string();
    let mut current: Option<GitAccountInfo> = None;

    let flush = |current: &mut Option<GitAccountInfo>, accounts: &mut Vec<GitAccountInfo>| {
        if let Some(acc) = current.take() {
            if !accounts
                .iter()
                .any(|existing| existing.host == acc.host && existing.username == acc.username)
            {
                accounts.push(acc);
            }
        }
    };

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        if !line.starts_with(' ')
            && !line.starts_with('\t')
            && !trimmed.contains(' ')
            && trimmed.contains('.')
        {
            flush(&mut current, &mut accounts);
            current_host = trimmed.to_string();
            continue;
        }

        if trimmed.contains("Failed to log in") || trimmed.contains("failed to log in") {
            flush(&mut current, &mut accounts);
            continue;
        }

        if let Some(logged_idx) = trimmed.find("Logged in to ") {
            flush(&mut current, &mut accounts);
            let after_to = &trimmed[logged_idx + 13..];
            let host = after_to
                .split_whitespace()
                .next()
                .map(sanitize_gh_token)
                .filter(|h| !h.is_empty())
                .unwrap_or_else(|| current_host.clone());

            let user = if let Some(acc_idx) = after_to.find(" account ") {
                after_to[acc_idx + 9..]
                    .split_whitespace()
                    .next()
                    .map(sanitize_gh_token)
                    .unwrap_or_default()
            } else if let Some(as_idx) = after_to.find(" as ") {
                after_to[as_idx + 4..]
                    .split_whitespace()
                    .next()
                    .map(sanitize_gh_token)
                    .unwrap_or_default()
            } else {
                String::new()
            };

            if !user.is_empty() {
                current = Some(GitAccountInfo {
                    username: user,
                    host,
                    active: false,
                    protocol: None,
                });
            }
            continue;
        }

        if let Some(ref mut acc) = current {
            if trimmed.contains("Active account: true") {
                acc.active = true;
            } else if trimmed.contains("Active account: false") {
                acc.active = false;
            } else if let Some(idx) = trimmed.find("Git operations protocol:") {
                let proto = trimmed[idx + 24..].trim().to_lowercase();
                if !proto.is_empty() {
                    acc.protocol = Some(proto);
                }
            } else if trimmed.contains("configured to use ") {
                if trimmed.to_lowercase().contains("ssh") {
                    acc.protocol = Some("ssh".to_string());
                } else if trimmed.to_lowercase().contains("https") {
                    acc.protocol = Some("https".to_string());
                }
            }
        }
    }

    flush(&mut current, &mut accounts);

    if !accounts.is_empty() && !accounts.iter().any(|a| a.active) {
        accounts[0].active = true;
    }

    accounts
}

pub fn discover_ssh_signing_keys() -> Vec<String> {
    let mut keys: Vec<String> = Vec::new();
    let Some(home) = dirs::home_dir() else {
        return keys;
    };
    let ssh_dir = home.join(".ssh");
    if let Ok(entries) = fs::read_dir(&ssh_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && path.extension().and_then(|e| e.to_str()) == Some("pub") {
                if let Some(s) = path.to_str() {
                    keys.push(s.to_string());
                }
            }
        }
    }
    keys.sort_by(|a, b| {
        let a_sign = a.to_lowercase().contains("signing");
        let b_sign = b.to_lowercase().contains("signing");
        b_sign.cmp(&a_sign).then_with(|| a.cmp(b))
    });
    keys
}

pub fn match_signing_key_for_user(keys: &[String], username: Option<&str>) -> Option<String> {
    let user_lower = username?.trim().to_lowercase();
    if user_lower.is_empty() {
        return None;
    }

    let file_stem = |path: &str| -> String {
        Path::new(path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(path)
            .to_lowercase()
    };

    if let Some(k) = keys.iter().find(|k| {
        let f = file_stem(k);
        f.contains("signing") && f.contains(&user_lower)
    }) {
        return Some(k.clone());
    }

    if let Some(k) = keys.iter().find(|k| {
        let f = file_stem(k);
        if !f.contains("signing") {
            return false;
        }
        let clean_stem = f
            .trim_start_matches("id_ed25519_")
            .trim_start_matches("id_rsa_")
            .trim_end_matches(".pub")
            .trim_end_matches("_signing")
            .trim_end_matches("-signing")
            .trim_end_matches("signing");
        !clean_stem.is_empty() && clean_stem.len() >= 3 && user_lower.contains(clean_stem)
    }) {
        return Some(k.clone());
    }

    keys.iter()
        .find(|k| file_stem(k).contains(&user_lower))
        .cloned()
}

fn fetch_gh_author_identity(gh_bin: &Path, fallback_login: Option<&str>) -> (Option<String>, Option<String>) {
    #[derive(Deserialize)]
    struct GhUser {
        id: Option<u64>,
        login: Option<String>,
        name: Option<String>,
        email: Option<String>,
    }

    let out = Command::new(gh_bin)
        .args(["api", "user"])
        .env("PATH", extended_path_env())
        .output();

    let Ok(out) = out else {
        return (fallback_login.map(|s| s.to_string()), None);
    };
    if !out.status.success() {
        return (fallback_login.map(|s| s.to_string()), None);
    }

    let Ok(user) = serde_json::from_slice::<GhUser>(&out.stdout) else {
        return (fallback_login.map(|s| s.to_string()), None);
    };

    let login = user
        .login
        .filter(|s| !s.trim().is_empty())
        .or_else(|| fallback_login.map(|s| s.to_string()));
    let name = user
        .name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| login.clone());

    let mut email = user
        .email
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if email.is_none() {
        #[derive(Deserialize)]
        struct GhEmail {
            email: String,
            primary: bool,
            verified: bool,
        }
        if let Ok(em_out) = Command::new(gh_bin)
            .args(["api", "user/emails"])
            .env("PATH", extended_path_env())
            .output()
        {
            if em_out.status.success() {
                if let Ok(emails) = serde_json::from_slice::<Vec<GhEmail>>(&em_out.stdout) {
                    email = emails
                        .iter()
                        .find(|e| e.primary && e.verified)
                        .or_else(|| emails.iter().find(|e| e.verified))
                        .map(|e| e.email.clone());
                }
            }
        }
    }

    if email.is_none() {
        if let Some(ref l) = login {
            email = Some(match user.id {
                Some(id) => format!("{}+{}@users.noreply.github.com", id, l),
                None => format!("{}@users.noreply.github.com", l),
            });
        }
    }

    (name, email)
}

fn fetch_gh_repos(gh_bin: &Path, prefer_ssh: bool) -> Vec<RemoteRepoItem> {
    let Ok(out) = Command::new(gh_bin)
        .args([
            "repo",
            "list",
            "--limit",
            "15",
            "--json",
            "name,nameWithOwner,url,sshUrl,isPrivate",
        ])
        .env("PATH", extended_path_env())
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    #[derive(Deserialize)]
    struct GhRepo {
        name: String,
        #[serde(rename = "nameWithOwner")]
        name_with_owner: String,
        url: String,
        #[serde(rename = "sshUrl")]
        ssh_url: String,
        #[serde(rename = "isPrivate")]
        is_private: bool,
    }
    let Ok(parsed) = serde_json::from_slice::<Vec<GhRepo>>(&out.stdout) else {
        return Vec::new();
    };
    parsed
        .into_iter()
        .map(|r| RemoteRepoItem {
            name: r.name,
            full_name: r.name_with_owner,
            url: if prefer_ssh && !r.ssh_url.is_empty() {
                r.ssh_url
            } else {
                format!("{}.git", r.url.trim_end_matches('/'))
            },
            is_private: r.is_private,
        })
        .collect()
}

pub fn detect_git_auth() -> Vec<GitProviderAuth> {
    let signing_keys = discover_ssh_signing_keys();
    let gh_keys = signing_keys.clone();
    let glab_keys = signing_keys;

    let (gh_auth, glab_auth) = std::thread::scope(|s| {
        let gh_handle = s.spawn(move || detect_github_auth(gh_keys));
        let glab_handle = s.spawn(move || detect_gitlab_auth(glab_keys));
        let gh = gh_handle.join().unwrap_or_else(|_| GitProviderAuth {
            provider: "github".to_string(),
            cli_installed: false,
            authenticated: false,
            username: None,
            protocol: None,
            author_name: None,
            author_email: None,
            signing_keys: Vec::new(),
            suggested_signing_key: None,
            accounts: Vec::new(),
            repos: Vec::new(),
        });
        let glab = glab_handle.join().unwrap_or_else(|_| GitProviderAuth {
            provider: "gitlab".to_string(),
            cli_installed: false,
            authenticated: false,
            username: None,
            protocol: None,
            author_name: None,
            author_email: None,
            signing_keys: Vec::new(),
            suggested_signing_key: None,
            accounts: Vec::new(),
            repos: Vec::new(),
        });
        (gh, glab)
    });

    vec![gh_auth, glab_auth]
}

fn detect_github_auth(signing_keys: Vec<String>) -> GitProviderAuth {
    let gh_bin = find_cli_binary("gh");
    let gh_installed = Command::new(&gh_bin)
        .arg("--version")
        .env("PATH", extended_path_env())
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    if !gh_installed {
        return GitProviderAuth {
            provider: "github".to_string(),
            cli_installed: false,
            authenticated: false,
            username: None,
            protocol: None,
            author_name: None,
            author_email: None,
            signing_keys,
            suggested_signing_key: None,
            accounts: Vec::new(),
            repos: Vec::new(),
        };
    }

    let auth_out = Command::new(&gh_bin)
        .args(["auth", "status"])
        .env("PATH", extended_path_env())
        .output();
    let accounts = match auth_out {
        Ok(o) => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&o.stdout),
                String::from_utf8_lossy(&o.stderr)
            );
            parse_gh_auth_status(&combined)
        }
        Err(_) => Vec::new(),
    };
    let active_acc = accounts
        .iter()
        .find(|a| a.active)
        .or_else(|| accounts.first());
    let authenticated = active_acc.is_some();
    let username = active_acc.map(|a| a.username.clone());
    let protocol = active_acc.and_then(|a| a.protocol.clone());
    let prefer_ssh = protocol.as_deref() == Some("ssh");
    let suggested_signing_key = match_signing_key_for_user(&signing_keys, username.as_deref());
    let ((author_name, author_email), repos) = if authenticated {
        std::thread::scope(|s| {
            let id_h = s.spawn(|| fetch_gh_author_identity(&gh_bin, username.as_deref()));
            let repo_h = s.spawn(|| fetch_gh_repos(&gh_bin, prefer_ssh));
            (
                id_h.join().unwrap_or((None, None)),
                repo_h.join().unwrap_or_default(),
            )
        })
    } else {
        ((None, None), Vec::new())
    };
    GitProviderAuth {
        provider: "github".to_string(),
        cli_installed: true,
        authenticated,
        username,
        protocol,
        author_name,
        author_email,
        signing_keys,
        suggested_signing_key,
        accounts,
        repos,
    }
}

fn detect_gitlab_auth(signing_keys: Vec<String>) -> GitProviderAuth {
    let glab_bin = find_cli_binary("glab");
    let glab_installed = Command::new(&glab_bin)
        .arg("--version")
        .env("PATH", extended_path_env())
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    if glab_installed {
        let auth_out = Command::new(&glab_bin)
            .args(["auth", "status"])
            .env("PATH", extended_path_env())
            .output();
        let (authenticated, username) = match auth_out {
            Ok(o) if o.status.success() => {
                let combined = format!(
                    "{}\n{}",
                    String::from_utf8_lossy(&o.stdout),
                    String::from_utf8_lossy(&o.stderr)
                );
                let user = combined.lines().find_map(|l| {
                    let idx = l.find("Logged in to")?;
                    let rest = &l[idx..];
                    let as_idx = rest.find(" as ")?;
                    let name = rest[as_idx + 4..].split_whitespace().next()?;
                    Some(
                        name.trim_matches(|c: char| {
                            !c.is_alphanumeric() && c != '-' && c != '_' && c != '.'
                        })
                        .to_string(),
                    )
                });
                (true, user)
            }
            _ => (false, None),
        };
        let accounts = match (&authenticated, &username) {
            (true, Some(u)) => vec![GitAccountInfo {
                username: u.clone(),
                host: "gitlab.com".to_string(),
                active: true,
                protocol: Some("https".to_string()),
            }],
            _ => Vec::new(),
        };
        let suggested_signing_key = match_signing_key_for_user(&signing_keys, username.as_deref());
        GitProviderAuth {
            provider: "gitlab".to_string(),
            cli_installed: true,
            authenticated,
            username: username.clone(),
            protocol: Some("https".to_string()),
            author_name: username,
            author_email: None,
            signing_keys,
            suggested_signing_key,
            accounts,
            repos: Vec::new(),
        }
    } else {
        GitProviderAuth {
            provider: "gitlab".to_string(),
            cli_installed: false,
            authenticated: false,
            username: None,
            protocol: None,
            author_name: None,
            author_email: None,
            signing_keys: Vec::new(),
            suggested_signing_key: None,
            accounts: Vec::new(),
            repos: Vec::new(),
        }
    }
}

pub fn git_switch_account(
    provider: &str,
    username: &str,
    host: Option<&str>,
) -> Result<Vec<GitProviderAuth>, String> {
    let clean_user = username.trim();
    if clean_user.is_empty()
        || clean_user.starts_with('-')
        || !clean_user
            .chars()
            .all(|c| c.is_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err("Invalid account username".to_string());
    }

    match provider {
        "github" => {
            let gh_bin = find_cli_binary("gh");
            let mut args = vec!["auth", "switch", "--user", clean_user];
            let clean_host = host
                .map(str::trim)
                .filter(|h| !h.is_empty() && !h.starts_with('-'));
            if let Some(h) = clean_host {
                args.push("--hostname");
                args.push(h);
            }

            let out = Command::new(&gh_bin)
                .args(&args)
                .env("PATH", extended_path_env())
                .output()
                .map_err(|e| format!("Failed to run GitHub CLI (gh): {}", e))?;

            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
                return Err(if !stderr.is_empty() { stderr } else { stdout });
            }

            let _ = Command::new(&gh_bin)
                .args(["auth", "setup-git"])
                .env("PATH", extended_path_env())
                .output();

            Ok(detect_git_auth())
        }
        _ => Err("Account switching is currently supported for GitHub CLI (gh)".to_string()),
    }
}

pub fn git_start_browser_auth(provider: &str, suggested_repo_name: Option<&str>) -> Result<String, String> {
    let repo_name = suggested_repo_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("MonoMdVault");

    match provider {
        "github" => {
            let gh_bin = find_cli_binary("gh");
            let has_gh = Command::new(&gh_bin)
                .arg("--version")
                .env("PATH", extended_path_env())
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);

            #[cfg(target_os = "macos")]
            if has_gh {
                let cmd = format!(
                    "{} auth login --web --git-protocol https",
                    shell_single_quote(&gh_bin.to_string_lossy())
                );
                let mut child = Command::new("osascript")
                    .args([
                        "-e",
                        "on run argv",
                        "-e",
                        "tell application \"Terminal\"",
                        "-e",
                        "activate",
                        "-e",
                        "do script (item 1 of argv)",
                        "-e",
                        "end tell",
                        "-e",
                        "end run",
                        "--",
                        &cmd,
                    ])
                    .spawn()
                    .map_err(|e| format!("Failed to start GitHub browser auth: {}", e))?;
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return Ok("Opened GitHub browser sign-in flow".to_string());
            }

            let url = format!(
                "https://github.com/new?name={}&visibility=private",
                percent_encode_query(repo_name)
            );
            crate::cloud::open_external_url(&url)?;
            Ok("Opened GitHub in your browser".to_string())
        }
        "gitlab" => {
            let glab_bin = find_cli_binary("glab");
            let has_glab = Command::new(&glab_bin)
                .arg("--version")
                .env("PATH", extended_path_env())
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);

            #[cfg(target_os = "macos")]
            if has_glab {
                let cmd = format!("{} auth login", shell_single_quote(&glab_bin.to_string_lossy()));
                let mut child = Command::new("osascript")
                    .args([
                        "-e",
                        "on run argv",
                        "-e",
                        "tell application \"Terminal\"",
                        "-e",
                        "activate",
                        "-e",
                        "do script (item 1 of argv)",
                        "-e",
                        "end tell",
                        "-e",
                        "end run",
                        "--",
                        &cmd,
                    ])
                    .spawn()
                    .map_err(|e| format!("Failed to start GitLab browser auth: {}", e))?;
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return Ok("Opened GitLab browser sign-in flow".to_string());
            }

            crate::cloud::open_external_url("https://gitlab.com/projects/new#blank_project")?;
            Ok("Opened GitLab in your browser".to_string())
        }
        "bitbucket" => {
            crate::cloud::open_external_url("https://bitbucket.org/repo/create")?;
            Ok("Opened Bitbucket in your browser".to_string())
        }
        "codeberg" => {
            crate::cloud::open_external_url("https://codeberg.org/repo/create")?;
            Ok("Opened Codeberg in your browser".to_string())
        }
        _ => Err("Browser auto-connect is supported for GitHub, GitLab, Bitbucket and Codeberg".to_string()),
    }
}

pub fn git_create_and_connect_repo(
    vault_root: &Path,
    provider: &str,
    repo_name: &str,
    is_private: bool,
    branch: Option<&str>,
) -> Result<GitStatus, String> {
    let clean_name: String = repo_name
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let clean_name = clean_name.trim_matches('-').to_string();
    if clean_name.is_empty() {
        return Err("Repository name cannot be empty".to_string());
    }

    let raw_branch = branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("main");
    let branch_name = validate_branch_name(raw_branch)?;

    if !vault_root.join(".git").exists() {
        git_init_repo(vault_root, Some(branch_name))?;
    } else {
        ensure_gitignore(vault_root)?;
    }

    let has_commit = run_git(vault_root, &["rev-parse", "--verify", "HEAD"]).is_ok();
    if !has_commit {
        run_git(vault_root, &["add", "-A"])?;
        let status_out = run_git(vault_root, &["status", "--porcelain"])?;
        if !status_out.trim().is_empty() {
            run_git(vault_root, &["commit", "-m", "Initial MonoMD vault commit"])?;
        }
    }

    let prev_origin = run_git(vault_root, &["remote", "get-url", "origin"]).ok();
    let _ = run_git(vault_root, &["remote", "remove", "origin"]);

    let visibility_flag = if is_private { "--private" } else { "--public" };

    let result = match provider {
        "github" => {
            let gh_bin = find_cli_binary("gh");
            let _ = Command::new(&gh_bin)
                .args(["auth", "setup-git"])
                .env("PATH", extended_path_env())
                .output();

            let out = Command::new(&gh_bin)
                .current_dir(vault_root)
                .args([
                    "repo",
                    "create",
                    &clean_name,
                    visibility_flag,
                    "--source=.",
                    "--remote=origin",
                    "--push",
                ])
                .env("PATH", extended_path_env())
                .output()
                .map_err(|e| format!("Failed to run GitHub CLI (gh): {}", e));

            match out {
                Ok(o) if o.status.success() => Ok(get_git_status(vault_root)),
                Ok(o) => {
                    let stderr = String::from_utf8_lossy(&o.stderr).trim().to_string();
                    let stdout = String::from_utf8_lossy(&o.stdout).trim().to_string();
                    Err(if !stderr.is_empty() { stderr } else { stdout })
                }
                Err(e) => Err(e),
            }
        }
        "gitlab" => {
            let glab_bin = find_cli_binary("glab");
            let out = Command::new(&glab_bin)
                .current_dir(vault_root)
                .args(["repo", "create", &clean_name, visibility_flag])
                .env("PATH", extended_path_env())
                .output()
                .map_err(|e| format!("Failed to run GitLab CLI (glab): {}", e));

            match out {
                Ok(o) if o.status.success() => {
                    if run_git(vault_root, &["remote", "get-url", "origin"]).is_ok() {
                        match run_git(vault_root, &["push", "-u", "origin", branch_name]) {
                            Ok(_) => Ok(get_git_status(vault_root)),
                            Err(e) => Err(e),
                        }
                    } else {
                        Ok(get_git_status(vault_root))
                    }
                }
                Ok(o) => {
                    let stderr = String::from_utf8_lossy(&o.stderr).trim().to_string();
                    let stdout = String::from_utf8_lossy(&o.stdout).trim().to_string();
                    Err(if !stderr.is_empty() { stderr } else { stdout })
                }
                Err(e) => Err(e),
            }
        }
        _ => Err("Automatic repository creation requires GitHub (gh) or GitLab (glab) CLI".to_string()),
    };

    if result.is_err() {
        if let Some(old_url) = prev_origin {
            if run_git(vault_root, &["remote", "get-url", "origin"]).is_err() {
                let _ = run_git(vault_root, &["remote", "add", "origin", &old_url]);
            }
        }
    }

    result
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteVersionEntry {
    pub full_hash: String,
    pub short_hash: String,
    pub message: String,
    pub date: String,
    pub author: String,
}

fn is_valid_commit_hash(hash: &str) -> bool {
    let len = hash.len();
    (4..=64).contains(&len) && hash.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn git_note_history(
    vault_root: &Path,
    rel_path: &str,
    limit: usize,
) -> Result<Vec<NoteVersionEntry>, String> {
    let _ = crate::vault::safe_resolve(vault_root, rel_path)?;
    let clean_rel = crate::vault::normalize_rel_path(rel_path);
    let lim = limit.clamp(1, 100).to_string();
    let out = run_git(
        vault_root,
        &[
            "log",
            "-n",
            &lim,
            "--follow",
            "--pretty=format:%H\t%h\t%s\t%cr\t%an",
            "--",
            &clean_rel,
        ],
    )?;
    let entries = out
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(5, '\t');
            let full_hash = parts.next()?.trim().to_string();
            let short_hash = parts.next()?.trim().to_string();
            let message = parts.next()?.trim().to_string();
            let date = parts.next().unwrap_or("").trim().to_string();
            let author = parts.next().unwrap_or("").trim().to_string();
            if full_hash.is_empty() {
                None
            } else {
                Some(NoteVersionEntry {
                    full_hash,
                    short_hash,
                    message,
                    date,
                    author,
                })
            }
        })
        .collect();
    Ok(entries)
}

pub fn git_note_diff(
    vault_root: &Path,
    rel_path: &str,
    commit_hash: &str,
) -> Result<String, String> {
    let _ = crate::vault::safe_resolve(vault_root, rel_path)?;
    let clean_rel = crate::vault::normalize_rel_path(rel_path);
    let clean_hash = commit_hash.trim();
    if !is_valid_commit_hash(clean_hash) {
        return Err("Invalid commit hash".to_string());
    }
    run_git_raw(
        vault_root,
        &["show", "--no-color", "--format=", clean_hash, "--", &clean_rel],
    )
}

pub fn git_note_content_at(
    vault_root: &Path,
    rel_path: &str,
    commit_hash: &str,
) -> Result<String, String> {
    let _ = crate::vault::safe_resolve(vault_root, rel_path)?;
    let clean_hash = commit_hash.trim();
    if !is_valid_commit_hash(clean_hash) {
        return Err("Invalid commit hash".to_string());
    }
    let normalized = crate::vault::normalize_rel_path(rel_path);
    let spec = format!("{}:{}", clean_hash, normalized);
    run_git_raw(vault_root, &["show", &spec])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_popular_git_providers() {
        assert_eq!(detect_git_provider("git@github.com:user/vault.git"), "github");
        assert_eq!(detect_git_provider("https://gitlab.com/user/vault.git"), "gitlab");
        assert_eq!(detect_git_provider("https://bitbucket.org/user/vault.git"), "bitbucket");
        assert_eq!(detect_git_provider("https://codeberg.org/user/vault.git"), "codeberg");
        assert_eq!(detect_git_provider("https://git.example.com/user/vault.git"), "custom");
    }

    #[test]
    fn initializes_and_commits_local_vault_repo() {
        let dir = std::env::temp_dir().join("monomd_test_git_sync");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("Note.md"), "# Test Note\n").unwrap();

        let status = git_init_repo(&dir, Some("main")).unwrap();
        assert!(status.is_repo);
        assert!(dir.join(".gitignore").exists());
        assert!(!status.changed_files.is_empty());

        let _ = run_git(&dir, &["config", "user.email", "test@monomd.local"]);
        let _ = run_git(&dir, &["config", "user.name", "MonoMD Test"]);
        let _ = run_git(&dir, &["config", "commit.gpgsign", "false"]);

        let res = git_commit_and_push(&dir, "Initial test commit", false, false, None, None, None, None).unwrap();
        assert!(res.committed);
        assert!(!res.pushed);
        assert!(res.commit_hash.is_some());

        let after = get_git_status(&dir);
        assert!(after.changed_files.is_empty());
        assert_eq!(after.recent_commits.len(), 1);
        assert_eq!(after.recent_commits[0].message, "Initial test commit");
        assert_eq!(after.ahead, 0);

        let with_remote =
            git_configure_remote(&dir, "https://github.com/example/vault.git", Some("main"))
                .unwrap();
        assert!(with_remote.has_remote);
        assert_eq!(with_remote.ahead, 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_multiple_gh_accounts_with_active_and_protocol() {
        let sample = "\
github.com
  ✓ Logged in to github.com account JoaoIdez (/Users/test/.config/gh/hosts.yml)
  - Active account: false
  - Git operations protocol: https
  - Token: gho_****

  ✓ Logged in to github.com account joaooliveira (/Users/test/.config/gh/hosts.yml)
  - Active account: true
  - Git operations protocol: ssh
  - Token: gho_****

  X Failed to log in to github.com account expired-acc (/Users/test/.config/gh/hosts.yml)
  - Active account: false
";
        let accounts = parse_gh_auth_status(sample);
        assert_eq!(accounts.len(), 2);
        assert_eq!(accounts[0].username, "JoaoIdez");
        assert_eq!(accounts[0].host, "github.com");
        assert!(!accounts[0].active);
        assert_eq!(accounts[0].protocol.as_deref(), Some("https"));

        assert_eq!(accounts[1].username, "joaooliveira");
        assert_eq!(accounts[1].host, "github.com");
        assert!(accounts[1].active);
        assert_eq!(accounts[1].protocol.as_deref(), Some("ssh"));
    }

    #[test]
    fn parses_legacy_gh_auth_status_format() {
        let sample = "\
github.com
  ✓ Logged in to github.com as personal-user (/Users/test/.config/gh/hosts.yml)
  ✓ Git operations for github.com configured to use ssh protocol.
";
        let accounts = parse_gh_auth_status(sample);
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].username, "personal-user");
        assert!(accounts[0].active);
        assert_eq!(accounts[0].protocol.as_deref(), Some("ssh"));
    }

    #[test]
    fn matches_account_specific_ssh_signing_keys() {
        let keys = vec![
            "/Users/test/.ssh/id_ed25519_idez_signing.pub".to_string(),
            "/Users/test/.ssh/id_ed25519_joaooliveiratech_signing.pub".to_string(),
            "/Users/test/.ssh/id_ed25519_signing.pub".to_string(),
        ];
        assert_eq!(
            match_signing_key_for_user(&keys, Some("joaooliveiratech")).as_deref(),
            Some("/Users/test/.ssh/id_ed25519_joaooliveiratech_signing.pub")
        );
        assert_eq!(
            match_signing_key_for_user(&keys, Some("JoaoIdez")).as_deref(),
            Some("/Users/test/.ssh/id_ed25519_idez_signing.pub")
        );
    }

    #[test]
    fn validates_branch_names_and_encodes_query() {
        assert_eq!(validate_branch_name("main").unwrap(), "main");
        assert_eq!(validate_branch_name("feature/notes-sync").unwrap(), "feature/notes-sync");
        assert!(validate_branch_name("--upload-pack=evil").is_err());
        assert!(validate_branch_name("bad..branch").is_err());
        assert!(validate_branch_name("with space").is_err());
        assert_eq!(percent_encode_query("My Vault & Notes"), "My%20Vault%20%26%20Notes");
    }
}
