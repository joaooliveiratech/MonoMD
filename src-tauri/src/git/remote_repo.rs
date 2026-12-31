use super::model::GitStatus;
use super::runner::{find_cli_binary, run_git, validate_branch_name};
use super::status::get_git_status;
use super::sync::{ensure_gitignore, git_init_repo};
use crate::util::extended_path_env;
use std::path::Path;
use std::process::Command;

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
        _ => Err(
            "Automatic repository creation requires GitHub (gh) or GitLab (glab) CLI".to_string(),
        ),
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
