use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WritingDayActivity {
    pub date: String,
    pub notes_count: usize,
    pub words: usize,
}
