use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

static WIKILINK_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\[\[([^\]\|#\n]+)(?:#([^\]\|\n]+))?(?:\|([^\]\n]+))?\]\]").unwrap());
static MD_LINK_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\[[^\]\n]+\]\([^\)\n]+\)").unwrap());
static BARE_URL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"https?://[^\s<>\[\]()\x22'`]+").unwrap());
static TAG_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?:^|[\s(])#([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9_\-/]*)").unwrap());
static HEADING_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(#{1,6})\s+(.+?)\s*$").unwrap());
static TASK_LINE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^\s*[-*+]\s+\[([ xX])\]\s+(.+)$").unwrap());
static DUE_DATE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?:📅|due:|@due\()\s*(\d{4}-\d{2}-\d{2})").unwrap());
static ASSET_REF_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?i)([^\[\]()\r\n"'<>|]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico))"#).unwrap()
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

pub fn is_image_extension(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "avif" | "bmp" | "ico"
    )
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
        // Per CommonMark, backtick info strings cannot contain backticks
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

/// Returns the 0-based inclusive end line index of YAML frontmatter if present at line 0.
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

/// Parses YAML frontmatter key/value pairs into a lowercase-keyed map.
/// Supports scalar values (`status: active`), quoted values, inline lists (`[a, b]`),
/// and multi-line `- item` YAML lists.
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
                // Extract wikilinks from frontmatter values too (e.g., Hub: "[[Index]]")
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
                    if let Some(rest) = trimmed
                        .strip_prefix("tags:")
                        .or_else(|| trimmed.strip_prefix("Tags:"))
                    {
                        let val = rest.trim();
                        if val.is_empty() {
                            in_fm_tags_list = true;
                        } else {
                            in_fm_tags_list = false;
                            let cleaned = val.trim_start_matches('[').trim_end_matches(']');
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

        // Ignore inline code spans when scanning for wikilinks and tags (zero-alloc fast path when no backtick)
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
            for caps in TAG_RE.captures_iter(&without_inline_code) {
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

fn strip_inline_code(line: &str) -> Cow<'_, str> {
    if !line.contains('`') {
        return Cow::Borrowed(line);
    }
    let mut out = String::with_capacity(line.len());
    let mut in_code = false;
    for ch in line.chars() {
        if ch == '`' {
            in_code = !in_code;
            continue;
        }
        if !in_code {
            out.push(ch);
        }
    }
    Cow::Owned(out)
}

type RawNoteLinks = (String, String, Vec<(String, usize, String)>);

#[derive(Debug, Clone)]
pub struct CachedNoteEntry {
    pub meta: NoteMeta,
    pub raw_links: Vec<(String, usize, String)>,
    pub content: String,
    pub content_lower: String,
    pub referenced_assets: HashSet<String>,
}

#[derive(Debug, Clone)]
pub struct VaultCache {
    pub vault_root: PathBuf,
    pub notes_by_path: HashMap<String, CachedNoteEntry>,
    pub assets: HashMap<String, String>,
    pub index: VaultIndex,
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
            let decoded = raw.replace("%20", " ");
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
    let headings = parse_headings(&content)
        .into_iter()
        .map(|h| h.text)
        .collect();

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
    }
}

fn assemble_vault_index(
    notes_by_path: &HashMap<String, CachedNoteEntry>,
    assets: &HashMap<String, String>,
) -> VaultIndex {
    let mut notes: Vec<NoteMeta> = Vec::with_capacity(notes_by_path.len());
    let mut raw_links: Vec<RawNoteLinks> = Vec::with_capacity(notes_by_path.len());
    let mut name_to_path: HashMap<String, String> = HashMap::with_capacity(notes_by_path.len() * 2);
    let mut path_to_tags: HashMap<String, Vec<String>> = HashMap::with_capacity(notes_by_path.len());
    let mut tags_map: BTreeMap<String, Vec<String>> = BTreeMap::new();

    for entry in notes_by_path.values() {
        let rel_path = &entry.meta.path;
        let name = &entry.meta.name;

        for tag in &entry.meta.tags {
            tags_map
                .entry(tag.clone())
                .or_default()
                .push(rel_path.clone());
        }

        name_to_path.insert(normalize_note_key(name), rel_path.clone());
        name_to_path.insert(normalize_note_key(rel_path), rel_path.clone());
        path_to_tags.insert(rel_path.clone(), entry.meta.tags.clone());

        notes.push(entry.meta.clone());
        raw_links.push((rel_path.clone(), name.clone(), entry.raw_links.clone()));
    }

    notes.sort_by_cached_key(|a| a.path.to_lowercase());
    for paths in tags_map.values_mut() {
        paths.sort_by_cached_key(|p| p.to_lowercase());
    }

    let mut backlinks: HashMap<String, Vec<BacklinkItem>> = HashMap::new();
    let mut graph_edges: Vec<GraphEdge> = Vec::new();
    let mut edge_set: HashSet<(String, String)> = HashSet::new();
    let mut link_counts: HashMap<String, usize> = HashMap::new();
    let mut ghost_nodes: HashMap<String, String> = HashMap::new();

    for (source_path, source_name, links) in raw_links {
        for (target_raw, line, snippet) in links {
            let key = normalize_note_key(&target_raw);
            let target_id = if let Some(resolved_path) = name_to_path.get(&key) {
                resolved_path.clone()
            } else {
                let ghost_id = format!("ghost:{}", key);
                ghost_nodes
                    .entry(ghost_id.clone())
                    .or_insert(target_raw.clone());
                ghost_id
            };

            backlinks
                .entry(target_id.clone())
                .or_default()
                .push(BacklinkItem {
                    source_path: source_path.clone(),
                    source_name: source_name.clone(),
                    line,
                    snippet,
                });

            if source_path != target_id && edge_set.insert((source_path.clone(), target_id.clone()))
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
            tags: path_to_tags.get(&n.path).cloned().unwrap_or_default(),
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

    VaultIndex {
        notes,
        backlinks,
        tags: tags_map,
        graph_nodes,
        graph_edges,
        assets: assets.clone(),
    }
}

impl VaultCache {
    pub fn build(vault_root: &Path) -> Self {
        let mut notes_by_path: HashMap<String, CachedNoteEntry> = HashMap::new();
        let mut assets: HashMap<String, String> = HashMap::new();

        for entry in WalkDir::new(vault_root)
            .into_iter()
            .filter_entry(|e| {
                let name = e.file_name().to_string_lossy();
                e.depth() == 0 || !name.starts_with('.')
            })
            .filter_map(|e| e.ok())
        {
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

    /// Incrementally updates a single note in RAM and re-assembles the index without disk I/O.
    pub fn upsert_note(&mut self, rel_path: &str, content: &str) {
        let normalized = rel_path.replace('\\', "/");
        if let Some(existing) = self.notes_by_path.get(&normalized) {
            if existing.content == content {
                return;
            }
        }
        let cached = parse_cached_note_entry(&normalized, content.to_string());
        self.notes_by_path.insert(normalized, cached);
        self.index = assemble_vault_index(&self.notes_by_path, &self.assets);
    }

    /// Removes a note or an entire folder subtree from RAM and re-assembles the index.
    pub fn remove_entry(&mut self, rel_path: &str) {
        let normalized = rel_path.replace('\\', "/").trim_end_matches('/').to_string();
        let prefix = format!("{}/", normalized);
        let before_notes = self.notes_by_path.len();
        self.notes_by_path
            .retain(|k, _| k != &normalized && !k.starts_with(&prefix));

        let before_assets = self.assets.len();
        self.assets
            .retain(|_, v| v != &normalized && !v.starts_with(&prefix));

        if self.notes_by_path.len() != before_notes || self.assets.len() != before_assets {
            self.index = assemble_vault_index(&self.notes_by_path, &self.assets);
        }
    }

    /// Registers a newly saved attachment in the in-memory asset map.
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
        self.index.assets = self.assets.clone();
    }

    /// Sub-millisecond full-text search directly against in-memory cached note contents.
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
            for (idx, line) in entry.content.lines().enumerate() {
                if line.to_lowercase().contains(&q) {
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

    /// Finds unlinked mentions of the target note's title or frontmatter aliases in RAM.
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
        // Longest terms first so longer aliases match before shorter substrings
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
            // Skip YAML frontmatter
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

    /// Aggregates all Markdown checklist tasks (`- [ ]` / `- [x]`) across the vault in RAM.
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
                    // Also inherit note-level tags if useful? Keep explicit task tags + note tags merged without duplicates
                    for nt in &entry.meta.tags {
                        if !task_tags.contains(nt) {
                            task_tags.push(nt.clone());
                        }
                    }
                    let due_date = DUE_DATE_RE
                        .captures(raw_text)
                        .and_then(|c| c.get(1))
                        .map(|m| m.as_str().to_string());
                    tasks.push(TaskItem {
                        path: entry.meta.path.clone(),
                        name: entry.meta.name.clone(),
                        folder: entry.meta.folder.clone(),
                        line: idx + 1,
                        text: raw_text.to_string(),
                        done,
                        tags: task_tags,
                        due_date,
                    });
                    }
                }
                idx += 1;
            }
        }
        tasks
    }

    /// Advanced full-text search in RAM supporting Regex, Case-Sensitive, folder, and tag filters.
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

        let compiled_re = if opts.regex {
            let pat = if opts.case_sensitive {
                q.to_string()
            } else {
                format!("(?i){}", q)
            };
            Some(Regex::new(&pat).map_err(|e| format!("Invalid regex: {}", e))?)
        } else {
            None
        };
        let q_lower = q.to_lowercase();

        let mut matches = Vec::new();
        for note in &self.index.notes {
            if let Some(ref ff) = folder_filter {
                let nf = note.folder.to_lowercase();
                if nf != *ff && !nf.starts_with(&format!("{}/", ff)) {
                    continue;
                }
            }
            if let Some(ref tf) = tag_filter {
                if !note.tags.iter().any(|t| t == tf) {
                    continue;
                }
            }
            let Some(entry) = self.notes_by_path.get(&note.path) else {
                continue;
            };
            if compiled_re.is_none() {
                if opts.case_sensitive {
                    if !entry.content.contains(q) {
                        continue;
                    }
                } else if !entry.content_lower.contains(&q_lower) {
                    continue;
                }
            }

            for (idx, line) in entry.content.lines().enumerate() {
                let is_hit = if let Some(ref re) = compiled_re {
                    re.is_match(line)
                } else if opts.case_sensitive {
                    line.contains(q)
                } else {
                    line.to_lowercase().contains(&q_lower)
                };
                if is_hit {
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
        Ok(matches)
    }

    /// Replaces matching occurrences across filtered vault notes atomically and updates RAM cache.
    pub fn replace_in_vault(
        &mut self,
        opts: &SearchOptions,
        replacement: &str,
    ) -> Result<ReplaceResult, String> {
        let q = opts.query.trim();
        if q.is_empty() {
            return Err("Search query cannot be empty".to_string());
        }
        let pat = if opts.regex {
            if opts.case_sensitive {
                q.to_string()
            } else {
                format!("(?i){}", q)
            }
        } else if opts.case_sensitive {
            regex::escape(q)
        } else {
            format!("(?i){}", regex::escape(q))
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

        let target_paths: Vec<String> = self
            .index
            .notes
            .iter()
            .filter(|note| {
                if let Some(ref ff) = folder_filter {
                    let nf = note.folder.to_lowercase();
                    if nf != *ff && !nf.starts_with(&format!("{}/", ff)) {
                        return false;
                    }
                }
                if let Some(ref tf) = tag_filter {
                    if !note.tags.iter().any(|t| t == tf) {
                        return false;
                    }
                }
                true
            })
            .map(|n| n.path.clone())
            .collect();

        let mut files_updated = 0usize;
        let mut replacements = 0usize;
        let mut updated_paths = Vec::new();
        let mut pending_updates: Vec<(String, String)> = Vec::new();

        for rel_path in target_paths {
            let Some(entry) = self.notes_by_path.get(&rel_path) else {
                continue;
            };
            let count = re.find_iter(&entry.content).count();
            if count == 0 {
                continue;
            }
            let next_content = re.replace_all(&entry.content, replacement).to_string();
            let full = crate::vault::safe_resolve(&self.vault_root, &rel_path)?;
            crate::vault::write_atomic(&full, &next_content).map_err(|e| e.to_string())?;
            files_updated += 1;
            replacements += count;
            updated_paths.push(rel_path.clone());
            pending_updates.push((rel_path, next_content));
        }

        if !pending_updates.is_empty() {
            for (rel_path, next_content) in pending_updates {
                let cached = parse_cached_note_entry(&rel_path, next_content);
                self.notes_by_path.insert(rel_path, cached);
            }
            self.index = assemble_vault_index(&self.notes_by_path, &self.assets);
        }

        Ok(ReplaceResult {
            files_updated,
            replacements,
            updated_paths,
        })
    }

    /// Renames `#old_tag` (and nested `#old_tag/...` subtags) across both YAML frontmatter
    /// and Markdown body across the vault, skipping fenced code blocks and inline code spans.
    pub fn rename_tag_in_vault(
        &mut self,
        old_tag: &str,
        new_tag: &str,
    ) -> Result<ReplaceResult, String> {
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
        if clean_old.eq_ignore_ascii_case(clean_new) && clean_old == clean_new {
            return Ok(ReplaceResult {
                files_updated: 0,
                replacements: 0,
                updated_paths: Vec::new(),
            });
        }

        let old_lower = clean_old.to_lowercase();
        let old_prefix_lower = format!("{}/", old_lower);
        let escaped_old = regex::escape(clean_old);
        // Matches #old_tag or #old_tag/... preceded by start-of-segment, whitespace, or '('
        let body_re = Regex::new(&format!(
            r"(?i)(^|[\s(])#({})((?:/[A-Za-zÀ-ÿ0-9_\-/]*)?)(?:$|[^A-Za-zÀ-ÿ0-9_\-/])",
            escaped_old
        ))
        .map_err(|e| e.to_string())?;

        // Simpler, non-consuming boundary replacement on non-code slices
        let body_tag_re = Regex::new(&format!(
            r"(?i)(^|[\s(])#({})(/[A-Za-zÀ-ÿ0-9_\-/]*)?",
            escaped_old
        ))
        .map_err(|e| e.to_string())?;
        let _ = body_re;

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

        let mut files_updated = 0usize;
        let mut replacements = 0usize;
        let mut updated_paths = Vec::new();
        let mut refreshed_entries: Vec<(String, String)> = Vec::new();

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

                // 1. YAML Frontmatter tags
                if let Some(end) = fm_end {
                    if idx <= end {
                        if idx > 0 && idx < end {
                            let trimmed = line.trim();
                            let lower_trimmed = trimmed.to_lowercase();
                            if lower_trimmed.starts_with("tags:") {
                                let colon = line.find(':').unwrap();
                                let prefix = &line[..=colon];
                                let rest = &line[colon + 1..];
                                if rest.trim().is_empty() {
                                    in_fm_tags_list = true;
                                    out.push_str(line);
                                    out.push_str(ending);
                                } else {
                                    in_fm_tags_list = false;
                                    let is_bracket =
                                        rest.trim().starts_with('[') && rest.trim().ends_with(']');
                                    let inner = rest
                                        .trim()
                                        .trim_start_matches('[')
                                        .trim_end_matches(']');
                                    let parts: Vec<String> = inner
                                        .split(',')
                                        .map(|raw| {
                                            let t = raw.trim();
                                            let quote = if t.starts_with('"') && t.ends_with('"') {
                                                "\""
                                            } else if t.starts_with('\'') && t.ends_with('\'') {
                                                "'"
                                            } else {
                                                ""
                                            };
                                            let unquoted = t.trim_matches('"').trim_matches('\'');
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
                                            } else if bare_low.starts_with(&old_prefix_lower) {
                                                file_hits += 1;
                                                let suffix = &bare[old_lower.len()..];
                                                format!(
                                                    "{}{}{}{}{}",
                                                    quote,
                                                    if has_hash { "#" } else { "" },
                                                    clean_new,
                                                    suffix,
                                                    quote
                                                )
                                            } else {
                                                t.to_string()
                                            }
                                        })
                                        .collect();
                                    if is_bracket {
                                        out.push_str(&format!("{} [{}]", prefix, parts.join(", ")));
                                    } else {
                                        out.push_str(&format!("{} {}", prefix, parts.join(", ")));
                                    }
                                    out.push_str(ending);
                                }
                                continue;
                            } else if in_fm_tags_list {
                                if let Some(dash_pos) = line.find('-') {
                                    if line[..dash_pos].trim().is_empty() {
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
                                        } else if bare_low.starts_with(&old_prefix_lower) {
                                            file_hits += 1;
                                            let suffix = &bare[old_lower.len()..];
                                            out.push_str(&format!(
                                                "{} {}{}{}{}{}",
                                                before_val,
                                                quote,
                                                if has_hash { "#" } else { "" },
                                                clean_new,
                                                suffix,
                                                quote
                                            ));
                                            out.push_str(ending);
                                            continue;
                                        }
                                    }
                                } else if trimmed.contains(':') {
                                    in_fm_tags_list = false;
                                }
                            }
                        }
                        out.push_str(line);
                        out.push_str(ending);
                        continue;
                    }
                }

                // 2. Skip fenced code blocks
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

                // 3. Replace inline #tags outside inline code spans
                let replace_plain = |slice: &str, hits: &mut usize| -> String {
                    let mut res = String::with_capacity(slice.len());
                    let mut last = 0usize;
                    for caps in body_tag_re.captures_iter(slice) {
                        let m = caps.get(0).unwrap();
                        let end = m.end();
                        // Ensure we aren't matching a prefix of a longer tag segment (e.g. #dev vs #devops)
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
                            out.push_str(&replace_plain(&line[text_start..i], &mut file_hits));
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
                out.push_str(&replace_plain(&line[text_start..], &mut file_hits));
                out.push_str(ending);
            }

            if file_hits > 0 && out != entry.content {
                let full = crate::vault::safe_resolve(&self.vault_root, &rel_path)?;
                crate::vault::write_atomic(&full, &out)
                    .map_err(|e| format!("Failed to update {}: {}", rel_path, e))?;
                files_updated += 1;
                replacements += file_hits;
                updated_paths.push(rel_path.clone());
                refreshed_entries.push((rel_path, out));
            }
        }

        if !refreshed_entries.is_empty() {
            for (rel_path, new_content) in refreshed_entries {
                self.notes_by_path.insert(
                    rel_path.clone(),
                    parse_cached_note_entry(&rel_path, new_content),
                );
            }
            self.index = assemble_vault_index(&self.notes_by_path, &self.assets);
        }

        Ok(ReplaceResult {
            files_updated,
            replacements,
            updated_paths,
        })
    }

    /// Lists image/attachment files in the vault not referenced by any Markdown note in O(Notes + Assets).
    pub fn find_orphan_attachments(&self) -> Vec<OrphanAttachment> {
        // Deduplicate canonical rel_paths from self.assets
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

        let mut all_refs: HashSet<&str> = HashSet::new();
        for entry in self.notes_by_path.values() {
            for r in &entry.referenced_assets {
                all_refs.insert(r.as_str());
            }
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

/// Toggles a Markdown task checkbox on `line_no` (1-based) in `rel_path` atomically.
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
    let line = &lines[line_no - 1];
    let updated_line = if let Some(caps) = TASK_LINE_RE.captures(line) {
        let state_match = caps.get(1).unwrap();
        let replacement = if state_match.as_str() == " " { "x" } else { " " };
        format!(
            "{}{}{}",
            &line[..state_match.start()],
            replacement,
            &line[state_match.end()..]
        )
    } else {
        return Err("No task checkbox found on target line".to_string());
    };
    lines[line_no - 1] = updated_line;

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
    // Block inline code spans `...`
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
    // Block existing [[...]] wikilinks, markdown links [..](..), and bare URLs
    for m in WIKILINK_RE.find_iter(line) {
        blocked.push((m.start(), m.end()));
    }
    for m in MD_LINK_RE.find_iter(line) {
        blocked.push((m.start(), m.end()));
    }
    for m in BARE_URL_RE.find_iter(line) {
        blocked.push((m.start(), m.end()));
    }
    blocked
}

fn find_first_unlinked_in_line(line: &str, term_re: &Regex) -> Option<String> {
    if !term_re.is_match(line) {
        return None;
    }
    let blocked = masked_unlinked_ranges(line);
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
            return Some(m.as_str().to_string());
        }
    }
    None
}

/// Converts a single unlinked mention on `line_no` (1-based) of `source_rel_path` into a `[[wikilink]]`.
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
    VaultCache::build(vault_root).index
}

/// Replaces wikilinks outside fenced code blocks and inline code spans while preserving line endings.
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

        // Split line into inline-code and non-code chunks
        let bytes = line.as_bytes();
        let mut i = 0usize;
        let mut text_start = 0usize;
        while i < bytes.len() {
            if bytes[i] == b'`' {
                let mut tick_count = 0usize;
                while i + tick_count < bytes.len() && bytes[i + tick_count] == b'`' {
                    tick_count += 1;
                }
                // Find matching closing backtick run of exact length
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
                    // Process non-code slice before this inline code span
                    let plain = &line[text_start..i];
                    let replaced = WIKILINK_RE.replace_all(plain, |caps: &regex::Captures| {
                        if let Some(rep) = replacer(caps) {
                            changed = true;
                            rep
                        } else {
                            caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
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
            if let Some(rep) = replacer(caps) {
                changed = true;
                rep
            } else {
                caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
            }
        });
        out.push_str(replaced.as_ref());
        out.push_str(ending);
    }

    (out, changed)
}

/// Updates `[[OldName]]`, `[[OldName#Heading]]`, `[[OldName|Alias]]`, `[[old/path]]`,
/// and folder-qualified `[[OldFolder/Note]]` references across all `.md` files in the vault
/// after a note or folder is renamed (skipping fenced code blocks and inline code spans).
pub fn update_wikilinks_for_rename(
    vault_root: &Path,
    old_rel: &str,
    new_rel: &str,
) -> Result<usize, String> {
    let clean_old = crate::vault::normalize_rel_path(old_rel);
    let clean_new = crate::vault::normalize_rel_path(new_rel);
    let is_folder_rename = !clean_old.ends_with(".md") && !clean_new.ends_with(".md");

    let old_name = note_name_from_rel_path(&clean_old);
    let new_name = note_name_from_rel_path(&clean_new);
    let old_key_name = normalize_note_key(&old_name);
    let old_key_path = normalize_note_key(&clean_old);
    let new_key_name = normalize_note_key(&new_name);
    let new_key_path = normalize_note_key(&clean_new);

    if is_folder_rename {
        if clean_old.trim_end_matches('/').to_lowercase()
            == clean_new.trim_end_matches('/').to_lowercase()
            && clean_old == clean_new
        {
            return Ok(0);
        }
    } else if old_key_name == new_key_name && old_key_path == new_key_path {
        return Ok(0);
    }

    let old_folder_prefix_lower = format!("{}/", clean_old.trim_end_matches('/').to_lowercase());
    let new_folder_prefix = format!("{}/", clean_new.trim_end_matches('/'));
    let new_path_no_ext = clean_new.trim_end_matches(".md");
    let mut updated_files = 0usize;

    for entry in WalkDir::new(vault_root)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            e.depth() == 0 || !name.starts_with('.')
        })
        .filter_map(|e| e.ok())
    {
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
                let target_lower = normalized_target.to_lowercase();
                if target_lower.starts_with(&old_folder_prefix_lower) {
                    let rest = &normalized_target[old_folder_prefix_lower.len()..];
                    format!("{}{}", new_folder_prefix, rest)
                } else {
                    return None;
                }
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

#[allow(dead_code)]
pub fn search_vault_content(
    vault_root: &Path,
    query: &str,
    max_results: usize,
) -> Vec<SearchMatch> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }

    let mut matches = Vec::new();
    for entry in WalkDir::new(vault_root)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            e.depth() == 0 || !name.starts_with('.')
        })
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("md") {
            continue;
        }
        let rel_path = match path.strip_prefix(vault_root) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        let name = note_name_from_rel_path(&rel_path);
        let content = fs::read_to_string(path).unwrap_or_default();

        for (idx, line) in content.lines().enumerate() {
            if line.to_lowercase().contains(&q) {
                matches.push(SearchMatch {
                    path: rel_path.clone(),
                    name: name.clone(),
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

        // Incremental upsert in RAM without touching disk
        cache.upsert_note("notes/Beta.md", "# Beta\nConteudo incremental #tauri");
        assert_eq!(cache.index.notes.len(), 2);
        assert_eq!(
            cache.index.backlinks.get("notes/Beta.md").map(Vec::len),
            Some(1)
        );
        let hits = cache.search("incremental", 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "notes/Beta.md");

        // Remove folder subtree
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

        // Regex + case-sensitive search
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

        // Replace in vault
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

        // Orphan attachments detection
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
}
