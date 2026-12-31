use super::model::NoteVersionEntry;
use super::runner::{run_git, run_git_raw};
use crate::vault::{normalize_rel_path, safe_resolve};
use std::path::Path;

fn is_valid_commit_hash(hash: &str) -> bool {
    let len = hash.len();
    (4..=64).contains(&len) && hash.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn git_note_history(
    vault_root: &Path,
    rel_path: &str,
    limit: usize,
) -> Result<Vec<NoteVersionEntry>, String> {
    let _ = safe_resolve(vault_root, rel_path)?;
    let clean_rel = normalize_rel_path(rel_path);
    let lim = limit.clamp(1, 100).to_string();
    let out = run_git(
        vault_root,
        &[
            "log",
            "-n",
            &lim,
            "--follow",
            "--pretty=format:%H\t%h\t%s\t%cr\t%an",
            "--",
            &clean_rel,
        ],
    )?;
    let entries = out
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(5, '\t');
            let full_hash = parts.next()?.trim().to_string();
            let short_hash = parts.next()?.trim().to_string();
            let message = parts.next()?.trim().to_string();
            let date = parts.next().unwrap_or("").trim().to_string();
            let author = parts.next().unwrap_or("").trim().to_string();
            if full_hash.is_empty() {
                None
            } else {
                Some(NoteVersionEntry {
                    full_hash,
                    short_hash,
                    message,
                    date,
                    author,
                })
            }
        })
        .collect();
    Ok(entries)
}

fn path_at_commit(vault_root: &Path, rel_path: &str, commit_hash: &str) -> Option<String> {
    let out = run_git(
        vault_root,
        &[
            "-c",
            "core.quotepath=false",
            "log",
            "--follow",
            "--relative",
            "--name-only",
            "--pretty=format:commit %H",
            "--",
            rel_path,
        ],
    )
    .ok()?;
    out.lines()
        .skip_while(|line| {
            !line
                .strip_prefix("commit ")
                .is_some_and(|hash| hash.starts_with(commit_hash))
        })
        .skip(1)
        .take_while(|line| !line.starts_with("commit "))
        .find(|line| !line.trim().is_empty())
        .map(|line| line.trim().to_string())
}

pub fn git_note_diff(
    vault_root: &Path,
    rel_path: &str,
    commit_hash: &str,
) -> Result<String, String> {
    let _ = safe_resolve(vault_root, rel_path)?;
    let clean_rel = normalize_rel_path(rel_path);
    let clean_hash = commit_hash.trim();
    if !is_valid_commit_hash(clean_hash) {
        return Err("Invalid commit hash".to_string());
    }
    let historical = path_at_commit(vault_root, &clean_rel, clean_hash).unwrap_or(clean_rel);
    run_git_raw(
        vault_root,
        &[
            "show",
            "--no-color",
            "--format=",
            clean_hash,
            "--",
            &historical,
        ],
    )
}

pub fn git_note_content_at(
    vault_root: &Path,
    rel_path: &str,
    commit_hash: &str,
) -> Result<String, String> {
    let _ = safe_resolve(vault_root, rel_path)?;
    let clean_hash = commit_hash.trim();
    if !is_valid_commit_hash(clean_hash) {
        return Err("Invalid commit hash".to_string());
    }
    let normalized = normalize_rel_path(rel_path);
    let historical = path_at_commit(vault_root, &normalized, clean_hash).unwrap_or(normalized);
    let spec = format!("{}:./{}", clean_hash, historical);
    run_git_raw(vault_root, &["show", &spec])
}
