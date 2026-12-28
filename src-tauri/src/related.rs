use crate::indexer::{CachedNoteEntry, VaultIndex};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelatedNote {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub score: u8,
    pub shared_terms: Vec<String>,
    pub shared_tags: Vec<String>,
    pub already_linked: bool,
}

static STOPWORDS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    [
        // English common stopwords
        "the", "and", "for", "with", "that", "this", "from", "have", "has", "had", "are", "was",
        "were", "been", "being", "not", "but", "you", "your", "yours", "all", "any", "can", "could",
        "into", "more", "most", "one", "two", "out", "use", "used", "using", "when", "where",
        "which", "while", "who", "whom", "why", "will", "would", "should", "shall", "how", "what",
        "about", "after", "again", "against", "also", "because", "before", "between", "both",
        "during", "each", "few", "further", "here", "there", "hers", "him", "his", "its", "itself",
        "just", "like", "make", "many", "may", "might", "much", "must", "need", "new", "now", "off",
        "only", "other", "our", "ours", "over", "own", "same", "see", "she", "some", "such", "than",
        "their", "theirs", "them", "then", "these", "they", "those", "through", "too", "under",
        "until", "very", "want", "way", "well", "without", "work", "does", "did", "done", "get",
        "got", "let", "per", "via",
        // Portuguese common stopwords
        "que", "para", "com", "uma", "umas", "uns", "por", "mais", "como", "mas", "foi", "sao",
        "são", "dos", "das", "nos", "nas", "seu", "sua", "seus", "suas", "nao", "não", "tem", "têm",
        "sobre", "entre", "esse", "essa", "esses", "essas", "isso", "este", "esta", "estes",
        "estas", "isto", "tambem", "também", "muito", "muita", "muitos", "muitas", "pode", "podem",
        "fazer", "onde", "quando", "porque", "porquê", "tudo", "todos", "todas", "cada", "sem",
        "ate", "até", "ser", "ter", "esta", "está", "estao", "estão", "estava", "pelo", "pela",
        "pelos", "pelas", "aos", "bem", "ainda", "depois", "antes", "assim", "aqui", "ali", "entao",
        "então", "ele", "ela", "eles", "elas", "voce", "você", "voces", "vocês", "meu", "minha",
        "meus", "minhas", "dele", "dela", "deles", "delas", "qual", "quais", "quem", "cujo", "cuja",
        "num", "numa", "pro", "pra", "pois", "apenas", "mesmo", "mesma", "outro", "outra", "outros",
        "outras", "ja", "já", "sim", "ver", "usar", "usando", "forma", "parte", "tipo",
        // Markdown / web boilerplate
        "http", "https", "www", "com", "org", "net", "html", "todo", "note", "notes", "nota",
        "notas", "true", "false", "null", "status", "tags", "title", "date", "created", "updated",
    ]
    .into_iter()
    .collect()
});

fn push_tokens(text: &str, weight: u32, freqs: &mut HashMap<String, u32>, total_tokens: &mut u32) {
    let mut buf = String::new();
    let flush = |buf: &mut String, freqs: &mut HashMap<String, u32>, total: &mut u32| {
        if buf.is_empty() {
            return;
        }
        let char_len = buf.chars().count();
        if (3..=36).contains(&char_len) {
            let has_alpha = buf.chars().any(|c| c.is_alphabetic());
            if has_alpha {
                let lower = buf.to_lowercase();
                if !STOPWORDS.contains(lower.as_str()) {
                    *freqs.entry(lower).or_insert(0) += weight;
                    *total += weight;
                }
            }
        }
        buf.clear();
    };

    for ch in text.chars() {
        if ch.is_alphanumeric() || ch == '_' {
            buf.push(ch);
        } else {
            flush(&mut buf, freqs, total_tokens);
        }
    }
    flush(&mut buf, freqs, total_tokens);
}

/// Builds a weighted term-frequency map for a single note, skipping YAML frontmatter,
/// fenced code blocks, and raw URLs. Title gets 3x weight and headings get 2x weight.
pub fn extract_note_term_profile(
    name: &str,
    headings: &[String],
    content: &str,
) -> (HashMap<String, u32>, u32) {
    let mut freqs: HashMap<String, u32> = HashMap::new();
    let mut total_tokens: u32 = 0;

    push_tokens(name, 3, &mut freqs, &mut total_tokens);
    for h in headings {
        push_tokens(h, 2, &mut freqs, &mut total_tokens);
    }

    let lines: Vec<&str> = content.lines().collect();
    let mut idx = 0usize;
    // Skip leading YAML frontmatter
    if lines.first().map(|l| l.trim() == "---").unwrap_or(false) {
        idx = 1;
        while idx < lines.len() {
            let t = lines[idx].trim();
            idx += 1;
            if t == "---" || t == "..." {
                break;
            }
        }
    }

    let mut active_fence: Option<(char, usize)> = None;
    while idx < lines.len() {
        let line = lines[idx];
        let trimmed = line.trim_start();
        idx += 1;

        if let Some((fch, flen)) = active_fence {
            let count = trimmed.chars().take_while(|&c| c == fch).count();
            if count >= flen && trimmed[count..].trim().is_empty() {
                active_fence = None;
            }
            continue;
        }
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            let fch = trimmed.chars().next().unwrap();
            let flen = trimmed.chars().take_while(|&c| c == fch).count();
            if flen >= 3 {
                active_fence = Some((fch, flen));
                continue;
            }
        }

        // Skip bare URLs and inline code spans lightly while tokenizing body prose
        let mut rest = line;
        while let Some(http_idx) = rest.find("http") {
            push_tokens(&rest[..http_idx], 1, &mut freqs, &mut total_tokens);
            let after = &rest[http_idx..];
            let skip_len = after
                .find(|c: char| c.is_whitespace() || matches!(c, ')' | ']' | '>' | '"' | '\''))
                .unwrap_or(after.len());
            rest = &after[skip_len..];
        }
        push_tokens(rest, 1, &mut freqs, &mut total_tokens);
    }

    (freqs, total_tokens)
}

