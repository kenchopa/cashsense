//! `health_check` — boot-sequence ping used by the frontend.

use crate::dto::HealthInfo;
use crate::rpc_error::RpcResult;

/// Latest migration version embedded in the binary. Bumped manually
/// whenever a new migration is added. The frontend uses this string
/// only for diagnostics — it is NOT a schema-compat gate.
const SCHEMA_VERSION: &str = "0002_seed_defaults";

#[tauri::command]
pub async fn health_check() -> RpcResult<HealthInfo> {
    Ok(HealthInfo {
        ok: true,
        schema_version: SCHEMA_VERSION.to_string(),
    })
}
