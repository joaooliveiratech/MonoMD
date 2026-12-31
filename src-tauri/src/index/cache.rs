use super::entry::{parse_note, CachedNoteEntry};
use super::model::{
    BacklinkItem, GraphEdge, GraphNode, NoteMeta, VaultIndex, VaultNoteContentItem,
};
use super::parser::normalize_note_key;
use super::related::{compute_related_notes, RelatedNote};
use crate::util::dates::{extract_ymd_from_name, now_unix_secs, unix_secs_to_local_ymd};
use crate::util::{is_image_extension, walk_visible_entries};
use crate::vault::WritingDayActivity;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;

const MAX_INDEX_THREADS: usize = 8;
const MIN_NOTES_PER_THREAD: usize = 32;

static NEXT_REVISION: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone)]
pub struct VaultCache {
    pub vault_root: PathBuf,
    pub(super) notes_by_path: HashMap<String, CachedNoteEntry>,
    assets: HashMap<String, String>,
    doc_freqs: HashMap<String, usize>,
    path_by_key: HashMap<String, String>,
    pub index: Arc<VaultIndex>,
}

#[derive(Debug)]
pub enum NoteUpdate {
    Upsert(Box<CachedNoteEntry>),
    Changed { rel_path: String, content: String },
    Remove(String),
    AddAsset(String),
}

impl NoteUpdate {
    pub fn changed(rel_path: impl Into<String>, content: impl Into<String>) -> Self {
        Self::Changed {
            rel_path: rel_path.into(),
            content: content.into(),
        }
    }

    pub fn rel_path(&self) -> &str {
        match self {
            Self::Upsert(entry) => &entry.meta.path,
            Self::Changed { rel_path, .. } | Self::Remove(rel_path) | Self::AddAsset(rel_path) => {
                rel_path
            }
        }
    }

    pub fn into_parsed(self, vault_root: &Path) -> Self {
        match self {
            Self::Changed { rel_path, content } if is_note_path(&rel_path) => {
                Self::Upsert(Box::new(parse_note(vault_root, &rel_path, content)))
            }
            other => other,
        }
    }
}

fn assemble_vault_index(
    notes_by_path: &HashMap<String, CachedNoteEntry>,
    assets: &HashMap<String, String>,
) -> (VaultIndex, HashMap<String, String>) {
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

    let index = VaultIndex {
        revision: NEXT_REVISION.fetch_add(1, Ordering::Relaxed),
        notes,
        backlinks,
        tags: tags_map,
        graph_nodes,
        graph_edges,
        assets: assets.clone(),
    };
    let path_by_key = name_to_path
        .into_iter()
        .map(|(key, path)| (key, path.to_string()))
        .collect();
    (index, path_by_key)
}

pub fn is_note_path(rel_path: &str) -> bool {
    rel_path.to_ascii_lowercase().ends_with(".md")
}

fn relative_path(vault_root: &Path, path: &Path) -> Option<String> {
    path.strip_prefix(vault_root)
        .ok()
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
}

fn file_name(rel_path: &str) -> &str {
    rel_path.rsplit('/').next().unwrap_or(rel_path)
}

fn is_same_or_inside(path: &str, parent: &str) -> bool {
    path.strip_prefix(parent)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

fn build_asset_lookup(paths: impl IntoIterator<Item = String>) -> HashMap<String, String> {
    let mut sorted: Vec<String> = paths.into_iter().collect();
    sorted.sort();
    let mut lookup = HashMap::with_capacity(sorted.len() * 2);
    for path in &sorted {
        lookup
            .entry(file_name(path).to_lowercase())
            .or_insert_with(|| path.clone());
    }
    for path in sorted {
        lookup.insert(path.to_lowercase(), path);
    }
    lookup
}

fn parse_notes_in_parallel(vault_root: &Path, rel_paths: &[String]) -> Vec<CachedNoteEntry> {
    let parse_one = |rel_path: &String| {
        let content = fs::read_to_string(vault_root.join(rel_path)).unwrap_or_default();
        parse_note(vault_root, rel_path, content)
    };
    let threads = std::thread::available_parallelism()
        .map_or(1, usize::from)
        .min(MAX_INDEX_THREADS)
        .min(rel_paths.len().div_ceil(MIN_NOTES_PER_THREAD));
    if threads <= 1 {
        return rel_paths.iter().map(parse_one).collect();
    }

    let cursor = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                scope.spawn(|| {
                    let mut parsed = Vec::new();
                    while let Some(rel_path) = rel_paths.get(cursor.fetch_add(1, Ordering::Relaxed))
                    {
                        parsed.push(parse_one(rel_path));
                    }
                    parsed
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| match worker.join() {
                Ok(parsed) => parsed,
                Err(panic) => std::panic::resume_unwind(panic),
            })
            .collect()
    })
}

