use super::auth::{match_signing_key_for_user, parse_gh_auth_status, percent_encode_query};
use super::runner::{run_git, validate_branch_name};
use super::status::detect_git_provider;
use super::*;
use std::fs;
use std::path::Path;

#[test]
fn detects_popular_git_providers() {
    assert_eq!(
        detect_git_provider("git@github.com:user/vault.git"),
        "github"
    );
    assert_eq!(
        detect_git_provider("https://gitlab.com/user/vault.git"),
        "gitlab"
    );
    assert_eq!(
        detect_git_provider("https://bitbucket.org/user/vault.git"),
        "bitbucket"
    );
    assert_eq!(
        detect_git_provider("https://codeberg.org/user/vault.git"),
        "codeberg"
    );
    assert_eq!(
        detect_git_provider("https://git.example.com/user/vault.git"),
        "custom"
    );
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

    let res = git_commit_and_push(
        &dir,
        "Initial test commit",
        false,
        false,
        None,
        None,
        None,
        None,
    )
    .unwrap();
    assert!(res.committed);
    assert!(!res.pushed);
    assert!(res.commit_hash.is_some());

    let after = get_git_status(&dir);
    assert!(after.changed_files.is_empty());
    assert_eq!(after.recent_commits.len(), 1);
    assert_eq!(after.recent_commits[0].message, "Initial test commit");
    assert_eq!(after.ahead, 0);

    let with_remote =
        git_configure_remote(&dir, "https://github.com/example/vault.git", Some("main")).unwrap();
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
    assert_eq!(
        validate_branch_name("feature/notes-sync").unwrap(),
        "feature/notes-sync"
    );
    assert!(validate_branch_name("--upload-pack=evil").is_err());
    assert!(validate_branch_name("bad..branch").is_err());
    assert!(validate_branch_name("with space").is_err());
    assert_eq!(
        percent_encode_query("My Vault & Notes"),
        "My%20Vault%20%26%20Notes"
    );
}

fn commit_all(repo: &Path, message: &str) {
    run_git(repo, &["add", "-A"]).unwrap();
    run_git(repo, &["commit", "-m", message]).unwrap();
}

fn configure_identity(repo: &Path) {
    for (key, value) in [
        ("user.name", "Tester"),
        ("user.email", "tester@example.com"),
        ("commit.gpgsign", "false"),
    ] {
        run_git(repo, &["config", "--local", key, value]).unwrap();
    }
}

#[test]
fn conflicting_pull_is_undone_instead_of_leaving_a_rebase_open() {
    let base = std::env::temp_dir().join("monomd_test_pull_conflict");
    let _ = fs::remove_dir_all(&base);
    let (remote, mine, theirs) = (base.join("remote"), base.join("mine"), base.join("theirs"));
    fs::create_dir_all(&remote).unwrap();
    fs::create_dir_all(&mine).unwrap();
    run_git(&remote, &["init", "--bare", "-b", "main"]).unwrap();
    let remote_url = remote.to_str().unwrap();

    run_git(&mine, &["init", "-b", "main"]).unwrap();
    configure_identity(&mine);
    run_git(&mine, &["remote", "add", "origin", remote_url]).unwrap();
    fs::write(mine.join("Note.md"), "base\n").unwrap();
    commit_all(&mine, "base");
    run_git(&mine, &["push", "-u", "origin", "main"]).unwrap();

    run_git(&base, &["clone", remote_url, theirs.to_str().unwrap()]).unwrap();
    configure_identity(&theirs);
    fs::write(theirs.join("Note.md"), "theirs\n").unwrap();
    commit_all(&theirs, "theirs");
    run_git(&theirs, &["push", "origin", "main"]).unwrap();

    fs::write(mine.join("Note.md"), "mine\n").unwrap();
    commit_all(&mine, "mine");

    let error = git_pull(&mine, Some("main")).unwrap_err();
    assert!(error.contains("conflict"), "{error}");
    assert_eq!(fs::read_to_string(mine.join("Note.md")).unwrap(), "mine\n");
    assert_eq!(get_git_status(&mine).branch, "main");
    let _ = fs::remove_dir_all(&base);
}

#[test]
fn reads_history_of_a_note_from_before_its_rename() {
    let repo = std::env::temp_dir().join("monomd_test_history_rename");
    let _ = fs::remove_dir_all(&repo);
    fs::create_dir_all(&repo).unwrap();
    run_git(&repo, &["init", "-b", "main"]).unwrap();
    configure_identity(&repo);
    fs::write(
        repo.join("Ação.md"),
        "original body\nline two\nline three\n",
    )
    .unwrap();
    commit_all(&repo, "create");
    run_git(&repo, &["mv", "Ação.md", "New.md"]).unwrap();
    commit_all(&repo, "rename");

    let history = git_note_history(&repo, "New.md", 10).unwrap();
    assert_eq!(history.len(), 2);
    let oldest = &history[1].full_hash;
    assert_eq!(
        git_note_content_at(&repo, "New.md", oldest).unwrap(),
        "original body\nline two\nline three\n"
    );
    assert!(git_note_diff(&repo, "New.md", oldest)
        .unwrap()
        .contains("+original body"));
    let _ = fs::remove_dir_all(&repo);
}
