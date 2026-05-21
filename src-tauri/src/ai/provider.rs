//! AI provider selection + API-key storage.
//!
//! Mirrors `scan::provider` exactly: API keys live in
//! `<app_data_dir>/secrets/ai.json` with file mode `0600` on Unix. The
//! `set_api_key` command writes the key but there is no getter exposed to
//! the frontend on purpose — keys are read only from inside the AI
//! pipeline.
//!
//! NOTE on Stronghold: `tauri-plugin-stronghold` is registered (see
//! `lib.rs`) but its Rust-side API requires a vault password we don't
//! yet have a secure prompt for. Both `scan::provider` and `ai::provider`
//! use the chmod-0600 file approach in the MVP; Task 16 (security
//! review) should evaluate consolidating both onto Stronghold once a
//! vault-unlock UX is designed.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use super::claude::ClaudeProvider;
use super::error::AiError;
use super::stub::StubProvider;
use super::InsightProvider;
use crate::db::{Db, LOCAL_USER_ID};
use crate::repo;

const SECRETS_FILENAME: &str = "ai.json";

fn secrets_path(app: &AppHandle) -> Result<PathBuf, AiError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AiError::Internal(format!("app data dir: {e}")))?
        .join("secrets");
    Ok(dir.join(SECRETS_FILENAME))
}

async fn ensure_dir(path: &Path) -> Result<(), AiError> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| AiError::Internal(format!("create secrets dir: {e}")))?;
    }
    Ok(())
}

async fn load_keys(app: &AppHandle) -> Result<BTreeMap<String, String>, AiError> {
    let path = secrets_path(app)?;
    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let v: Value = serde_json::from_slice(&bytes)
                .map_err(|e| AiError::Internal(format!("secrets file is not JSON: {e}")))?;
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
        Err(e) => Err(AiError::Internal(format!("read secrets: {e}"))),
    }
}

async fn write_keys(app: &AppHandle, keys: &BTreeMap<String, String>) -> Result<(), AiError> {
    let path = secrets_path(app)?;
    ensure_dir(&path).await?;
    let payload = serde_json::to_vec_pretty(keys)
        .map_err(|e| AiError::Internal(format!("serialise secrets: {e}")))?;
    tokio::fs::write(&path, &payload)
        .await
        .map_err(|e| AiError::Internal(format!("write secrets: {e}")))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = std::fs::Permissions::from_mode(0o600);
        if let Err(e) = std::fs::set_permissions(&path, perms) {
            return Err(AiError::Internal(format!("chmod secrets: {e}")));
        }
    }
    Ok(())
}

pub async fn set_api_key(
    app: &AppHandle,
    provider: &str,
    api_key: &str,
) -> Result<(), AiError> {
    if provider.is_empty() {
        return Err(AiError::NotConfigured("provider is empty".into()));
    }
    if api_key.is_empty() {
        return Err(AiError::NotConfigured("api key is empty".into()));
    }
    let mut keys = load_keys(app).await?;
    keys.insert(provider.to_string(), api_key.to_string());
    write_keys(app, &keys).await
}

pub async fn get_api_key(app: &AppHandle, provider: &str) -> Result<Option<String>, AiError> {
    Ok(load_keys(app).await?.get(provider).cloned())
}

/// Look up the AI provider setting from `users.settings_json`. Returns
/// `"off"` when the user hasn't set it.
async fn read_settings(db: &State<'_, Db>) -> Result<(String, bool), AiError> {
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID)
        .await
        .map_err(|e| AiError::Internal(format!("read user: {e}")))?;
    if user.settings_json.trim().is_empty() {
        return Ok(("off".into(), false));
    }
    let v: Value = serde_json::from_str(&user.settings_json).unwrap_or(Value::Null);
    let provider = v
        .pointer("/ai/provider")
        .and_then(|x| x.as_str())
        .unwrap_or("off")
        .to_string();
    let enabled = v
        .pointer("/ai/enabled")
        .and_then(|x| x.as_bool())
        .unwrap_or(false);
    Ok((provider, enabled))
}

/// Resolve the active AI provider based on settings + stored API key.
///
/// Returns `NotConfigured` when AI is disabled or the provider is `off`.
/// Falls back to [`StubProvider`] when the configured provider lacks an
/// API key, so dev work and tests still run end-to-end (consistent with
/// the OCR pipeline).
pub async fn current_provider(
    app: &AppHandle,
    db: &State<'_, Db>,
) -> Result<Box<dyn InsightProvider>, AiError> {
    let (provider, enabled) = read_settings(db).await?;
    if !enabled {
        return Err(AiError::NotConfigured(
            "AI is off — enable it in Settings".into(),
        ));
    }
    match provider.as_str() {
        "off" => Err(AiError::NotConfigured(
            "AI provider is off — pick one in Settings".into(),
        )),
        "anthropic" => {
            let key = get_api_key(app, "anthropic").await?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(ClaudeProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        // OpenAI is listed in the settings union for future work; route
        // to the stub so the UI still exercises end-to-end.
        // TODO: wire OpenAI provider once a parser is in place.
        "openai" => Ok(Box::new(StubProvider)),
        other => Err(AiError::NotConfigured(format!(
            "unknown AI provider '{other}'"
        ))),
    }
}
