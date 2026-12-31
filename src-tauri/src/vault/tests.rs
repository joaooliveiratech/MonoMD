use super::*;
use crate::index::VaultCache;
use std::fs;
use std::path::PathBuf;

#[test]
fn rejects_path_traversal() {
    let root = PathBuf::from("/tmp/fake_vault");
    assert!(safe_resolve(&root, "../secret.md").is_err());
    assert!(safe_resolve(&root, "").is_err());
    assert!(safe_resolve(&root, ".").is_err());
    assert!(safe_resolve(&root, "/").is_err());
    assert!(safe_resolve(&root, "Conceitos/nota.md").is_ok());
}

#[test]
fn delete_entry_refuses_vault_root() {
    let dir = std::env::temp_dir().join("monomd_test_delete_root_guard");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    assert!(delete_entry(&dir, "").is_err());
    assert!(delete_entry(&dir, ".").is_err());
    assert!(delete_entry(&dir, "/").is_err());
    assert!(dir.exists());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn rejects_non_image_attachment_bytes() {
    let dir = std::env::temp_dir().join("monomd_test_att_bytes_ext");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    assert!(save_attachment_bytes(&dir, "assets", "evil.html", b"<script>").is_err());
    assert!(save_attachment_bytes(&dir, "assets", "ok.png", b"png").is_ok());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn prevents_rename_overwrite_of_existing_note() {
    let dir = std::env::temp_dir().join("monomd_test_rename_guard");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("A.md"), "# A").unwrap();
    fs::write(dir.join("B.md"), "# B").unwrap();

    let err = rename_entry(&dir, "A.md", "B");
    assert!(err.is_err());
    assert_eq!(fs::read_to_string(dir.join("B.md")).unwrap(), "# B");

    let ok = rename_entry(&dir, "A.md", "C");
    assert_eq!(ok.unwrap(), "C.md");
    assert!(dir.join("C.md").exists());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn saves_and_deduplicates_attachments() {
    let dir = std::env::temp_dir().join("monomd_test_attachments");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();

    let first = save_attachment_bytes(&dir, "assets", "imagem_2026-12-03.png", b"png1").unwrap();
    assert_eq!(first.rel_path, "assets/imagem_2026-12-03.png");
    assert_eq!(first.file_name, "imagem_2026-12-03.png");

    let second = save_attachment_bytes(&dir, "assets", "imagem_2026-12-03.png", b"png2").unwrap();
    assert_eq!(second.rel_path, "assets/imagem_2026-12-03_2.png");
    assert_eq!(second.file_name, "imagem_2026-12-03_2.png");

    let _ = fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn rejects_dangling_symlink_escape() {
    let dir = std::env::temp_dir().join("monomd_test_dangling_symlink");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let link = dir.join("escape_dir");
    std::os::unix::fs::symlink("/tmp/nonexistent_outside_monomd_target", &link).unwrap();

    assert!(safe_resolve(&dir, "escape_dir/pwn.md").is_err());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn rejects_non_image_attachment_copy() {
    let dir = std::env::temp_dir().join("monomd_test_att_ext");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let secret = dir.join("secret.txt");
    fs::write(&secret, "top secret").unwrap();

    let res = copy_attachment_from_path(&dir, "assets", secret.to_str().unwrap());
    assert!(res.is_err());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn creates_lists_and_renames_canvas_files() {
    let dir = std::env::temp_dir().join("monomd_test_canvas");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();

    let created = create_note(&dir, "Architecture.canvas", None).unwrap();
    assert_eq!(created, "Architecture.canvas");
    let content = read_note(&dir, "Architecture.canvas").unwrap();
    assert!(content.contains("\"nodes\""));

    let tree = list_file_tree(&dir).unwrap();
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].path, "Architecture.canvas");
    assert_eq!(tree[0].name, "Architecture");

    let renamed = rename_entry(&dir, "Architecture.canvas", "SystemMap").unwrap();
    assert_eq!(renamed, "SystemMap.canvas");
    assert!(dir.join("SystemMap.canvas").exists());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn appends_quick_capture_and_computes_writing_activity() {
    let dir = std::env::temp_dir().join("monomd_test_qc_stats");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();

    let target = append_quick_capture(
        &dir,
        "Inbox.md",
        "- First captured idea",
        Some("# Inbox\n\n"),
    )
    .unwrap();
    assert_eq!(target, "Inbox.md");
    append_quick_capture(&dir, "Inbox.md", "- Second captured idea", None).unwrap();

    let body = read_note(&dir, "Inbox.md").unwrap();
    assert!(body.contains("- First captured idea"));
    assert!(body.contains("- Second captured idea"));

    let activity = VaultCache::build(&dir).get_writing_activity(90);
    assert!(!activity.is_empty());
    assert!(activity.iter().any(|d| d.notes_count >= 1 && d.words >= 6));

    write_vault_data_file(&dir, ".monomd-flashcards.json", "{\"cards\":{}}").unwrap();
    let stored = read_vault_data_file(&dir, ".monomd-flashcards.json").unwrap();
    assert_eq!(stored.as_deref(), Some("{\"cards\":{}}"));
    assert!(read_vault_data_file(&dir, "../evil.json").is_err());

    let _ = fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn atomic_write_preserves_symlink_and_permissions() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let dir = std::env::temp_dir().join("monomd_test_atomic_symlink");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let real = dir.join("Real.md");
    fs::write(&real, "before").unwrap();
    fs::set_permissions(&real, fs::Permissions::from_mode(0o600)).unwrap();
    symlink(&real, dir.join("Link.md")).unwrap();

    write_note(&dir, "Link.md", "after").unwrap();

    assert_eq!(fs::read_to_string(&real).unwrap(), "after");
    assert!(fs::symlink_metadata(dir.join("Link.md"))
        .unwrap()
        .is_symlink());
    let mode = fs::metadata(&real).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn detects_external_edits_before_overwriting_a_note() {
    let dir = std::env::temp_dir().join("monomd_test_save_conflict");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("Note.md"), "edited elsewhere").unwrap();
    let check = |next: &str, expected: &[&str]| {
        let expected: Vec<String> = expected.iter().map(|s| s.to_string()).collect();
        find_conflicting_content(&dir, "Note.md", next, &expected).unwrap()
    };

    assert_eq!(
        check("mine", &["original"]).as_deref(),
        Some("edited elsewhere")
    );
    assert_eq!(check("mine", &["original", "edited elsewhere"]), None);
    assert_eq!(check("edited elsewhere", &["original"]), None);
    assert_eq!(
        find_conflicting_content(&dir, "Missing.md", "mine", &[]).unwrap(),
        None
    );
    let _ = fs::remove_dir_all(&dir);
}
