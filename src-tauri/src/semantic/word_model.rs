#[cfg(target_os = "macos")]
mod platform {
    use crate::semantic::language::Language;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2_foundation::NSString;
    use objc2_natural_language::{
        NLEmbedding, NLLanguage, NLLanguageEnglish, NLLanguagePortuguese,
    };
    use std::ptr::NonNull;

    pub(in crate::semantic) struct WordModel {
        embedding: Retained<NLEmbedding>,
        dimension: usize,
    }

    fn apple_language(language: Language) -> Option<&'static NLLanguage> {
        unsafe {
            match language {
                Language::Portuguese => NLLanguagePortuguese,
                Language::English => NLLanguageEnglish,
            }
        }
    }

    impl WordModel {
        pub(in crate::semantic) fn load(language: Language) -> Option<Self> {
            autoreleasepool(|_| {
                let embedding =
                    unsafe { NLEmbedding::wordEmbeddingForLanguage(apple_language(language)?) }?;
                let dimension = unsafe { embedding.dimension() };
                Some(Self {
                    embedding,
                    dimension,
                })
            })
        }

        pub(in crate::semantic) fn vector(&self, word: &str) -> Option<Vec<f32>> {
            autoreleasepool(|_| {
                let mut vector = vec![0.0; self.dimension];
                let buffer = NonNull::new(vector.as_mut_ptr())?;
                let found = unsafe {
                    self.embedding
                        .getVector_forString(buffer, &NSString::from_str(word))
                };
                found.then_some(vector)
            })
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use crate::semantic::language::Language;

    pub(in crate::semantic) struct WordModel;

    impl WordModel {
        pub(in crate::semantic) fn load(_language: Language) -> Option<Self> {
            None
        }

        pub(in crate::semantic) fn vector(&self, _word: &str) -> Option<Vec<f32>> {
            None
        }
    }
}

pub(super) use platform::WordModel;
