use super::notes::write_atomic;
use super::path::safe_resolve;
use std::fs;
use std::path::Path;

fn validate_vault_data_filename(file_name: &str) -> Result<&str, String> {
    let trimmed = file_name.trim();
    if !trimmed.starts_with(".monomd-")
        || !trimmed.ends_with(".json")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        return Err("Invalid vault data filename".to_string());
    }
    Ok(trimmed)
}

pub fn read_vault_data_file(vault_root: &Path, file_name: &str) -> Result<Option<String>, String> {
    let clean = validate_vault_data_filename(file_name)?;
    let full = safe_resolve(vault_root, clean)?;
    if !full.exists() {
        return Ok(None);
    }
    fs::read_to_string(&full)
        .map(Some)
        .map_err(|e| format!("Failed to read vault data file: {}", e))
}

pub fn write_vault_data_file(
    vault_root: &Path,
    file_name: &str,
    content: &str,
) -> Result<(), String> {
    let clean = validate_vault_data_filename(file_name)?;
    let full = safe_resolve(vault_root, clean)?;
    write_atomic(&full, content)
}
