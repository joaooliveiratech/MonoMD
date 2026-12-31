use super::cache::{NoteUpdate, VaultCache};
use super::parser::{
    normalize_note_key, note_name_from_rel_path, rewrite_prose, strip_prefix_case_insensitive,
    WIKILINK_RE,
};
use crate::vault::{normalize_rel_path, read_note, write_note};
use std::collections::HashSet;
use std::path::Path;

#[derive(Debug)]
enum LinkRewrite {
    Folder {
        old_prefix_lower: String,
        new_prefix: String,
    },
    Note {
        matching_keys: HashSet<String>,
        short_target: String,
        full_target: String,
    },
}

#[derive(Debug)]
pub struct RenamePlan {
    old_rel: String,
    new_rel: String,
    rewrite: LinkRewrite,
    source_paths: Vec<String>,
}

impl LinkRewrite {
    fn rewrite_target(&self, target: &str) -> Option<String> {
        match self {
            Self::Folder {
                old_prefix_lower,
                new_prefix,
            } => {
                let normalized = target.trim().replace('\\', "/");
                let rest = strip_prefix_case_insensitive(&normalized, old_prefix_lower)?;
                Some(format!("{new_prefix}{rest}"))
            }
            Self::Note {
                matching_keys,
                short_target,
                full_target,
            } => {
                if !matching_keys.contains(&normalize_note_key(target)) {
                    return None;
                }
                Some(if target.contains('/') {
                    full_target.clone()
                } else {
                    short_target.clone()
                })
            }
        }
    }

    fn apply(&self, content: &str) -> String {
        rewrite_prose(
            content,
            |line| line.contains("[["),
            |text| {
                WIKILINK_RE
                    .replace_all(text, |caps: &regex::Captures| self.rewrite_link(caps))
                    .into_owned()
            },
        )
    }

    fn rewrite_link(&self, caps: &regex::Captures) -> String {
        let Some(target) = self.rewrite_target(&caps[1]) else {
            return caps[0].to_string();
        };
        let heading = caps
            .get(2)
            .map_or(String::new(), |m| format!("#{}", m.as_str()));
        let alias = caps
            .get(3)
            .map_or(String::new(), |m| format!("|{}", m.as_str()));
        format!("[[{target}{heading}{alias}]]")
    }
}

impl VaultCache {
    pub fn plan_rename(&self, old_rel: &str, new_rel: &str, is_dir: bool) -> RenamePlan {
        let old_rel = normalize_rel_path(old_rel);
        let new_rel = normalize_rel_path(new_rel);
        let rewrite = if is_dir {
            LinkRewrite::Folder {
                old_prefix_lower: format!("{}/", old_rel.trim_end_matches('/').to_lowercase()),
                new_prefix: format!("{}/", new_rel.trim_end_matches('/')),
            }
        } else {
            self.note_link_rewrite(&old_rel, &new_rel)
        };
        let mut source_paths: Vec<String> = self
            .notes_by_path
            .values()
            .filter(|entry| {
                entry
                    .raw_links
                    .iter()
                    .any(|(target, _, _)| rewrite.rewrite_target(target).is_some())
            })
            .map(|entry| entry.meta.path.clone())
            .collect();
        source_paths.sort();
        RenamePlan {
            old_rel,
            new_rel,
            rewrite,
            source_paths,
        }
    }

    fn note_link_rewrite(&self, old_rel: &str, new_rel: &str) -> LinkRewrite {
        let new_name = note_name_from_rel_path(new_rel);
        let new_name_key = normalize_note_key(&new_name);
        let full_target = new_rel.trim_end_matches(".md").to_string();
        let name_is_taken = self.index.notes.iter().any(|note| {
            note.path != old_rel
                && note.path != new_rel
                && normalize_note_key(&note.name) == new_name_key
        });
        let matching_keys = [
            normalize_note_key(old_rel),
            normalize_note_key(&note_name_from_rel_path(old_rel)),
        ]
        .into_iter()
        .filter(|key| {
            self.resolve_note_key(key)
                .is_none_or(|resolved| resolved == old_rel)
        })
        .collect();
        LinkRewrite::Note {
            matching_keys,
            short_target: if name_is_taken {
                full_target.clone()
            } else {
                new_name
            },
            full_target,
        }
    }
}

impl RenamePlan {
    pub fn rewrite_links(&self, root: &Path, before_write: impl Fn(&str)) -> Vec<NoteUpdate> {
        self.source_paths
            .iter()
            .filter_map(|source| {
                let path = self.path_after_rename(source);
                let content = read_note(root, &path).ok()?;
                let next = self.rewrite.apply(&content);
                if next == content {
                    return None;
                }
                before_write(&path);
                match write_note(root, &path, &next) {
                    Ok(()) => Some(NoteUpdate::changed(path, next)),
                    Err(e) => {
                        eprintln!("Failed to update links in {path}: {e}");
                        None
                    }
                }
            })
            .collect()
    }

    fn path_after_rename(&self, path: &str) -> String {
        match path.strip_prefix(&self.old_rel) {
            Some(rest) if rest.is_empty() || rest.starts_with('/') => {
                format!("{}{}", self.new_rel, rest)
            }
            _ => path.to_string(),
        }
    }
}
