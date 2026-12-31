use super::model::{GitStatus, GitSyncResult};
use super::runner::{run_git, validate_branch_name};
use super::status::get_git_status;
use std::fs;
use std::path::Path;

pub(super) fn ensure_gitignore(vault_root: &Path) -> Result<(), String> {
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
        let _ = run_git(
            vault_root,
            &["config", "--local", "--unset", "user.signingkey"],
        );
        let _ = run_git(
            vault_root,
            &["config", "--local", "--unset", "commit.gpgsign"],
        );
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
    run_git(
        vault_root,
        &["config", "--local", "user.email", clean_email],
    )?;
    apply_local_signing_key(vault_root, signing_key);
    Ok(get_git_status(vault_root))
}

pub fn git_test_connection(vault_root: &Path) -> Result<String, String> {
    let out = run_git(vault_root, &["ls-remote", "--heads", "origin"])?;
    let count = out.lines().filter(|l| !l.trim().is_empty()).count();
    Ok(format!("Connected ({} remote branch(es))", count))
}

fn is_rebase_in_progress(vault_root: &Path) -> bool {
    ["rebase-merge", "rebase-apply"].iter().any(|dir| {
        run_git(vault_root, &["rev-parse", "--git-path", dir])
            .is_ok_and(|path| vault_root.join(path).exists())
    })
}

fn has_unmerged_files(vault_root: &Path) -> bool {
    run_git(vault_root, &["ls-files", "--unmerged"]).is_ok_and(|out| !out.is_empty())
}

fn ensure_no_operation_in_progress(vault_root: &Path) -> Result<(), String> {
    if is_rebase_in_progress(vault_root) || has_unmerged_files(vault_root) {
        return Err(
            "Git has an unfinished rebase or merge conflict in this vault. Resolve or abort it first"
                .to_string(),
        );
    }
    Ok(())
}

fn stash_count(vault_root: &Path) -> usize {
    run_git(vault_root, &["stash", "list"]).map_or(0, |out| out.lines().count())
}

fn pull_with_rebase(vault_root: &Path, branch: &str) -> Result<String, String> {
    let stashes_before = stash_count(vault_root);
    let result = run_git(
        vault_root,
        &["pull", "--rebase", "--autostash", "origin", branch],
    );
    match result {
        Ok(_) if stash_count(vault_root) > stashes_before => Err(
            "Pulled, but your uncommitted changes conflict with the remote ones. The affected notes contain conflict markers and your original version is safe in the Git stash"
                .to_string(),
        ),
        Ok(out) => Ok(out),
        Err(e) if is_rebase_in_progress(vault_root) => {
            run_git(vault_root, &["rebase", "--abort"])?;
            Err(format!(
                "Remote changes conflict with yours. The pull was undone and your notes are unchanged. {}",
                e
            ))
        }
        Err(e) => Err(e),
    }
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

    ensure_no_operation_in_progress(vault_root)?;
    let out = pull_with_rebase(vault_root, target_branch)?;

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

    ensure_no_operation_in_progress(vault_root)?;

    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message cannot be empty".to_string());
    }

    if let (Some(name), Some(email)) = (
        author_name
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with('-')),
        author_email
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with('-')),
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
                pull_with_rebase(vault_root, target_branch)?;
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
