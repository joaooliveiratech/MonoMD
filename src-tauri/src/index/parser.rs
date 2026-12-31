use super::model::HeadingItem;
use crate::util::is_image_extension;
use regex::Regex;
use std::borrow::Cow;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::LazyLock;

pub static WIKILINK_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\[\[([^\]\|#\n]+)(?:#([^\]\|\n]+))?(?:\|([^\]\n]+))?\]\]")
        .expect("valid WIKILINK_RE")
});

pub(super) static MD_LINK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[[^\]\n]+\]\([^\)\n]+\)").expect("valid MD_LINK_RE"));

pub(super) static TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:^|[\s(])#([\p{L}\p{N}][\p{L}\p{N}_\-/]*)").expect("valid TAG_RE")
});

static HEADING_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(#{1,6})\s+(.+?)\s*$").expect("valid HEADING_RE"));

fn is_image_filename(target: &str) -> bool {
    Path::new(target.trim())
        .extension()
        .and_then(|s| s.to_str())
        .map(is_image_extension)
        .unwrap_or(false)
}

pub(super) fn truncate_snippet(line: &str, max_chars: usize) -> String {
    let trimmed = line.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        return trimmed.to_string();
    }
    let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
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

pub fn parse_frontmatter(content: &str) -> BTreeMap<String, Vec<String>> {
    let lines: Vec<&str> = content.lines().collect();
    let Some(end) = frontmatter_end(content) else {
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
                let cleaned = item.trim().trim_matches('"').trim_matches('\'').to_string();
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
    prose_lines(content)
        .filter(|(_, line)| line.starts_with('#'))
        .filter_map(|(idx, line)| {
            let caps = HEADING_RE.captures(line)?;
            Some(HeadingItem {
                level: caps[1].len(),
                text: caps[2].trim().to_string(),
                line: idx + 1,
            })
        })
        .collect()
}

pub fn parse_links_and_tags(content: &str) -> (Vec<(String, usize, String)>, Vec<String>) {
    let mut links = Vec::new();
    let mut tags_set = HashSet::new();
    let mut in_fm_tags_list = false;

    if let Some(end) = frontmatter_end(content) {
        for (idx, line) in content.lines().enumerate().take(end + 1) {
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
                        let (value, _) = split_inline_tags_comment(val);
                        let cleaned = value.trim_start_matches('[').trim_end_matches(']');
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
        }
    }

    for (idx, line) in prose_lines(content) {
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
                    let is_embed = full.start() > 0
                        && without_inline_code.as_bytes()[full.start() - 1] == b'!';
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

pub(super) fn split_inline_tags_comment(value: &str) -> (&str, &str) {
    let search_from = if value.starts_with('[') {
        value.find(']').map_or(value.len(), |close| close + 1)
    } else if value.starts_with('#') {
        value.len()
    } else {
        0
    };
    match value[search_from..].find(" #") {
        Some(offset) => value.split_at(search_from + offset),
        None => (value, ""),
    }
}

pub(super) fn strip_prefix_case_insensitive<'a>(s: &'a str, prefix_lower: &str) -> Option<&'a str> {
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

pub(super) fn code_span_ranges(line: &str) -> Vec<(usize, usize)> {
    let bytes = line.as_bytes();
    let run_len = |start: usize| bytes[start..].iter().take_while(|&&b| b == b'`').count();
    let mut spans = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'`' {
            i += 1;
            continue;
        }
        let ticks = run_len(i);
        let mut j = i + ticks;
        let mut close = None;
        while j < bytes.len() {
            if bytes[j] != b'`' {
                j += 1;
                continue;
            }
            let closing = run_len(j);
            j += closing;
            if closing == ticks {
                close = Some(j);
                break;
            }
        }
        match close {
            Some(end) => {
                spans.push((i, end));
                i = end;
            }
            None => i += ticks,
        }
    }
    spans
}

pub(super) fn map_outside_code_spans(
    line: &str,
    mut transform: impl FnMut(&str, usize) -> String,
) -> String {
    let mut out = String::with_capacity(line.len());
    let mut text_start = 0;
    for (start, end) in code_span_ranges(line) {
        out.push_str(&transform(&line[text_start..start], text_start));
        out.push_str(&line[start..end]);
        text_start = end;
    }
    out.push_str(&transform(&line[text_start..], text_start));
    out
}

pub fn rewrite_prose(
    content: &str,
    is_relevant: impl Fn(&str) -> bool,
    transform: impl Fn(&str) -> String,
) -> String {
    let mut out = String::with_capacity(content.len());
    let mut fence = FenceTracker::default();
    for segment in content.split_inclusive('\n') {
        let (line, ending) = split_line_ending(segment);
        if fence.consumes(line) || !is_relevant(line) {
            out.push_str(segment);
            continue;
        }
        out.push_str(&map_outside_code_spans(line, |text, _| transform(text)));
        out.push_str(ending);
    }
    out
}

fn strip_inline_code(line: &str) -> Cow<'_, str> {
    if !line.contains('`') {
        return Cow::Borrowed(line);
    }
    let mut out = String::with_capacity(line.len());
    let mut text_start = 0;
    for (start, end) in code_span_ranges(line) {
        out.push_str(&line[text_start..start]);
        text_start = end;
    }
    out.push_str(&line[text_start..]);
    Cow::Owned(out)
}

pub(super) fn split_line_ending(segment: &str) -> (&str, &str) {
    if let Some(line) = segment.strip_suffix("\r\n") {
        (line, "\r\n")
    } else if let Some(line) = segment.strip_suffix('\n') {
        (line, "\n")
    } else {
        (segment, "")
    }
}

#[derive(Default)]
pub(super) struct FenceTracker {
    active: Option<(char, usize)>,
}

impl FenceTracker {
    pub(super) fn consumes(&mut self, line: &str) -> bool {
        let trimmed = line.trim_start();
        if let Some((fence_char, len)) = self.active {
            if is_fence_close(trimmed, fence_char, len) {
                self.active = None;
            }
            return true;
        }
        self.active = detect_fence_open(trimmed);
        self.active.is_some()
    }
}

pub fn frontmatter_end(content: &str) -> Option<usize> {
    let mut lines = content.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    lines
        .position(|line| matches!(line.trim(), "---" | "..."))
        .map(|offset| offset + 1)
}

pub(super) fn prose_lines(content: &str) -> impl Iterator<Item = (usize, &str)> {
    let body_start = frontmatter_end(content).map_or(0, |end| end + 1);
    let mut fence = FenceTracker::default();
    content
        .lines()
        .enumerate()
        .skip(body_start)
        .filter(move |(_, line)| !fence.consumes(line))
}
