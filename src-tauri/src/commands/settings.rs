//! Settings commands.
//!
//! Settings live in the `users.settings_json` text column as a single
//! JSON document. `settings_get` returns the default-merged shape on every
//! call so the frontend never has to deal with missing keys. `settings_set`
//! does a deep merge — partial updates do NOT clobber unrelated fields.
//!
//! API keys (Anthropic / OpenAI / OCR vendors) deliberately live OUTSIDE
//! this blob; Task 13 wires them through Stronghold instead.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::State;

use crate::db::{Db, LOCAL_USER_ID};
use crate::repo;
use crate::rpc_error::{RpcError, RpcResult};

/// Default settings shape returned when the column is empty/null.
fn default_settings() -> Value {
    json!({
        "ai": {
            "enabled": false,
            "provider": "off",
            "lastInsightAt": null
        },
        "ocr": {
            "enabled": false
        },
        // Top-level: both AI insights and scanning use the same local
        // `claude` CLI, so the binary path is global rather than nested
        // under `ocr`. `null` means "auto-discover at use time".
        "claudeBinaryPath": null,
        "ui": {
            "theme": "system",
            "lastFilter": null,
            "lastOverviewTab": "month"
        },
        "privacy": {
            "sendNotesToAi": false
        }
    })
}

/// Recursively merge `overlay` onto `base` — object keys merge, every
/// other value is replaced. `null` in the overlay clears the key.
fn deep_merge(base: &mut Value, overlay: Value) {
    match (base, overlay) {
        (Value::Object(b), Value::Object(o)) => {
            for (k, v) in o {
                match b.get_mut(&k) {
                    Some(existing) => deep_merge(existing, v),
                    None => {
                        b.insert(k, v);
                    }
                }
            }
        }
        (slot, other) => {
            *slot = other;
        }
    }
}

/// Hard rule (PRD §15): the `sendNotesToAi` flag is always false in the
/// MVP regardless of what the frontend tries to set.
fn enforce_privacy_invariants(v: &mut Value) {
    if let Some(obj) = v.as_object_mut() {
        let privacy = obj
            .entry("privacy".to_string())
            .or_insert_with(|| Value::Object(Map::new()));
        if let Some(p) = privacy.as_object_mut() {
            p.insert("sendNotesToAi".to_string(), Value::Bool(false));
        }
    }
}

