use super::cache::NoteUpdate;
use crate::vault::{safe_resolve, write_atomic};
use std::fs;
use std::path::Path;

#[derive(Debug)]
struct PlannedWrite {
    rel_path: String,
    expected: String,
    next: String,
}

#[derive(Debug, Default)]
pub struct BulkPlan {
    writes: Vec<PlannedWrite>,
    pub replacements: usize,
}

impl BulkPlan {
    pub(super) fn push(&mut self, rel_path: &str, expected: &str, next: String, hits: usize) {
        self.replacements += hits;
        if next == expected {
            return;
        }
        self.writes.push(PlannedWrite {
            rel_path: rel_path.to_string(),
            expected: expected.to_string(),
            next,
        });
    }

    pub fn execute(
        self,
        root: &Path,
        before_write: impl Fn(&str),
    ) -> (Vec<NoteUpdate>, Option<String>) {
        let mut applied = Vec::with_capacity(self.writes.len());
        for write in self.writes {
            let result = safe_resolve(root, &write.rel_path).and_then(|full| {
                let on_disk = fs::read_to_string(&full).map_err(|e| e.to_string())?;
                if on_disk != write.expected {
                    return Err("file changed on disk, try again".to_string());
                }
                before_write(&write.rel_path);
                write_atomic(&full, &write.next)
            });
            if let Err(e) = result {
                let message = format!("Failed to update {}: {}", write.rel_path, e);
                return (applied, Some(message));
            }
            applied.push(NoteUpdate::changed(write.rel_path, write.next));
        }
        (applied, None)
    }
}
