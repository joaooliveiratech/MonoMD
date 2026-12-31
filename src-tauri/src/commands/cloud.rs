use super::run_blocking;
use crate::platform::cloud::{
    create_cloud_vault, detect_cloud_providers, get_active_cloud_status, migrate_vault_to_cloud,
    ActiveCloudStatus, CloudProviderInfo,
};

#[tauri::command]
pub async fn list_cloud_providers(
    active_vault_path: Option<String>,
) -> Result<Vec<CloudProviderInfo>, String> {
    run_blocking("Cloud detection", move || {
        Ok(detect_cloud_providers(active_vault_path.as_deref()))
    })
    .await
}

#[tauri::command]
pub async fn get_cloud_status(vault_path: String) -> Result<ActiveCloudStatus, String> {
    run_blocking("Cloud status", move || {
        Ok(get_active_cloud_status(&vault_path))
    })
    .await
}

#[tauri::command]
pub async fn create_cloud_vault_cmd(
    provider_root: String,
    vault_name: String,
    lang: Option<String>,
) -> Result<String, String> {
    run_blocking("Cloud vault creation", move || {
        create_cloud_vault(&provider_root, &vault_name, lang.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn migrate_vault_to_cloud_cmd(
    source_vault: String,
    provider_root: String,
    vault_name: String,
) -> Result<String, String> {
    run_blocking("Cloud migration", move || {
        migrate_vault_to_cloud(&source_vault, &provider_root, &vault_name)
    })
    .await
}
