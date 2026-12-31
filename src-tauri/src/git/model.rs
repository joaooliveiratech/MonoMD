use serde::{Deserialize, Serialize};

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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteVersionEntry {
    pub full_hash: String,
    pub short_hash: String,
    pub message: String,
    pub date: String,
    pub author: String,
}
