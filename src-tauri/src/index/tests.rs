use super::bulk::BulkPlan;
use super::cache::NoteUpdate;
use super::cache::VaultCache;
use super::mentions::link_unlinked_mention_in_file;
use super::model::{ReplaceResult, SearchMatch, SearchOptions, VaultIndex};
use super::parser::{parse_frontmatter, parse_headings, parse_links_and_tags};
use super::recurrence::{advance_ymd, RecurrenceUnit};
use super::tasks::toggle_task_in_file;
use std::fs;
use std::path::Path;

fn update_wikilinks_for_rename(root: &Path, old: &str, new: &str) -> Result<usize, String> {
    let cache = VaultCache::build(root);
    let plan = cache.plan_rename(old, new, root.join(new).is_dir());
    Ok(plan.rewrite_links(root, |_| {}).len())
}

fn run_bulk(cache: &mut VaultCache, plan: BulkPlan) -> Result<ReplaceResult, String> {
    let replacements = plan.replacements;
    let root = cache.vault_root.clone();
    let (updates, error) = plan.execute(&root, |_| {});
    let updated_paths: Vec<String> = updates
        .iter()
        .map(|update| update.rel_path().to_string())
        .collect();
    cache.apply(updates);
    match error {
        Some(e) => Err(e),
        None => Ok(ReplaceResult {
            files_updated: updated_paths.len(),
            replacements,
            updated_paths,
        }),
    }
}

impl VaultCache {
    fn replace_in_vault(
        &mut self,
        opts: &SearchOptions,
        replacement: &str,
    ) -> Result<ReplaceResult, String> {
        let plan = self.plan_replace_in_vault(opts, replacement)?;
        run_bulk(self, plan)
    }

    fn rename_tag_in_vault(&mut self, old: &str, new: &str) -> Result<ReplaceResult, String> {
        let plan = self.plan_rename_tag_in_vault(old, new)?;
        run_bulk(self, plan)
    }
}

fn simple_search(cache: &VaultCache, query: &str) -> Vec<SearchMatch> {
    cache
        .search_advanced(&SearchOptions {
            query: query.to_string(),
            regex: false,
            case_sensitive: false,
            folder: None,
            tag: None,
            max_results: Some(10),
        })
        .unwrap()
}

fn build_vault_index(vault_root: &Path) -> VaultIndex {
    (*VaultCache::build(vault_root).index).clone()
}

#[test]
fn parses_wikilinks_aliases_and_tags_ignoring_code_blocks() {
    let md = r#"
# Título Principal

Veja [[Segundo Cérebro]] e também [[Arquitetura|arch]] #produtividade #dev/rust.

```rust
// [[NaoDeveLinkar]] #nao_tag
let x = 1;
```

Código inline `#ignorar` e `[[IgnorarInline]]` e tag real #notas.
"#;
    let (links, tags) = parse_links_and_tags(md);
    assert_eq!(links.len(), 2);
    assert_eq!(links[0].0, "Segundo Cérebro");
    assert_eq!(links[1].0, "Arquitetura");
    assert_eq!(tags, vec!["dev/rust", "notas", "produtividade"]);

    let headings = parse_headings(md);
    assert_eq!(headings.len(), 1);
    assert_eq!(headings[0].level, 1);
    assert_eq!(headings[0].text, "Título Principal");
}