/// Drop the legacy `ocr.provider` field.
///
/// Earlier builds had a separate scan provider here (mindee/google/
/// textract, then later just claudeCode). The provider is now shared
/// with AI feedback under `ai.provider`, so we strip the field on
/// every read to keep the persisted JSON tidy. If the legacy value
/// was an unrecognised one (`mindee`, `google`, `textract`), we also
/// force `ocr.enabled: false` so the scanner doesn't try to fire
/// with a now-invalid provider before the user picks one in the AI
/// section.
fn migrate_legacy_ocr_provider(v: &mut Value) {
    let Some(obj) = v.as_object_mut() else { return };
    let ocr = obj
        .entry("ocr".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    let Some(o) = ocr.as_object_mut() else { return };
    let legacy_invalid = matches!(
        o.get("provider").and_then(|x| x.as_str()),
        Some(p) if !matches!(p, "claudeCode" | "anthropic" | "openai" | "off" | "stub"),
    );
    o.remove("provider");
    if legacy_invalid {
        o.insert("enabled".to_string(), Value::Bool(false));
    }
}

/// Migrate the binary-path setting from the legacy nested location
/// (`ocr.claudeBinaryPath`) to the new top-level `claudeBinaryPath`.
/// Both AI and scan now share this single field. If the top-level
/// field is missing we copy the legacy value across, then null out
/// the old field so the JSON stays tidy on subsequent writes.
fn migrate_claude_binary_path(v: &mut Value) {
    let Some(obj) = v.as_object_mut() else { return };

    // Read legacy value if the top-level field is missing or null.
    let top_missing_or_null = matches!(
        obj.get("claudeBinaryPath"),
        None | Some(Value::Null),
    );
    if top_missing_or_null {
        let legacy = obj
            .get("ocr")
            .and_then(|o| o.get("claudeBinaryPath"))
            .cloned();
        match legacy {
            Some(Value::String(s)) if !s.trim().is_empty() => {
                obj.insert("claudeBinaryPath".to_string(), Value::String(s));
            }
            _ => {
                obj.entry("claudeBinaryPath".to_string())
                    .or_insert(Value::Null);
            }
        }
    }

    // Strip the legacy nested field if present so we don't end up
    // with two sources of truth.
    if let Some(ocr) = obj.get_mut("ocr").and_then(|x| x.as_object_mut()) {
        ocr.remove("claudeBinaryPath");
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    /// Free-form partial-update object. The shape is validated lightly
    /// here (must be a JSON object); deeper validation lives on the
    /// frontend side because the shape is captured in TypeScript types.
    #[serde(flatten)]
    pub patch: Value,
}

/// Pool-only variant of [`settings_get`] — shared with the HTTP
/// server which doesn't have a Tauri `State<Db>`.
pub async fn settings_get_value(pool: &sqlx::SqlitePool) -> RpcResult<Value> {
    let user = repo::users::get_by_id(pool, LOCAL_USER_ID).await?;
    let mut merged = default_settings();
    if !user.settings_json.trim().is_empty() {
        let stored: Value = serde_json::from_str(&user.settings_json)
            .unwrap_or_else(|_| Value::Object(Map::new()));
        deep_merge(&mut merged, stored);
    }
    enforce_privacy_invariants(&mut merged);
    migrate_legacy_ocr_provider(&mut merged);
    migrate_claude_binary_path(&mut merged);
    Ok(merged)
}

/// Pool-only variant of [`settings_set`].
pub async fn settings_set_value(pool: &sqlx::SqlitePool, patch: Value) -> RpcResult<Value> {
    if !patch.is_object() {
        return Err(RpcError::Validation(
            "settings patch must be a JSON object".into(),
        ));
    }
    let user = repo::users::get_by_id(pool, LOCAL_USER_ID).await?;
    let mut current: Value = if user.settings_json.trim().is_empty() {
        Value::Object(Map::new())
    } else {
        serde_json::from_str(&user.settings_json).unwrap_or_else(|_| Value::Object(Map::new()))
    };
    deep_merge(&mut current, patch);
    enforce_privacy_invariants(&mut current);
    let serialised = serde_json::to_string(&current)?;
    repo::users::update_settings_json(pool, LOCAL_USER_ID, &serialised).await?;
    settings_get_value(pool).await
}

#[tauri::command]
pub async fn settings_get(db: State<'_, Db>) -> RpcResult<Value> {
    settings_get_value(db.pool()).await
}

#[tauri::command]
pub async fn settings_set(db: State<'_, Db>, patch: Value) -> RpcResult<Value> {
    settings_set_value(db.pool(), patch).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deep_merge_replaces_leaves_keeps_other_keys() {
        let mut base = json!({
            "ai": { "enabled": false, "provider": "off" },
            "ui": { "theme": "system" }
        });
        let overlay = json!({ "ai": { "enabled": true } });
        deep_merge(&mut base, overlay);
        assert_eq!(base["ai"]["enabled"], true);
        assert_eq!(base["ai"]["provider"], "off");
        assert_eq!(base["ui"]["theme"], "system");
    }

    #[test]
    fn privacy_send_notes_is_always_false() {
        let mut v = json!({ "privacy": { "sendNotesToAi": true } });
        enforce_privacy_invariants(&mut v);
        assert_eq!(v["privacy"]["sendNotesToAi"], false);
    }

    #[test]
    fn migrate_legacy_ocr_provider_strips_unknown_and_disables_scanning() {
        let mut v = json!({ "ocr": { "enabled": true, "provider": "mindee" } });
        migrate_legacy_ocr_provider(&mut v);
        assert!(v["ocr"].get("provider").is_none());
        assert_eq!(v["ocr"]["enabled"], false);
    }

    #[test]
    fn migrate_legacy_ocr_provider_strips_claude_code_without_disabling() {
        // claudeCode used to be a valid local-only setting; now the
        // provider lives under ai.provider. Stripping it shouldn't
        // disable the feature flag, just the redundant field.
        let mut v = json!({
            "ocr": { "enabled": true, "provider": "claudeCode" }
        });
        migrate_legacy_ocr_provider(&mut v);
        assert!(v["ocr"].get("provider").is_none());
        assert_eq!(v["ocr"]["enabled"], true);
    }

    #[test]
    fn migrate_claude_binary_path_promotes_legacy_nested_value() {
        let mut v = json!({
            "ocr": {
                "enabled": true,
                "provider": "claudeCode",
                "claudeBinaryPath": "/opt/homebrew/bin/claude"
            }
        });
        migrate_claude_binary_path(&mut v);
        // Top-level field gets populated from the legacy nested one.
        assert_eq!(v["claudeBinaryPath"], "/opt/homebrew/bin/claude");
        // Legacy field is stripped to avoid two sources of truth.
        assert!(v["ocr"].get("claudeBinaryPath").is_none());
    }

    #[test]
    fn migrate_claude_binary_path_preserves_top_level_value() {
        let mut v = json!({
            "claudeBinaryPath": "/usr/local/bin/claude",
            "ocr": { "claudeBinaryPath": "/should/be/ignored" }
        });
        migrate_claude_binary_path(&mut v);
        assert_eq!(v["claudeBinaryPath"], "/usr/local/bin/claude");
        assert!(v["ocr"].get("claudeBinaryPath").is_none());
    }

    #[test]
    fn migrate_claude_binary_path_fills_null_when_neither_set() {
        let mut v = json!({ "ocr": { "provider": "off" } });
        migrate_claude_binary_path(&mut v);
        assert!(v["claudeBinaryPath"].is_null());
    }

    #[test]
    fn default_settings_have_expected_keys() {
        let v = default_settings();
        assert_eq!(v["ai"]["enabled"], false);
        assert_eq!(v["ai"]["provider"], "off");
        assert_eq!(v["ocr"]["enabled"], false);
        // ocr.provider is intentionally gone — the provider lives on
        // `ai.provider` now and is shared with the scanner.
        assert!(v["ocr"].get("provider").is_none());
        assert!(v["claudeBinaryPath"].is_null());
        assert_eq!(v["ui"]["theme"], "system");
        assert_eq!(v["privacy"]["sendNotesToAi"], false);
    }
}
