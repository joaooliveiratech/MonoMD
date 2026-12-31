use super::language::Language;
use super::{ChunkVector, NoteVectors, SemanticMatch, VectorMap};
use crate::index::note_name_from_rel_path;
use std::collections::HashMap;

const MIN_SCORE: f32 = 0.35;

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

pub(super) fn normalize(vector: &mut [f32]) {
    let length = dot(vector, vector).sqrt();
    if length > f32::EPSILON {
        for value in vector {
            *value /= length;
        }
    }
}

fn best_chunk<'a>(
    note: &'a NoteVectors,
    queries: &HashMap<Language, Vec<f32>>,
) -> Option<(f32, &'a ChunkVector)> {
    note.chunks
        .iter()
        .filter_map(|chunk| {
            let query = queries.get(&chunk.language)?;
            Some((dot(chunk.vector.as_deref()?, query), chunk))
        })
        .max_by(|a, b| a.0.total_cmp(&b.0))
}

pub(super) fn rank_notes(
    notes: &VectorMap,
    queries: &HashMap<Language, Vec<f32>>,
    limit: usize,
) -> Vec<SemanticMatch> {
    let mut ranked: Vec<(f32, &String, &ChunkVector)> = notes
        .iter()
        .filter_map(|(path, note)| {
            let (score, chunk) = best_chunk(note, queries)?;
            (score >= MIN_SCORE).then_some((score, path, chunk))
        })
        .collect();
    ranked.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(b.1)));
    ranked
        .into_iter()
        .take(limit)
        .map(|(score, path, chunk)| SemanticMatch {
            path: path.clone(),
            name: note_name_from_rel_path(path),
            line: chunk.line,
            snippet: chunk.snippet.clone(),
            score,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(language: Language, vectors: &[[f32; 3]]) -> NoteVectors {
        NoteVectors {
            fingerprint: 1,
            chunks: vectors
                .iter()
                .enumerate()
                .map(|(i, vector)| ChunkVector {
                    line: i as u32 + 1,
                    snippet: format!("chunk {i}"),
                    language,
                    vector: Some(vector.to_vec()),
                })
                .collect(),
        }
    }

    #[test]
    fn ranks_by_best_chunk_in_the_language_of_the_note() {
        use Language::{English, Portuguese};
        let notes = VectorMap::from([
            (
                "a/Far.md".to_string(),
                note(Portuguese, &[[0.0, 1.0, 0.0], [0.6, 0.8, 0.0]]),
            ),
            ("Near.md".to_string(), note(Portuguese, &[[1.0, 0.0, 0.0]])),
            ("Other.md".to_string(), note(Portuguese, &[[0.0, 0.0, 1.0]])),
            ("English.md".to_string(), note(English, &[[1.0, 0.0, 0.0]])),
            ("Empty.md".to_string(), note(Portuguese, &[])),
        ]);
        let queries = HashMap::from([(Portuguese, vec![1.0, 0.0, 0.0])]);
        let ranked = rank_notes(&notes, &queries, 10);
        let paths: Vec<&str> = ranked.iter().map(|m| m.path.as_str()).collect();
        assert_eq!(paths, ["Near.md", "a/Far.md"]);
        assert_eq!((ranked[1].name.as_str(), ranked[1].line), ("Far", 2));
        assert_eq!(rank_notes(&notes, &queries, 1).len(), 1);
    }
}
