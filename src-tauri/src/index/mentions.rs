use super::cache::VaultCache;
use super::model::UnlinkedMention;
use super::parser::{code_span_ranges, prose_lines, truncate_snippet, MD_LINK_RE, WIKILINK_RE};
use crate::vault::{safe_resolve, write_atomic};
use regex::Regex;
use std::fs;
use std::path::Path;
use std::sync::LazyLock;

static BARE_URL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"https?://[^\s<>\[\]()\x22'`]+").expect("valid BARE_URL_RE"));

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn masked_unlinked_ranges(line: &str) -> Vec<(usize, usize)> {
    let mut blocked = code_span_ranges(line);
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

fn find_first_unlinked<'a>(line: &'a str, term_re: &Regex) -> Option<regex::Match<'a>> {
    let mut matches = term_re.find_iter(line).peekable();
    matches.peek()?;
    let blocked = masked_unlinked_ranges(line);
    matches.find(|m| {
        let is_blocked = blocked
            .iter()
            .any(|&(start, end)| m.start() < end && m.end() > start);
        let glued_before = line[..m.start()]
            .chars()
            .next_back()
            .is_some_and(is_word_char);
        let glued_after = line[m.end()..].chars().next().is_some_and(is_word_char);
        !is_blocked && !glued_before && !glued_after
    })
}

pub fn link_unlinked_mention_in_file(
    vault_root: &Path,
    source_rel_path: &str,
    line_no: usize,
    matched_text: &str,
    target_name: &str,
) -> Result<String, String> {
    let full = safe_resolve(vault_root, source_rel_path)?;
    let content = fs::read_to_string(&full).map_err(|e| e.to_string())?;
    let line_ending = if content.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let trailing_newline = content.ends_with('\n');

    let mut lines: Vec<String> = content.lines().map(|l| l.to_string()).collect();
    if line_no == 0 || line_no > lines.len() {
        return Err("Line number out of range".to_string());
    }

    let line = &lines[line_no - 1];
    let term_re =
        Regex::new(&format!("(?i){}", regex::escape(matched_text))).map_err(|e| e.to_string())?;
    let Some(found) = find_first_unlinked(line, &term_re) else {
        return Err("Mention no longer found on target line".to_string());
    };
    let (start, end, actual) = (found.start(), found.end(), found.as_str());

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
    write_atomic(&full, &next_content).map_err(|e| e.to_string())?;
    Ok(next_content)
}

impl VaultCache {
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

            for (idx, line) in prose_lines(&entry.content) {
                let Some(found) = find_first_unlinked(line, &term_re) else {
                    continue;
                };
                results.push(UnlinkedMention {
                    source_path: entry.meta.path.clone(),
                    source_name: entry.meta.name.clone(),
                    line: idx + 1,
                    matched_text: found.as_str().to_string(),
                    snippet: truncate_snippet(line, 140),
                });
                if results.len() >= max_results {
                    return results;
                }
            }
        }
        results
    }
}