impl VaultCache {
    pub fn build(vault_root: &Path) -> Self {
        let mut note_paths = Vec::new();
        let mut asset_paths = Vec::new();
        for entry in walk_visible_entries(vault_root) {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            let bucket = if ext == "md" {
                &mut note_paths
            } else if is_image_extension(ext) {
                &mut asset_paths
            } else {
                continue;
            };
            bucket.extend(relative_path(vault_root, path));
        }

        let assets = build_asset_lookup(asset_paths);
        let mut notes_by_path = HashMap::with_capacity(note_paths.len());
        let mut doc_freqs = HashMap::new();
        for entry in parse_notes_in_parallel(vault_root, &note_paths) {
            count_terms(&mut doc_freqs, &entry);
            notes_by_path.insert(entry.meta.path.clone(), entry);
        }
        let (index, path_by_key) = assemble_vault_index(&notes_by_path, &assets);
        Self {
            vault_root: vault_root.to_path_buf(),
            notes_by_path,
            assets,
            doc_freqs,
            path_by_key,
            index: Arc::new(index),
        }
    }

    pub fn contains_note(&self, rel_path: &str) -> bool {
        self.notes_by_path.contains_key(rel_path)
    }

    pub fn has_note_with_content(&self, rel_path: &str, content: &str) -> bool {
        self.notes_by_path
            .get(rel_path)
            .is_some_and(|entry| entry.content == content)
    }

    pub fn resolve_note_key(&self, key: &str) -> Option<&str> {
        self.path_by_key.get(key).map(String::as_str)
    }

    pub(super) fn asset_paths(&self) -> impl Iterator<Item = &str> {
        self.assets
            .values()
            .map(String::as_str)
            .collect::<HashSet<_>>()
            .into_iter()
    }

    #[cfg(test)]
    pub fn doc_freqs_for_test(&self) -> &HashMap<String, usize> {
        &self.doc_freqs
    }

    #[cfg(test)]
    pub fn upsert_note(&mut self, rel_path: &str, content: &str) {
        self.apply(vec![NoteUpdate::changed(rel_path, content)]);
    }

    pub fn apply(&mut self, updates: Vec<NoteUpdate>) {
        let mut needs_reindex = false;
        for update in updates {
            needs_reindex |= match update.into_parsed(&self.vault_root) {
                NoteUpdate::Upsert(entry) => self.insert_entry(*entry),
                NoteUpdate::Remove(rel_path) => self.remove_tree(&rel_path),
                NoteUpdate::AddAsset(rel_path) => self.add_asset(rel_path),
                NoteUpdate::Changed { .. } => false,
            };
        }
        if needs_reindex {
            self.reindex();
        }
    }

    pub fn rename_tree(&mut self, old_rel: &str, new_rel: &str) {
        let renamed = |path: &str| format!("{}{}", new_rel, &path[old_rel.len()..]);
        let moved_notes: Vec<String> = self
            .notes_by_path
            .keys()
            .filter(|path| is_same_or_inside(path, old_rel))
            .cloned()
            .collect();
        for old_path in moved_notes {
            if let Some(entry) = self.take_entry(&old_path) {
                let moved = parse_note(&self.vault_root, &renamed(&old_path), entry.content);
                self.insert_entry(moved);
            }
        }
        let asset_paths: Vec<String> = self
            .asset_paths()
            .map(|path| {
                if is_same_or_inside(path, old_rel) {
                    renamed(path)
                } else {
                    path.to_string()
                }
            })
            .collect();
        self.assets = build_asset_lookup(asset_paths);
        self.reindex();
    }

