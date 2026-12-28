use crate::related::{compute_related_notes, extract_note_term_profile, RelatedNote};
use crate::search_query::{
    note_matches_operators, parse_search_query, pick_operator_match_snippet,
};
use crate::util::{is_image_extension as util_is_image_extension, percent_decode, walk_visible_entries};
use crate::vault::{extract_ymd_from_name, unix_secs_to_ymd, WritingDayActivity};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::{SystemTime, UNIX_EPOCH};

static WIKILINK_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\[\[([^\]\|#\n]+)(?:#([^\]\|\n]+))?(?:\|([^\]\n]+))?\]\]")
        .expect("valid WIKILINK_RE")
});
static MD_LINK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[[^\]\n]+\]\([^\)\n]+\)").expect("valid MD_LINK_RE"));
static BARE_URL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"https?://[^\s<>\[\]()\x22'`]+").expect("valid BARE_URL_RE"));
static TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:^|[\s(])#([\p{L}\p{N}][\p{L}\p{N}_\-/]*)").expect("valid TAG_RE")
});
static HEADING_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(#{1,6})\s+(.+?)\s*$").expect("valid HEADING_RE"));
static TASK_LINE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*[-*+]\s+\[([ xX])\]\s+(.+)$").expect("valid TASK_LINE_RE"));
static DUE_DATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:📅|due:|@due\()\s*(\d{4}-\d{2}-\d{2})").expect("valid DUE_DATE_RE")
});
static RECURRENCE_EMOJI_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)🔁\s*(?:(?:every|a\s+cada)\s+(\d+)\s*(days?|dias?|weeks?|semanas?|months?|m[eê]s(?:es)?|years?|anos?)|(?:every|tod[oa])\s+(day|dia|week|semana|month|m[eê]s|year|ano)|(daily|weekly|monthly|yearly|diariamente|semanalmente|mensalmente|anualmente))",
    )
    .expect("valid RECURRENCE_EMOJI_RE")
});
static RECURRENCE_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\brepeat:(?:(\d+)\s*([dwmy])|(daily|weekly|monthly|yearly))")
        .expect("valid RECURRENCE_TAG_RE")
});
static ASSET_REF_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)([^\[\]()\r\n"'<>|]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico))"#)
        .expect("valid ASSET_REF_RE")
});

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteMeta {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub outgoing_links: Vec<String>,
    pub tags: Vec<String>,
    pub word_count: usize,
    #[serde(default)]
    pub frontmatter: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub headings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacklinkItem {
    pub source_path: String,
    pub source_name: String,
    pub line: usize,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnlinkedMention {
    pub source_path: String,
    pub source_name: String,
    pub line: usize,
    pub matched_text: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskItem {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub line: usize,
    pub text: String,
    pub done: bool,
    pub tags: Vec<String>,
    pub due_date: Option<String>,
    #[serde(default)]
    pub recurrence: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchOptions {
    pub query: String,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default)]
    pub max_results: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplaceResult {
    pub files_updated: usize,
    pub replacements: usize,
    pub updated_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrphanAttachment {
    pub rel_path: String,
    pub file_name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HeadingItem {
    pub level: usize,
    pub text: String,
    pub line: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphNode {
    pub id: String,
    pub label: String,
    pub exists: bool,
    pub link_count: usize,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultIndex {
    pub notes: Vec<NoteMeta>,
    pub backlinks: HashMap<String, Vec<BacklinkItem>>,
    pub tags: BTreeMap<String, Vec<String>>,
    pub graph_nodes: Vec<GraphNode>,
    pub graph_edges: Vec<GraphEdge>,
    pub assets: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultNoteContentItem {
    pub path: String,
    pub name: String,
    pub content: String,
}

pub fn is_image_extension(ext: &str) -> bool {
    util_is_image_extension(ext)
}

fn is_image_filename(target: &str) -> bool {
    Path::new(target.trim())
        .extension()
        .and_then(|s| s.to_str())
        .map(is_image_extension)
        .unwrap_or(false)
}

fn truncate_snippet(line: &str, max_chars: usize) -> String {
    let trimmed = line.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        return trimmed.to_string();
    }
    let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchMatch {
    pub path: String,
    pub name: String,
    pub line: usize,
    pub snippet: String,
}

pub fn normalize_note_key(input: &str) -> String {
    let trimmed = input.trim().trim_end_matches(".md");
    trimmed.to_lowercase()
}

pub fn note_name_from_rel_path(rel_path: &str) -> String {
    Path::new(rel_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(rel_path)
        .to_string()
}

fn detect_fence_open(trimmed: &str) -> Option<(char, usize)> {
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count >= 3 {
        if first == '`' && trimmed[count..].contains('`') {
            return None;
        }
        Some((first, count))
    } else {
        None
    }
}

fn is_fence_close(trimmed: &str, fence_char: char, min_len: usize) -> bool {
    let count = trimmed.chars().take_while(|&c| c == fence_char).count();
    count >= min_len && trimmed[count..].trim().is_empty()
}

fn find_frontmatter_end(lines: &[&str]) -> Option<usize> {
    if lines.first().map(|l| l.trim()) != Some("---") {
        return None;
    }
    for (idx, line) in lines.iter().enumerate().skip(1) {
        let t = line.trim();
        if t == "---" || t == "..." {
            return Some(idx);
        }
    }
    None
}

pub fn parse_frontmatter(content: &str) -> BTreeMap<String, Vec<String>> {
    let lines: Vec<&str> = content.lines().collect();
    let Some(end) = find_frontmatter_end(&lines) else {
        return BTreeMap::new();
    };

    let mut map: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut current_key: Option<String> = None;

    for line in &lines[1..end] {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        if let Some(item) = trimmed.strip_prefix("- ") {
            if let Some(ref key) = current_key {
                let cleaned = item
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'')
                    .to_string();
                if !cleaned.is_empty() {
                    map.entry(key.clone()).or_default().push(cleaned);
                }
            }
            continue;
        }

        if let Some((raw_key, raw_val)) = trimmed.split_once(':') {
            let key = raw_key.trim().to_lowercase();
            if key.is_empty() {
                current_key = None;
                continue;
            }
            let val = raw_val.trim();
            if val.is_empty() {
                map.entry(key.clone()).or_default();
                current_key = Some(key);
            } else if val.starts_with('[') && val.ends_with(']') {
                let items: Vec<String> = val[1..val.len() - 1]
                    .split(',')
                    .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                map.insert(key.clone(), items);
                current_key = Some(key);
            } else {
                let cleaned = val.trim_matches('"').trim_matches('\'').to_string();
                map.insert(key.clone(), vec![cleaned]);
                current_key = Some(key);
            }
        }
    }

    map
}

pub fn parse_headings(content: &str) -> Vec<HeadingItem> {
    let lines: Vec<&str> = content.lines().collect();
    let fm_end = find_frontmatter_end(&lines);
    let mut headings = Vec::new();
    let mut active_fence: Option<(char, usize)> = None;

    for (idx, line) in lines.iter().enumerate() {
        if let Some(end) = fm_end {
            if idx <= end {
                continue;
            }
        }
        let trimmed = line.trim_start();
        if let Some((ch, len)) = active_fence {
            if is_fence_close(trimmed, ch, len) {
                active_fence = None;
            }
            continue;
        } else if let Some(fence) = detect_fence_open(trimmed) {
            active_fence = Some(fence);
            continue;
        }
        if let Some(caps) = HEADING_RE.captures(line) {
            headings.push(HeadingItem {
                level: caps[1].len(),
                text: caps[2].trim().to_string(),
                line: idx + 1,
            });
        }
    }
    headings
}

pub fn parse_links_and_tags(content: &str) -> (Vec<(String, usize, String)>, Vec<String>) {
    let lines: Vec<&str> = content.lines().collect();
    let fm_end = find_frontmatter_end(&lines);
    let mut links = Vec::new();
    let mut tags_set = HashSet::new();
    let mut active_fence: Option<(char, usize)> = None;
    let mut in_fm_tags_list = false;

    for (idx, line) in lines.iter().enumerate() {
        if let Some(end) = fm_end {
            if idx <= end {
                for caps in WIKILINK_RE.captures_iter(line) {
                    if let Some(target) = caps.get(1) {
                        let target_str = target.as_str().trim().to_string();
                        if !target_str.is_empty() && !is_image_filename(&target_str) {
                            links.push((target_str, idx + 1, truncate_snippet(line, 160)));
                        }
                    }
                }
                if idx > 0 && idx < end {
                    let trimmed = line.trim();
                    let lower_trimmed = trimmed.to_ascii_lowercase();
                    if lower_trimmed.starts_with("tags:") {
                        let val = trimmed[5..].trim();
                        if val.is_empty() {
                            in_fm_tags_list = true;
                        } else {
                            in_fm_tags_list = false;
                            let val_no_comment = val.split('#').next().unwrap_or(val).trim();
                            let cleaned = val_no_comment
                                .trim_start_matches('[')
                                .trim_end_matches(']');
                            for part in cleaned.split([',', ' ']) {
                                let t = part
                                    .trim()
                                    .trim_matches('"')
                                    .trim_matches('\'')
                                    .trim_start_matches('#');
                                if !t.is_empty() {
                                    tags_set.insert(t.to_lowercase());
                                }
                            }
                        }
                    } else if in_fm_tags_list {
                        if let Some(item) = trimmed.strip_prefix('-') {
                            let t = item
                                .trim()
                                .trim_matches('"')
                                .trim_matches('\'')
                                .trim_start_matches('#');
                            if !t.is_empty() {
                                tags_set.insert(t.to_lowercase());
                            }
                        } else if !trimmed.is_empty() {
                            in_fm_tags_list = false;
                        }
                    }
                }
                continue;
            }
        }

        let trimmed = line.trim_start();
        if let Some((ch, len)) = active_fence {
            if is_fence_close(trimmed, ch, len) {
                active_fence = None;
            }
            continue;
        } else if let Some(fence) = detect_fence_open(trimmed) {
            active_fence = Some(fence);
            continue;
        }

        let has_links = line.contains("[[");
        let has_tags = line.contains('#');
        if !has_links && !has_tags {
            continue;
        }
        let without_inline_code = strip_inline_code(line);
        if has_links && without_inline_code.contains("[[") {
            for caps in WIKILINK_RE.captures_iter(&without_inline_code) {
                if let (Some(full), Some(target)) = (caps.get(0), caps.get(1)) {
                    let target_str = target.as_str().trim().to_string();
                    let is_embed =
                        full.start() > 0 && without_inline_code.as_bytes()[full.start() - 1] == b'!';
                    if !target_str.is_empty() && !(is_embed && is_image_filename(&target_str)) {
                        links.push((target_str, idx + 1, truncate_snippet(line, 160)));
                    }
                }
            }
        }

        if has_tags && without_inline_code.contains('#') {
            let tag_haystack = if without_inline_code.contains("](") {
                MD_LINK_RE.replace_all(&without_inline_code, " ")
            } else {
                Cow::Borrowed(without_inline_code.as_ref())
            };
            for caps in TAG_RE.captures_iter(&tag_haystack) {
                if let Some(tag) = caps.get(1) {
                    tags_set.insert(tag.as_str().to_lowercase());
                }
            }
        }
    }

    let mut tags: Vec<String> = tags_set.into_iter().collect();
    tags.sort();
    (links, tags)
}

fn strip_prefix_case_insensitive<'a>(s: &'a str, prefix_lower: &str) -> Option<&'a str> {
    if prefix_lower.is_empty() {
        return Some(s);
    }
    let mut pref_chars = prefix_lower.chars();
    for (byte_idx, ch) in s.char_indices() {
        for lc in ch.to_lowercase() {
            match pref_chars.next() {
                Some(pc) if pc == lc => {}
                _ => return None,
            }
        }
        if pref_chars.as_str().is_empty() {
            return Some(&s[byte_idx + ch.len_utf8()..]);
        }
    }
    None
}

fn strip_inline_code(line: &str) -> Cow<'_, str> {
    if !line.contains('`') {
        return Cow::Borrowed(line);
    }
    let bytes = line.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;
    let mut text_start = 0;

    while i < len {
        if bytes[i] == b'`' {
            let mut tick_count = 0;
            while i + tick_count < len && bytes[i + tick_count] == b'`' {
                tick_count += 1;
            }
            let mut j = i + tick_count;
            let mut found_close = None;
            while j < len {
                if bytes[j] == b'`' {
                    let mut close_ticks = 0;
                    while j + close_ticks < len && bytes[j + close_ticks] == b'`' {
                        close_ticks += 1;
                    }
                    if close_ticks == tick_count {
                        found_close = Some(j + close_ticks);
                        break;
                    }
                    j += close_ticks;
                } else {
                    j += 1;
                }
            }
            if let Some(code_end) = found_close {
                out.push_str(&line[text_start..i]);
                i = code_end;
                text_start = code_end;
                continue;
            }
            i += tick_count;
        } else {
            i += 1;
        }
    }
    out.push_str(&line[text_start..]);
    Cow::Owned(out)
}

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
}

fn scan_task_presence(content: &str) -> (bool, bool) {
    let lines: Vec<&str> = content.lines().collect();
    let mut idx = 0usize;
    if lines.first().map(|l| l.trim() == "---").unwrap_or(false) {
        idx = 1;
        while idx < lines.len() {
            let t = lines[idx].trim();
            idx += 1;
            if t == "---" || t == "..." {
                break;
            }
        }
    }
    let mut in_fence = false;
    let mut has_open = false;
    let mut has_done = false;
    while idx < lines.len() {
        let line = lines[idx];
        let trimmed = line.trim_start();
        idx += 1;
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        if let Some(caps) = TASK_LINE_RE.captures(line) {
            let marker = caps.get(1).map(|m| m.as_str()).unwrap_or(" ");
            if marker.eq_ignore_ascii_case("x") {
                has_done = true;
            } else {
                has_open = true;
            }
            if has_open && has_done {
                break;
            }
        }
    }
    (has_open, has_done)
}

#[derive(Debug, Clone)]
pub struct VaultCache {
    pub vault_root: PathBuf,
    pub notes_by_path: HashMap<String, CachedNoteEntry>,
    pub assets: HashMap<String, String>,
    pub index: Arc<VaultIndex>,
}

fn extract_referenced_assets(content_lower: &str) -> HashSet<String> {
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

fn parse_cached_note_entry(rel_path: &str, content: String) -> CachedNoteEntry {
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
    }
}

fn assemble_vault_index(
    notes_by_path: &HashMap<String, CachedNoteEntry>,
    assets: &HashMap<String, String>,
) -> Arc<VaultIndex> {
    let mut sorted_entries: Vec<&CachedNoteEntry> = notes_by_path.values().collect();
    sorted_entries.sort_by_cached_key(|e| e.meta.path.to_lowercase());

    let mut notes: Vec<NoteMeta> = Vec::with_capacity(sorted_entries.len());
    let mut name_to_path: HashMap<String, &str> = HashMap::with_capacity(sorted_entries.len() * 2);
    let mut tags_map: BTreeMap<String, Vec<String>> = BTreeMap::new();

    for entry in &sorted_entries {
        let rel_path = entry.meta.path.as_str();
        let name = entry.meta.name.as_str();

        for tag in &entry.meta.tags {
            tags_map
                .entry(tag.clone())
                .or_default()
                .push(rel_path.to_string());
        }

        name_to_path
            .entry(normalize_note_key(name))
            .or_insert(rel_path);
        name_to_path.insert(normalize_note_key(rel_path), rel_path);

        notes.push(entry.meta.clone());
    }

    let mut backlinks: HashMap<String, Vec<BacklinkItem>> = HashMap::new();
    let mut graph_edges: Vec<GraphEdge> = Vec::new();
    let mut edge_set: HashSet<(String, String)> = HashSet::new();
    let mut link_counts: HashMap<String, usize> = HashMap::new();
    let mut ghost_nodes: BTreeMap<String, String> = BTreeMap::new();

    for entry in &sorted_entries {
        let source_path = &entry.meta.path;
        let source_name = &entry.meta.name;
        for (target_raw, line, snippet) in &entry.raw_links {
            let key = normalize_note_key(target_raw);
            let target_id = if let Some(&resolved_path) = name_to_path.get(&key) {
                resolved_path.to_string()
            } else {
                let ghost_id = format!("ghost:{}", key);
                ghost_nodes
                    .entry(ghost_id.clone())
                    .or_insert_with(|| target_raw.clone());
                ghost_id
            };

            backlinks
                .entry(target_id.clone())
                .or_default()
                .push(BacklinkItem {
                    source_path: source_path.clone(),
                    source_name: source_name.clone(),
                    line: *line,
                    snippet: snippet.clone(),
                });

            if source_path != &target_id
                && edge_set.insert((source_path.clone(), target_id.clone()))
            {
                *link_counts.entry(source_path.clone()).or_insert(0) += 1;
                *link_counts.entry(target_id.clone()).or_insert(0) += 1;
                graph_edges.push(GraphEdge {
                    source: source_path.clone(),
                    target: target_id,
                });
            }
        }
    }

    let mut graph_nodes: Vec<GraphNode> = notes
        .iter()
        .map(|n| GraphNode {
            id: n.path.clone(),
            label: n.name.clone(),
            exists: true,
            link_count: *link_counts.get(&n.path).unwrap_or(&0),
            tags: n.tags.clone(),
        })
        .collect();

    for (ghost_id, label) in ghost_nodes {
        graph_nodes.push(GraphNode {
            id: ghost_id.clone(),
            label,
            exists: false,
            link_count: *link_counts.get(&ghost_id).unwrap_or(&0),
            tags: vec![],
        });
    }

    Arc::new(VaultIndex {
        notes,
        backlinks,
        tags: tags_map,
        graph_nodes,
        graph_edges,
        assets: assets.clone(),
    })
}

impl VaultCache {
    pub fn build(vault_root: &Path) -> Self {
        let mut notes_by_path: HashMap<String, CachedNoteEntry> = HashMap::new();
        let mut assets: HashMap<String, String> = HashMap::new();

        for entry in walk_visible_entries(vault_root) {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            if ext != "md" {
                if is_image_extension(ext) {
                    if let Ok(rel) = path.strip_prefix(vault_root) {
                        let rel_str = rel.to_string_lossy().replace('\\', "/");
                        assets.insert(rel_str.to_lowercase(), rel_str.clone());
                        if let Some(fname) = path.file_name().and_then(|s| s.to_str()) {
                            assets
                                .entry(fname.to_lowercase())
                                .or_insert_with(|| rel_str.clone());
                        }
                    }
                }
                continue;
            }

            let rel_path = match path.strip_prefix(vault_root) {
                Ok(p) => p.to_string_lossy().replace('\\', "/"),
                Err(_) => continue,
            };
            let content = fs::read_to_string(path).unwrap_or_default();
            let cached = parse_cached_note_entry(&rel_path, content);
            notes_by_path.insert(rel_path, cached);
        }

        let index = assemble_vault_index(&notes_by_path, &assets);
        Self {
            vault_root: vault_root.to_path_buf(),
            notes_by_path,
            assets,
            index,
        }
    }

    pub fn upsert_note(&mut self, rel_path: &str, content: &str) {
        let normalized = rel_path.replace('\\', "/");
        if !normalized.to_ascii_lowercase().ends_with(".md") {
            return;
        }
        if let Some(existing) = self.notes_by_path.get(&normalized) {
            if existing.content == content {
                return;
            }
        }
        let cached = parse_cached_note_entry(&normalized, content.to_string());
        self.notes_by_path.insert(normalized, cached);
        self.index = assemble_vault_index(&self.notes_by_path, &self.assets);
    }

    pub fn apply_batch(&mut self, updates: Vec<(String, Option<String>)>) {
        let mut dirty = false;
        for (rel_path, maybe_content) in updates {
            let normalized = rel_path.replace('\\', "/").trim_end_matches('/').to_string();
            match maybe_content {
                Some(content) => {
                    if !normalized.to_ascii_lowercase().ends_with(".md") {
                        continue;
                    }
                    let unchanged = self
                        .notes_by_path
                        .get(&normalized)
                        .map(|e| e.content == content)
                        .unwrap_or(false);
                    if !unchanged {
                        let cached = parse_cached_note_entry(&normalized, content);
                        self.notes_by_path.insert(normalized, cached);
                        dirty = true;
                    }
                }
                None => {
                    let prefix = format!("{}/", normalized);
                    let before_n = self.notes_by_path.len();
                    self.notes_by_path
                        .retain(|k, _| k != &normalized && !k.starts_with(&prefix));
                    let before_a = self.assets.len();
                    self.assets
                        .retain(|_, v| v != &normalized && !v.starts_with(&prefix));
                    if self.notes_by_path.len() != before_n || self.assets.len() != before_a {
                        dirty = true;
                    }
                }
            }
        }
        if dirty {
            self.index = assemble_vault_index(&self.notes_by_path, &self.assets);
        }
    }

    pub fn remove_entry(&mut self, rel_path: &str) {
        self.apply_batch(vec![(rel_path.to_string(), None)]);
    }

    pub fn register_asset(&mut self, rel_path: &str) {
        let rel_str = rel_path.replace('\\', "/");
        let ext = Path::new(&rel_str)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        if !is_image_extension(ext) {
            return;
        }
        self.assets.insert(rel_str.to_lowercase(), rel_str.clone());
        if let Some(fname) = Path::new(&rel_str).file_name().and_then(|s| s.to_str()) {
            self.assets
                .entry(fname.to_lowercase())
                .or_insert_with(|| rel_str.clone());
        }
        let mut next_index = (*self.index).clone();
        next_index.assets = self.assets.clone();
        self.index = Arc::new(next_index);
    }

    pub fn list_markdown_contents(&self) -> Vec<VaultNoteContentItem> {
        let mut items: Vec<VaultNoteContentItem> = self
            .notes_by_path
            .values()
            .map(|entry| VaultNoteContentItem {
                path: entry.meta.path.clone(),
                name: entry.meta.name.clone(),
                content: entry.content.clone(),
            })
            .collect();
        items.sort_by(|a, b| a.path.cmp(&b.path));
        items
    }

    pub fn get_writing_activity(&self, days: u32) -> Vec<WritingDayActivity> {
        let clamped_days = days.clamp(2, 365) as i64;
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let today_ymd = unix_secs_to_ymd(now_secs);
        let cutoff_ymd = unix_secs_to_ymd(now_secs - clamped_days * 86_400);

        let mut by_date: BTreeMap<String, (usize, usize)> = BTreeMap::new();
        for entry in self.notes_by_path.values() {
            let date_str = extract_ymd_from_name(&entry.meta.name).or_else(|| {
                self.vault_root
                    .join(&entry.meta.path)
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| unix_secs_to_ymd(d.as_secs() as i64))
            });
            let Some(ymd) = date_str else {
                continue;
            };
            if ymd < cutoff_ymd || ymd > today_ymd {
                continue;
            }
            let slot = by_date.entry(ymd).or_insert((0, 0));
            slot.0 += 1;
            slot.1 += entry.meta.word_count;
        }

        by_date
            .into_iter()
            .map(|(date, (notes_count, words))| WritingDayActivity {
                date,
                notes_count,
                words,
            })
            .collect()
    }

    pub fn search(&self, query: &str, max_results: usize) -> Vec<SearchMatch> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return Vec::new();
        }

        let mut matches = Vec::new();
        for note in &self.index.notes {
            let Some(entry) = self.notes_by_path.get(&note.path) else {
                continue;
            };
            if !entry.content_lower.contains(&q) {
                continue;
            }
            for (idx, (line, line_lower)) in entry
                .content
                .lines()
                .zip(entry.content_lower.lines())
                .enumerate()
            {
                if line_lower.contains(&q) {
                    matches.push(SearchMatch {
                        path: entry.meta.path.clone(),
                        name: entry.meta.name.clone(),
                        line: idx + 1,
                        snippet: line.trim().chars().take(160).collect(),
                    });
                    if matches.len() >= max_results {
                        return matches;
                    }
                }
            }
        }
        matches
    }

    pub fn find_unlinked_mentions(
        &self,
        target_rel_path: &str,
        max_results: usize,
    ) -> Vec<UnlinkedMention> {
        let normalized_target = target_rel_path.replace('\\', "/");
        let Some(target_entry) = self.notes_by_path.get(&normalized_target) else {
            return Vec::new();
        };

        let mut raw_terms: Vec<String> = Vec::new();
        if target_entry.meta.name.chars().count() >= 3 {
            raw_terms.push(target_entry.meta.name.clone());
        }
        for key in ["aliases", "alias"] {
            if let Some(vals) = target_entry.meta.frontmatter.get(key) {
                for v in vals {
                    let trimmed = v.trim();
                    if trimmed.chars().count() >= 3
                        && !raw_terms.iter().any(|t| t.eq_ignore_ascii_case(trimmed))
                    {
                        raw_terms.push(trimmed.to_string());
                    }
                }
            }
        }
        if raw_terms.is_empty() {
            return Vec::new();
        }
        raw_terms.sort_by_key(|t| std::cmp::Reverse(t.len()));
        let terms_lower: Vec<String> = raw_terms.iter().map(|t| t.to_lowercase()).collect();
        let pattern = raw_terms
            .iter()
            .map(|t| regex::escape(t))
            .collect::<Vec<_>>()
            .join("|");
        let Ok(term_re) = Regex::new(&format!("(?i)({})", pattern)) else {
            return Vec::new();
        };

        let mut results = Vec::new();
        for note in &self.index.notes {
            if note.path == normalized_target {
                continue;
            }
            let Some(entry) = self.notes_by_path.get(&note.path) else {
                continue;
            };
            if !terms_lower.iter().any(|t| entry.content_lower.contains(t)) {
                continue;
            }

            let lines: Vec<&str> = entry.content.lines().collect();
            let mut idx = 0usize;
            if lines.first().map(|l| l.trim()) == Some("---") {
                for (k, l) in lines.iter().enumerate().skip(1).take(120) {
                    let t = l.trim();
                    if t == "---" || t == "..." {
                        idx = k + 1;
                        break;
                    }
                }
            }

            let mut active_fence: Option<(char, usize)> = None;
            while idx < lines.len() {
                let line = lines[idx];
                let trimmed = line.trim();
                if let Some((fc, flen)) = active_fence {
                    if is_fence_close(trimmed, fc, flen) {
                        active_fence = None;
                    }
                    idx += 1;
                    continue;
                }
                if let Some(open) = detect_fence_open(trimmed) {
                    active_fence = Some(open);
                    idx += 1;
                    continue;
                }

                if let Some(matched_text) = find_first_unlinked_in_line(line, &term_re) {
                    results.push(UnlinkedMention {
                        source_path: entry.meta.path.clone(),
                        source_name: entry.meta.name.clone(),
                        line: idx + 1,
                        matched_text,
                        snippet: truncate_snippet(line, 140),
                    });
                    if results.len() >= max_results {
                        return results;
                    }
                }
                idx += 1;
            }
        }
        results
    }

    pub fn list_tasks(&self) -> Vec<TaskItem> {
        let mut tasks = Vec::new();
        for note in &self.index.notes {
            let Some(entry) = self.notes_by_path.get(&note.path) else {
                continue;
            };
            if !entry.content.contains("[ ]")
                && !entry.content.contains("[x]")
                && !entry.content.contains("[X]")
            {
                continue;
            }
            let lines: Vec<&str> = entry.content.lines().collect();
            let mut idx = 0usize;
            if lines.first().map(|l| l.trim()) == Some("---") {
                for (k, l) in lines.iter().enumerate().skip(1).take(120) {
                    let t = l.trim();
                    if t == "---" || t == "..." {
                        idx = k + 1;
                        break;
                    }
                }
            }
            let mut active_fence: Option<(char, usize)> = None;
            while idx < lines.len() {
                let line = lines[idx];
                let trimmed = line.trim();
                if let Some((fc, flen)) = active_fence {
                    if is_fence_close(trimmed, fc, flen) {
                        active_fence = None;
                    }
                    idx += 1;
                    continue;
                }
                if let Some(open) = detect_fence_open(trimmed) {
                    active_fence = Some(open);
                    idx += 1;
                    continue;
                }
                if line.contains('[') {
                    if let Some(caps) = TASK_LINE_RE.captures(line) {
                    let done = caps.get(1).map(|m| m.as_str() != " ").unwrap_or(false);
                    let raw_text = caps.get(2).map(|m| m.as_str().trim()).unwrap_or("");
                    let mut task_tags: Vec<String> = Vec::new();
                    for tm in TAG_RE.captures_iter(raw_text) {
                        if let Some(tg) = tm.get(1) {
                            let lower = tg.as_str().to_lowercase();
                            if !task_tags.contains(&lower) {
                                task_tags.push(lower);
                            }
                        }
                    }
                    for nt in &entry.meta.tags {
                        if !task_tags.contains(nt) {
                            task_tags.push(nt.clone());
                        }
                    }
                    let due_date = DUE_DATE_RE
                        .captures(raw_text)
                        .and_then(|c| c.get(1))
                        .map(|m| m.as_str().to_string());
                    let recurrence = parse_task_recurrence(raw_text).map(|r| r.label);
                    tasks.push(TaskItem {
                        path: entry.meta.path.clone(),
                        name: entry.meta.name.clone(),
                        folder: entry.meta.folder.clone(),
                        line: idx + 1,
                        text: raw_text.to_string(),
                        done,
                        tags: task_tags,
                        due_date,
                        recurrence,
                    });
                    }
                }
                idx += 1;
            }
        }
        tasks
    }

    pub fn find_related_notes(&self, target_rel_path: &str, limit: usize) -> Vec<RelatedNote> {
        compute_related_notes(&self.notes_by_path, &self.index, target_rel_path, limit)
    }

    pub fn search_advanced(&self, opts: &SearchOptions) -> Result<Vec<SearchMatch>, String> {
        let q = opts.query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let max_results = opts.max_results.unwrap_or(150).clamp(1, 500);
        let folder_filter = opts
            .folder
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.trim_matches('/').to_lowercase());
        let tag_filter = opts
            .tag
            .as_deref()
            .map(|s| s.trim().trim_start_matches('#').to_lowercase())
            .filter(|s| !s.is_empty());
        let folder_prefix = folder_filter.as_ref().map(|ff| format!("{}/", ff));

        if opts.regex {
            let pat = if opts.case_sensitive {
                q.to_string()
            } else {
                format!("(?i){}", q)
            };
            let compiled_re = Regex::new(&pat).map_err(|e| format!("Invalid regex: {}", e))?;
            let mut matches = Vec::new();
            for note in &self.index.notes {
                if let Some(ref ff) = folder_filter {
                    let nf = note.folder.to_lowercase();
                    if nf != *ff
                        && !folder_prefix
                            .as_deref()
                            .map(|p| nf.starts_with(p))
                            .unwrap_or(false)
                    {
                        continue;
                    }
                }
                if let Some(ref tf) = tag_filter {
                    let tf_prefix = format!("{}/", tf);
                    if !note.tags.iter().any(|t| t == tf || t.starts_with(&tf_prefix)) {
                        continue;
                    }
                }
                let Some(entry) = self.notes_by_path.get(&note.path) else {
                    continue;
                };
                for (idx, line) in entry.content.lines().enumerate() {
                    if compiled_re.is_match(line) {
                        matches.push(SearchMatch {
                            path: entry.meta.path.clone(),
                            name: entry.meta.name.clone(),
                            line: idx + 1,
                            snippet: line.trim().chars().take(160).collect(),
                        });
                        if matches.len() >= max_results {
                            return Ok(matches);
                        }
                    }
                }
            }
            return Ok(matches);
        }

        let parsed = parse_search_query(q);
        if parsed.is_empty() {
            return Ok(Vec::new());
        }
        let terms_lower: Vec<String> = parsed
            .include_terms
            .iter()
            .map(|t| t.to_lowercase())
            .collect();

        let mut matches = Vec::new();
        for note in &self.index.notes {
            if let Some(ref ff) = folder_filter {
                let nf = note.folder.to_lowercase();
                if nf != *ff
                    && !folder_prefix
                        .as_deref()
                        .map(|p| nf.starts_with(p))
                        .unwrap_or(false)
                {
                    continue;
                }
            }
            if let Some(ref tf) = tag_filter {
                let tf_prefix = format!("{}/", tf);
                if !note.tags.iter().any(|t| t == tf || t.starts_with(&tf_prefix)) {
                    continue;
                }
            }
            let Some(entry) = self.notes_by_path.get(&note.path) else {
                continue;
            };
            if !note_matches_operators(entry, &self.index, &parsed, opts.case_sensitive) {
                continue;
            }

            if parsed.include_terms.is_empty() {
                let (line_no, snippet) = pick_operator_match_snippet(entry, &parsed);
                matches.push(SearchMatch {
                    path: entry.meta.path.clone(),
                    name: entry.meta.name.clone(),
                    line: line_no,
                    snippet,
                });
                if matches.len() >= max_results {
                    return Ok(matches);
                }
                continue;
            }

            let mut note_line_hits = 0usize;
            for (idx, (line, line_lower)) in entry
                .content
                .lines()
                .zip(entry.content_lower.lines())
                .enumerate()
            {
                let line_hits_all = if opts.case_sensitive {
                    parsed.include_terms.iter().all(|t| line.contains(t))
                } else {
                    terms_lower.iter().all(|t| line_lower.contains(t))
                };
                if line_hits_all {
                    matches.push(SearchMatch {
                        path: entry.meta.path.clone(),
                        name: entry.meta.name.clone(),
                        line: idx + 1,
                        snippet: line.trim().chars().take(160).collect(),
                    });
                    note_line_hits += 1;
                    if matches.len() >= max_results {
                        return Ok(matches);
                    }
                }
            }

            // If multi-term query matched across different lines (or in the note title),
            // emit up to 3 lines containing any term so the user still jumps directly to a hit.
            if note_line_hits == 0 {
                let mut fallback_hits = 0usize;
                for (idx, (line, line_lower)) in entry
                    .content
                    .lines()
                    .zip(entry.content_lower.lines())
                    .enumerate()
                {
                    let line_hits_any = if opts.case_sensitive {
                        parsed.include_terms.iter().any(|t| line.contains(t))
                    } else {
                        terms_lower.iter().any(|t| line_lower.contains(t))
                    };
                    if line_hits_any {
                        matches.push(SearchMatch {
                            path: entry.meta.path.clone(),
                            name: entry.meta.name.clone(),
                            line: idx + 1,
                            snippet: line.trim().chars().take(160).collect(),
                        });
                        fallback_hits += 1;
                        if matches.len() >= max_results || fallback_hits >= 3 {
                            break;
                        }
                    }
                }
                if fallback_hits == 0 {
                    let (line_no, snippet) = pick_operator_match_snippet(entry, &parsed);
                    matches.push(SearchMatch {
                        path: entry.meta.path.clone(),
                        name: entry.meta.name.clone(),
                        line: line_no,
                        snippet,
                    });
                }
                if matches.len() >= max_results {
                    return Ok(matches);
                }
            }
        }
        Ok(matches)
    }

    pub fn plan_replace_in_vault(
        &self,
        opts: &SearchOptions,
        replacement: &str,
    ) -> Result<(Vec<(String, String)>, usize), String> {
        let q = opts.query.trim();
        if q.is_empty() {
            return Err("Search query cannot be empty".to_string());
        }
        let parsed_ops = if opts.regex {
            None
        } else {
            let p = parse_search_query(q);
            if p.has_operators() {
                Some(p)
            } else {
                None
            }
        };

        let literal_needle = if let Some(ref p) = parsed_ops {
            if p.include_terms.is_empty() {
                return Err("Provide text terms alongside search operators to replace".to_string());
            }
            p.include_terms.join(" ")
        } else {
            q.to_string()
        };

        let pat = if opts.regex {
            if opts.case_sensitive {
                q.to_string()
            } else {
                format!("(?i){}", q)
            }
        } else if opts.case_sensitive {
            regex::escape(&literal_needle)
        } else {
            format!("(?i){}", regex::escape(&literal_needle))
        };
        let re = Regex::new(&pat).map_err(|e| format!("Invalid regex: {}", e))?;

        let folder_filter = opts
            .folder
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.trim_matches('/').to_lowercase());
        let tag_filter = opts
            .tag
            .as_deref()
            .map(|s| s.trim().trim_start_matches('#').to_lowercase())
            .filter(|s| !s.is_empty());

        let folder_prefix = folder_filter.as_ref().map(|ff| format!("{}/", ff));
        let target_paths: Vec<String> = self
            .index
            .notes
            .iter()
            .filter(|note| {
                if let Some(ref ff) = folder_filter {
                    let nf = note.folder.to_lowercase();
                    if nf != *ff
                        && !folder_prefix
                            .as_deref()
                            .map(|p| nf.starts_with(p))
                            .unwrap_or(false)
                    {
                        return false;
                    }
                }
                if let Some(ref tf) = tag_filter {
                    let tf_prefix = format!("{}/", tf);
                    if !note.tags.iter().any(|t| t == tf || t.starts_with(&tf_prefix)) {
                        return false;
                    }
                }
                if let Some(ref parsed) = parsed_ops {
                    if let Some(entry) = self.notes_by_path.get(&note.path) {
                        if !note_matches_operators(entry, &self.index, parsed, opts.case_sensitive) {
                            return false;
                        }
                    } else {
                        return false;
                    }
                }
                true
            })
            .map(|n| n.path.clone())
            .collect();

        let mut total_replacements = 0usize;
        let mut planned: Vec<(String, String)> = Vec::new();

        for rel_path in target_paths {
            let Some(entry) = self.notes_by_path.get(&rel_path) else {
                continue;
            };
            let mut file_hits = 0usize;
            let next_content = if opts.regex {
                let mut out = String::with_capacity(entry.content.len());
                let mut last = 0usize;
                for caps in re.captures_iter(&entry.content) {
                    if let Some(m) = caps.get(0) {
                        out.push_str(&entry.content[last..m.start()]);
                        caps.expand(replacement, &mut out);
                        last = m.end();
                        file_hits += 1;
                    }
                }
                if file_hits == 0 {
                    continue;
                }
                out.push_str(&entry.content[last..]);
                out
            } else {
                let mut out = String::with_capacity(entry.content.len());
                let mut last = 0usize;
                for m in re.find_iter(&entry.content) {
                    out.push_str(&entry.content[last..m.start()]);
                    out.push_str(replacement);
                    last = m.end();
                    file_hits += 1;
                }
                if file_hits == 0 {
                    continue;
                }
                out.push_str(&entry.content[last..]);
                out
            };
            total_replacements += file_hits;
            planned.push((rel_path, next_content));
        }

        Ok((planned, total_replacements))
    }

    #[cfg(test)]
    pub fn replace_in_vault(
        &mut self,
        opts: &SearchOptions,
        replacement: &str,
    ) -> Result<ReplaceResult, String> {
        let (planned, replacements) = self.plan_replace_in_vault(opts, replacement)?;
        let mut files_updated = 0usize;
        let mut updated_paths = Vec::new();
        let mut pending_updates: Vec<(String, Option<String>)> = Vec::new();
        let mut write_err: Option<String> = None;

        for (rel_path, next_content) in planned {
            let full = match crate::vault::safe_resolve(&self.vault_root, &rel_path) {
                Ok(p) => p,
                Err(e) => {
                    write_err = Some(e);
                    break;
                }
            };
            if let Err(e) = crate::vault::write_atomic(&full, &next_content) {
                write_err = Some(e);
                break;
            }
            files_updated += 1;
            updated_paths.push(rel_path.clone());
            pending_updates.push((rel_path, Some(next_content)));
        }

        if !pending_updates.is_empty() {
            self.apply_batch(pending_updates);
        }

        if let Some(err) = write_err {
            return Err(err);
        }

        Ok(ReplaceResult {
            files_updated,
            replacements,
            updated_paths,
        })
    }

    pub fn plan_rename_tag_in_vault(
        &self,
        old_tag: &str,
        new_tag: &str,
    ) -> Result<(Vec<(String, String)>, usize), String> {
        let clean_old = old_tag.trim().trim_start_matches('#').trim_matches('/');
        let clean_new = new_tag.trim().trim_start_matches('#').trim_matches('/');
        if clean_old.is_empty() || clean_new.is_empty() {
            return Err("Tag name cannot be empty".to_string());
        }
        let valid_tag = |s: &str| {
            s.chars()
                .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '/'))
        };
        if !valid_tag(clean_old) || !valid_tag(clean_new) {
            return Err("Invalid tag characters".to_string());
        }
        if clean_old == clean_new {
            return Ok((Vec::new(), 0));
        }

        let old_lower = clean_old.to_lowercase();
        let old_prefix_lower = format!("{}/", old_lower);
        let escaped_old = regex::escape(clean_old);
        let body_tag_re = Regex::new(&format!(
            r"(?i)(^|[\s(])#({})(/[\p{{L}}\p{{N}}_\-/]*)?",
            escaped_old
        ))
        .map_err(|e| e.to_string())?;

        let target_paths: Vec<String> = self
            .index
            .notes
            .iter()
            .filter(|note| {
                note.tags
                    .iter()
                    .any(|t| t == &old_lower || t.starts_with(&old_prefix_lower))
            })
            .map(|n| n.path.clone())
            .collect();

        let mut total_replacements = 0usize;
        let mut planned: Vec<(String, String)> = Vec::new();

        for rel_path in target_paths {
            let Some(entry) = self.notes_by_path.get(&rel_path) else {
                continue;
            };
            let segments: Vec<&str> = entry.content.split_inclusive('\n').collect();
            let plain_lines: Vec<&str> = segments
                .iter()
                .map(|s| s.trim_end_matches(&['\r', '\n'][..]))
                .collect();
            let fm_end = find_frontmatter_end(&plain_lines);

            let mut out = String::with_capacity(entry.content.len());
            let mut file_hits = 0usize;
            let mut fence: Option<(char, usize)> = None;
            let mut in_fm_tags_list = false;

            for (idx, seg) in segments.iter().enumerate() {
                let (line, ending) = if let Some(s) = seg.strip_suffix("\r\n") {
                    (s, "\r\n")
                } else if let Some(s) = seg.strip_suffix('\n') {
                    (s, "\n")
                } else {
                    (*seg, "")
                };

                if let Some(end) = fm_end {
                    if idx <= end {
                        if idx > 0 && idx < end {
                            let trimmed = line.trim();
                            let lower_trimmed = trimmed.to_lowercase();
                            if lower_trimmed.starts_with("tags:") {
                                if let Some(colon) = line.find(':') {
                                    let prefix = &line[..=colon];
                                    let rest = &line[colon + 1..];
                                    if rest.trim().is_empty() {
                                        in_fm_tags_list = true;
                                        out.push_str(line);
                                        out.push_str(ending);
                                    } else {
                                        in_fm_tags_list = false;
                                        let rest_trimmed = rest.trim();
                                        let (val_part, comment_part) =
                                            if let Some(cidx) = rest_trimmed.find(" #") {
                                                (&rest_trimmed[..cidx], &rest_trimmed[cidx..])
                                            } else {
                                                (rest_trimmed, "")
                                            };
                                        let val_trimmed = val_part.trim();
                                        let is_bracket = val_trimmed.starts_with('[')
                                            && val_trimmed.ends_with(']');
                                        let inner = val_trimmed
                                            .trim_start_matches('[')
                                            .trim_end_matches(']');
                                        let use_comma = inner.contains(',') || is_bracket;
                                        let raw_items: Vec<&str> = if use_comma {
                                            inner.split(',').collect()
                                        } else {
                                            inner.split_whitespace().collect()
                                        };
                                        let parts: Vec<String> = raw_items
                                            .into_iter()
                                            .map(|raw| {
                                                let t = raw.trim();
                                                let quote =
                                                    if t.starts_with('"') && t.ends_with('"') {
                                                        "\""
                                                    } else if t.starts_with('\'')
                                                        && t.ends_with('\'')
                                                    {
                                                        "'"
                                                    } else {
                                                        ""
                                                    };
                                                let unquoted =
                                                    t.trim_matches('"').trim_matches('\'');
                                                let has_hash = unquoted.starts_with('#');
                                                let bare = unquoted.trim_start_matches('#');
                                                let bare_low = bare.to_lowercase();
                                                if bare_low == old_lower {
                                                    file_hits += 1;
                                                    format!(
                                                        "{}{}{}{}",
                                                        quote,
                                                        if has_hash { "#" } else { "" },
                                                        clean_new,
                                                        quote
                                                    )
                                                } else if let Some(rest_sub) =
                                                    strip_prefix_case_insensitive(
                                                        bare,
                                                        &old_prefix_lower,
                                                    )
                                                {
                                                    file_hits += 1;
                                                    format!(
                                                        "{}{}{}/{}{}",
                                                        quote,
                                                        if has_hash { "#" } else { "" },
                                                        clean_new,
                                                        rest_sub,
                                                        quote
                                                    )
                                                } else {
                                                    t.to_string()
                                                }
                                            })
                                            .collect();
                                        let joiner = if use_comma { ", " } else { " " };
                                        if is_bracket {
                                            out.push_str(&format!(
                                                "{} [{}]{}",
                                                prefix,
                                                parts.join(joiner),
                                                comment_part
                                            ));
                                        } else {
                                            out.push_str(&format!(
                                                "{} {}{}",
                                                prefix,
                                                parts.join(joiner),
                                                comment_part
                                            ));
                                        }
                                        out.push_str(ending);
                                    }
                                    continue;
                                }
                            } else if in_fm_tags_list {
                                if trimmed.starts_with('-') {
                                    if let Some(dash_pos) = line.find('-') {
                                        let before_val = &line[..=dash_pos];
                                        let raw_val = line[dash_pos + 1..].trim();
                                        let quote =
                                            if raw_val.starts_with('"') && raw_val.ends_with('"') {
                                                "\""
                                            } else if raw_val.starts_with('\'')
                                                && raw_val.ends_with('\'')
                                            {
                                                "'"
                                            } else {
                                                ""
                                            };
                                        let unquoted =
                                            raw_val.trim_matches('"').trim_matches('\'');
                                        let has_hash = unquoted.starts_with('#');
                                        let bare = unquoted.trim_start_matches('#');
                                        let bare_low = bare.to_lowercase();
                                        if bare_low == old_lower {
                                            file_hits += 1;
                                            out.push_str(&format!(
                                                "{} {}{}{}{}",
                                                before_val,
                                                quote,
                                                if has_hash { "#" } else { "" },
                                                clean_new,
                                                quote
                                            ));
                                            out.push_str(ending);
                                            continue;
                                        } else if let Some(rest_sub) =
                                            strip_prefix_case_insensitive(bare, &old_prefix_lower)
                                        {
                                            file_hits += 1;
                                            out.push_str(&format!(
                                                "{} {}{}{}/{}{}",
                                                before_val,
                                                quote,
                                                if has_hash { "#" } else { "" },
                                                clean_new,
                                                rest_sub,
                                                quote
                                            ));
                                            out.push_str(ending);
                                            continue;
                                        }
                                    }
                                } else if !trimmed.is_empty() {
                                    in_fm_tags_list = false;
                                }
                            }
                        }
                        out.push_str(line);
                        out.push_str(ending);
                        continue;
                    }
                }

                let trimmed = line.trim_start();
                if let Some((fc, flen)) = fence {
                    out.push_str(line);
                    out.push_str(ending);
                    if is_fence_close(trimmed, fc, flen) {
                        fence = None;
                    }
                    continue;
                }
                if let Some(opened) = detect_fence_open(trimmed) {
                    fence = Some(opened);
                    out.push_str(line);
                    out.push_str(ending);
                    continue;
                }

                if !line.contains('#') {
                    out.push_str(line);
                    out.push_str(ending);
                    continue;
                }

                let md_link_spans: Vec<(usize, usize)> = if line.contains("](") {
                    MD_LINK_RE
                        .find_iter(line)
                        .map(|m| (m.start(), m.end()))
                        .collect()
                } else {
                    Vec::new()
                };

                let replace_plain = |slice: &str, base_offset: usize, hits: &mut usize| -> String {
                    let mut res = String::with_capacity(slice.len());
                    let mut last = 0usize;
                    for caps in body_tag_re.captures_iter(slice) {
                        let Some(m) = caps.get(0) else {
                            continue;
                        };
                        let abs_start = base_offset + m.start();
                        let abs_end = base_offset + m.end();
                        if md_link_spans
                            .iter()
                            .any(|&(ls, le)| abs_start < le && abs_end > ls)
                        {
                            continue;
                        }
                        let end = m.end();
                        let next_char = slice[end..].chars().next();
                        let is_boundary = next_char
                            .map(|c| !(c.is_alphanumeric() || matches!(c, '_' | '-' | '/')))
                            .unwrap_or(true);
                        if !is_boundary {
                            continue;
                        }
                        res.push_str(&slice[last..m.start()]);
                        let pre = caps.get(1).map(|g| g.as_str()).unwrap_or("");
                        let sub = caps.get(3).map(|g| g.as_str()).unwrap_or("");
                        res.push_str(pre);
                        res.push('#');
                        res.push_str(clean_new);
                        res.push_str(sub);
                        *hits += 1;
                        last = end;
                    }
                    res.push_str(&slice[last..]);
                    res
                };

                let bytes = line.as_bytes();
                let mut i = 0usize;
                let mut text_start = 0usize;
                while i < bytes.len() {
                    if bytes[i] == b'`' {
                        let mut tick_count = 0usize;
                        while i + tick_count < bytes.len() && bytes[i + tick_count] == b'`' {
                            tick_count += 1;
                        }
                        let mut j = i + tick_count;
                        let mut found_close = None;
                        while j < bytes.len() {
                            if bytes[j] == b'`' {
                                let mut close_count = 0usize;
                                while j + close_count < bytes.len()
                                    && bytes[j + close_count] == b'`'
                                {
                                    close_count += 1;
                                }
                                if close_count == tick_count {
                                    found_close = Some(j + close_count);
                                    break;
                                }
                                j += close_count;
                            } else {
                                j += 1;
                            }
                        }
                        if let Some(code_end) = found_close {
                            out.push_str(&replace_plain(
                                &line[text_start..i],
                                text_start,
                                &mut file_hits,
                            ));
                            out.push_str(&line[i..code_end]);
                            i = code_end;
                            text_start = code_end;
                            continue;
                        }
                        i += tick_count;
                    } else {
                        i += 1;
                    }
                }
                out.push_str(&replace_plain(
                    &line[text_start..],
                    text_start,
                    &mut file_hits,
                ));
                out.push_str(ending);
            }

            if file_hits > 0 && out != entry.content {
                total_replacements += file_hits;
                planned.push((rel_path, out));
            }
        }

        Ok((planned, total_replacements))
    }

    #[cfg(test)]
    pub fn rename_tag_in_vault(
        &mut self,
        old_tag: &str,
        new_tag: &str,
    ) -> Result<ReplaceResult, String> {
        let (planned, replacements) = self.plan_rename_tag_in_vault(old_tag, new_tag)?;
        let mut files_updated = 0usize;
        let mut updated_paths = Vec::new();
        let mut refreshed_entries: Vec<(String, Option<String>)> = Vec::new();
        let mut write_err: Option<String> = None;

        for (rel_path, out) in planned {
            let full = match crate::vault::safe_resolve(&self.vault_root, &rel_path) {
                Ok(p) => p,
                Err(e) => {
                    write_err = Some(e);
                    break;
                }
            };
            if let Err(e) = crate::vault::write_atomic(&full, &out) {
                write_err = Some(format!("Failed to update {}: {}", rel_path, e));
                break;
            }
            files_updated += 1;
            updated_paths.push(rel_path.clone());
            refreshed_entries.push((rel_path, Some(out)));
        }

        if !refreshed_entries.is_empty() {
            self.apply_batch(refreshed_entries);
        }

        if let Some(err) = write_err {
            return Err(err);
        }

        Ok(ReplaceResult {
            files_updated,
            replacements,
            updated_paths,
        })
    }

    pub fn find_orphan_attachments(&self) -> Vec<OrphanAttachment> {
        let mut unique_assets: Vec<String> = self
            .assets
            .values()
            .cloned()
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        if unique_assets.is_empty() {
            return Vec::new();
        }
        unique_assets.sort_by_cached_key(|p| p.to_lowercase());

        let mut canvas_refs: HashSet<String> = HashSet::new();
        for entry in walk_visible_entries(&self.vault_root) {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("canvas") {
                if let Ok(raw) = fs::read_to_string(path) {
                    let lower = raw.to_lowercase();
                    canvas_refs.extend(extract_referenced_assets(&lower));
                }
            }
        }

        let mut all_refs: HashSet<&str> = HashSet::new();
        for entry in self.notes_by_path.values() {
            for r in &entry.referenced_assets {
                all_refs.insert(r.as_str());
            }
        }
        for r in &canvas_refs {
            all_refs.insert(r.as_str());
        }

        unique_assets
            .into_iter()
            .filter_map(|rel_path| {
                let file_name = Path::new(&rel_path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&rel_path)
                    .to_string();
                let rel_lower = rel_path.to_lowercase();
                let name_lower = file_name.to_lowercase();
                let encoded_name = name_lower.replace(' ', "%20");
                if all_refs.contains(name_lower.as_str())
                    || all_refs.contains(rel_lower.as_str())
                    || all_refs.contains(encoded_name.as_str())
                {
                    return None;
                }
                let size_bytes = self
                    .vault_root
                    .join(&rel_path)
                    .metadata()
                    .map(|m| m.len())
                    .unwrap_or(0);
                Some(OrphanAttachment {
                    rel_path,
                    file_name,
                    size_bytes,
                })
            })
            .collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RecurrenceUnit {
    Day,
    Week,
    Month,
    Year,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedRecurrence {
    label: String,
    unit: RecurrenceUnit,
    interval: u32,
}

fn unit_from_token(token: &str) -> Option<RecurrenceUnit> {
    let lower = token.trim().to_lowercase();
    if lower.starts_with("day")
        || lower.starts_with("dia")
        || lower == "daily"
        || lower == "diariamente"
        || lower == "d"
    {
        Some(RecurrenceUnit::Day)
    } else if lower.starts_with("week")
        || lower.starts_with("semana")
        || lower == "weekly"
        || lower == "semanalmente"
        || lower == "w"
    {
        Some(RecurrenceUnit::Week)
    } else if lower.starts_with("month")
        || lower.starts_with("mes")
        || lower.starts_with("mês")
        || lower == "monthly"
        || lower == "mensalmente"
        || lower == "m"
    {
        Some(RecurrenceUnit::Month)
    } else if lower.starts_with("year")
        || lower.starts_with("ano")
        || lower == "yearly"
        || lower == "anualmente"
        || lower == "y"
    {
        Some(RecurrenceUnit::Year)
    } else {
        None
    }
}

fn parse_task_recurrence(text: &str) -> Option<ParsedRecurrence> {
    if text.contains('🔁') {
        if let Some(caps) = RECURRENCE_EMOJI_RE.captures(text) {
            let full = caps.get(0)?.as_str();
            let label = full.trim_start_matches('🔁').trim().to_string();
            if let (Some(num_m), Some(unit_m)) = (caps.get(1), caps.get(2)) {
                let interval = num_m.as_str().parse::<u32>().unwrap_or(1).clamp(1, 365);
                let unit = unit_from_token(unit_m.as_str())?;
                return Some(ParsedRecurrence {
                    label,
                    unit,
                    interval,
                });
            }
            if let Some(unit_m) = caps.get(3).or_else(|| caps.get(4)) {
                let unit = unit_from_token(unit_m.as_str())?;
                return Some(ParsedRecurrence {
                    label,
                    unit,
                    interval: 1,
                });
            }
        }
    }
    if let Some(caps) = RECURRENCE_TAG_RE.captures(text) {
        if let (Some(num_m), Some(unit_m)) = (caps.get(1), caps.get(2)) {
            let interval = num_m.as_str().parse::<u32>().unwrap_or(1).clamp(1, 365);
            let unit = unit_from_token(unit_m.as_str())?;
            let label = format!("{}{}", interval, unit_m.as_str().to_lowercase());
            return Some(ParsedRecurrence {
                label,
                unit,
                interval,
            });
        }
        if let Some(word_m) = caps.get(3) {
            let unit = unit_from_token(word_m.as_str())?;
            return Some(ParsedRecurrence {
                label: word_m.as_str().to_lowercase(),
                unit,
                interval: 1,
            });
        }
    }
    None
}

fn is_leap_year(y: i32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0)
}

fn days_in_month(y: i32, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(y) {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = i64::from(y) - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = u64::from(m);
    let d = u64::from(d);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + (doe as i64) - 719468
}

fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = y + if m <= 2 { 1 } else { 0 };
    (y as i32, m as u32, d as u32)
}

fn advance_ymd(ymd: &str, unit: RecurrenceUnit, count: u32) -> Option<String> {
    let mut parts = ymd.split('-');
    let y = parts.next()?.parse::<i32>().ok()?;
    let m = parts.next()?.parse::<u32>().ok()?;
    let d = parts.next()?.parse::<u32>().ok()?;
    if parts.next().is_some() || !(1..=12).contains(&m) {
        return None;
    }
    let max_d = days_in_month(y, m);
    if d == 0 || d > max_d {
        return None;
    }
    let step = count.clamp(1, 365);
    let (ny, nm, nd) = match unit {
        RecurrenceUnit::Day => civil_from_days(days_from_civil(y, m, d) + i64::from(step)),
        RecurrenceUnit::Week => civil_from_days(days_from_civil(y, m, d) + i64::from(step) * 7),
        RecurrenceUnit::Month => {
            let total_months = i64::from(y) * 12 + i64::from(m - 1) + i64::from(step);
            let ny = total_months.div_euclid(12) as i32;
            let nm = (total_months.rem_euclid(12) + 1) as u32;
            let nd = d.min(days_in_month(ny, nm));
            (ny, nm, nd)
        }
        RecurrenceUnit::Year => {
            let ny = y.saturating_add(step as i32);
            let nd = d.min(days_in_month(ny, m));
            (ny, m, nd)
        }
    };
    Some(format!("{:04}-{:02}-{:02}", ny, nm, nd))
}

fn build_next_recurring_task_line(original_unchecked_line: &str, rec: &ParsedRecurrence) -> Option<String> {
    let existing_due = DUE_DATE_RE
        .captures(original_unchecked_line)
        .and_then(|c| c.get(1));
    let base_ymd = match existing_due {
        Some(m) => m.as_str().to_string(),
        None => {
            let now_secs = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            unix_secs_to_ymd(now_secs)
        }
    };
    let next_ymd = advance_ymd(&base_ymd, rec.unit, rec.interval)?;
    if let Some(m) = existing_due {
        Some(format!(
            "{}{}{}",
            &original_unchecked_line[..m.start()],
            next_ymd,
            &original_unchecked_line[m.end()..]
        ))
    } else {
        Some(format!("{} 📅 {}", original_unchecked_line.trim_end(), next_ymd))
    }
}

pub fn toggle_task_in_file(
    vault_root: &Path,
    rel_path: &str,
    line_no: usize,
) -> Result<String, String> {
    let full = crate::vault::safe_resolve(vault_root, rel_path)?;
    let content = fs::read_to_string(&full).map_err(|e| e.to_string())?;
    let line_ending = if content.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = content.ends_with('\n');

    let mut lines: Vec<String> = content.lines().map(|l| l.to_string()).collect();
    if line_no == 0 || line_no > lines.len() {
        return Err("Line number out of range".to_string());
    }
    let original_line = lines[line_no - 1].clone();
    let (updated_line, completing) = if let Some(caps) = TASK_LINE_RE.captures(&original_line) {
        let Some(state_match) = caps.get(1) else {
            return Err("No task checkbox found on target line".to_string());
        };
        let is_completing = state_match.as_str() == " ";
        let replacement = if is_completing { "x" } else { " " };
        let next = format!(
            "{}{}{}",
            &original_line[..state_match.start()],
            replacement,
            &original_line[state_match.end()..]
        );
        (next, is_completing)
    } else {
        return Err("No task checkbox found on target line".to_string());
    };
    lines[line_no - 1] = updated_line;

    if completing {
        if let Some(rec) = parse_task_recurrence(&original_line) {
            if let Some(next_occurrence) = build_next_recurring_task_line(&original_line, &rec) {
                let dup_above = line_no >= 2
                    && lines[line_no - 2].trim() == next_occurrence.trim();
                let dup_below = line_no < lines.len()
                    && lines[line_no].trim() == next_occurrence.trim();
                if !dup_above && !dup_below {
                    lines.insert(line_no - 1, next_occurrence);
                }
            }
        }
    }

    let mut next_content = lines.join(line_ending);
    if trailing_newline {
        next_content.push_str(line_ending);
    }
    crate::vault::write_atomic(&full, &next_content).map_err(|e| e.to_string())?;
    Ok(next_content)
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn masked_unlinked_ranges(line: &str) -> Vec<(usize, usize)> {
    let mut blocked: Vec<(usize, usize)> = Vec::new();
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'`' {
            let start = i;
            i += 1;
            while i < bytes.len() && bytes[i] != b'`' {
                i += 1;
            }
            if i < bytes.len() {
                blocked.push((start, i + 1));
                i += 1;
            }
        } else {
            i += 1;
        }
    }
    if line.contains("[[") {
        for m in WIKILINK_RE.find_iter(line) {
            blocked.push((m.start(), m.end()));
        }
    }
    if line.contains("](") {
        for m in MD_LINK_RE.find_iter(line) {
            blocked.push((m.start(), m.end()));
        }
    }
    if line.contains("http") {
        for m in BARE_URL_RE.find_iter(line) {
            blocked.push((m.start(), m.end()));
        }
    }
    blocked
}

fn find_first_unlinked_in_line(line: &str, term_re: &Regex) -> Option<String> {
    let mut matches = term_re.find_iter(line).peekable();
    matches.peek()?;
    let blocked = masked_unlinked_ranges(line);
    for m in matches {
        let start = m.start();
        let end = m.end();
        if blocked.iter().any(|&(bs, be)| start < be && end > bs) {
            continue;
        }
        let prev_ok = line[..start]
            .chars()
            .next_back()
            .map(|c| !is_word_char(c))
            .unwrap_or(true);
        let next_ok = line[end..]
            .chars()
            .next()
            .map(|c| !is_word_char(c))
            .unwrap_or(true);
        if prev_ok && next_ok {
            return Some(m.as_str().to_string());
        }
    }
    None
}

pub fn link_unlinked_mention_in_file(
    vault_root: &Path,
    source_rel_path: &str,
    line_no: usize,
    matched_text: &str,
    target_name: &str,
) -> Result<String, String> {
    let full = crate::vault::safe_resolve(vault_root, source_rel_path)?;
    let content = fs::read_to_string(&full).map_err(|e| e.to_string())?;
    let line_ending = if content.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = content.ends_with('\n');

    let mut lines: Vec<String> = content.lines().map(|l| l.to_string()).collect();
    if line_no == 0 || line_no > lines.len() {
        return Err("Line number out of range".to_string());
    }

    let line = &lines[line_no - 1];
    let term_re = Regex::new(&format!("(?i){}", regex::escape(matched_text)))
        .map_err(|e| e.to_string())?;
    let blocked = masked_unlinked_ranges(line);

    let mut found_span: Option<(usize, usize, String)> = None;
    for m in term_re.find_iter(line) {
        let start = m.start();
        let end = m.end();
        if blocked.iter().any(|&(bs, be)| start < be && end > bs) {
            continue;
        }
        let prev_ok = line[..start]
            .chars()
            .next_back()
            .map(|c| !is_word_char(c))
            .unwrap_or(true);
        let next_ok = line[end..]
            .chars()
            .next()
            .map(|c| !is_word_char(c))
            .unwrap_or(true);
        if prev_ok && next_ok {
            found_span = Some((start, end, m.as_str().to_string()));
            break;
        }
    }

    let Some((start, end, actual)) = found_span else {
        return Err("Mention no longer found on target line".to_string());
    };

    let replacement = if actual.eq_ignore_ascii_case(target_name) {
        format!("[[{}]]", target_name)
    } else {
        format!("[[{}|{}]]", target_name, actual)
    };

    let mut new_line = String::with_capacity(line.len() + replacement.len());
    new_line.push_str(&line[..start]);
    new_line.push_str(&replacement);
    new_line.push_str(&line[end..]);
    lines[line_no - 1] = new_line;

    let mut next_content = lines.join(line_ending);
    if trailing_newline {
        next_content.push_str(line_ending);
    }
    crate::vault::write_atomic(&full, &next_content).map_err(|e| e.to_string())?;
    Ok(next_content)
}

#[allow(dead_code)]
pub fn build_vault_index(vault_root: &Path) -> VaultIndex {
    (*VaultCache::build(vault_root).index).clone()
}

fn replace_wikilinks_outside_code<F>(content: &str, mut replacer: F) -> (String, bool)
where
    F: FnMut(&regex::Captures) -> Option<String>,
{
    let mut out = String::with_capacity(content.len());
    let mut changed = false;
    let mut fence: Option<(char, usize)> = None;

    for segment in content.split_inclusive('\n') {
        let (line, ending) = if let Some(stripped) = segment.strip_suffix("\r\n") {
            (stripped, "\r\n")
        } else if let Some(stripped) = segment.strip_suffix('\n') {
            (stripped, "\n")
        } else {
            (segment, "")
        };
        let trimmed = line.trim_start();
        if let Some((fc, flen)) = fence {
            out.push_str(line);
            out.push_str(ending);
            if is_fence_close(trimmed, fc, flen) {
                fence = None;
            }
            continue;
        }
        if let Some(opened) = detect_fence_open(trimmed) {
            fence = Some(opened);
            out.push_str(line);
            out.push_str(ending);
            continue;
        }

        if !line.contains("[[") {
            out.push_str(line);
            out.push_str(ending);
            continue;
        }

        let bytes = line.as_bytes();
        let mut i = 0usize;
        let mut text_start = 0usize;
        while i < bytes.len() {
            if bytes[i] == b'`' {
                let mut tick_count = 0usize;
                while i + tick_count < bytes.len() && bytes[i + tick_count] == b'`' {
                    tick_count += 1;
                }
                let mut j = i + tick_count;
                let mut found_close = None;
                while j < bytes.len() {
                    if bytes[j] == b'`' {
                        let mut close_count = 0usize;
                        while j + close_count < bytes.len() && bytes[j + close_count] == b'`' {
                            close_count += 1;
                        }
                        if close_count == tick_count {
                            found_close = Some(j + close_count);
                            break;
                        }
                        j += close_count;
                    } else {
                        j += 1;
                    }
                }
                if let Some(code_end) = found_close {
                    let plain = &line[text_start..i];
                    let replaced = WIKILINK_RE.replace_all(plain, |caps: &regex::Captures| {
                        let orig = caps.get(0).map(|m| m.as_str()).unwrap_or("");
                        if let Some(rep) = replacer(caps) {
                            if rep != orig {
                                changed = true;
                            }
                            rep
                        } else {
                            orig.to_string()
                        }
                    });
                    out.push_str(replaced.as_ref());
                    out.push_str(&line[i..code_end]);
                    i = code_end;
                    text_start = code_end;
                    continue;
                }
                i += tick_count;
            } else {
                i += 1;
            }
        }
        let tail = &line[text_start..];
        let replaced = WIKILINK_RE.replace_all(tail, |caps: &regex::Captures| {
            let orig = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            if let Some(rep) = replacer(caps) {
                if rep != orig {
                    changed = true;
                }
                rep
            } else {
                orig.to_string()
            }
        });
        out.push_str(replaced.as_ref());
        out.push_str(ending);
    }

    (out, changed)
}

pub fn update_wikilinks_for_rename(
    vault_root: &Path,
    old_rel: &str,
    new_rel: &str,
) -> Result<usize, String> {
    let clean_old = crate::vault::normalize_rel_path(old_rel);
    let clean_new = crate::vault::normalize_rel_path(new_rel);
    let is_folder_rename = vault_root.join(&clean_new).is_dir()
        || (!clean_old.ends_with(".md") && !clean_new.ends_with(".md"));

    let old_name = note_name_from_rel_path(&clean_old);
    let new_name = note_name_from_rel_path(&clean_new);
    let old_key_name = normalize_note_key(&old_name);
    let old_key_path = normalize_note_key(&clean_old);
    let new_key_name = normalize_note_key(&new_name);
    let new_key_path = normalize_note_key(&clean_new);

    if is_folder_rename {
        if clean_old == clean_new {
            return Ok(0);
        }
    } else if old_key_name == new_key_name && old_key_path == new_key_path {
        return Ok(0);
    }

    let old_folder_prefix_lower = format!("{}/", clean_old.trim_end_matches('/').to_lowercase());
    let new_folder_prefix = format!("{}/", clean_new.trim_end_matches('/'));
    let new_path_no_ext = clean_new.trim_end_matches(".md");
    let mut updated_files = 0usize;

    for entry in walk_visible_entries(vault_root) {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("md") {
            continue;
        }
        let content = match fs::read_to_string(path) {
            Ok(c) => c,
            Err(_) => continue,
        };
        if !content.contains("[[") {
            continue;
        }

        let (replaced, changed) = replace_wikilinks_outside_code(&content, |caps| {
            let target = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let replacement_target: String = if is_folder_rename {
                let normalized_target = target.trim().replace('\\', "/");
                let rest =
                    strip_prefix_case_insensitive(&normalized_target, &old_folder_prefix_lower)?;
                format!("{}{}", new_folder_prefix, rest)
            } else {
                let target_key = normalize_note_key(target);
                if target_key == old_key_path && target.contains('/') {
                    new_path_no_ext.to_string()
                } else if target_key == old_key_name || target_key == old_key_path {
                    new_name.clone()
                } else {
                    return None;
                }
            };

            let heading = caps
                .get(2)
                .map(|m| format!("#{}", m.as_str()))
                .unwrap_or_default();
            let alias = caps
                .get(3)
                .map(|m| format!("|{}", m.as_str()))
                .unwrap_or_default();
            Some(format!("[[{}{}{}]]", replacement_target, heading, alias))
        });

        if changed {
            crate::vault::write_atomic(path, &replaced)
                .map_err(|e| format!("Failed to update links in {}: {}", path.display(), e))?;
            updated_files += 1;
        }
    }

    Ok(updated_files)
}

#[cfg(test)]
mod tests {
    use super::*;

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
        fs::write(dir.join("notes/Alpha.md"), "# Alpha\nLigado a [[Beta]] #rust").unwrap();

        let mut cache = VaultCache::build(&dir);
        assert_eq!(cache.index.notes.len(), 1);
        assert_eq!(cache.search("ligado", 10).len(), 1);

        cache.upsert_note("notes/Beta.md", "# Beta\nConteudo incremental #tauri");
        assert_eq!(cache.index.notes.len(), 2);
        assert_eq!(
            cache.index.backlinks.get("notes/Beta.md").map(Vec::len),
            Some(1)
        );
        let hits = cache.search("incremental", 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "notes/Beta.md");

        cache.remove_entry("notes");
        assert!(cache.index.notes.is_empty());
        assert!(cache.search("incremental", 10).is_empty());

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

        let updated = link_unlinked_mention_in_file(
            &dir,
            "Notas.md",
            3,
            "ArchGuide",
            "Arquitetura",
        )
        .unwrap();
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
        assert_eq!(
            lines2[4],
            "- [ ] Backup mensal 🔁 todo mês due:2026-02-28"
        );
        assert_eq!(
            lines2[5],
            "- [x] Backup mensal 🔁 todo mês due:2026-01-31"
        );

        // Unchecking a completed recurring task does NOT spawn another copy
        let len_before_uncheck = lines2.len();
        let updated3 = toggle_task_in_file(&dir, "Routine.md", 4).unwrap();
        assert_eq!(updated3.lines().count(), len_before_uncheck);

        let _ = fs::remove_dir_all(&dir);
    }
}
