use super::model::NoteMeta;
use super::parser::{
    normalize_note_key, note_name_from_rel_path, parse_frontmatter, parse_headings,
    parse_links_and_tags, prose_lines,
};
use super::related::extract_note_term_profile;
use super::tasks::TASK_LINE_RE;
use crate::util::dates::system_time_to_unix_secs;
use crate::util::percent_decode;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::LazyLock;

static ASSET_REF_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)([^\[\]()\r\n"'<>|]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico))"#)
        .expect("valid ASSET_REF_RE")
});

#[derive(Debug, Clone)]
pub struct CachedNoteEntry {
    pub meta: NoteMeta,
    pub raw_links: Vec<(String, usize, String)>,
    pub content: String,
    pub content_lower: String,
    pub referenced_assets: HashSet<String>,
    pub term_freqs: HashMap<String, u32>,
    pub token_len: u32,
    pub has_open_tasks: bool,
    pub has_done_tasks: bool,
    pub modified_secs: Option<i64>,
}

impl CachedNoteEntry {
    pub fn has_same_structure(&self, other: &Self) -> bool {
        self.meta.path == other.meta.path
            && self.meta.tags == other.meta.tags
            && self.meta.headings == other.meta.headings
            && self.meta.frontmatter == other.meta.frontmatter
            && self.raw_links == other.raw_links
    }
}

fn scan_task_presence(content: &str) -> (bool, bool) {
    let mut has_open = false;
    let mut has_done = false;
    for (_, line) in prose_lines(content) {
        let Some(caps) = TASK_LINE_RE.captures(line) else {
            continue;
        };
        if &caps[1] == " " {
            has_open = true;
        } else {
            has_done = true;
        }
        if has_open && has_done {
            break;
        }
    }
    (has_open, has_done)
}

pub(super) fn extract_referenced_assets(content_lower: &str) -> HashSet<String> {
    let mut refs = HashSet::new();
    for caps in ASSET_REF_RE.captures_iter(content_lower) {
        if let Some(m) = caps.get(1) {
            let raw = m
                .as_str()
                .trim()
                .trim_start_matches("./")
                .trim_start_matches('/')
                .replace('\\', "/");
            if raw.is_empty() {
                continue;
            }
            let decoded = percent_decode(&raw).to_lowercase();
            if let Some(fname) = Path::new(&decoded).file_name().and_then(|s| s.to_str()) {
                refs.insert(fname.to_string());
            }
            refs.insert(decoded);
            refs.insert(raw);
        }
    }
    refs
}

pub fn parse_note(vault_root: &Path, rel_path: &str, content: String) -> CachedNoteEntry {
    let name = note_name_from_rel_path(rel_path);
    let folder = Path::new(rel_path)
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();

    let (links, tags) = parse_links_and_tags(&content);
    let frontmatter = parse_frontmatter(&content);
    let mut unique_outgoing = Vec::new();
    let mut seen = HashSet::new();
    for (target, _, _) in &links {
        let key = normalize_note_key(target);
        if seen.insert(key) {
            unique_outgoing.push(target.clone());
        }
    }

    let word_count = content.split_whitespace().count();
    let content_lower = content.to_lowercase();
    let referenced_assets = extract_referenced_assets(&content_lower);
    let headings: Vec<String> = parse_headings(&content)
        .into_iter()
        .map(|h| h.text)
        .collect();
    let (term_freqs, token_len) = extract_note_term_profile(&name, &headings, &content);
    let modified_secs = vault_root
        .join(rel_path)
        .metadata()
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(system_time_to_unix_secs);
    let (has_open_tasks, has_done_tasks) = scan_task_presence(&content);

    CachedNoteEntry {
        meta: NoteMeta {
            path: rel_path.to_string(),
            name,
            folder,
            outgoing_links: unique_outgoing,
            tags,
            word_count,
            frontmatter,
            headings,
        },
        raw_links: links,
        content,
        content_lower,
        referenced_assets,
        term_freqs,
        token_len,
        has_open_tasks,
        has_done_tasks,
        modified_secs,
    }
}
