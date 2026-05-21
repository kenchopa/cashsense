//! Provider selection + API-key storage.
//!
//! Storage location: `<app_data_dir>/secrets/ocr.json` — a small JSON
//! map of `{ provider: api_key }`. The file is created mode 0600 on
//! Unix so other local processes can't read it.
//!
//! NOTE on Stronghold: `tauri-plugin-stronghold` is registered (see
//! `lib.rs`) but its Rust-side API requires a vault password that we
//! don't yet have a secure-prompt flow for. Task 13 will harmonise
//! API-key storage across AI + OCR onto a single Stronghold-backed
//! secret store; until then the local file gates access on filesystem
//! permissions, which is materially stronger than putting the key in
//! the SQLite settings blob (because settings_get echoes it back to
//! the renderer process, while this file is read-only from Rust).
//!
//! The frontend NEVER sees an API key after it's set — the
//! `ocr_set_api_key` command takes it in, this module reads it back
//! purely from inside the OCR call.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use super::mindee::MindeeProvider;
use super::stub::StubProvider;
use super::{ScanError, ScanProvider};
use crate::db::{Db, LOCAL_USER_ID};
use crate::repo;

const SECRETS_FILENAME: &str = "ocr.json";

fn secrets_path(app: &AppHandle) -> Result<PathBuf, ScanError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| ScanError::Internal(format!("app data dir: {e}")))?
        .join("secrets");
    Ok(dir.join(SECRETS_FILENAME))
}

async fn ensure_dir(path: &Path) -> Result<(), ScanError> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| ScanError::Internal(format!("create secrets dir: {e}")))?;
    }
    Ok(())
}

async fn load_keys(app: &AppHandle) -> Result<BTreeMap<String, String>, ScanError> {
    let path = secrets_path(app)?;
    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let v: Value = serde_json::from_slice(&bytes)
                .map_err(|e| ScanError::Internal(format!("secrets file is not JSON: {e}")))?;
            let mut out = BTreeMap::new();
            if let Some(map) = v.as_object() {
                for (k, val) in map {
                    if let Some(s) = val.as_str() {
                        out.insert(k.clone(), s.to_string());
                    }
                }
            }
            Ok(out)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(ScanError::Internal(format!("read secrets: {e}"))),
    }
}

async fn write_keys(app: &AppHandle, keys: &BTreeMap<String, String>) -> Result<(), ScanError> {
    let path = secrets_path(app)?;
    ensure_dir(&path).await?;
    let payload = serde_json::to_vec_pretty(keys)
        .map_err(|e| ScanError::Internal(format!("serialise secrets: {e}")))?;
    tokio::fs::write(&path, &payload)
        .await
        .map_err(|e| ScanError::Internal(format!("write secrets: {e}")))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = std::fs::Permissions::from_mode(0o600);
        if let Err(e) = std::fs::set_permissions(&path, perms) {
            return Err(ScanError::Internal(format!("chmod secrets: {e}")));
        }
    }
    Ok(())
}

pub async fn set_api_key(
    app: &AppHandle,
    provider: &str,
    api_key: &str,
) -> Result<(), ScanError> {
    if provider.is_empty() {
        return Err(ScanError::NotConfigured("provider is empty".into()));
    }
    if api_key.is_empty() {
        return Err(ScanError::NotConfigured("api key is empty".into()));
    }
    let mut keys = load_keys(app).await?;
    keys.insert(provider.to_string(), api_key.to_string());
    write_keys(app, &keys).await
}

pub async fn get_api_key(app: &AppHandle, provider: &str) -> Result<Option<String>, ScanError> {
    Ok(load_keys(app).await?.get(provider).cloned())
}

/// Look up the OCR provider setting (`ai.provider`/`ocr.provider`) from
/// `users.settings_json`. Returns `"off"` when the user hasn't set it.
async fn read_provider_setting(db: &State<'_, Db>) -> Result<String, ScanError> {
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID)
        .await
        .map_err(|e| ScanError::Internal(format!("read user: {e}")))?;
    if user.settings_json.trim().is_empty() {
        return Ok("off".into());
    }
    let v: Value = serde_json::from_str(&user.settings_json).unwrap_or(Value::Null);
    Ok(v.pointer("/ocr/provider")
        .and_then(|x| x.as_str())
        .unwrap_or("off")
        .to_string())
}

/// Resolve the active provider based on settings + stored API key.
///
/// Falls back to [`StubProvider`] when the configured provider lacks an
/// API key, so dev work and tests still run end-to-end. Returns
/// `NotConfigured` when the user explicitly chose `"off"` AND no key
/// exists — that's a positive "don't OCR" signal the frontend should
/// respect.
pub async fn current_provider(
    app: &AppHandle,
    db: &State<'_, Db>,
) -> Result<Box<dyn ScanProvider>, ScanError> {
    let provider = read_provider_setting(db).await?;
    match provider.as_str() {
        "off" => Err(ScanError::NotConfigured(
            "OCR provider is off — pick one in Settings".into(),
        )),
        "mindee" => {
            let key = get_api_key(app, "mindee").await?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(MindeeProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        // google / textract are listed in the settings union but not
        // implemented yet. Fall through to the stub so the UI can still
        // be exercised, with a TODO so it's obvious in code search.
        // TODO(task-13?): wire google / textract providers.
        "google" | "textract" => Ok(Box::new(StubProvider)),
        other => Err(ScanError::NotConfigured(format!(
            "unknown OCR provider '{other}'"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_stringly_typed() {
        // Smoke: serialisation shape is stable.
        let mut m = BTreeMap::new();
        m.insert("mindee".to_string(), "abc".to_string());
        let json = serde_json::to_string(&m).unwrap();
        assert_eq!(json, "{\"mindee\":\"abc\"}");
    }
}
