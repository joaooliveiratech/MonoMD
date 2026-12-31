mod chunks;
mod language;
mod ranking;
#[cfg(test)]
mod tests;
mod vocabulary;
mod word_model;

use crate::state::VaultIndexState;
use chunks::split_note;
use language::Language;
use ranking::rank_notes;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use vocabulary::Vocabularies;

#[derive(Debug, Clone)]
struct ChunkVector {
    line: u32,
    snippet: String,
    language: Language,
    vector: Option<Vec<f32>>,
}

#[derive(Debug, Clone)]
struct NoteVectors {
    fingerprint: u64,
    chunks: Vec<ChunkVector>,
}

type VectorMap = HashMap<String, NoteVectors>;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SemanticMatch {
    path: String,
    name: String,
    line: u32,
    snippet: String,
    score: f32,
}

#[derive(Debug, Serialize)]
pub struct SemanticResponse {
    available: bool,
    matches: Vec<SemanticMatch>,
}

#[derive(Default)]
struct SemanticIndex {
    root: PathBuf,
    notes: VectorMap,
    vocabularies: Vocabularies,
}

#[derive(Clone, Default)]
pub struct SemanticSearch(Arc<Mutex<SemanticIndex>>);

struct StaleNote {
    path: String,
    name: String,
    content: String,
    fingerprint: u64,
}

fn fingerprint(content: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    content.hash(&mut hasher);
    hasher.finish()
}

fn embed_note(vocabularies: &mut Vocabularies, note: &StaleNote) -> NoteVectors {
    let language = Language::detect(&note.content);
    let chunks = split_note(&note.name, &note.content)
        .into_iter()
        .map(|chunk| ChunkVector {
            vector: vocabularies.embed(language, &chunk.text),
            line: chunk.line,
            snippet: chunk.snippet,
            language,
        })
        .collect();
    NoteVectors {
        fingerprint: note.fingerprint,
        chunks,
    }
}

impl SemanticIndex {
    fn synchronize(&mut self, root: &Path, index: &VaultIndexState) {
        if self.root != root {
            self.root = root.to_path_buf();
            self.notes.clear();
        }
        let known = &self.notes;
        let (stale, current) = index.read(root, |cache| {
            let mut stale = Vec::new();
            let mut current = HashSet::new();
            for (meta, content) in cache.note_contents() {
                current.insert(meta.path.clone());
                let fingerprint = fingerprint(content);
                let is_known = known
                    .get(&meta.path)
                    .is_some_and(|note| note.fingerprint == fingerprint);
                if !is_known {
                    stale.push(StaleNote {
                        path: meta.path.clone(),
                        name: meta.name.clone(),
                        content: content.to_string(),
                        fingerprint,
                    });
                }
            }
            (stale, current)
        });
        self.notes.retain(|path, _| current.contains(path));
        for note in stale {
            let vectors = embed_note(&mut self.vocabularies, &note);
            self.notes.insert(note.path, vectors);
        }
    }

    fn search(&mut self, query: &str, limit: usize) -> Vec<SemanticMatch> {
        let queries: HashMap<Language, Vec<f32>> = Language::ALL
            .into_iter()
            .filter_map(|language| Some((language, self.vocabularies.embed(language, query)?)))
            .collect();
        rank_notes(&self.notes, &queries, limit)
    }
}

impl SemanticSearch {
    pub fn search(
        &self,
        root: &Path,
        index: &VaultIndexState,
        query: &str,
        limit: usize,
    ) -> SemanticResponse {
        let mut semantic = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !semantic.vocabularies.is_available() {
            return SemanticResponse {
                available: false,
                matches: Vec::new(),
            };
        }
        semantic.synchronize(root, index);
        SemanticResponse {
            available: true,
            matches: semantic.search(query, limit),
        }
    }
}
