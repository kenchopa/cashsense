//! Error taxonomy exposed to the frontend through the Tauri command boundary.
//!
//! `RpcError` is a small, serde-tagged enum. The tag form is
//! `{ kind: "<variant>", detail: "<message>" }` (the `NotFound` variant
//! carries an empty detail string).
//!
//! Repository errors are mapped to `RpcError` via `From<RepoError>`. The
//! goal is that the frontend never sees opaque sqlx errors — every
//! failure is one of a handful of well-known variants it can branch on.

use serde::Serialize;
use thiserror::Error;

use crate::repo::error::RepoError;

#[derive(Debug, Error, Serialize, Clone, PartialEq, Eq)]
#[serde(tag = "kind", content = "detail", rename_all = "camelCase")]
pub enum RpcError {
    #[error("not found")]
    NotFound,

    #[error("validation: {0}")]
    Validation(String),

    #[error("conflict: {0}")]
    Conflict(String),

    #[error("not configured: {0}")]
    NotConfigured(String),

    #[error("internal: {0}")]
    Internal(String),
}

impl From<RepoError> for RpcError {
    fn from(err: RepoError) -> Self {
        match err {
            RepoError::NotFound(_) => RpcError::NotFound,
            RepoError::Validation(m) => RpcError::Validation(m),
            RepoError::Conflict(m) => RpcError::Conflict(m),
            RepoError::Sqlx(e) => {
                // Surface UNIQUE-violation as a Conflict so the frontend
                // can distinguish "already exists" from "internal error".
                if let sqlx::Error::Database(db) = &e {
                    let msg = db.message();
                    if msg.contains("UNIQUE") {
                        return RpcError::Conflict(msg.to_string());
                    }
                }
                RpcError::Internal(e.to_string())
            }
        }
    }
}

impl From<std::io::Error> for RpcError {
    fn from(err: std::io::Error) -> Self {
        RpcError::Internal(err.to_string())
    }
}

impl From<serde_json::Error> for RpcError {
    fn from(err: serde_json::Error) -> Self {
        RpcError::Internal(format!("json: {err}"))
    }
}

pub type RpcResult<T> = Result<T, RpcError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_repo_notfound_to_rpc_notfound() {
        let mapped: RpcError = RepoError::NotFound("transaction 123".into()).into();
        assert_eq!(mapped, RpcError::NotFound);
    }

    #[test]
    fn maps_repo_validation_to_rpc_validation() {
        let mapped: RpcError = RepoError::Validation("title is empty".into()).into();
        assert_eq!(mapped, RpcError::Validation("title is empty".into()));
    }

    #[test]
    fn maps_repo_conflict_to_rpc_conflict() {
        let mapped: RpcError = RepoError::Conflict("duplicate".into()).into();
        assert_eq!(mapped, RpcError::Conflict("duplicate".into()));
    }

    #[test]
    fn serialises_as_tagged_object() {
        let value = serde_json::to_value(RpcError::Validation("bad title".into())).unwrap();
        assert_eq!(value["kind"], "validation");
        assert_eq!(value["detail"], "bad title");
    }

    #[test]
    fn not_found_serialises_without_detail_value() {
        let value = serde_json::to_value(RpcError::NotFound).unwrap();
        assert_eq!(value["kind"], "notFound");
    }
}
