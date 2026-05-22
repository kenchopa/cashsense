//! AI provider selection + API-key storage.
//!
//! Three concrete providers, picked by `settings.ai.provider`:
//!   - `"claudeCode"` — local Claude Code CLI; no API key.
//!   - `"anthropic"` — Anthropic Messages API; needs an API key.
//!   - `"openai"` — OpenAI Chat Completions API; needs an API key.
//!   - `"stub"` — deterministic fake, for tests / dev work.
//!   - `"off"` (or unrecognised) — disabled.
//!
//! API keys for the HTTP-based providers live in
//! `<app_data_dir>/secrets/ai.json` with file mode `0600` on Unix. The
//! `set_api_key` helper writes the key but there is no getter exposed
//! to the frontend on purpose — keys are read only from inside this
//! module. Switching back to / out of `claudeCode` does not delete
//! previously-stored API keys; they sit dormant until the user picks
//! that provider again.
//!
//! Falls back to [`StubProvider`] when an HTTP provider is selected
//! without a stored API key, so dev work and tests still run
//! end-to-end (consistent with the scanner pipeline).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use super::anthropic::AnthropicProvider;
use super::claude_code::ClaudeCodeInsightProvider;
use super::error::AiError;
use super::openai::OpenAiProvider;
use super::stub::StubProvider;
use super::InsightProvider;
use crate::db::{Db, LOCAL_USER_ID};
use crate::repo;

const SECRETS_FILENAME: &str = "ai.json";

fn secrets_path_in(data_dir: &Path) -> PathBuf {
    data_dir.join("secrets").join(SECRETS_FILENAME)
}

fn secrets_path(app: &AppHandle) -> Result<PathBuf, AiError> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AiError::Internal(format!("app data dir: {e}")))?;
    Ok(secrets_path_in(&dir))
}

async fn ensure_dir(path: &Path) -> Result<(), AiError> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| AiError::Internal(format!("create secrets dir: {e}")))?;
    }
    Ok(())
}

