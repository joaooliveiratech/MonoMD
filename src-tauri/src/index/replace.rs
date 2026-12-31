use super::bulk::BulkPlan;
use super::cache::VaultCache;
use super::model::SearchOptions;
use super::query::{note_matches_operators, parse_search_query};
use super::search::NoteFilter;
use regex::{NoExpand, Regex};

impl VaultCache {
    pub fn plan_replace_in_vault(
        &self,
        opts: &SearchOptions,
        replacement: &str,
    ) -> Result<BulkPlan, String> {
        let q = opts.query.trim();
        if q.is_empty() {
            return Err("Search query cannot be empty".to_string());
        }
        let parsed = (!opts.regex).then(|| parse_search_query(q));
        let quoted_phrase = parsed
            .as_ref()
            .filter(|p| !p.has_operators() && q.starts_with('"') && p.include_terms.len() == 1)
            .map(|p| p.include_terms[0].clone());
        let parsed_ops = parsed.filter(|p| p.has_operators());

        let literal_needle = if let Some(ref p) = parsed_ops {
            if p.include_terms.is_empty() {
                return Err("Provide text terms alongside search operators to replace".to_string());
            }
            p.include_terms.join(" ")
        } else {
            quoted_phrase.unwrap_or_else(|| q.to_string())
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

        let filter = NoteFilter::from_options(opts);
        let mut plan = BulkPlan::default();
        for note in &self.index.notes {
            let Some(entry) = self.notes_by_path.get(&note.path) else {
                continue;
            };
            if !filter.matches(&entry.meta) {
                continue;
            }
            if let Some(parsed) = &parsed_ops {
                if !note_matches_operators(entry, &self.index, parsed, opts.case_sensitive) {
                    continue;
                }
            }
            let hits = re.find_iter(&entry.content).count();
            if hits == 0 {
                continue;
            }
            let next = if opts.regex {
                re.replace_all(&entry.content, replacement)
            } else {
                re.replace_all(&entry.content, NoExpand(replacement))
            };
            plan.push(&note.path, &entry.content, next.into_owned(), hits);
        }
        Ok(plan)
    }
}
