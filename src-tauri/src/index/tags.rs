use super::bulk::BulkPlan;
use super::cache::VaultCache;
use super::parser::{
    frontmatter_end, map_outside_code_spans, split_inline_tags_comment, split_line_ending,
    strip_prefix_case_insensitive, FenceTracker, MD_LINK_RE,
};
use regex::Regex;

struct TagRename<'a> {
    old_lower: String,
    old_prefix_lower: String,
    new_tag: &'a str,
    body_re: Regex,
}

impl TagRename<'_> {
    fn rename_yaml_item(&self, raw: &str) -> Option<String> {
        let item = raw.trim();
        let quote = ['"', '\'']
            .into_iter()
            .find(|&q| item.len() >= 2 && item.starts_with(q) && item.ends_with(q))
            .map(String::from)
            .unwrap_or_default();
        let unquoted = item.trim_matches('"').trim_matches('\'');
        let bare = unquoted.trim_start_matches('#');
        let hash = if bare.len() < unquoted.len() { "#" } else { "" };
        let suffix = if bare.to_lowercase() == self.old_lower {
            String::new()
        } else {
            format!(
                "/{}",
                strip_prefix_case_insensitive(bare, &self.old_prefix_lower)?
            )
        };
        Some(format!("{quote}{hash}{}{suffix}{quote}", self.new_tag))
    }

    fn rename_yaml_inline_list(&self, line: &str, hits: &mut usize) -> Option<String> {
        let (prefix, rest) = line.split_at(line.find(':')? + 1);
        let (value, comment) = split_inline_tags_comment(rest.trim());
        let value = value.trim();
        let is_bracketed = value.starts_with('[') && value.ends_with(']');
        let inner = value.trim_start_matches('[').trim_end_matches(']');
        let uses_comma = is_bracketed || inner.contains(',');
        let items: Vec<&str> = if uses_comma {
            inner.split(',').collect()
        } else {
            inner.split_whitespace().collect()
        };
        let hits_before = *hits;
        let renamed: Vec<String> = items
            .into_iter()
            .map(|item| match self.rename_yaml_item(item) {
                Some(next) => {
                    *hits += 1;
                    next
                }
                None => item.trim().to_string(),
            })
            .collect();
        if *hits == hits_before {
            return None;
        }
        let joined = renamed.join(if uses_comma { ", " } else { " " });
        Some(if is_bracketed {
            format!("{prefix} [{joined}]{comment}")
        } else {
            format!("{prefix} {joined}{comment}")
        })
    }

    fn rename_yaml_list_item(&self, line: &str, hits: &mut usize) -> Option<String> {
        let (prefix, raw) = line.split_at(line.find('-')? + 1);
        let renamed = self.rename_yaml_item(raw)?;
        *hits += 1;
        Some(format!("{prefix} {renamed}"))
    }

    fn rename_in_body(&self, line: &str, hits: &mut usize) -> String {
        let link_spans: Vec<(usize, usize)> = MD_LINK_RE
            .find_iter(line)
            .map(|m| (m.start(), m.end()))
            .collect();
        map_outside_code_spans(line, |text, offset| {
            let mut out = String::with_capacity(text.len());
            let mut last = 0;
            for caps in self.body_re.captures_iter(text) {
                let Some(found) = caps.get(0) else {
                    continue;
                };
                let (start, end) = (offset + found.start(), offset + found.end());
                let inside_link = link_spans.iter().any(|&(ls, le)| start < le && end > ls);
                let continues_tag = text[found.end()..].chars().next().is_some_and(is_tag_char);
                if inside_link || continues_tag {
                    continue;
                }
                out.push_str(&text[last..found.start()]);
                out.push_str(caps.get(1).map_or("", |g| g.as_str()));
                out.push('#');
                out.push_str(self.new_tag);
                out.push_str(caps.get(3).map_or("", |g| g.as_str()));
                *hits += 1;
                last = found.end();
            }
            out.push_str(&text[last..]);
            out
        })
    }

    fn apply(&self, content: &str) -> (String, usize) {
        let fm_end = frontmatter_end(content);
        let mut out = String::with_capacity(content.len());
        let mut hits = 0;
        let mut fence = FenceTracker::default();
        let mut in_tags_list = false;

        for (idx, segment) in content.split_inclusive('\n').enumerate() {
            let (line, ending) = split_line_ending(segment);
            let renamed = if fm_end.is_some_and(|end| idx <= end) {
                let trimmed = line.trim();
                if trimmed.to_lowercase().starts_with("tags:") {
                    in_tags_list = trimmed.len() == "tags:".len();
                    if in_tags_list {
                        None
                    } else {
                        self.rename_yaml_inline_list(line, &mut hits)
                    }
                } else if in_tags_list && trimmed.starts_with('-') {
                    self.rename_yaml_list_item(line, &mut hits)
                } else {
                    in_tags_list = in_tags_list && trimmed.is_empty();
                    None
                }
            } else if fence.consumes(line) || !line.contains('#') {
                None
            } else {
                Some(self.rename_in_body(line, &mut hits))
            };
            out.push_str(renamed.as_deref().unwrap_or(line));
            out.push_str(ending);
        }
        (out, hits)
    }
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '-' | '/')
}

impl VaultCache {
    pub fn plan_rename_tag_in_vault(
        &self,
        old_tag: &str,
        new_tag: &str,
    ) -> Result<BulkPlan, String> {
        let clean_old = old_tag.trim().trim_start_matches('#').trim_matches('/');
        let clean_new = new_tag.trim().trim_start_matches('#').trim_matches('/');
        if clean_old.is_empty() || clean_new.is_empty() {
            return Err("Tag name cannot be empty".to_string());
        }
        let valid_tag = |s: &str| s.chars().all(is_tag_char);
        if !valid_tag(clean_old) || !valid_tag(clean_new) {
            return Err("Invalid tag characters".to_string());
        }
        if clean_old == clean_new {
            return Ok(BulkPlan::default());
        }

        let old_lower = clean_old.to_lowercase();
        let old_prefix_lower = format!("{}/", old_lower);
        let escaped_old = regex::escape(clean_old);
        let body_re = Regex::new(&format!(
            r"(?i)(^|[\s(])#({})(/[\p{{L}}\p{{N}}_\-/]*)?",
            escaped_old
        ))
        .map_err(|e| e.to_string())?;

        let tagged_entries = self
            .index
            .notes
            .iter()
            .filter(|note| {
                note.tags
                    .iter()
                    .any(|t| t == &old_lower || t.starts_with(&old_prefix_lower))
            })
            .filter_map(|note| self.notes_by_path.get(&note.path));

        let mut plan = BulkPlan::default();

        let rename = TagRename {
            old_lower: old_lower.clone(),
            old_prefix_lower: old_prefix_lower.clone(),
            new_tag: clean_new,
            body_re,
        };
        for entry in tagged_entries {
            let (next, hits) = rename.apply(&entry.content);
            if hits > 0 {
                plan.push(&entry.meta.path, &entry.content, next, hits);
            }
        }
        Ok(plan)
    }
}
