use crate::index::frontmatter_end;

const TARGET_CHUNK_CHARS: usize = 480;
const MAX_CHUNKS_PER_NOTE: usize = 12;
const SNIPPET_CHARS: usize = 160;

#[derive(Debug, PartialEq)]
pub(super) struct Chunk {
    pub line: u32,
    pub snippet: String,
    pub text: String,
}

fn plain_text(line: &str) -> String {
    line.replace("[[", "")
        .replace("]]", "")
        .chars()
        .filter(|c| !matches!(c, '#' | '*' | '`' | '>' | '|' | '='))
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn make_chunk(name: &str, line: usize, text: &str) -> Chunk {
    Chunk {
        line: u32::try_from(line).unwrap_or(u32::MAX),
        snippet: text.chars().take(SNIPPET_CHARS).collect(),
        text: format!("{name}. {text}"),
    }
}

fn truncate_chars(text: &str, max: usize) -> &str {
    text.char_indices()
        .nth(max)
        .map_or(text, |(end, _)| &text[..end])
}

pub(super) fn split_note(name: &str, content: &str) -> Vec<Chunk> {
    let body_start = frontmatter_end(content).map_or(0, |end| end + 1);
    let mut chunks = Vec::new();
    let mut text = String::new();
    let mut start_line = 1;
    for (idx, line) in content.lines().enumerate().skip(body_start) {
        let starts_section = line.starts_with('#') && text.len() > TARGET_CHUNK_CHARS / 3;
        if starts_section || text.len() >= TARGET_CHUNK_CHARS {
            chunks.push(make_chunk(name, start_line, &text));
            text.clear();
            if chunks.len() == MAX_CHUNKS_PER_NOTE {
                return chunks;
            }
        }
        let plain = plain_text(line);
        if plain.is_empty() {
            continue;
        }
        if text.is_empty() {
            start_line = idx + 1;
        } else {
            text.push(' ');
        }
        text.push_str(truncate_chars(&plain, TARGET_CHUNK_CHARS * 2));
    }
    if !text.is_empty() || chunks.is_empty() {
        chunks.push(make_chunk(name, start_line, &text));
    }
    chunks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_by_section_and_skips_frontmatter() {
        let long = "palavra ".repeat(30);
        let content = format!("---\nstatus: x\n---\n# Um\n{long}\n# Dois\nfim [[Link]]");
        let chunks = split_note("Nota", &content);
        assert_eq!(chunks.len(), 2);
        assert_eq!((chunks[0].line, chunks[1].line), (4, 6));
        assert_eq!(chunks[1].text, "Nota. Dois fim Link");
        assert!(!chunks[0].text.contains("status"));
    }

    #[test]
    fn empty_note_is_searchable_by_name() {
        let chunks = split_note("Só o título", "");
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].text, "Só o título. ");
    }

    #[test]
    fn caps_the_number_of_chunks() {
        let content = format!("{}\n", "ção ".repeat(300)).repeat(40);
        assert_eq!(split_note("N", &content).len(), MAX_CHUNKS_PER_NOTE);
    }
}
