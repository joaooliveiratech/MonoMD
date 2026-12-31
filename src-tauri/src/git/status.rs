use super::model::{GitCommitInfo, GitFileChange, GitStatus};
use super::runner::{git_version, run_git};
use std::collections::HashMap;
use std::path::Path;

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
    if let Ok(out) = run_git(
        vault_root,
        &["rev-list", "--left-right", "--count", &remote_ref],
    ) {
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
        &[
            "-c",
            "core.quotepath=false",
            "status",
            "--porcelain=v2",
            "--branch",
        ],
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
