//! Scan provider selection.
//!
//! The provider is shared with the AI feedback pipeline: both read
//! `settings.ai.provider` (and the same secrets file under
//! `<app_data>/secrets/ai.json` for the HTTP backends). The scanner
//! has its own feature flag at `settings.ocr.enabled`, but the model
//! / key choice lives in one place so users don't configure it twice.

use std::path::PathBuf;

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

/// Look up the shared AI provider + the scanner's enabled flag from
/// `users.settings_json`.
async fn read_settings(db: &State<'_, Db>) -> Result<(String, bool), ScanError> {
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID)
        .await
        .map_err(|e| ScanError::Internal(format!("read user: {e}")))?;
    if user.settings_json.trim().is_empty() {
        return Ok(("off".into(), false));
    }
    let v: Value = serde_json::from_str(&user.settings_json).unwrap_or(Value::Null);
    // Primary source: `ai.provider` (shared with AI feedback).
    // Fallback: the legacy `ocr.provider` value, just in case a
    // `settings_get` hasn't run yet to migrate.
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

async fn read_claude_binary_path(db: &State<'_, Db>) -> Result<Option<PathBuf>, ScanError> {
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID)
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

/// Resolve the active scan provider.
///
/// Reads the shared `ai.provider` setting plus (for HTTP providers)
/// the matching API key from the shared secrets file. Falls back to
/// `StubProvider` when an HTTP provider is selected without a stored
/// key — keeps the UI walkable in dev / first-run.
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
        // `"off"` or any legacy / unrecognised value lands here. The
        // settings_get migration removes legacy strings on next read;
        // this branch is the safety net.
        _ => Err(ScanError::NotConfigured(
            "Scanning needs an AI provider — pick one in Settings → AI feedback.".into(),
        )),
    }
}
