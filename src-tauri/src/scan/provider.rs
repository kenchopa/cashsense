//! Provider selection.
//!
//! Reads `settings.ocr.provider` + the optional
//! `settings.ocr.claudeBinaryPath` override from `users.settings_json`
//! and returns a boxed [`ScanProvider`].
//!
//! The single real provider is `"claudeCode"` — it shells out to the
//! user's locally-installed `claude` CLI. There are no API keys to
//! manage: the user's Claude Code install is the credential.

use std::path::PathBuf;

use serde_json::Value;
use tauri::State;

use super::claude_code::ClaudeCodeProvider;
use super::stub::StubProvider;
use super::{ScanError, ScanProvider};
use crate::db::{Db, LOCAL_USER_ID};
use crate::repo;

/// Look up the OCR provider setting from `users.settings_json`. Returns
/// `"off"` when the user hasn't set it.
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

async fn read_claude_binary_path(db: &State<'_, Db>) -> Result<Option<PathBuf>, ScanError> {
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID)
        .await
        .map_err(|e| ScanError::Internal(format!("read user: {e}")))?;
    if user.settings_json.trim().is_empty() {
        return Ok(None);
    }
    let v: Value = serde_json::from_str(&user.settings_json).unwrap_or(Value::Null);
    // The path is now top-level; the legacy nested slot is the
    // fallback for users whose settings haven't been migrated by a
    // `settings_get` call yet.
    Ok(v.pointer("/claudeBinaryPath")
        .and_then(|x| x.as_str())
        .or_else(|| v.pointer("/ocr/claudeBinaryPath").and_then(|x| x.as_str()))
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from))
}

/// Resolve the active provider based on settings.
///
/// `"claudeCode"` wires up [`ClaudeCodeProvider`]. `"off"` returns a
/// `NotConfigured` error the frontend uses to route to Settings.
/// Any other value is treated as a misconfiguration.
pub async fn current_provider(
    db: &State<'_, Db>,
) -> Result<Box<dyn ScanProvider>, ScanError> {
    let provider = read_provider_setting(db).await?;
    match provider.as_str() {
        "claudeCode" => {
            let binary = read_claude_binary_path(db).await?;
            Ok(Box::new(ClaudeCodeProvider::new(binary)))
        }
        // `"stub"` is undocumented but useful for E2E tests where we
        // want to exercise the review flow without invoking Claude.
        "stub" => Ok(Box::new(StubProvider)),
        // `"off"` and any legacy/unknown value (e.g. mindee, google,
        // textract from a pre-Claude-Code install) land here. The
        // `settings_get` command migrates those on read; this branch
        // is the safety net for callers that bypass that path.
        _ => Err(ScanError::NotConfigured(
            "Scanning is off — turn it on in Settings → Scanning.".into(),
        )),
    }
}
