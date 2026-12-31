use super::cache::VaultCache;
use super::model::{NoteMeta, SearchMatch, SearchOptions};
use super::query::{
    note_matches_operators, parse_search_query, pick_operator_match_snippet, tag_matches,
};
use regex::Regex;

pub(super) struct NoteFilter {
    folder: Option<String>,
    tag: Option<String>,
}

impl NoteFilter {
    pub(super) fn from_options(opts: &SearchOptions) -> Self {
        let clean = |value: &Option<String>, trim: &[char]| {
            value
                .as_deref()
                .map(|v| v.trim().trim_matches(trim).to_lowercase())
                .filter(|v| !v.is_empty())
        };
        Self {
            folder: clean(&opts.folder, &['/']),
            tag: clean(&opts.tag, &['#']),
        }
    }

    pub(super) fn matches(&self, note: &NoteMeta) -> bool {
        let folder_ok = self.folder.as_deref().is_none_or(|wanted| {
            let folder = note.folder.to_lowercase();
            folder
                .strip_prefix(wanted)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
        });
        folder_ok
            && self
                .tag
                .as_deref()
                .is_none_or(|wanted| tag_matches(&note.tags, wanted))
    }
}

impl VaultCache {
    pub fn search_advanced(&self, opts: &SearchOptions) -> Result<Vec<SearchMatch>, String> {
        let q = opts.query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let max_results = opts.max_results.unwrap_or(150).clamp(1, 500);
        let filter = NoteFilter::from_options(opts);

        if opts.regex {
            let pat = if opts.case_sensitive {
                q.to_string()
            } else {
                format!("(?i){}", q)
            };
            let compiled_re = Regex::new(&pat).map_err(|e| format!("Invalid regex: {}", e))?;
            let mut matches = Vec::new();
            for note in &self.index.notes {
                if !filter.matches(note) {
                    continue;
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
            if !filter.matches(note) {
                continue;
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
}
