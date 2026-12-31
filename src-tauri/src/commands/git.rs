use super::run_blocking;
use crate::git::{
    detect_git_auth, get_git_status, git_commit_and_push, git_configure_remote,
    git_create_and_connect_repo, git_init_repo, git_note_content_at, git_note_diff,
    git_note_history, git_pull, git_set_author, git_start_browser_auth, git_switch_account,
    git_test_connection, GitProviderAuth, GitStatus, GitSyncResult, NoteVersionEntry,
};
use crate::state::VaultSession;
use tauri::State;

#[tauri::command]
pub async fn git_note_history_cmd(
    vault_path: String,
    rel_path: String,
    limit: Option<usize>,
    session: State<'_, VaultSession>,
) -> Result<Vec<NoteVersionEntry>, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git note history", move || {
        git_note_history(&root, &rel_path, limit.unwrap_or(40))
    })
    .await
}

#[tauri::command]
pub async fn git_note_diff_cmd(
    vault_path: String,
    rel_path: String,
    commit_hash: String,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git note diff", move || {
        git_note_diff(&root, &rel_path, &commit_hash)
    })
    .await
}

#[tauri::command]
pub async fn git_note_content_at_cmd(
    vault_path: String,
    rel_path: String,
    commit_hash: String,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git note content", move || {
        git_note_content_at(&root, &rel_path, &commit_hash)
    })
    .await
}

#[tauri::command]
pub async fn detect_git_auth_cmd() -> Result<Vec<GitProviderAuth>, String> {
    run_blocking("Git auth detection", || Ok(detect_git_auth())).await
}

#[tauri::command]
pub async fn git_switch_account_cmd(
    provider: String,
    username: String,
    host: Option<String>,
) -> Result<Vec<GitProviderAuth>, String> {
    run_blocking("Git account switch", move || {
        git_switch_account(&provider, &username, host.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn git_start_browser_auth_cmd(
    provider: String,
    suggested_repo_name: Option<String>,
) -> Result<String, String> {
    run_blocking("Git browser auth", move || {
        git_start_browser_auth(&provider, suggested_repo_name.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn git_create_and_connect_repo_cmd(
    vault_path: String,
    provider: String,
    repo_name: String,
    is_private: bool,
    branch: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<GitStatus, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git repo creation", move || {
        git_create_and_connect_repo(&root, &provider, &repo_name, is_private, branch.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn git_status_cmd(
    vault_path: String,
    session: State<'_, VaultSession>,
) -> Result<GitStatus, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git status", move || Ok(get_git_status(&root))).await
}

#[tauri::command]
pub async fn git_init_cmd(
    vault_path: String,
    branch: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<GitStatus, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git init", move || git_init_repo(&root, branch.as_deref())).await
}

#[tauri::command]
pub async fn git_configure_remote_cmd(
    vault_path: String,
    remote_url: String,
    branch: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<GitStatus, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git remote config", move || {
        git_configure_remote(&root, &remote_url, branch.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn git_set_author_cmd(
    vault_path: String,
    name: String,
    email: String,
    signing_key: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<GitStatus, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git author config", move || {
        git_set_author(&root, &name, &email, signing_key.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn git_test_connection_cmd(
    vault_path: String,
    session: State<'_, VaultSession>,
) -> Result<String, String> {
    let root = session.active.validate(&vault_path)?;
    run_blocking("Git test", move || git_test_connection(&root)).await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn git_commit_push_cmd(
    vault_path: String,
    message: String,
    push: bool,
    pull_before_push: bool,
    branch: Option<String>,
    author_name: Option<String>,
    author_email: Option<String>,
    signing_key: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<GitSyncResult, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("Git sync", move || {
        let res = git_commit_and_push(
            &root,
            &message,
            push,
            pull_before_push,
            branch.as_deref(),
            author_name.as_deref(),
            author_email.as_deref(),
            signing_key.as_deref(),
        );
        if pull_before_push || res.as_ref().map(|r| r.pulled).unwrap_or(false) {
            index.invalidate();
        }
        res
    })
    .await
}

#[tauri::command]
pub async fn git_pull_cmd(
    vault_path: String,
    branch: Option<String>,
    session: State<'_, VaultSession>,
) -> Result<GitSyncResult, String> {
    let root = session.active.validate(&vault_path)?;
    let index = session.index.clone();
    run_blocking("Git pull", move || {
        let res = git_pull(&root, branch.as_deref());
        index.invalidate();
        res
    })
    .await
}
