use super::cache::VaultCache;
use super::entry::extract_referenced_assets;
use super::model::OrphanAttachment;
use crate::util::walk_visible_entries;
use std::collections::HashSet;
use std::fs;
use std::path::Path;

impl VaultCache {
    pub fn find_orphan_attachments(&self) -> Vec<OrphanAttachment> {
        let mut unique_assets: Vec<String> = self.asset_paths().map(String::from).collect();
        if unique_assets.is_empty() {
            return Vec::new();
        }
        unique_assets.sort_by_cached_key(|p| p.to_lowercase());

        let mut canvas_refs: HashSet<String> = HashSet::new();
        for entry in walk_visible_entries(&self.vault_root) {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("canvas") {
                if let Ok(raw) = fs::read_to_string(path) {
                    let lower = raw.to_lowercase();
                    canvas_refs.extend(extract_referenced_assets(&lower));
                }
            }
        }

        let mut all_refs: HashSet<&str> = HashSet::new();
        for entry in self.notes_by_path.values() {
            for r in &entry.referenced_assets {
                all_refs.insert(r.as_str());
            }
        }
        for r in &canvas_refs {
            all_refs.insert(r.as_str());
        }

        unique_assets
            .into_iter()
            .filter_map(|rel_path| {
                let file_name = Path::new(&rel_path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&rel_path)
                    .to_string();
                let rel_lower = rel_path.to_lowercase();
                let name_lower = file_name.to_lowercase();
                let encoded_name = name_lower.replace(' ', "%20");
                if all_refs.contains(name_lower.as_str())
                    || all_refs.contains(rel_lower.as_str())
                    || all_refs.contains(encoded_name.as_str())
                {
                    return None;
                }
                let size_bytes = self
                    .vault_root
                    .join(&rel_path)
                    .metadata()
                    .map(|m| m.len())
                    .unwrap_or(0);
                Some(OrphanAttachment {
                    rel_path,
                    file_name,
                    size_bytes,
                })
            })
            .collect()
    }
}
