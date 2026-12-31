mod auth;
mod history;
mod model;
mod remote_repo;
mod runner;
mod status;
mod sync;
#[cfg(test)]
mod tests;

pub use auth::{detect_git_auth, git_start_browser_auth, git_switch_account};
pub use history::{git_note_content_at, git_note_diff, git_note_history};
pub use model::{GitProviderAuth, GitStatus, GitSyncResult, NoteVersionEntry};
pub use remote_repo::git_create_and_connect_repo;
pub use status::get_git_status;
pub use sync::{
    git_commit_and_push, git_configure_remote, git_init_repo, git_pull, git_set_author,
    git_test_connection,
};
