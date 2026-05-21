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
            "enabled": false,
            "provider": "off"
        },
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    /// Free-form partial-update object. The shape is validated lightly
    /// here (must be a JSON object); deeper validation lives on the
    /// frontend side because the shape is captured in TypeScript types.
    #[serde(flatten)]
    pub patch: Value,
}

#[tauri::command]
pub async fn settings_get(db: State<'_, Db>) -> RpcResult<Value> {
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID).await?;
    let mut merged = default_settings();
    if !user.settings_json.trim().is_empty() {
        let stored: Value = serde_json::from_str(&user.settings_json)
            .unwrap_or_else(|_| Value::Object(Map::new()));
        deep_merge(&mut merged, stored);
    }
    enforce_privacy_invariants(&mut merged);
    Ok(merged)
}

#[tauri::command]
pub async fn settings_set(db: State<'_, Db>, patch: Value) -> RpcResult<Value> {
    if !patch.is_object() {
        return Err(RpcError::Validation(
            "settings patch must be a JSON object".into(),
        ));
    }
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID).await?;
    let mut current: Value = if user.settings_json.trim().is_empty() {
        Value::Object(Map::new())
    } else {
        serde_json::from_str(&user.settings_json).unwrap_or_else(|_| Value::Object(Map::new()))
    };
    deep_merge(&mut current, patch);
    enforce_privacy_invariants(&mut current);
    let serialised = serde_json::to_string(&current)?;
    repo::users::update_settings_json(db.pool(), LOCAL_USER_ID, &serialised).await?;
    settings_get(db).await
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
    fn default_settings_have_expected_keys() {
        let v = default_settings();
        assert_eq!(v["ai"]["enabled"], false);
        assert_eq!(v["ocr"]["provider"], "off");
        assert_eq!(v["ui"]["theme"], "system");
        assert_eq!(v["privacy"]["sendNotesToAi"], false);
    }
}
