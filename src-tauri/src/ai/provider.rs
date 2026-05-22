//! AI provider selection.
//!
//! Reads `settings.ai.enabled` + `settings.ai.provider` + the optional
//! `settings.claudeBinaryPath` (shared with scanning) from
//! `users.settings_json` and returns a boxed [`InsightProvider`].
//!
//! There are no API keys to manage: the user's local Claude Code
//! install is the credential. The `"claudeCode"` branch instantiates
//! [`ClaudeCodeInsightProvider`]; `"stub"` (undocumented) returns the
//! deterministic stub for tests; everything else is `NotConfigured`.

use std::path::PathBuf;

use serde_json::Value;
use tauri::State;

use super::claude_code::ClaudeCodeInsightProvider;
use super::error::AiError;
use super::stub::StubProvider;
use super::InsightProvider;
use crate::db::{Db, LOCAL_USER_ID};
use crate::repo;

/// Look up the AI provider + enabled flag from `users.settings_json`.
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

async fn read_claude_binary_path(db: &State<'_, Db>) -> Result<Option<PathBuf>, AiError> {
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID)
        .await
        .map_err(|e| AiError::Internal(format!("read user: {e}")))?;
    if user.settings_json.trim().is_empty() {
        return Ok(None);
    }
    let v: Value = serde_json::from_str(&user.settings_json).unwrap_or(Value::Null);
    // Top-level `claudeBinaryPath` is the current location; the legacy
    // `/ocr/claudeBinaryPath` is migrated to it on read (see
    // `commands::settings::migrate_claude_binary_path`). We still check
    // the legacy slot as a final fallback so a settings_set call that
    // hasn't run yet doesn't break AI on the first launch after upgrade.
    let path = v
        .pointer("/claudeBinaryPath")
        .and_then(|x| x.as_str())
        .or_else(|| v.pointer("/ocr/claudeBinaryPath").and_then(|x| x.as_str()))
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    Ok(path)
}

/// Resolve the active AI provider.
///
/// Returns `NotConfigured` when AI is disabled or the provider is
/// unknown / `"off"`. Legacy values (`"anthropic"`, `"openai"`) land in
/// the same `NotConfigured` branch; the settings_get migrate path
/// rewrites them to `"off"` on the next read.
pub async fn current_provider(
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
        "stub" => Ok(Box::new(StubProvider)),
        _ => Err(AiError::NotConfigured(
            "AI provider is off — pick Claude Code in Settings.".into(),
        )),
    }
}
