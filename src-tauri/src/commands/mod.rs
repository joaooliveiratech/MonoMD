pub mod attachments;
pub mod cloud;
pub mod git;
pub mod import;
pub mod notes;
pub mod quick_capture;
pub mod search;
pub mod semantic;
pub mod system;
pub mod tasks;
pub mod vault;

pub(crate) async fn run_blocking<T, F>(task: &'static str, work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("{task} failed: {e}"))?
}
