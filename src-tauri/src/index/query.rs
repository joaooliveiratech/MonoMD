use super::entry::CachedNoteEntry;
use super::model::VaultIndex;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HasFeature {
    Task,
    OpenTask,
    DoneTask,
    Link,
    Tag,
    Frontmatter,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedSearchQuery {
    pub include_terms: Vec<String>,
    pub exclude_terms: Vec<String>,
    pub include_tags: Vec<String>,
    pub exclude_tags: Vec<String>,
    pub include_folders: Vec<String>,
    pub exclude_folders: Vec<String>,
    pub include_titles: Vec<String>,
    pub exclude_titles: Vec<String>,
    pub include_headings: Vec<String>,
    pub exclude_headings: Vec<String>,
    pub include_props: Vec<(String, String)>,
    pub exclude_props: Vec<(String, String)>,
    pub include_has: Vec<HasFeature>,
    pub exclude_has: Vec<HasFeature>,
    pub require_orphan: Option<bool>,
}

impl ParsedSearchQuery {
    pub fn is_empty(&self) -> bool {
        self.include_terms.is_empty()
            && self.exclude_terms.is_empty()
            && self.include_tags.is_empty()
            && self.exclude_tags.is_empty()
            && self.include_folders.is_empty()
            && self.exclude_folders.is_empty()
            && self.include_titles.is_empty()
            && self.exclude_titles.is_empty()
            && self.include_headings.is_empty()
            && self.exclude_headings.is_empty()
            && self.include_props.is_empty()
            && self.exclude_props.is_empty()
            && self.include_has.is_empty()
            && self.exclude_has.is_empty()
            && self.require_orphan.is_none()
    }

    pub fn has_operators(&self) -> bool {
        !self.exclude_terms.is_empty()
            || !self.include_tags.is_empty()
            || !self.exclude_tags.is_empty()
            || !self.include_folders.is_empty()
            || !self.exclude_folders.is_empty()
            || !self.include_titles.is_empty()
            || !self.exclude_titles.is_empty()
            || !self.include_headings.is_empty()
            || !self.exclude_headings.is_empty()
            || !self.include_props.is_empty()
            || !self.exclude_props.is_empty()
            || !self.include_has.is_empty()
            || !self.exclude_has.is_empty()
            || self.require_orphan.is_some()
    }
}

/// Tokenizes a search query string preserving quoted phrases (`"foo bar"` and `folder:"Daily Notes"`).
fn tokenize_query(input: &str) -> Vec<(bool, String)> {
    let mut tokens: Vec<(bool, String)> = Vec::new();
    let chars: Vec<char> = input.chars().collect();
    let n = chars.len();
    let mut i = 0usize;

    while i < n {
        while i < n && chars[i].is_whitespace() {
            i += 1;
        }
        if i >= n {
            break;
        }

        let mut negated = false;
        if chars[i] == '-' && i + 1 < n && !chars[i + 1].is_whitespace() {
            negated = true;
            i += 1;
        }

        let mut buf = String::new();
        let mut in_quotes = false;
        while i < n {
            let c = chars[i];
            if c == '"' {
                in_quotes = !in_quotes;
                i += 1;
                continue;
            }
            if c == '\\' && in_quotes && i + 1 < n && chars[i + 1] == '"' {
                buf.push('"');
                i += 2;
                continue;
            }
            if !in_quotes && c.is_whitespace() {
                break;
            }
            buf.push(c);
            i += 1;
        }

        if !buf.is_empty() {
            tokens.push((negated, buf));
        }
    }

    tokens
}

fn parse_has_feature(val: &str) -> Option<HasFeature> {
    match val {
        "task" | "tasks" | "todo" => Some(HasFeature::Task),
        "open-task" | "open_task" | "open" | "unchecked" => Some(HasFeature::OpenTask),
        "done-task" | "done_task" | "done" | "checked" => Some(HasFeature::DoneTask),
        "link" | "links" | "wikilink" => Some(HasFeature::Link),
        "tag" | "tags" => Some(HasFeature::Tag),
        "frontmatter" | "props" | "properties" => Some(HasFeature::Frontmatter),
        _ => None,
    }
}

/// Parses a structured query string supporting:
/// - `tag:#work` / `-tag:archive`
/// - `folder:Projects` / `path:"Daily Notes"` / `-folder:Templates`
/// - `title:Roadmap` / `file:Roadmap`
/// - `heading:Architecture`
/// - `has:task` / `has:open-task` / `has:done-task` / `has:link` / `has:tag` / `has:frontmatter`
/// - `is:orphan` / `-is:orphan`
/// - `<frontmatter_key>:<value>` (e.g. `status:active`, `priority:high`)
/// - `"exact phrase"` and `-excluded`
pub fn parse_search_query(raw: &str) -> ParsedSearchQuery {
    let mut parsed = ParsedSearchQuery {
        include_terms: Vec::new(),
        exclude_terms: Vec::new(),
        include_tags: Vec::new(),
        exclude_tags: Vec::new(),
        include_folders: Vec::new(),
        exclude_folders: Vec::new(),
        include_titles: Vec::new(),
        exclude_titles: Vec::new(),
        include_headings: Vec::new(),
        exclude_headings: Vec::new(),
        include_props: Vec::new(),
        exclude_props: Vec::new(),
        include_has: Vec::new(),
        exclude_has: Vec::new(),
        require_orphan: None,
    };

    for (negated, token) in tokenize_query(raw) {
        // Don't treat URLs like `https://...` or `mailto:...` as key:value operators
        let is_url_like = token.starts_with("http://")
            || token.starts_with("https://")
            || token.starts_with("mailto:");

        if !is_url_like {
            if let Some(colon_idx) = token.find(':') {
                let raw_key = &token[..colon_idx];
                let raw_val = token[colon_idx + 1..].trim();
                let valid_key = !raw_key.is_empty()
                    && raw_key
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');

                if valid_key && !raw_val.is_empty() {
                    let key_lower = raw_key.to_ascii_lowercase();
                    let val_lower = raw_val.to_lowercase();
                    match key_lower.as_str() {
                        "tag" | "tags" => {
                            let clean = val_lower
                                .trim_start_matches('#')
                                .trim_matches('/')
                                .to_string();
                            if !clean.is_empty() {
                                if negated {
                                    parsed.exclude_tags.push(clean);
                                } else {
                                    parsed.include_tags.push(clean);
                                }
                            }
                            continue;
                        }
                        "folder" | "path" | "dir" => {
                            let clean = val_lower.trim_matches('/').to_string();
                            if !clean.is_empty() {
                                if negated {
                                    parsed.exclude_folders.push(clean);
                                } else {
                                    parsed.include_folders.push(clean);
                                }
                            }
                            continue;
                        }
                        "title" | "file" | "name" => {
                            if negated {
                                parsed.exclude_titles.push(val_lower);
                            } else {
                                parsed.include_titles.push(val_lower);
                            }
                            continue;
                        }
                        "heading" | "h" => {
                            if negated {
                                parsed.exclude_headings.push(val_lower);
                            } else {
                                parsed.include_headings.push(val_lower);
                            }
                            continue;
                        }
                        "has" => {
                            if let Some(feat) = parse_has_feature(&val_lower) {
                                if negated {
                                    parsed.exclude_has.push(feat);
                                } else {
                                    parsed.include_has.push(feat);
                                }
                                continue;
                            }
                        }
                        "is" => {
                            if val_lower == "orphan" || val_lower == "orphans" {
                                parsed.require_orphan = Some(!negated);
                                continue;
                            }
                        }
                        _ => {
                            if negated {
                                parsed.exclude_props.push((key_lower, val_lower));
                            } else {
                                parsed.include_props.push((key_lower, val_lower));
                            }
                            continue;
                        }
                    }
                }
            }
        }

        if negated {
            parsed.exclude_terms.push(token);
        } else {
            parsed.include_terms.push(token);
        }
    }

    parsed
}

pub(super) fn tag_matches(note_tags: &[String], target_tag: &str) -> bool {
    let prefix = format!("{}/", target_tag);
    note_tags
        .iter()
        .any(|t| t == target_tag || t.starts_with(&prefix))
}

fn folder_matches(note_folder: &str, note_path: &str, filter: &str) -> bool {
    let nf = note_folder.to_lowercase();
    let np = note_path.to_lowercase();
    let prefix = format!("{}/", filter);
    nf == filter || nf.starts_with(&prefix) || np.starts_with(&prefix) || np.contains(filter)
}

fn prop_matches(entry: &CachedNoteEntry, key: &str, expected: &str) -> bool {
    if let Some(vals) = entry.meta.frontmatter.get(key) {
        return vals.iter().any(|v| {
            let vl = v.trim().to_lowercase();
            vl == expected || vl.contains(expected)
        });
    }
    false
}

fn has_feature(entry: &CachedNoteEntry, feat: &HasFeature) -> bool {
    match feat {
        HasFeature::Task => entry.has_open_tasks || entry.has_done_tasks,
        HasFeature::OpenTask => entry.has_open_tasks,
        HasFeature::DoneTask => entry.has_done_tasks,
        HasFeature::Link => !entry.meta.outgoing_links.is_empty(),
        HasFeature::Tag => !entry.meta.tags.is_empty(),
        HasFeature::Frontmatter => !entry.meta.frontmatter.is_empty(),
    }
}

/// Evaluates all note-level structured operators against a cached note entry.
pub fn note_matches_operators(
    entry: &CachedNoteEntry,
    index: &VaultIndex,
    parsed: &ParsedSearchQuery,
    case_sensitive: bool,
) -> bool {
    for tf in &parsed.include_tags {
        if !tag_matches(&entry.meta.tags, tf) {
            return false;
        }
    }
    for tf in &parsed.exclude_tags {
        if tag_matches(&entry.meta.tags, tf) {
            return false;
        }
    }

    for ff in &parsed.include_folders {
        if !folder_matches(&entry.meta.folder, &entry.meta.path, ff) {
            return false;
        }
    }
    for ff in &parsed.exclude_folders {
        if folder_matches(&entry.meta.folder, &entry.meta.path, ff) {
            return false;
        }
    }

    let title_lower = entry.meta.name.to_lowercase();
    for t in &parsed.include_titles {
        if !title_lower.contains(t) {
            return false;
        }
    }
    for t in &parsed.exclude_titles {
        if title_lower.contains(t) {
            return false;
        }
    }

    for h in &parsed.include_headings {
        if !entry
            .meta
            .headings
            .iter()
            .any(|nh| nh.to_lowercase().contains(h))
        {
            return false;
        }
    }
    for h in &parsed.exclude_headings {
        if entry
            .meta
            .headings
            .iter()
            .any(|nh| nh.to_lowercase().contains(h))
        {
            return false;
        }
    }

    for (k, v) in &parsed.include_props {
        if !prop_matches(entry, k, v) {
            return false;
        }
    }
    for (k, v) in &parsed.exclude_props {
        if prop_matches(entry, k, v) {
            return false;
        }
    }

    for feat in &parsed.include_has {
        if !has_feature(entry, feat) {
            return false;
        }
    }
    for feat in &parsed.exclude_has {
        if has_feature(entry, feat) {
            return false;
        }
    }

    if let Some(want_orphan) = parsed.require_orphan {
        let has_backlinks = index
            .backlinks
            .get(&entry.meta.path)
            .map(|v| !v.is_empty())
            .unwrap_or(false);
        let is_orphan = entry.meta.outgoing_links.is_empty() && !has_backlinks;
        if is_orphan != want_orphan {
            return false;
        }
    }

    for ex in &parsed.exclude_terms {
        let found = if case_sensitive {
            entry.content.contains(ex) || entry.meta.name.contains(ex)
        } else {
            let ex_l = ex.to_lowercase();
            entry.content_lower.contains(&ex_l) || title_lower.contains(&ex_l)
        };
        if found {
            return false;
        }
    }

    for inc in &parsed.include_terms {
        let found = if case_sensitive {
            entry.content.contains(inc) || entry.meta.name.contains(inc)
        } else {
            let inc_l = inc.to_lowercase();
            entry.content_lower.contains(&inc_l) || title_lower.contains(&inc_l)
        };
        if !found {
            return false;
        }
    }

    true
}

/// Picks the best preview line & snippet when a query matches via operators alone (no text terms).
pub fn pick_operator_match_snippet(
    entry: &CachedNoteEntry,
    parsed: &ParsedSearchQuery,
) -> (usize, String) {
    let want_open = parsed.include_has.contains(&HasFeature::OpenTask);
    let want_done = parsed.include_has.contains(&HasFeature::DoneTask);
    let want_task = parsed.include_has.contains(&HasFeature::Task);

    if want_open || want_done || want_task {
        for (idx, line) in entry.content.lines().enumerate() {
            let trimmed = line.trim_start();
            let is_open = trimmed.starts_with("- [ ] ")
                || trimmed.starts_with("* [ ] ")
                || trimmed.starts_with("+ [ ] ");
            let is_done = trimmed.starts_with("- [x] ")
                || trimmed.starts_with("- [X] ")
                || trimmed.starts_with("* [x] ")
                || trimmed.starts_with("* [X] ");
            if (want_open && is_open)
                || (want_done && is_done)
                || (want_task && (is_open || is_done))
            {
                return (idx + 1, trimmed.chars().take(160).collect());
            }
        }
    }

    if let Some(first_h) = parsed.include_headings.first() {
        for (idx, line) in entry.content.lines().enumerate() {
            let t = line.trim();
            if t.starts_with('#') && t.to_lowercase().contains(first_h) {
                return (idx + 1, t.chars().take(160).collect());
            }
        }
    }

    // Skip YAML frontmatter to return the first meaningful body line
    let lines: Vec<&str> = entry.content.lines().collect();
    let mut start = 0usize;
    if lines.first().map(|l| l.trim() == "---").unwrap_or(false) {
        start = 1;
        while start < lines.len() {
            let t = lines[start].trim();
            start += 1;
            if t == "---" || t == "..." {
                break;
            }
        }
    }
    for (offset, line) in lines.iter().enumerate().skip(start) {
        let trimmed = line.trim();
        if !trimmed.is_empty() {
            return (offset + 1, trimmed.chars().take(160).collect());
        }
    }

    (1, entry.meta.name.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_structured_operators_phrases_negations_and_preserves_urls() {
        let q = parse_search_query(
            r#"tag:#work/api -tag:archive folder:"Daily Notes" status:active -priority:low has:open-task -is:orphan "second brain" -draft https://example.com"#,
        );
        assert_eq!(q.include_tags, vec!["work/api"]);
        assert_eq!(q.exclude_tags, vec!["archive"]);
        assert_eq!(q.include_folders, vec!["daily notes"]);
        assert_eq!(q.include_props, vec![("status".into(), "active".into())]);
        assert_eq!(q.exclude_props, vec![("priority".into(), "low".into())]);
        assert_eq!(q.include_has, vec![HasFeature::OpenTask]);
        assert_eq!(q.require_orphan, Some(false));
        assert_eq!(q.include_terms, vec!["second brain", "https://example.com"]);
        assert_eq!(q.exclude_terms, vec!["draft"]);
    }
}
