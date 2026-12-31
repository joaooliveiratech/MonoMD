use super::{ImportItemKind, LinkTargets};
use crate::index::{rewrite_prose, WIKILINK_RE};
use serde_json::Value;

fn remap_path_target(target: &str, links: &LinkTargets) -> Option<String> {
    let clean = target.trim();
    if !clean.contains('/') {
        return None;
    }
    let key = clean.trim_start_matches('/').to_lowercase();
    let (mapped, kind) = links
        .target_by_source
        .get(&key)
        .or_else(|| links.target_by_source.get(&format!("{key}.md")))?;
    Some(if *kind == ImportItemKind::Note {
        mapped.strip_suffix(".md").unwrap_or(mapped).to_string()
    } else {
        mapped.clone()
    })
}

pub(super) fn convert_note(content: &str, links: &LinkTargets) -> String {
    rewrite_prose(
        content,
        |line| line.contains("[["),
        |text| {
            WIKILINK_RE
                .replace_all(text, |caps: &regex::Captures| {
                    let whole = &caps[0];
                    match remap_path_target(&caps[1], links) {
                        Some(mapped) => whole.replacen(&caps[1], &mapped, 1),
                        None => whole.to_string(),
                    }
                })
                .into_owned()
        },
    )
}

pub(super) fn convert_canvas(content: &str, links: &LinkTargets) -> String {
    let Ok(mut canvas) = serde_json::from_str::<Value>(content) else {
        return content.to_string();
    };
    let nodes = canvas
        .get_mut("nodes")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten();
    for node in nodes {
        let Some(file) = node.get_mut("file") else {
            continue;
        };
        let mapped = file
            .as_str()
            .and_then(|path| links.target_by_source.get(&path.to_lowercase()))
            .map(|(target, _)| target.clone());
        if let Some(target) = mapped {
            *file = Value::String(target);
        }
    }
    serde_json::to_string_pretty(&canvas).unwrap_or_else(|_| content.to_string())
}
