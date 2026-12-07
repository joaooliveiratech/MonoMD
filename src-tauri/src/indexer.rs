use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;
use walkdir::WalkDir;

static WIKILINK_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\[\[([^\]\|#\n]+)(?:#([^\]\|\n]+))?(?:\|([^\]\n]+))?\]\]").unwrap());
static TAG_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?:^|[\s(])#([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9_\-/]*)").unwrap());
static HEADING_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(#{1,6})\s+(.+?)\s*$").unwrap());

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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacklinkItem {
    pub source_path: String,
    pub source_name: String,
    pub line: usize,
    pub snippet: String,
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

pub fn build_vault_index(vault_root: &Path) -> VaultIndex {
    let mut notes = Vec::new();
    let mut raw_links: Vec<RawNoteLinks> = Vec::new();
    let mut name_to_path: HashMap<String, String> = HashMap::new();
    let mut path_to_tags: HashMap<String, Vec<String>> = HashMap::new();
    let mut tags_map: BTreeMap<String, Vec<String>> = BTreeMap::new();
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
        let name = note_name_from_rel_path(&rel_path);
        let folder = Path::new(&rel_path)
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

        for tag in &tags {
            tags_map
                .entry(tag.clone())
                .or_default()
                .push(rel_path.clone());
        }

        let word_count = content.split_whitespace().count();
        name_to_path.insert(normalize_note_key(&name), rel_path.clone());
        name_to_path.insert(normalize_note_key(&rel_path), rel_path.clone());
        path_to_tags.insert(rel_path.clone(), tags.clone());

        notes.push(NoteMeta {
            path: rel_path.clone(),
            name: name.clone(),
            folder,
            outgoing_links: unique_outgoing,
            tags,
            word_count,
            frontmatter,
        });
        raw_links.push((rel_path, name, links));
    }

    notes.sort_by_key(|a| a.path.to_lowercase());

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
        assets,
    }
}

/// Updates `[[OldName]]`, `[[OldName#Heading]]`, `[[OldName|Alias]]`, and `[[old/path]]`
/// references across all `.md` files in the vault after a note is renamed.
pub fn update_wikilinks_for_rename(
    vault_root: &Path,
    old_rel: &str,
    new_rel: &str,
) -> Result<usize, String> {
    let old_name = note_name_from_rel_path(old_rel);
    let new_name = note_name_from_rel_path(new_rel);
    let old_key_name = normalize_note_key(&old_name);
    let old_key_path = normalize_note_key(old_rel);
    let new_key_name = normalize_note_key(&new_name);
    let new_key_path = normalize_note_key(new_rel);

    if old_key_name == new_key_name && old_key_path == new_key_path {
        return Ok(0);
    }

    let new_path_no_ext = new_rel.trim_end_matches(".md");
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

        let mut changed = false;
        let replaced = WIKILINK_RE.replace_all(&content, |caps: &regex::Captures| {
            let full = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            let target = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let target_key = normalize_note_key(target);
            let replacement_target = if target_key == old_key_path && target.contains('/') {
                new_path_no_ext
            } else if target_key == old_key_name || target_key == old_key_path {
                &new_name
            } else {
                return full.to_string();
            };

            changed = true;
            let heading = caps
                .get(2)
                .map(|m| format!("#{}", m.as_str()))
                .unwrap_or_default();
            let alias = caps
                .get(3)
                .map(|m| format!("|{}", m.as_str()))
                .unwrap_or_default();
            format!("[[{}{}{}]]", replacement_target, heading, alias)
        });

        if changed {
            crate::vault::write_atomic(path, replaced.as_ref())
                .map_err(|e| format!("Failed to update links in {}: {}", path.display(), e))?;
            updated_files += 1;
        }
    }

    Ok(updated_files)
}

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
}