async fn load_keys_at(path: &Path) -> Result<BTreeMap<String, String>, AiError> {
    match tokio::fs::read(path).await {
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

async fn write_keys_at(
    path: &Path,
    keys: &BTreeMap<String, String>,
) -> Result<(), AiError> {
    ensure_dir(path).await?;
    let payload = serde_json::to_vec_pretty(keys)
        .map_err(|e| AiError::Internal(format!("serialise secrets: {e}")))?;
    tokio::fs::write(path, &payload)
        .await
        .map_err(|e| AiError::Internal(format!("write secrets: {e}")))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = std::fs::Permissions::from_mode(0o600);
        if let Err(e) = std::fs::set_permissions(path, perms) {
            return Err(AiError::Internal(format!("chmod secrets: {e}")));
        }
    }
    Ok(())
}

/// Path-based variant of [`set_api_key`]. The HTTP / Docker server
/// calls this directly since it builds a data_dir from configuration
/// rather than a Tauri `AppHandle`.
pub async fn set_api_key_at(
    data_dir: &Path,
    provider: &str,
    api_key: &str,
) -> Result<(), AiError> {
    if provider.is_empty() {
        return Err(AiError::NotConfigured("provider is empty".into()));
    }
    if api_key.is_empty() {
        return Err(AiError::NotConfigured("api key is empty".into()));
    }
    let path = secrets_path_in(data_dir);
    let mut keys = load_keys_at(&path).await?;
    keys.insert(provider.to_string(), api_key.to_string());
    write_keys_at(&path, &keys).await
}

/// Path-based variant of [`get_api_key`].
pub async fn get_api_key_at(
    data_dir: &Path,
    provider: &str,
) -> Result<Option<String>, AiError> {
    let path = secrets_path_in(data_dir);
    Ok(load_keys_at(&path).await?.get(provider).cloned())
}

pub async fn set_api_key(
    app: &AppHandle,
    provider: &str,
    api_key: &str,
) -> Result<(), AiError> {
    let path = secrets_path(app)?;
    let data_dir = path
        .parent()
        .and_then(|p| p.parent())
        .ok_or_else(|| AiError::Internal("invalid secrets path".into()))?;
    set_api_key_at(data_dir, provider, api_key).await
}

pub async fn get_api_key(app: &AppHandle, provider: &str) -> Result<Option<String>, AiError> {
    let path = secrets_path(app)?;
    let data_dir = path
        .parent()
        .and_then(|p| p.parent())
        .ok_or_else(|| AiError::Internal("invalid secrets path".into()))?;
    get_api_key_at(data_dir, provider).await
}

/// Look up the AI provider + enabled flag from `users.settings_json`.
async fn read_settings_from_pool(pool: &sqlx::SqlitePool) -> Result<(String, bool), AiError> {
    let user = repo::users::get_by_id(pool, LOCAL_USER_ID)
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

async fn read_settings(db: &State<'_, Db>) -> Result<(String, bool), AiError> {
    read_settings_from_pool(db.pool()).await
}

async fn read_claude_binary_path_from_pool(
    pool: &sqlx::SqlitePool,
) -> Result<Option<PathBuf>, AiError> {
    let user = repo::users::get_by_id(pool, LOCAL_USER_ID)
        .await
        .map_err(|e| AiError::Internal(format!("read user: {e}")))?;
    if user.settings_json.trim().is_empty() {
        return Ok(None);
    }
    let v: Value = serde_json::from_str(&user.settings_json).unwrap_or(Value::Null);
    let path = v
        .pointer("/claudeBinaryPath")
        .and_then(|x| x.as_str())
        .or_else(|| v.pointer("/ocr/claudeBinaryPath").and_then(|x| x.as_str()))
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    Ok(path)
}

async fn read_claude_binary_path(db: &State<'_, Db>) -> Result<Option<PathBuf>, AiError> {
    read_claude_binary_path_from_pool(db.pool()).await
}

/// Resolve the active AI provider.
///
/// Returns `NotConfigured` when AI is disabled (`ai.enabled = false`).
/// When enabled, picks the provider implementation:
///   - `claudeCode` → [`ClaudeCodeInsightProvider`] (no key).
///   - `anthropic` / `openai` → the matching HTTP provider with the
///     stored key, OR [`StubProvider`] when the key is missing so the
///     UI flow still works end-to-end.
///   - `stub` → [`StubProvider`].
///   - any other value → `NotConfigured`.
/// Path + pool variant of [`current_provider`], usable from the HTTP
/// server binary (which doesn't have a Tauri `AppHandle`).
pub async fn current_provider_at(
    data_dir: &Path,
    pool: &sqlx::SqlitePool,
) -> Result<Box<dyn InsightProvider>, AiError> {
    let (provider, enabled) = read_settings_from_pool(pool).await?;
    if !enabled {
        return Err(AiError::NotConfigured(
            "AI is off — enable it in Settings.".into(),
        ));
    }
    match provider.as_str() {
        "claudeCode" => {
            let binary = read_claude_binary_path_from_pool(pool).await?;
            Ok(Box::new(ClaudeCodeInsightProvider::new(binary)))
        }
        "anthropic" => {
            let key = get_api_key_at(data_dir, "anthropic").await?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(AnthropicProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        "openai" => {
            let key = get_api_key_at(data_dir, "openai").await?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(OpenAiProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        "stub" => Ok(Box::new(StubProvider)),
        other => Err(AiError::NotConfigured(format!(
            "unknown AI provider '{other}'"
        ))),
    }
}

pub async fn current_provider(
    app: &AppHandle,
    db: &State<'_, Db>,
) -> Result<Box<dyn InsightProvider>, AiError> {
    let (provider, enabled) = read_settings(db).await?;
    if !enabled {
        return Err(AiError::NotConfigured(
            "AI is off — enable it in Settings.".into(),
        ));
    }
    match provider.as_str() {
        "claudeCode" => {
            let binary = read_claude_binary_path(db).await?;
            Ok(Box::new(ClaudeCodeInsightProvider::new(binary)))
        }
        "anthropic" => {
            let key = get_api_key(app, "anthropic").await?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(AnthropicProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        "openai" => {
            let key = get_api_key(app, "openai").await?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(OpenAiProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        "stub" => Ok(Box::new(StubProvider)),
        other => Err(AiError::NotConfigured(format!(
            "unknown AI provider '{other}'"
        ))),
    }
}
