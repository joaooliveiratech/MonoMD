use super::ImportItemKind;
use regex::Regex;
use std::collections::HashSet;
use std::sync::LazyLock;

static NOTION_ID_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"[ -]+[0-9a-f]{32}(?P<rest>(?:_all)?(?:\.[A-Za-z0-9]+)?)$")
        .expect("valid NOTION_ID_RE")
});

pub(super) fn has_notion_id(segment: &str) -> bool {
    NOTION_ID_RE.is_match(segment)
}

pub(super) fn strip_notion_id(segment: &str) -> String {
    NOTION_ID_RE
        .replace(segment, |caps: &regex::Captures| {
            caps["rest"].trim_start_matches("_all").to_string()
        })
        .into_owned()
}

pub(super) fn sanitize_segment(segment: &str) -> String {
    let cleaned: String = segment
        .chars()
        .map(|c| match c {
            '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '#' | '[' | ']' | '^' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_start_matches('.').trim();
    if trimmed.is_empty() {
        "Imported".to_string()
    } else {
        trimmed.to_string()
    }
}

fn with_markdown_extension(rel_path: &str) -> String {
    match rel_path.rsplit_once('.') {
        Some((stem, _)) => format!("{stem}.md"),
        None => format!("{rel_path}.md"),
    }
}

pub(super) fn markdown_target(rel_path: &str, kind: ImportItemKind) -> String {
    if kind == ImportItemKind::Note {
        with_markdown_extension(rel_path)
    } else {
        rel_path.to_string()
    }
}

pub(super) fn notion_target(rel_path: &str, kind: ImportItemKind) -> String {
    let clean = rel_path
        .split('/')
        .map(|segment| sanitize_segment(&strip_notion_id(segment)))
        .collect::<Vec<_>>()
        .join("/");
    if matches!(kind, ImportItemKind::Note | ImportItemKind::Table) {
        with_markdown_extension(&clean)
    } else {
        clean
    }
}

#[derive(Default)]
pub(super) struct UniquePaths(HashSet<String>);

impl UniquePaths {
    pub(super) fn claim(&mut self, path: &str) -> String {
        if self.0.insert(path.to_lowercase()) {
            return path.to_string();
        }
        let name_start = path.rfind('/').map_or(0, |slash| slash + 1);
        let (stem, extension) = match path[name_start..].rfind('.') {
            Some(dot) if dot > 0 => path.split_at(name_start + dot),
            _ => (path, ""),
        };
        let mut suffix = 2;
        loop {
            let candidate = format!("{stem} ({suffix}){extension}");
            if self.0.insert(candidate.to_lowercase()) {
                return candidate;
            }
            suffix += 1;
        }
    }
}
