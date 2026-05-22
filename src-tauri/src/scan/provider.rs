//! Scan provider selection.
//!
//! The provider is shared with the AI feedback pipeline: both read
//! `settings.ai.provider` (and the same secrets file under
//! `<app_data>/secrets/ai.json` for the HTTP backends). The scanner
//! has its own feature flag at `settings.ocr.enabled`, but the model
//! / key choice lives in one place so users don't configure it twice.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::{AppHandle, State};

use super::anthropic::AnthropicProvider;
use super::claude_code::ClaudeCodeProvider;
use super::openai::OpenAiProvider;
use super::stub::StubProvider;
use super::{ScanError, ScanProvider};
use crate::ai;
use crate::db::{Db, LOCAL_USER_ID};
use crate::repo;

async fn read_settings_from_pool(
    pool: &sqlx::SqlitePool,
) -> Result<(String, bool), ScanError> {
    let user = repo::users::get_by_id(pool, LOCAL_USER_ID)
        .await
        .map_err(|e| ScanError::Internal(format!("read user: {e}")))?;
    if user.settings_json.trim().is_empty() {
        return Ok(("off".into(), false));
    }
    let v: Value = serde_json::from_str(&user.settings_json).unwrap_or(Value::Null);
    let provider = v
        .pointer("/ai/provider")
        .and_then(|x| x.as_str())
        .or_else(|| v.pointer("/ocr/provider").and_then(|x| x.as_str()))
        .unwrap_or("off")
        .to_string();
    let enabled = v
        .pointer("/ocr/enabled")
        .and_then(|x| x.as_bool())
        .unwrap_or(false);
    Ok((provider, enabled))
}

async fn read_settings(db: &State<'_, Db>) -> Result<(String, bool), ScanError> {
    read_settings_from_pool(db.pool()).await
}

async fn read_claude_binary_path_from_pool(
    pool: &sqlx::SqlitePool,
) -> Result<Option<PathBuf>, ScanError> {
    let user = repo::users::get_by_id(pool, LOCAL_USER_ID)
        .await
        .map_err(|e| ScanError::Internal(format!("read user: {e}")))?;
    if user.settings_json.trim().is_empty() {
        return Ok(None);
    }
    let v: Value = serde_json::from_str(&user.settings_json).unwrap_or(Value::Null);
    Ok(v.pointer("/claudeBinaryPath")
        .and_then(|x| x.as_str())
        .or_else(|| v.pointer("/ocr/claudeBinaryPath").and_then(|x| x.as_str()))
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from))
}

async fn read_claude_binary_path(db: &State<'_, Db>) -> Result<Option<PathBuf>, ScanError> {
    read_claude_binary_path_from_pool(db.pool()).await
}

/// Map AI-side `get_api_key` errors onto our taxonomy. They share the
/// same secrets file, so the failure modes line up exactly.
fn map_ai_err(err: ai::AiError) -> ScanError {
    match err {
        ai::AiError::NotConfigured(m) | ai::AiError::Auth(m) => ScanError::NotConfigured(m),
        ai::AiError::RateLimited(m) => ScanError::RateLimited(m),
        ai::AiError::Network(m) => ScanError::Network(m),
        ai::AiError::Parse(m) => ScanError::Parse(m),
        ai::AiError::Internal(m) => ScanError::Internal(m),
    }
}

/// Path + pool variant of [`current_provider`] — used by the HTTP
/// server which doesn't have a Tauri `AppHandle`.
pub async fn current_provider_at(
    data_dir: &Path,
    pool: &sqlx::SqlitePool,
) -> Result<Box<dyn ScanProvider>, ScanError> {
    let (provider, enabled) = read_settings_from_pool(pool).await?;
    if !enabled {
        return Err(ScanError::NotConfigured(
            "Scanning is off — enable it in Settings → Scanning.".into(),
        ));
    }
    match provider.as_str() {
        "claudeCode" => {
            let binary = read_claude_binary_path_from_pool(pool).await?;
            Ok(Box::new(ClaudeCodeProvider::new(binary)))
        }
        "anthropic" => {
            let key = ai::provider::get_api_key_at(data_dir, "anthropic")
                .await
                .map_err(map_ai_err)?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(AnthropicProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        "openai" => {
            let key = ai::provider::get_api_key_at(data_dir, "openai")
                .await
                .map_err(map_ai_err)?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(OpenAiProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        "stub" => Ok(Box::new(StubProvider)),
        _ => Err(ScanError::NotConfigured(
            "Scanning needs an AI provider — pick one in Settings → AI feedback.".into(),
        )),
    }
}

/// Resolve the active scan provider.
pub async fn current_provider(
    app: &AppHandle,
    db: &State<'_, Db>,
) -> Result<Box<dyn ScanProvider>, ScanError> {
    let (provider, enabled) = read_settings(db).await?;
    if !enabled {
        return Err(ScanError::NotConfigured(
            "Scanning is off — enable it in Settings → Scanning.".into(),
        ));
    }
    match provider.as_str() {
        "claudeCode" => {
            let binary = read_claude_binary_path(db).await?;
            Ok(Box::new(ClaudeCodeProvider::new(binary)))
        }
        "anthropic" => {
            let key = ai::provider::get_api_key(app, "anthropic")
                .await
                .map_err(map_ai_err)?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(AnthropicProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        "openai" => {
            let key = ai::provider::get_api_key(app, "openai")
                .await
                .map_err(map_ai_err)?;
            match key {
                Some(k) if !k.is_empty() => Ok(Box::new(OpenAiProvider::new(k))),
                _ => Ok(Box::new(StubProvider)),
            }
        }
        "stub" => Ok(Box::new(StubProvider)),
        _ => Err(ScanError::NotConfigured(
            "Scanning needs an AI provider — pick one in Settings → AI feedback.".into(),
        )),
    }
}