#[test]
fn builds_backlinks_and_graph_for_vault() {
    let dir = std::env::temp_dir().join("monomd_test_vault_idx");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("Inicio.md"),
        "Ligado a [[Conceito]] e [[Futuro]]. #home",
    )
    .unwrap();
    fs::write(dir.join("Conceito.md"), "Volta para [[Inicio]]. #ideia").unwrap();

    let idx = build_vault_index(&dir);
    assert_eq!(idx.notes.len(), 2);
    assert_eq!(idx.backlinks.get("Conceito.md").unwrap().len(), 1);
    assert_eq!(idx.backlinks.get("Inicio.md").unwrap().len(), 1);
    assert!(idx
        .graph_nodes
        .iter()
        .any(|n| !n.exists && n.label == "Futuro"));
    assert_eq!(idx.graph_edges.len(), 3);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn parses_frontmatter_tags_and_links_without_heading_pollution() {
    let md = r#"---
Type: Prompt
Hub: "[[0 - Idez Index]]"
tags:
  - prompt
  - idez
---

## Castle

```json
{"key": "value"}
```
"#;
    let (links, tags) = parse_links_and_tags(md);
    assert_eq!(links.len(), 1);
    assert_eq!(links[0].0, "0 - Idez Index");
    assert_eq!(tags, vec!["idez", "prompt"]);

    let headings = parse_headings(md);
    assert_eq!(headings.len(), 1);
    assert_eq!(headings[0].text, "Castle");

    let fm = parse_frontmatter(md);
    assert_eq!(fm.get("type"), Some(&vec!["Prompt".to_string()]));
    assert_eq!(fm.get("hub"), Some(&vec!["[[0 - Idez Index]]".to_string()]));
    assert_eq!(
        fm.get("tags"),
        Some(&vec!["prompt".to_string(), "idez".to_string()])
    );
}

