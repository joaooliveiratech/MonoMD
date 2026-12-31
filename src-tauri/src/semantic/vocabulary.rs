use super::language::{words, Language};
use super::ranking::normalize;
use super::word_model::WordModel;
use std::collections::HashMap;

const MAX_CACHED_WORDS: usize = 40_000;

#[derive(Default)]
struct Vocabulary {
    vectors: HashMap<String, Option<Vec<f32>>>,
}

#[derive(Default)]
pub(super) struct Vocabularies {
    by_language: HashMap<Language, Vocabulary>,
    available: Option<bool>,
}

impl Vocabulary {
    fn learn(&mut self, language: Language, words: &[String]) {
        if self.vectors.len() > MAX_CACHED_WORDS {
            self.vectors.clear();
        }
        let unknown: Vec<&String> = words
            .iter()
            .filter(|word| !self.vectors.contains_key(*word))
            .collect();
        if unknown.is_empty() {
            return;
        }
        let model = WordModel::load(language);
        for word in unknown {
            let vector = model
                .as_ref()
                .and_then(|model| model.vector(word))
                .map(|mut vector| {
                    normalize(&mut vector);
                    vector
                });
            self.vectors.insert(word.clone(), vector);
        }
    }
}

impl Vocabularies {
    pub(super) fn is_available(&mut self) -> bool {
        *self.available.get_or_insert_with(|| {
            Language::ALL
                .into_iter()
                .any(|language| WordModel::load(language).is_some())
        })
    }

    pub(super) fn embed(&mut self, language: Language, text: &str) -> Option<Vec<f32>> {
        let words: Vec<String> = words(text)
            .filter(|word| !language.is_stopword(word))
            .collect();
        let vocabulary = self.by_language.entry(language).or_default();
        vocabulary.learn(language, &words);

        let mut known = words
            .iter()
            .filter_map(|word| vocabulary.vectors.get(word)?.as_deref());
        let mut total = known.next()?.to_vec();
        for vector in known {
            for (sum, value) in total.iter_mut().zip(vector) {
                *sum += value;
            }
        }
        normalize(&mut total);
        Some(total)
    }
}