/// Computes related notes for `target_rel_path` purely in RAM using BM25 over
/// weighted term frequencies combined with shared tag IDF and graph co-citation signals.
pub fn compute_related_notes(
    notes_by_path: &HashMap<String, CachedNoteEntry>,
    index: &VaultIndex,
    target_rel_path: &str,
    limit: usize,
) -> Vec<RelatedNote> {
    let normalized_target = target_rel_path.replace('\\', "/");
    let Some(target) = notes_by_path.get(&normalized_target) else {
        return Vec::new();
    };
    let doc_count = notes_by_path.len();
    if doc_count <= 1 {
        return Vec::new();
    }
    let clamped_limit = limit.clamp(1, 30);

    // Build set of directly linked paths (outgoing + backlinks) and neighbor map for co-citation
    let mut direct_links: HashSet<&str> = HashSet::new();
    let mut neighbors_by_note: HashMap<&str, HashSet<&str>> = HashMap::new();
    for edge in &index.graph_edges {
        neighbors_by_note
            .entry(edge.source.as_str())
            .or_default()
            .insert(edge.target.as_str());
        neighbors_by_note
            .entry(edge.target.as_str())
            .or_default()
            .insert(edge.source.as_str());
    }
    if let Some(target_nbs) = neighbors_by_note.get(normalized_target.as_str()) {
        for &nb in target_nbs {
            direct_links.insert(nb);
        }
    }

    // Average document length (in weighted tokens)
    let total_len: u64 = notes_by_path.values().map(|e| e.token_len as u64).sum();
    let avg_dl = (total_len as f64 / doc_count as f64).max(1.0);

    // Compute IDF only for terms present in the target note
    let n_f = doc_count as f64;
    let mut query_terms: Vec<(&str, f64, f64)> = Vec::with_capacity(target.term_freqs.len());
    for (term, &tf_target) in &target.term_freqs {
        let mut df = 0usize;
        for entry in notes_by_path.values() {
            if entry.term_freqs.contains_key(term) {
                df += 1;
            }
        }
        // Ignore terms that appear in only the target note or in > 85% of a larger vault
        if df <= 1 || (doc_count >= 12 && (df as f64 / n_f) > 0.85) {
            continue;
        }
        let df_f = df as f64;
        let idf = ((n_f - df_f + 0.5) / (df_f + 0.5) + 1.0).ln();
        let target_weight = (1.0 + (tf_target as f64).ln()) * idf;
        query_terms.push((term.as_str(), idf, target_weight));
    }

    // Keep top 40 most discriminating terms of the target note to stay ultra-fast (< 2ms)
    query_terms.sort_by(|a, b| {
        b.2.partial_cmp(&a.2)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(b.0))
    });
    query_terms.truncate(40);

    let target_tags: HashSet<&str> = target.meta.tags.iter().map(String::as_str).collect();
    let target_neighbors = neighbors_by_note.get(normalized_target.as_str());

    const K1: f64 = 1.5;
    const B: f64 = 0.75;

    struct ScoredCandidate {
        path: String,
        name: String,
        folder: String,
        raw_score: f64,
        shared_terms: Vec<String>,
        shared_tags: Vec<String>,
        already_linked: bool,
    }

    let mut candidates: Vec<ScoredCandidate> = Vec::new();

    for entry in notes_by_path.values() {
        if entry.meta.path == normalized_target {
            continue;
        }

        // 1. BM25 textual similarity
        let dl = entry.token_len as f64;
        let norm_denom_base = K1 * (1.0 - B + B * (dl / avg_dl));
        let mut bm25_score = 0.0f64;
        let mut term_hits: Vec<(&str, f64)> = Vec::new();

        for &(term, idf, target_w) in &query_terms {
            if let Some(&tf) = entry.term_freqs.get(term) {
                let tf_f = tf as f64;
                let term_bm25 = idf * (tf_f * (K1 + 1.0)) / (tf_f + norm_denom_base);
                let contrib = term_bm25 * (1.0 + 0.15 * target_w.min(6.0));
                bm25_score += contrib;
                term_hits.push((term, contrib));
            }
        }

        // 2. Shared tags weighted by tag rarity
        let mut tag_score = 0.0f64;
        let mut shared_tags: Vec<String> = Vec::new();
        if !target_tags.is_empty() {
            for tg in &entry.meta.tags {
                if target_tags.contains(tg.as_str()) {
                    let df_tag = index
                        .tags
                        .get(tg)
                        .map(|v| v.len())
                        .unwrap_or(1)
                        .max(1) as f64;
                    tag_score += 1.6 / (1.0 + df_tag.ln());
                    shared_tags.push(tg.clone());
                }
            }
        }

        // 3. Co-citation / shared graph neighbors
        let mut graph_score = 0.0f64;
        if let (Some(t_nbs), Some(c_nbs)) = (
            target_neighbors,
            neighbors_by_note.get(entry.meta.path.as_str()),
        ) {
            let shared_nbs = t_nbs
                .iter()
                .filter(|&&nb| nb != entry.meta.path.as_str() && c_nbs.contains(nb))
                .count();
            graph_score = (shared_nbs as f64 * 0.55).min(2.2);
        }

        let raw_score = bm25_score + tag_score + graph_score;
        // Require a meaningful semantic signal (avoid noisy single-word coincidences)
        let has_enough_signal =
            term_hits.len() >= 2 || !shared_tags.is_empty() || graph_score >= 1.1 || bm25_score >= 2.2;
        if raw_score < 0.75 || !has_enough_signal {
            continue;
        }

        term_hits.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.0.cmp(b.0))
        });
        let shared_terms: Vec<String> = term_hits
            .into_iter()
            .take(3)
            .map(|(t, _)| t.to_string())
            .collect();
        shared_tags.truncate(3);

        candidates.push(ScoredCandidate {
            path: entry.meta.path.clone(),
            name: entry.meta.name.clone(),
            folder: entry.meta.folder.clone(),
            raw_score,
            shared_terms,
            shared_tags,
            already_linked: direct_links.contains(entry.meta.path.as_str()),
        });
    }

    candidates.sort_by(|a, b| {
        b.raw_score
            .partial_cmp(&a.raw_score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.path.cmp(&b.path))
    });
    candidates.truncate(clamped_limit);

    let max_score = candidates
        .first()
        .map(|c| c.raw_score)
        .unwrap_or(1.0)
        .max(1.0);

    candidates
        .into_iter()
        .map(|c| {
            // Blend relative rank and absolute confidence into a clean 1..=99% score
            let rel = (c.raw_score / max_score).clamp(0.0, 1.0);
            let conf = (c.raw_score / (c.raw_score + 4.0)).clamp(0.0, 1.0);
            let pct = ((rel * 0.6 + conf * 0.4) * 99.0).round().clamp(1.0, 99.0) as u8;
            RelatedNote {
                path: c.path,
                name: c.name,
                folder: c.folder,
                score: pct,
                shared_terms: c.shared_terms,
                shared_tags: c.shared_tags,
                already_linked: c.already_linked,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use crate::indexer::VaultCache;
    use std::fs;

    #[test]
    fn discovers_bm25_related_notes_by_shared_concepts_tags_and_ignores_unrelated() {
        let dir = std::env::temp_dir().join("monomd_test_related_bm25");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        fs::write(
            dir.join("Rust Cache.md"),
            "---\ntags: [rust, performance]\n---\n# Rust Cache Architecture\n\nBuilding an in-memory inverted index with RwLock concurrency and atomic writes.\n",
        )
        .unwrap();
        fs::write(
            dir.join("Async Runtime.md"),
            "---\ntags: [rust]\n---\n# Async Concurrency\n\nUsing RwLock, atomic snapshots, and in-memory inverted index queries for low latency.\n",
        )
        .unwrap();
        fs::write(
            dir.join("Linked Guide.md"),
            "# Indexing Guide\n\nLinks back to [[Rust Cache]] with notes on concurrency and performance.\n",
        )
        .unwrap();
        fs::write(
            dir.join("Pasta Recipe.md"),
            "# Tomato Pasta\n\nBoil salted water, simmer fresh basil and garlic with olive oil.\n",
        )
        .unwrap();

        let cache = VaultCache::build(&dir);
        let related = cache.find_related_notes("Rust Cache.md", 5);
        assert!(related.len() >= 2, "expected related notes, got {:?}", related);
        assert_eq!(related[0].path, "Async Runtime.md");
        assert!(!related[0].already_linked);
        assert!(related[0].shared_tags.contains(&"rust".to_string()));
        assert!(!related[0].shared_terms.is_empty());

        let linked = related.iter().find(|r| r.path == "Linked Guide.md").unwrap();
        assert!(linked.already_linked);

        assert!(
            !related.iter().any(|r| r.path == "Pasta Recipe.md"),
            "unrelated recipe should not be suggested"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