#[test]
fn indexes_frontmatter_properties_for_dataview() {
    let dir = std::env::temp_dir().join("monomd_test_fm_dataview");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("Projects")).unwrap();
    fs::write(
            dir.join("Projects/Alpha.md"),
            "---\nstatus: active\npriority: high\ndue: 2026-12-31\ntags: [work, roadmap]\n---\n\n# Alpha\n",
        )
        .unwrap();

    let idx = build_vault_index(&dir);
    assert_eq!(idx.notes.len(), 1);
    let fm = &idx.notes[0].frontmatter;
    assert_eq!(fm.get("status"), Some(&vec!["active".to_string()]));
    assert_eq!(fm.get("priority"), Some(&vec!["high".to_string()]));
    assert_eq!(fm.get("due"), Some(&vec!["2026-12-31".to_string()]));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn ignores_image_embeds_in_wikilinks_and_indexes_assets() {
    let dir = std::env::temp_dir().join("monomd_test_assets_idx");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("assets")).unwrap();
    fs::write(dir.join("assets/cover.webp"), b"fakewebp").unwrap();
    fs::write(
        dir.join("Post.md"),
        "![[cover.webp]]\nVeja [[Outra Nota]] e ![[assets/cover.webp|400]].\n",
    )
    .unwrap();

    let idx = build_vault_index(&dir);
    assert_eq!(
        idx.assets.get("cover.webp").map(String::as_str),
        Some("assets/cover.webp")
    );
    assert_eq!(
        idx.assets.get("assets/cover.webp").map(String::as_str),
        Some("assets/cover.webp")
    );
    assert_eq!(idx.notes[0].outgoing_links, vec!["Outra Nota"]);
    assert!(!idx
        .graph_nodes
        .iter()
        .any(|n| n.label.contains("cover.webp")));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn updates_wikilinks_on_note_rename() {
    let dir = std::env::temp_dir().join("monomd_test_rename_links");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("Index.md"),
        "Veja [[Antigo]], [[Antigo#Secao]], e [[Antigo|Apelido]].",
    )
    .unwrap();
    fs::write(dir.join("Novo.md"), "# Novo").unwrap();

    let count = update_wikilinks_for_rename(&dir, "Antigo.md", "Novo.md").unwrap();
    assert_eq!(count, 1);
    let updated = fs::read_to_string(dir.join("Index.md")).unwrap();
    assert_eq!(
        updated,
        "Veja [[Novo]], [[Novo#Secao]], e [[Novo|Apelido]]."
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn incremental_cache_upsert_remove_and_ram_search() {
    let dir = std::env::temp_dir().join("monomd_test_vault_cache");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("notes")).unwrap();
    fs::write(
        dir.join("notes/Alpha.md"),
        "# Alpha\nLigado a [[Beta]] #rust",
    )
    .unwrap();

    let mut cache = VaultCache::build(&dir);
    assert_eq!(cache.index.notes.len(), 1);
    assert_eq!(simple_search(&cache, "ligado").len(), 1);

    cache.upsert_note("notes/Beta.md", "# Beta\nConteudo incremental #tauri");
    assert_eq!(cache.index.notes.len(), 2);
    assert_eq!(
        cache.index.backlinks.get("notes/Beta.md").map(Vec::len),
        Some(1)
    );
    let hits = simple_search(&cache, "incremental");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "notes/Beta.md");

    cache.apply(vec![NoteUpdate::Remove("notes".to_string())]);
    assert!(cache.index.notes.is_empty());
    assert!(simple_search(&cache, "incremental").is_empty());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn finds_and_links_unlinked_mentions_by_title_and_alias() {
    let dir = std::env::temp_dir().join("monomd_test_unlinked_mentions");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("Arquitetura.md"),
        "---\naliases: [ArchGuide]\n---\n# Arquitetura\n",
    )
    .unwrap();
    fs::write(
            dir.join("Notas.md"),
            "Estudar Arquitetura hoje.\nJa linkado [[Arquitetura]].\nVer ArchGuide depois.\n```\nArquitetura em codigo\n```\n",
        )
        .unwrap();

    let mut cache = VaultCache::build(&dir);
    let mentions = cache.find_unlinked_mentions("Arquitetura.md", 20);
    assert_eq!(mentions.len(), 2);
    assert_eq!(mentions[0].line, 1);
    assert_eq!(mentions[0].matched_text, "Arquitetura");
    assert_eq!(mentions[1].line, 3);
    assert_eq!(mentions[1].matched_text, "ArchGuide");

    let updated =
        link_unlinked_mention_in_file(&dir, "Notas.md", 3, "ArchGuide", "Arquitetura").unwrap();
    assert!(updated.contains("Ver [[Arquitetura|ArchGuide]] depois."));
    cache.upsert_note("Notas.md", &updated);
    let remaining = cache.find_unlinked_mentions("Arquitetura.md", 20);
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].line, 1);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn lists_and_toggles_vault_tasks_ignoring_code_blocks() {
    let dir = std::env::temp_dir().join("monomd_test_vault_tasks");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("work")).unwrap();
    fs::write(
            dir.join("work/Sprint.md"),
            "# Sprint\n- [ ] Revisar PR #dev 📅 2026-12-10\n- [x] Deploy staging\n```md\n- [ ] Tarefa em codigo\n```\n",
        )
        .unwrap();

    let mut cache = VaultCache::build(&dir);
    let tasks = cache.list_tasks();
    assert_eq!(tasks.len(), 2);
    assert!(!tasks[0].done);
    assert_eq!(tasks[0].due_date.as_deref(), Some("2026-12-10"));
    assert!(tasks[0].tags.contains(&"dev".to_string()));
    assert!(tasks[1].done);

    let updated = toggle_task_in_file(&dir, "work/Sprint.md", 2).unwrap();
    assert!(updated.contains("- [x] Revisar PR #dev"));
    cache.upsert_note("work/Sprint.md", &updated);
    let after = cache.list_tasks();
    assert!(after[0].done);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn advanced_search_replace_and_orphan_attachments() {
    let dir = std::env::temp_dir().join("monomd_test_adv_search_orphans");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("docs")).unwrap();
    fs::create_dir_all(dir.join("assets")).unwrap();
    fs::write(
        dir.join("docs/Guide.md"),
        "# Guide\nUse FooBar123 and ![used](assets/used.png) #dev\n",
    )
    .unwrap();
    fs::write(dir.join("assets/used.png"), b"png1").unwrap();
    fs::write(dir.join("assets/orphan.webp"), b"webp2").unwrap();

    let mut cache = VaultCache::build(&dir);

    let hits = cache
        .search_advanced(&SearchOptions {
            query: "FooBar\\d+".to_string(),
            regex: true,
            case_sensitive: true,
            folder: Some("docs".to_string()),
            tag: Some("dev".to_string()),
            max_results: Some(20),
        })
        .unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "docs/Guide.md");

    let rep = cache
        .replace_in_vault(
            &SearchOptions {
                query: "FooBar\\d+".to_string(),
                regex: true,
                case_sensitive: true,
                folder: Some("docs".to_string()),
                tag: None,
                max_results: None,
            },
            "MonoMD",
        )
        .unwrap();
    assert_eq!(rep.files_updated, 1);
    assert_eq!(rep.replacements, 1);
    assert!(fs::read_to_string(dir.join("docs/Guide.md"))
        .unwrap()
        .contains("Use MonoMD"));

    let orphans = cache.find_orphan_attachments();
    assert_eq!(orphans.len(), 1);
    assert_eq!(orphans[0].rel_path, "assets/orphan.webp");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn rename_preserves_code_blocks_and_updates_folder_links() {
    let dir = std::env::temp_dir().join("monomd_test_rename_code_hygiene");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("NewFolder")).unwrap();
    fs::write(
            dir.join("Index.md"),
            "See [[OldNote]] and [[OldFolder/Sub]] and inline `[[OldNote]]`.\n```md\n[[OldNote]]\n[[OldFolder/Sub]]\n```\n",
        )
        .unwrap();

    let updated_note = update_wikilinks_for_rename(&dir, "OldNote.md", "RenamedNote.md").unwrap();
    assert_eq!(updated_note, 1);
    let updated_folder = update_wikilinks_for_rename(&dir, "OldFolder", "NewFolder").unwrap();
    assert_eq!(updated_folder, 1);

    let content = fs::read_to_string(dir.join("Index.md")).unwrap();
    assert!(content.contains("See [[RenamedNote]] and [[NewFolder/Sub]] and inline `[[OldNote]]`."));
    assert!(content.contains("```md\n[[OldNote]]\n[[OldFolder/Sub]]\n```"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn renames_tag_across_frontmatter_and_body_preserving_code() {
    let dir = std::env::temp_dir().join("monomd_test_rename_tag");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(
            dir.join("Note.md"),
            "---\ntags: [work, work/rust, other]\n---\n\nText #work and #work/rust and #workshop and `#work`.\n```\n#work\n```\n",
        )
        .unwrap();

    let mut cache = VaultCache::build(&dir);
    let res = cache.rename_tag_in_vault("work", "eng").unwrap();
    assert_eq!(res.files_updated, 1);
    assert_eq!(res.replacements, 4);

    let updated = fs::read_to_string(dir.join("Note.md")).unwrap();
    assert!(updated.contains("tags: [eng, eng/rust, other]"));
    assert!(updated.contains("Text #eng and #eng/rust and #workshop and `#work`."));
    assert!(updated.contains("```\n#work\n```"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn literal_replace_does_not_expand_dollar_refs() {
    let dir = std::env::temp_dir().join("monomd_test_literal_dollar");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("Budget.md"), "Price: EUR 50\n").unwrap();

    let mut cache = VaultCache::build(&dir);
    let res = cache
        .replace_in_vault(
            &SearchOptions {
                query: "EUR 50".to_string(),
                regex: false,
                case_sensitive: true,
                folder: None,
                tag: None,
                max_results: None,
            },
            "$100 ($0)",
        )
        .unwrap();
    assert_eq!(res.files_updated, 1);
    assert_eq!(res.replacements, 1);
    assert_eq!(
        fs::read_to_string(dir.join("Budget.md")).unwrap(),
        "Price: $100 ($0)\n"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn rename_tag_preserves_hyphenated_yaml_and_md_anchors() {
    let dir = std::env::temp_dir().join("monomd_test_hyphen_yaml_anchors");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("Doc.md"),
        "---\ntags:\n  - work\nrelated-items:\n  - work\n---\n\nSee [Jump](#work) and #work.\n",
    )
    .unwrap();

    let mut cache = VaultCache::build(&dir);
    let res = cache.rename_tag_in_vault("work", "eng").unwrap();
    assert_eq!(res.files_updated, 1);
    assert_eq!(res.replacements, 2);

    let updated = fs::read_to_string(dir.join("Doc.md")).unwrap();
    assert!(updated.contains("tags:\n  - eng\n"));
    assert!(updated.contains("related-items:\n  - work\n"));
    assert!(updated.contains("See [Jump](#work) and #eng."));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn canvas_files_not_indexed_and_keep_referenced_assets() {
    let dir = std::env::temp_dir().join("monomd_test_canvas_cache_assets");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("assets")).unwrap();
    fs::write(dir.join("assets/board.png"), b"png").unwrap();
    fs::write(dir.join("assets/gráfico.png"), b"png").unwrap();
    fs::write(dir.join("Note.md"), "![](assets/gr%C3%A1fico.png)\n").unwrap();
    fs::write(
        dir.join("Board.canvas"),
        "{\"nodes\":[{\"id\":\"1\",\"type\":\"file\",\"file\":\"assets/board.png\"}],\"edges\":[]}",
    )
    .unwrap();

    let mut cache = VaultCache::build(&dir);
    cache.upsert_note("Board.canvas", "{\"nodes\":[],\"edges\":[]}");
    assert!(!cache.notes_by_path.contains_key("Board.canvas"));
    assert!(cache.find_orphan_attachments().is_empty());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn structured_search_operators_filter_and_scope_replace() {
    let dir = std::env::temp_dir().join("monomd_test_structured_search");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("Projects")).unwrap();
    fs::create_dir_all(dir.join("Archive")).unwrap();

    fs::write(
            dir.join("Projects/Alpha.md"),
            "---\nstatus: active\npriority: high\ntags: [work/backend]\n---\n# Alpha Roadmap\n\n- [ ] Ship legacy module\nSee [[Beta]]\n",
        )
        .unwrap();
    fs::write(
        dir.join("Projects/Beta.md"),
        "---\nstatus: draft\ntags: [work/frontend]\n---\n# Beta\n\n- [x] Done legacy task\n",
    )
    .unwrap();
    fs::write(
        dir.join("Archive/Lonely.md"),
        "---\nstatus: archived\n---\n# Lonely Note\n\nNo links here, legacy text.\n",
    )
    .unwrap();

    let mut cache = VaultCache::build(&dir);

    // Pure operator search: open tasks + active status + parent tag hierarchy
    let hits = cache
        .search_advanced(&SearchOptions {
            query: "tag:#work status:active has:open-task".into(),
            regex: false,
            case_sensitive: false,
            folder: None,
            tag: None,
            max_results: None,
        })
        .unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "Projects/Alpha.md");
    assert!(hits[0].snippet.contains("Ship legacy module"));

    // Orphan filter
    let orphans = cache
        .search_advanced(&SearchOptions {
            query: "is:orphan".into(),
            regex: false,
            case_sensitive: false,
            folder: None,
            tag: None,
            max_results: None,
        })
        .unwrap();
    assert_eq!(orphans.len(), 1);
    assert_eq!(orphans[0].path, "Archive/Lonely.md");

    // Exclusion + phrase + scoped replace
    let excluded = cache
        .search_advanced(&SearchOptions {
            query: "legacy -folder:Archive -status:draft".into(),
            regex: false,
            case_sensitive: false,
            folder: None,
            tag: None,
            max_results: None,
        })
        .unwrap();
    assert_eq!(excluded.len(), 1);
    assert_eq!(excluded[0].path, "Projects/Alpha.md");

    let rep = cache
        .replace_in_vault(
            &SearchOptions {
                query: "folder:Projects status:active legacy".into(),
                regex: false,
                case_sensitive: false,
                folder: None,
                tag: None,
                max_results: None,
            },
            "modern",
        )
        .unwrap();
    assert_eq!(rep.files_updated, 1);
    assert_eq!(rep.updated_paths, vec!["Projects/Alpha.md"]);
    assert!(fs::read_to_string(dir.join("Projects/Alpha.md"))
        .unwrap()
        .contains("modern module"));
    assert!(fs::read_to_string(dir.join("Archive/Lonely.md"))
        .unwrap()
        .contains("legacy text"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn advance_ymd_handles_days_weeks_month_end_and_leap_years() {
    assert_eq!(
        advance_ymd("2026-01-31", RecurrenceUnit::Month, 1).as_deref(),
        Some("2026-02-28")
    );
    assert_eq!(
        advance_ymd("2024-01-31", RecurrenceUnit::Month, 1).as_deref(),
        Some("2024-02-29")
    );
    assert_eq!(
        advance_ymd("2024-02-29", RecurrenceUnit::Year, 1).as_deref(),
        Some("2025-02-28")
    );
    assert_eq!(
        advance_ymd("2026-04-01", RecurrenceUnit::Week, 2).as_deref(),
        Some("2026-04-15")
    );
    assert_eq!(
        advance_ymd("2026-12-30", RecurrenceUnit::Day, 3).as_deref(),
        Some("2027-01-02")
    );
    assert!(advance_ymd("2026-02-30", RecurrenceUnit::Day, 1).is_none());
}

#[test]
fn recurring_tasks_parse_and_spawn_next_occurrence_on_completion() {
    let dir = std::env::temp_dir().join("monomd_test_recurring_tasks");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(
            dir.join("Routine.md"),
            "# Routine\n\n- [ ] Weekly review 🔁 every 2 weeks 📅 2026-04-01 #ops\n- [ ] Backup mensal 🔁 todo mês due:2026-01-31\n- [ ] Standup repeat:daily 📅 2026-04-10\n- [ ] One-off task 📅 2026-04-12\n",
        )
        .unwrap();

    let cache = VaultCache::build(&dir);
    let tasks = cache.list_tasks();
    assert_eq!(tasks.len(), 4);
    assert_eq!(tasks[0].recurrence.as_deref(), Some("every 2 weeks"));
    assert_eq!(tasks[1].recurrence.as_deref(), Some("todo mês"));
    assert_eq!(tasks[2].recurrence.as_deref(), Some("daily"));
    assert_eq!(tasks[3].recurrence, None);

    // Completing line 3 (Weekly review) spawns next occurrence directly above it
    let updated1 = toggle_task_in_file(&dir, "Routine.md", 3).unwrap();
    let lines1: Vec<&str> = updated1.lines().collect();
    assert_eq!(
        lines1[2],
        "- [ ] Weekly review 🔁 every 2 weeks 📅 2026-04-15 #ops"
    );
    assert_eq!(
        lines1[3],
        "- [x] Weekly review 🔁 every 2 weeks 📅 2026-04-01 #ops"
    );

    // Completing line 5 (Backup mensal, now shifted down by 1) clamps Jan 31 -> Feb 28
    let updated2 = toggle_task_in_file(&dir, "Routine.md", 5).unwrap();
    let lines2: Vec<&str> = updated2.lines().collect();
    assert_eq!(lines2[4], "- [ ] Backup mensal 🔁 todo mês due:2026-02-28");
    assert_eq!(lines2[5], "- [x] Backup mensal 🔁 todo mês due:2026-01-31");

    // Unchecking a completed recurring task does NOT spawn another copy
    let len_before_uncheck = lines2.len();
    let updated3 = toggle_task_in_file(&dir, "Routine.md", 4).unwrap();
    assert_eq!(updated3.lines().count(), len_before_uncheck);

    let _ = fs::remove_dir_all(&dir);
}

fn fresh_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(name);
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn write_all(dir: &Path, files: &[(&str, &str)]) {
    for (path, content) in files {
        let full = dir.join(path);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(full, content).unwrap();
    }
}

fn comparable(index: &VaultIndex) -> serde_json::Value {
    let mut value = serde_json::to_value(index).unwrap();
    value.as_object_mut().unwrap().remove("revision");
    value
}

#[test]
fn rename_leaves_links_to_homonymous_note_untouched() {
    let dir = fresh_dir("monomd_test_rename_homonym");
    write_all(
        &dir,
        &[
            ("A/Plan.md", "# first"),
            ("B/Plan.md", "# second"),
            ("Index.md", "[[Plan]] and [[A/Plan]] and [[B/Plan]]"),
        ],
    );
    update_wikilinks_for_rename(&dir, "B/Plan.md", "B/Roadmap.md").unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("Index.md")).unwrap(),
        "[[Plan]] and [[A/Plan]] and [[B/Roadmap]]"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn rename_to_an_already_used_name_links_by_full_path() {
    let dir = fresh_dir("monomd_test_rename_taken");
    write_all(
        &dir,
        &[
            ("A/Plan.md", "# plan"),
            ("B/Draft.md", "# draft"),
            ("Index.md", "[[Draft#Goals|goals]]"),
        ],
    );
    update_wikilinks_for_rename(&dir, "B/Draft.md", "B/Plan.md").unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("Index.md")).unwrap(),
        "[[B/Plan#Goals|goals]]"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn incremental_cache_matches_a_full_rebuild() {
    let dir = fresh_dir("monomd_test_incremental_parity");
    write_all(
        &dir,
        &[
            ("work/One.md", "# One\n[[Two]] #alpha shared concept"),
            ("work/pic.png", "a"),
            ("home/pic.png", "b"),
            ("Two.md", "# Two\nshared concept"),
            ("Three.md", "# Three\n[[work/One]]"),
        ],
    );
    let mut cache = VaultCache::build(&dir);

    fs::rename(dir.join("work"), dir.join("projects")).unwrap();
    cache.rename_tree("work", "projects");
    fs::write(dir.join("Two.md"), "# Two\n[[Three]] other words").unwrap();
    cache.upsert_note("Two.md", "# Two\n[[Three]] other words");
    fs::remove_file(dir.join("home/pic.png")).unwrap();
    cache.apply(vec![NoteUpdate::Remove("home/pic.png".to_string())]);

    let rebuilt = VaultCache::build(&dir);
    assert_eq!(comparable(&cache.index), comparable(&rebuilt.index));
    assert_eq!(
        cache.index.assets.get("pic.png").map(String::as_str),
        Some("projects/pic.png")
    );
    assert_eq!(cache.doc_freqs_for_test(), rebuilt.doc_freqs_for_test());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn revision_only_changes_when_structure_changes() {
    let dir = fresh_dir("monomd_test_revision");
    write_all(&dir, &[("Note.md", "# Note\none two")]);
    let mut cache = VaultCache::build(&dir);
    let initial = cache.index.revision;

    cache.upsert_note("Note.md", "# Note\none two three");
    assert_eq!(cache.index.revision, initial);
    assert_eq!(cache.index.notes[0].word_count, 5);

    cache.upsert_note("Note.md", "# Note\none two three #tag");
    assert_ne!(cache.index.revision, initial);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn frontmatter_tags_accept_hash_prefix_and_comments() {
    let (_, tags) = parse_links_and_tags("---\ntags: [#work, \"#home\"] #ignored\n---\n");
    assert_eq!(tags, vec!["home", "work"]);
    let (_, tags) = parse_links_and_tags("---\ntags: work #ignored\n---\n");
    assert_eq!(tags, vec!["work"]);
}

#[test]
fn task_operators_ignore_markers_inside_longer_fences() {
    let dir = fresh_dir("monomd_test_fence_tasks");
    write_all(
        &dir,
        &[("Doc.md", "````md\n```\n- [ ] sample\n```\n````\ntext")],
    );
    let cache = VaultCache::build(&dir);
    assert!(simple_search(&cache, "has:task").is_empty());
    assert!(cache.list_tasks().is_empty());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn replaces_quoted_phrase_without_requiring_literal_quotes() {
    let dir = fresh_dir("monomd_test_replace_quoted");
    write_all(&dir, &[("Doc.md", "keep the old name here")]);
    let mut cache = VaultCache::build(&dir);
    let options = SearchOptions {
        query: "\"old name\"".to_string(),
        regex: false,
        case_sensitive: false,
        folder: None,
        tag: None,
        max_results: None,
    };
    let result = cache.replace_in_vault(&options, "new name").unwrap();
    assert_eq!(result.replacements, 1);
    assert_eq!(
        fs::read_to_string(dir.join("Doc.md")).unwrap(),
        "keep the new name here"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn bulk_replace_never_overwrites_content_newer_than_the_cache() {
    let dir = fresh_dir("monomd_test_bulk_stale");
    write_all(&dir, &[("Doc.md", "old text")]);
    let mut cache = VaultCache::build(&dir);
    fs::write(dir.join("Doc.md"), "old text edited elsewhere").unwrap();
    let options = SearchOptions {
        query: "old".to_string(),
        regex: false,
        case_sensitive: false,
        folder: None,
        tag: None,
        max_results: None,
    };
    assert!(cache.replace_in_vault(&options, "new").is_err());
    assert_eq!(
        fs::read_to_string(dir.join("Doc.md")).unwrap(),
        "old text edited elsewhere"
    );
    let _ = fs::remove_dir_all(&dir);
}
