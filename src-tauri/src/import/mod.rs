mod naming;
mod notion;
mod obsidian;
#[cfg(test)]
mod tests;

use crate::index::normalize_note_key;
use crate::util::walk_visible_entries;
use crate::vault::{normalize_rel_path, safe_resolve};
use naming::{sanitize_segment, UniquePaths};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const MAX_PREVIEW_ITEMS: usize = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportFormat {
    Obsidian,
    Notion,
    Markdown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportItemKind {
    Note,
    Canvas,
    Table,
    Attachment,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportItem {
    pub source: String,
    pub target: String,
    pub kind: ImportItemKind,
}

#[derive(Debug, Serialize)]
pub struct ImportPreview {
    format: ImportFormat,
    destination: String,
    notes: usize,
    tables: usize,
    canvases: usize,
    attachments: usize,
    total_bytes: u64,
    items: Vec<ImportItem>,
    skipped: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ImportResult {
    pub destination: String,
    pub files_created: usize,
    pub failures: Vec<String>,
}

#[derive(Debug)]
pub struct ImportPlan {
    source_root: PathBuf,
    format: ImportFormat,
    destination: String,
    items: Vec<ImportItem>,
    skipped: Vec<String>,
    total_bytes: u64,
    links: LinkTargets,
}

#[derive(Debug, Default)]
pub(crate) struct LinkTargets {
    target_by_source: HashMap<String, (String, ImportItemKind)>,
    ambiguous_names: HashSet<String>,
}

impl LinkTargets {
    fn note_link(&self, target: &str) -> String {
        let without_ext = target.strip_suffix(".md").unwrap_or(target);
        let name = without_ext.rsplit('/').next().unwrap_or(without_ext);
        if self.ambiguous_names.contains(&normalize_note_key(name)) {
            without_ext.to_string()
        } else {
            name.to_string()
        }
    }
}

struct SourceFile {
    rel_path: String,
    bytes: u64,
}

fn list_source_files(source_root: &Path) -> (Vec<SourceFile>, Vec<String>) {
    let mut files = Vec::new();
    let mut skipped = Vec::new();
    for entry in walk_visible_entries(source_root) {
        let Ok(rel) = entry.path().strip_prefix(source_root) else {
            continue;
        };
        let rel_path = rel.to_string_lossy().replace('\\', "/");
        if entry.file_type().is_symlink() {
            skipped.push(rel_path);
        } else if entry.file_type().is_file() {
            files.push(SourceFile {
                rel_path,
                bytes: entry.metadata().map_or(0, |meta| meta.len()),
            });
        }
    }
    files.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    (files, skipped)
}

fn detect_format(source_root: &Path, files: &[SourceFile]) -> ImportFormat {
    if source_root.join(".obsidian").is_dir() {
        ImportFormat::Obsidian
    } else if files
        .iter()
        .any(|file| file.rel_path.split('/').any(naming::has_notion_id))
    {
        ImportFormat::Notion
    } else {
        ImportFormat::Markdown
    }
}

fn extension_of(rel_path: &str) -> String {
    Path::new(rel_path)
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn kind_of(format: ImportFormat, extension: &str) -> ImportItemKind {
    match extension {
        "md" | "markdown" => ImportItemKind::Note,
        "canvas" => ImportItemKind::Canvas,
        "csv" if format == ImportFormat::Notion => ImportItemKind::Table,
        _ => ImportItemKind::Attachment,
    }
}

fn choose_destination(
    vault_root: &Path,
    source_root: &Path,
    format: ImportFormat,
    requested: Option<&str>,
) -> Result<String, String> {
    let requested = requested.map(normalize_rel_path).unwrap_or_default();
    if requested.split('/').any(|segment| segment.trim() == "..") {
        return Err("Invalid path outside vault".to_string());
    }
    let base = if requested.trim_matches('/').is_empty() {
        let folder_name = source_root
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        let folder_name = if format == ImportFormat::Notion {
            naming::strip_notion_id(&folder_name).to_string()
        } else {
            folder_name
        };
        sanitize_segment(&folder_name)
    } else {
        requested
            .split('/')
            .filter(|segment| !segment.trim().is_empty())
            .map(sanitize_segment)
            .collect::<Vec<_>>()
            .join("/")
    };
    let mut candidate = base.clone();
    let mut suffix = 2;
    while safe_resolve(vault_root, &candidate)?.exists() {
        candidate = format!("{base} {suffix}");
        suffix += 1;
    }
    Ok(candidate)
}

fn ensure_separate_folders(vault_root: &Path, source_root: &Path) -> Result<PathBuf, String> {
    let source = fs::canonicalize(source_root)
        .map_err(|e| format!("Cannot open the folder to import: {e}"))?;
    if !source.is_dir() {
        return Err("Choose a folder to import".to_string());
    }
    let vault = fs::canonicalize(vault_root).map_err(|e| e.to_string())?;
    if source.starts_with(&vault) || vault.starts_with(&source) {
        return Err("The folder to import must be outside the current vault".to_string());
    }
    Ok(source)
}

fn existing_note_names(vault_root: &Path) -> HashSet<String> {
    walk_visible_entries(vault_root)
        .filter(|entry| entry.file_type().is_file())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            name.to_lowercase()
                .ends_with(".md")
                .then(|| normalize_note_key(&name))
        })
        .collect()
}

pub fn plan_import(
    vault_root: &Path,
    source_path: &Path,
    destination: Option<&str>,
) -> Result<ImportPlan, String> {
    let source_root = ensure_separate_folders(vault_root, source_path)?;
    let (files, mut skipped) = list_source_files(&source_root);
    let format = detect_format(&source_root, &files);
    let destination = choose_destination(vault_root, &source_root, format, destination)?;

    let full_tables: HashSet<String> = files
        .iter()
        .filter_map(|file| file.rel_path.strip_suffix("_all.csv").map(str::to_string))
        .collect();
    let mut unique = UniquePaths::default();
    let mut items = Vec::with_capacity(files.len());
    let mut total_bytes = 0;
    for file in files {
        let extension = extension_of(&file.rel_path);
        let kind = kind_of(format, &extension);
        let superseded = kind == ImportItemKind::Table
            && file
                .rel_path
                .strip_suffix(".csv")
                .is_some_and(|stem| full_tables.contains(stem));
        if superseded {
            skipped.push(file.rel_path);
            continue;
        }
        let relative_target = match format {
            ImportFormat::Notion => naming::notion_target(&file.rel_path, kind),
            _ => naming::markdown_target(&file.rel_path, kind),
        };
        let target = unique.claim(&format!("{destination}/{relative_target}"));
        total_bytes += file.bytes;
        items.push(ImportItem {
            source: file.rel_path,
            target,
            kind,
        });
    }

    let links = index_link_targets(&items, existing_note_names(vault_root));
    Ok(ImportPlan {
        source_root,
        format,
        destination,
        items,
        skipped,
        total_bytes,
        links,
    })
}

fn index_link_targets(items: &[ImportItem], mut seen_names: HashSet<String>) -> LinkTargets {
    let mut links = LinkTargets::default();
    for item in items {
        links
            .target_by_source
            .insert(item.source.to_lowercase(), (item.target.clone(), item.kind));
        if matches!(item.kind, ImportItemKind::Note | ImportItemKind::Table) {
            let file_name = item.target.rsplit('/').next().unwrap_or(&item.target);
            let name = normalize_note_key(file_name);
            if !seen_names.insert(name.clone()) {
                links.ambiguous_names.insert(name);
            }
        }
    }
    links
}

impl ImportPlan {
    fn count(&self, kind: ImportItemKind) -> usize {
        self.items.iter().filter(|item| item.kind == kind).count()
    }

    pub fn preview(&self) -> ImportPreview {
        ImportPreview {
            format: self.format,
            destination: self.destination.clone(),
            notes: self.count(ImportItemKind::Note),
            tables: self.count(ImportItemKind::Table),
            canvases: self.count(ImportItemKind::Canvas),
            attachments: self.count(ImportItemKind::Attachment),
            total_bytes: self.total_bytes,
            items: self.items.iter().take(MAX_PREVIEW_ITEMS).cloned().collect(),
            skipped: self.skipped.clone(),
        }
    }

    fn convert(&self, item: &ImportItem) -> Result<Option<String>, String> {
        if item.kind == ImportItemKind::Attachment {
            return Ok(None);
        }
        let bytes = fs::read(self.source_root.join(&item.source)).map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&bytes);
        let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
        Ok(Some(match (self.format, item.kind) {
            (_, ImportItemKind::Canvas) => obsidian::convert_canvas(text, &self.links),
            (ImportFormat::Notion, ImportItemKind::Table) => {
                notion::convert_table(text, &item.target, &self.links, &self.items)
            }
            (ImportFormat::Notion, _) => {
                let is_database_row = self.is_database_row(&item.source);
                notion::convert_page(text, &item.source, is_database_row, &self.links)
            }
            _ => obsidian::convert_note(text, &self.links),
        }))
    }

    fn is_database_row(&self, source: &str) -> bool {
        source.rsplit_once('/').is_some_and(|(folder, _)| {
            let folder = folder.to_lowercase();
            ["_all.csv", ".csv"].iter().any(|suffix| {
                self.links
                    .target_by_source
                    .contains_key(&format!("{folder}{suffix}"))
            })
        })
    }

    fn write_item(&self, vault_root: &Path, item: &ImportItem) -> Result<(), String> {
        let content = self.convert(item)?;
        let target = safe_resolve(vault_root, &item.target)?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|e| e.to_string())?;
        match content {
            Some(text) => file.write_all(text.as_bytes()),
            None => fs::File::open(self.source_root.join(&item.source))
                .and_then(|mut source| std::io::copy(&mut source, &mut file).map(|_| ())),
        }
        .map_err(|e| e.to_string())
    }
}

pub fn execute_import(
    vault_root: &Path,
    plan: &ImportPlan,
    before_write: impl Fn(&str),
) -> Result<ImportResult, String> {
    if plan.items.is_empty() {
        return Err("Nothing to import in this folder".to_string());
    }
    let mut files_created = 0;
    let mut failures = Vec::new();
    for item in &plan.items {
        before_write(&item.target);
        match plan.write_item(vault_root, item) {
            Ok(()) => files_created += 1,
            Err(error) => failures.push(format!("{}: {}", item.source, error)),
        }
    }
    Ok(ImportResult {
        destination: plan.destination.clone(),
        files_created,
        failures,
    })
}