    fn reindex(&mut self) {
        let (index, path_by_key) = assemble_vault_index(&self.notes_by_path, &self.assets);
        self.index = Arc::new(index);
        self.path_by_key = path_by_key;
    }

    fn take_entry(&mut self, rel_path: &str) -> Option<CachedNoteEntry> {
        let entry = self.notes_by_path.remove(rel_path)?;
        for term in entry.term_freqs.keys() {
            if let Some(count) = self.doc_freqs.get_mut(term) {
                *count -= 1;
                if *count == 0 {
                    self.doc_freqs.remove(term);
                }
            }
        }
        Some(entry)
    }

    fn insert_entry(&mut self, entry: CachedNoteEntry) -> bool {
        let previous = self.take_entry(&entry.meta.path);
        let same_structure = previous.is_some_and(|prev| prev.has_same_structure(&entry));
        if same_structure {
            self.update_word_count(&entry.meta);
        }
        count_terms(&mut self.doc_freqs, &entry);
        self.notes_by_path.insert(entry.meta.path.clone(), entry);
        !same_structure
    }

    fn update_word_count(&mut self, meta: &NoteMeta) {
        let index = Arc::make_mut(&mut self.index);
        if let Some(note) = index.notes.iter_mut().find(|note| note.path == meta.path) {
            note.word_count = meta.word_count;
        }
    }

    fn remove_tree(&mut self, rel_path: &str) -> bool {
        let removed_notes: Vec<String> = self
            .notes_by_path
            .keys()
            .filter(|path| is_same_or_inside(path, rel_path))
            .cloned()
            .collect();
        for path in &removed_notes {
            self.take_entry(path);
        }
        let had_assets = self
            .asset_paths()
            .any(|path| is_same_or_inside(path, rel_path));
        if had_assets {
            let remaining: Vec<String> = self
                .asset_paths()
                .filter(|path| !is_same_or_inside(path, rel_path))
                .map(String::from)
                .collect();
            self.assets = build_asset_lookup(remaining);
        }
        had_assets || !removed_notes.is_empty()
    }

    fn add_asset(&mut self, rel_path: String) -> bool {
        if self.assets.get(&rel_path.to_lowercase()) == Some(&rel_path) {
            return false;
        }
        let mut paths: Vec<String> = self.asset_paths().map(String::from).collect();
        paths.push(rel_path);
        self.assets = build_asset_lookup(paths);
        true
    }

    pub fn note_contents(&self) -> impl Iterator<Item = (&NoteMeta, &str)> {
        self.index.notes.iter().filter_map(|note| {
            self.notes_by_path
                .get(&note.path)
                .map(|entry| (&entry.meta, entry.content.as_str()))
        })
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
        let now = now_unix_secs();
        let window_secs = i64::from(days.clamp(2, 365)) * 86_400;
        let today = unix_secs_to_local_ymd(now);
        let cutoff = unix_secs_to_local_ymd(now - window_secs);

        let mut by_date: BTreeMap<String, (usize, usize)> = BTreeMap::new();
        for entry in self.notes_by_path.values() {
            let Some(date) = extract_ymd_from_name(&entry.meta.name)
                .or_else(|| entry.modified_secs.map(unix_secs_to_local_ymd))
            else {
                continue;
            };
            if date < cutoff || date > today {
                continue;
            }
            let (notes_count, words) = by_date.entry(date).or_default();
            *notes_count += 1;
            *words += entry.meta.word_count;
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

    pub fn find_related_notes(&self, target_rel_path: &str, limit: usize) -> Vec<RelatedNote> {
        compute_related_notes(
            &self.notes_by_path,
            &self.index,
            &self.doc_freqs,
            target_rel_path,
            limit,
        )
    }
}

fn count_terms(doc_freqs: &mut HashMap<String, usize>, entry: &CachedNoteEntry) {
    for term in entry.term_freqs.keys() {
        *doc_freqs.entry(term.clone()).or_default() += 1;
    }
}
