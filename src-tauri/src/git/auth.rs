use super::model::{GitAccountInfo, GitProviderAuth, RemoteRepoItem};
use super::runner::find_cli_binary;
use crate::util::extended_path_env;
use serde::Deserialize;
use std::fs;
use std::path::Path;
use std::process::Command;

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

fn fetch_gh_author_identity(
    gh_bin: &Path,
    fallback_login: Option<&str>,
) -> (Option<String>, Option<String>) {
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

pub(super) fn percent_encode_query(input: &str) -> String {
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

pub fn git_start_browser_auth(
    provider: &str,
    suggested_repo_name: Option<&str>,
) -> Result<String, String> {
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
            crate::platform::cloud::open_external_url(&url)?;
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
                let cmd = format!(
                    "{} auth login",
                    shell_single_quote(&glab_bin.to_string_lossy())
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
                    .map_err(|e| format!("Failed to start GitLab browser auth: {}", e))?;
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return Ok("Opened GitLab browser sign-in flow".to_string());
            }

            crate::platform::cloud::open_external_url(
                "https://gitlab.com/projects/new#blank_project",
            )?;
            Ok("Opened GitLab in your browser".to_string())
        }
        "bitbucket" => {
            crate::platform::cloud::open_external_url("https://bitbucket.org/repo/create")?;
            Ok("Opened Bitbucket in your browser".to_string())
        }
        "codeberg" => {
            crate::platform::cloud::open_external_url("https://codeberg.org/repo/create")?;
            Ok("Opened Codeberg in your browser".to_string())
        }
        _ => Err(
            "Browser auto-connect is supported for GitHub, GitLab, Bitbucket and Codeberg"
                .to_string(),
        ),
    }
}
