use super::{ImportItem, ImportItemKind, LinkTargets};
use crate::index::{normalize_note_key, rewrite_prose};
use crate::util::percent_decode;
use regex::Regex;
use std::collections::HashMap;
use std::sync::LazyLock;

static LINK_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\]\(<?((?:[^()\s<>]|\([^()]*\))+)>?\)")
        .expect("valid LINK_RE")
});

static PROPERTY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([\p{L}\p{N}][\p{L}\p{N} _/()&-]{0,48}): (.*)$").expect("valid PROPERTY_RE")
});

fn resolve_relative(source_note: &str, link: &str) -> String {
    let mut parts: Vec<&str> = source_note.split('/').collect();
    parts.pop();
    for segment in link.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/").to_lowercase()
}

fn encode_path(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for c in path.chars() {
        match c {
            ' ' => out.push_str("%20"),
            '(' => out.push_str("%28"),
            ')' => out.push_str("%29"),
            '%' => out.push_str("%25"),
            other => out.push(other),
        }
    }
    out
}

fn wikilink(target: &str, label: &str) -> String {
    let name = target.rsplit('/').next().unwrap_or(target);
    let label = label.replace(['[', ']', '|'], " ");
    let label = label.trim();
    if label.is_empty() || (label == name && target == name) {
        format!("[[{target}]]")
    } else {
        format!("[[{target}|{label}]]")
    }
}

fn rewrite_links(text: &str, source_note: &str, links: &LinkTargets) -> String {
    LINK_RE
        .replace_all(text, |caps: &regex::Captures| {
            let whole = caps[0].to_string();
            let raw_target = &caps[3];
            if raw_target.contains("://") || raw_target.starts_with('#') {
                return whole;
            }
            let path = percent_decode(raw_target.split('#').next().unwrap_or(raw_target));
            let key = resolve_relative(source_note, &path);
            let found = links.target_by_source.get(&key).or_else(|| {
                key.strip_suffix(".csv")
                    .and_then(|stem| links.target_by_source.get(&format!("{stem}_all.csv")))
            });
            match found {
                Some((target, ImportItemKind::Note | ImportItemKind::Table)) => {
                    wikilink(&links.note_link(target), &caps[2])
                }
                Some((target, _)) => {
                    format!("{}[{}]({})", &caps[1], &caps[2], encode_path(target))
                }
                None => whole,
            }
        })
        .into_owned()
}

fn yaml_scalar(value: &str) -> String {
    let plain = !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '/'))
        && !value.starts_with('-');
    if plain {
        value.to_string()
    } else {
        format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "'"))
    }
}

fn frontmatter_line(key: &str, value: &str) -> String {
    let key = key.trim().to_lowercase();
    let value = value.trim();
    if matches!(key.as_str(), "tags" | "tag") {
        let tags = value
            .split(',')
            .map(|tag| tag.trim().replace(' ', "-"))
            .filter(|tag| !tag.is_empty())
            .collect::<Vec<_>>()
            .join(", ");
        format!("tags: [{tags}]")
    } else {
        format!("{key}: {}", yaml_scalar(value))
    }
}

fn extract_properties(content: &str) -> Option<String> {
    let normalized = content.replace("\r\n", "\n");
    let (title, rest) = normalized.split_once('\n')?;
    if !title.starts_with("# ") {
        return None;
    }
    let body = rest.trim_start_matches('\n');
    let mut properties = Vec::new();
    let mut consumed = 0;
    for line in body.split_inclusive('\n') {
        let text = line.trim_end();
        if text.is_empty() {
            break;
        }
        let caps = PROPERTY_RE.captures(text)?;
        properties.push(frontmatter_line(&caps[1], &caps[2]));
        consumed += line.len();
    }
    if properties.is_empty() {
        return None;
    }
    let remaining = body[consumed..].trim_start_matches('\n');
    Some(format!(
        "---\n{}\n---\n{title}\n\n{remaining}",
        properties.join("\n")
    ))
}

pub(super) fn convert_page(
    content: &str,
    source: &str,
    is_database_row: bool,
    links: &LinkTargets,
) -> String {
    let with_properties = is_database_row
        .then(|| extract_properties(content))
        .flatten();
    rewrite_prose(
        with_properties.as_deref().unwrap_or(content),
        |line| line.contains("]("),
        |text| rewrite_links(text, source, links),
    )
}

pub(super) fn parse_csv(content: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = content.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                field.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ',' if !quoted => row.push(std::mem::take(&mut field)),
            '\r' if !quoted => {}
            '\n' if !quoted => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            other => field.push(other),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows.retain(|row| row.iter().any(|cell| !cell.trim().is_empty()));
    rows
}

fn table_cell(value: &str) -> String {
    value
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace('|', "\\|")
}

fn table_row(cells: &[String]) -> String {
    format!("| {} |", cells.join(" | "))
}

pub(super) fn convert_table(
    content: &str,
    target: &str,
    links: &LinkTargets,
    items: &[ImportItem],
) -> String {
    let folder = target.strip_suffix(".md").unwrap_or(target);
    let title = folder.rsplit('/').next().unwrap_or(folder);
    let rows_by_name: HashMap<String, &str> = items
        .iter()
        .filter(|item| item.kind == ImportItemKind::Note)
        .filter_map(|item| {
            let (parent, name) = item.target.rsplit_once('/')?;
            (parent == folder).then(|| (normalize_note_key(name), item.target.as_str()))
        })
        .collect();

    let mut lines = vec![format!("# {title}"), String::new()];
    let mut rows = parse_csv(content).into_iter();
    if let Some(header) = rows.next() {
        let width = header.len();
        lines.push(table_row(
            &header
                .iter()
                .map(|cell| table_cell(cell))
                .collect::<Vec<_>>(),
        ));
        lines.push(table_row(&vec!["---".to_string(); width]));
        for mut row in rows {
            row.resize(width, String::new());
            let cells: Vec<String> = row
                .iter()
                .enumerate()
                .map(|(column, cell)| {
                    let text = table_cell(cell);
                    match rows_by_name.get(&normalize_note_key(&text)) {
                        Some(path) if column == 0 => {
                            let link = links.note_link(path);
                            if link == text {
                                format!("[[{link}]]")
                            } else {
                                format!("[[{link}\\|{text}]]")
                            }
                        }
                        _ => text,
                    }
                })
                .collect();
            lines.push(table_row(&cells));
        }
    }
    lines.push(String::new());
    lines.join("\n")
}
