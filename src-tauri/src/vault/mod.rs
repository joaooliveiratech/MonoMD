mod activity;
mod attachments;
mod data;
mod notes;
mod path;
mod starter;
#[cfg(test)]
mod tests;
mod tree;

pub use activity::WritingDayActivity;
pub use attachments::{copy_attachment_from_path, save_attachment_bytes, SavedAttachment};
pub use data::{read_vault_data_file, write_vault_data_file};
pub use notes::{
    append_quick_capture, create_folder, create_note, delete_entry, find_conflicting_content,
    get_note_mtime_ms, read_note, rename_entry, write_atomic, write_note,
};
pub use path::{normalize_rel_path, safe_resolve};
pub use starter::{default_vault_path, ensure_starter_vault};
pub use tree::{list_file_tree, FileNode};
