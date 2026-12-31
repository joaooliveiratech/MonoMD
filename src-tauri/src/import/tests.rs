use super::*;

const PAGE_ID: &str = "0123456789abcdef0123456789abcdef";
const ROW_ID: &str = "fedcba9876543210fedcba9876543210";

struct Fixture {
    base: PathBuf,
    vault: PathBuf,
    source: PathBuf,
}

impl Fixture {
    fn new(name: &str) -> Self {
        let base = std::env::temp_dir().join(format!("monomd_test_import_{name}"));
        let _ = fs::remove_dir_all(&base);
        let vault = base.join("vault");
        let source = base.join("Export");
        fs::create_dir_all(&vault).unwrap();
        fs::create_dir_all(&source).unwrap();
        Self {
            base,
            vault,
            source,
        }
    }

    fn source_file(&self, rel: &str, content: &str) {
        let path = self.source.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn run(&self) -> ImportResult {
        let plan = plan_import(&self.vault, &self.source, None).unwrap();
        execute_import(&self.vault, &plan, |_| ()).unwrap()
    }

    fn imported(&self, rel: &str) -> String {
        fs::read_to_string(self.vault.join(rel)).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

#[test]
fn obsidian_import_keeps_structure_and_fixes_path_links() {
    let fixture = Fixture::new("obsidian");
    fixture.source_file(".obsidian/app.json", "{}");
    fixture.source_file(
        "Index.md",
        "[[Projects/Plan#Goals|the plan]] [[Plan]] `[[Projects/Plan]]` ![[img/a.png]]",
    );
    fixture.source_file("Projects/Plan.md", "# Plan");
    fixture.source_file("img/a.png", "png");
    fixture.source_file(
        "Board.canvas",
        r#"{"nodes":[{"id":"1","file":"Projects/Plan.md"}],"edges":[]}"#,
    );

    let preview = plan_import(&fixture.vault, &fixture.source, None)
        .unwrap()
        .preview();
    assert_eq!(preview.format, ImportFormat::Obsidian);
    assert_eq!(
        (preview.notes, preview.canvases, preview.attachments),
        (2, 1, 1)
    );
    assert!(!fixture.vault.join("Export").exists());

    let result = fixture.run();
    assert_eq!(result.files_created, 4);
    assert!(result.failures.is_empty());
    assert_eq!(
        fixture.imported("Export/Index.md"),
        "[[Export/Projects/Plan#Goals|the plan]] [[Plan]] `[[Projects/Plan]]` ![[Export/img/a.png]]"
    );
    assert!(fixture
        .imported("Export/Board.canvas")
        .contains("Export/Projects/Plan.md"));
}

#[test]
fn notion_import_strips_ids_and_converts_links_properties_and_tables() {
    let fixture = Fixture::new("notion");
    fixture.source_file(
        &format!("Home {PAGE_ID}.md"),
        &format!(
            "# Home\n\n[Tasks](Tasks%20{PAGE_ID}.csv) [Buy milk](Tasks%20{PAGE_ID}/Buy%20milk%20{ROW_ID}.md) [site](https://example.com) ![pic](Home/my%20pic.png)"
        ),
    );
    fixture.source_file("Home/my pic.png", "png");
    fixture.source_file(
        &format!("Tasks {PAGE_ID}.csv"),
        "Name,Status\nBuy milk,Doing\n",
    );
    fixture.source_file(
        &format!("Tasks {PAGE_ID}_all.csv"),
        "Name,Status\nBuy milk,Doing\n\"Read, \"\"now\"\"\",a|b\n",
    );
    fixture.source_file(
        &format!("Tasks {PAGE_ID}/Buy milk {ROW_ID}.md"),
        "# Buy milk\n\nStatus: Doing\nTags: home, big shop\nURL: https://a.b/c\n\nBody: stays\n",
    );

    let result = fixture.run();
    assert!(result.failures.is_empty(), "{:?}", result.failures);
    assert_eq!(result.files_created, 4);
    assert_eq!(
        fixture.imported("Export/Home.md"),
        "# Home\n\n[[Tasks]] [[Buy milk]] [site](https://example.com) ![pic](Export/Home/my%20pic.png)"
    );
    assert_eq!(
        fixture.imported("Export/Tasks/Buy milk.md"),
        "---\nstatus: Doing\ntags: [home, big-shop]\nurl: \"https://a.b/c\"\n---\n# Buy milk\n\nBody: stays\n"
    );
    assert_eq!(
        fixture.imported("Export/Tasks.md"),
        "# Tasks\n\n| Name | Status |\n| --- | --- |\n| [[Buy milk]] | Doing |\n| Read, \"now\" | a\\|b |\n"
    );
}

#[test]
fn import_never_touches_existing_vault_files() {
    let fixture = Fixture::new("no_overwrite");
    fs::create_dir_all(fixture.vault.join("Export")).unwrap();
    fs::write(fixture.vault.join("Export/A.md"), "mine").unwrap();
    fixture.source_file("A.md", "theirs");

    let result = fixture.run();
    assert_eq!(result.destination, "Export 2");
    assert_eq!(fixture.imported("Export/A.md"), "mine");
    assert_eq!(fixture.imported("Export 2/A.md"), "theirs");
}

#[test]
fn notion_pages_with_the_same_title_get_distinct_files_and_path_links() {
    let fixture = Fixture::new("duplicates");
    fixture.source_file(&format!("Note {PAGE_ID}.md"), "first");
    fixture.source_file(&format!("Note {ROW_ID}.md"), "second");
    fixture.source_file(
        &format!("Sub/Ref {PAGE_ID}.md"),
        &format!("[x](Note%20{PAGE_ID}.md)"),
    );
    fixture.source_file(&format!("Sub/Note {PAGE_ID}.md"), "third");

    fixture.run();
    assert_eq!(fixture.imported("Export/Note.md"), "first");
    assert_eq!(fixture.imported("Export/Note (2).md"), "second");
    assert_eq!(
        fixture.imported("Export/Sub/Ref.md"),
        "[[Export/Sub/Note|x]]"
    );
}

#[test]
fn import_rejects_folders_that_overlap_the_vault() {
    let fixture = Fixture::new("overlap");
    fs::create_dir_all(fixture.vault.join("inner")).unwrap();
    assert!(plan_import(&fixture.vault, &fixture.vault.join("inner"), None).is_err());
    assert!(plan_import(&fixture.vault, &fixture.base, None).is_err());
    assert!(plan_import(&fixture.vault, &fixture.source, Some("../out")).is_err());
}
