const PORTUGUESE_STOPWORDS: &[&str] = &[
    "a", "ao", "aos", "as", "com", "como", "da", "das", "de", "do", "dos", "e", "ela", "ele", "em",
    "entre", "esse", "esta", "este", "eu", "foi", "isso", "já", "mais", "mas", "me", "meu",
    "minha", "muito", "na", "nas", "no", "nos", "não", "o", "os", "ou", "para", "pela", "pelo",
    "por", "quando", "que", "se", "sem", "ser", "seu", "sobre", "sua", "são", "também", "tem",
    "ter", "um", "uma", "à", "às", "é",
];

const ENGLISH_STOPWORDS: &[&str] = &[
    "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "do", "for", "from", "had",
    "has", "have", "how", "i", "if", "in", "into", "is", "it", "its", "my", "no", "not", "of",
    "on", "or", "our", "so", "than", "that", "the", "their", "then", "there", "these", "they",
    "this", "to", "was", "we", "were", "what", "when", "which", "will", "with", "you", "your",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum Language {
    Portuguese,
    English,
}

pub(super) fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
}

impl Language {
    pub(super) const ALL: [Self; 2] = [Self::Portuguese, Self::English];

    pub(super) fn is_stopword(self, word: &str) -> bool {
        let list = match self {
            Self::Portuguese => PORTUGUESE_STOPWORDS,
            Self::English => ENGLISH_STOPWORDS,
        };
        list.contains(&word)
    }

    pub(super) fn detect(text: &str) -> Self {
        let mut balance = 0_i64;
        for word in words(text) {
            balance += i64::from(Self::English.is_stopword(&word))
                - i64::from(Self::Portuguese.is_stopword(&word));
        }
        if balance > 0 {
            Self::English
        } else {
            Self::Portuguese
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_the_language_of_a_note() {
        assert_eq!(
            Language::detect("The meeting with the client is on Monday"),
            Language::English
        );
        assert_eq!(
            Language::detect("A reunião com o cliente é na segunda"),
            Language::Portuguese
        );
    }
}
