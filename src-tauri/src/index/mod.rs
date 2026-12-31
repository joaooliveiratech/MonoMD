mod attachments;
mod bulk;
mod cache;
mod entry;
mod links;
mod mentions;
mod model;
mod parser;
mod query;
mod recurrence;
mod related;
mod replace;
mod search;
mod tags;
mod tasks;
#[cfg(test)]
mod tests;

pub use bulk::BulkPlan;
pub use cache::{is_note_path, NoteUpdate, VaultCache};
pub use mentions::link_unlinked_mention_in_file;
pub use model::{
    OrphanAttachment, ReplaceResult, SearchMatch, SearchOptions, TaskItem, UnlinkedMention,
    VaultIndex, VaultNoteContentItem,
};
pub use parser::{
    frontmatter_end, normalize_note_key, note_name_from_rel_path, rewrite_prose, WIKILINK_RE,
};
pub use related::RelatedNote;
pub use tasks::toggle_task_in_file;
