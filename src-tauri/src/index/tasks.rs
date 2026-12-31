use super::cache::VaultCache;
use super::model::TaskItem;
use super::parser::{prose_lines, TAG_RE};
use super::recurrence::{build_next_recurring_task_line, parse_task_recurrence};
use crate::vault::{safe_resolve, write_atomic};
use regex::Regex;
use std::fs;
use std::path::Path;
use std::sync::LazyLock;

pub(super) static TASK_LINE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*[-*+]\s+\[([ xX])\]\s+(.+)$").expect("valid TASK_LINE_RE"));

pub(super) static DUE_DATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:📅|due:|@due\()\s*(\d{4}-\d{2}-\d{2})").expect("valid DUE_DATE_RE")
});

pub fn toggle_task_in_file(
    vault_root: &Path,
    rel_path: &str,
    line_no: usize,
) -> Result<String, String> {
    let full = safe_resolve(vault_root, rel_path)?;
    let content = fs::read_to_string(&full).map_err(|e| e.to_string())?;
    let line_ending = if content.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let trailing_newline = content.ends_with('\n');

    let mut lines: Vec<String> = content.lines().map(|l| l.to_string()).collect();
    if line_no == 0 || line_no > lines.len() {
        return Err("Line number out of range".to_string());
    }
    let original_line = lines[line_no - 1].clone();
    let (updated_line, completing) = if let Some(caps) = TASK_LINE_RE.captures(&original_line) {
        let Some(state_match) = caps.get(1) else {
            return Err("No task checkbox found on target line".to_string());
        };
        let is_completing = state_match.as_str() == " ";
        let replacement = if is_completing { "x" } else { " " };
        let next = format!(
            "{}{}{}",
            &original_line[..state_match.start()],
            replacement,
            &original_line[state_match.end()..]
        );
        (next, is_completing)
    } else {
        return Err("No task checkbox found on target line".to_string());
    };
    lines[line_no - 1] = updated_line;

    if completing {
        if let Some(rec) = parse_task_recurrence(&original_line) {
            if let Some(next_occurrence) = build_next_recurring_task_line(&original_line, &rec) {
                let dup_above = line_no >= 2 && lines[line_no - 2].trim() == next_occurrence.trim();
                let dup_below =
                    line_no < lines.len() && lines[line_no].trim() == next_occurrence.trim();
                if !dup_above && !dup_below {
                    lines.insert(line_no - 1, next_occurrence);
                }
            }
        }
    }

    let mut next_content = lines.join(line_ending);
    if trailing_newline {
        next_content.push_str(line_ending);
    }
    write_atomic(&full, &next_content).map_err(|e| e.to_string())?;
    Ok(next_content)
}

impl VaultCache {
    pub fn list_tasks(&self) -> Vec<TaskItem> {
        let mut tasks = Vec::new();
        for note in &self.index.notes {
            let Some(entry) = self.notes_by_path.get(&note.path) else {
                continue;
            };
            if !entry.content.contains("[ ]")
                && !entry.content.contains("[x]")
                && !entry.content.contains("[X]")
            {
                continue;
            }
            for (idx, line) in prose_lines(&entry.content) {
                let Some(caps) = TASK_LINE_RE.captures(line) else {
                    continue;
                };
                let done = caps.get(1).map(|m| m.as_str() != " ").unwrap_or(false);
                let raw_text = caps.get(2).map(|m| m.as_str().trim()).unwrap_or("");
                let mut task_tags: Vec<String> = Vec::new();
                for tm in TAG_RE.captures_iter(raw_text) {
                    if let Some(tg) = tm.get(1) {
                        let lower = tg.as_str().to_lowercase();
                        if !task_tags.contains(&lower) {
                            task_tags.push(lower);
                        }
                    }
                }
                for nt in &entry.meta.tags {
                    if !task_tags.contains(nt) {
                        task_tags.push(nt.clone());
                    }
                }
                let due_date = DUE_DATE_RE
                    .captures(raw_text)
                    .and_then(|c| c.get(1))
                    .map(|m| m.as_str().to_string());
                let recurrence = parse_task_recurrence(raw_text).map(|r| r.label);
                tasks.push(TaskItem {
                    path: entry.meta.path.clone(),
                    name: entry.meta.name.clone(),
                    folder: entry.meta.folder.clone(),
                    line: idx + 1,
                    text: raw_text.to_string(),
                    done,
                    tags: task_tags,
                    due_date,
                    recurrence,
                });
            }
        }
        tasks
    }
}
