//! Repository error taxonomy.
//!
//! Kept intentionally small: `NotFound` for missing rows, `Conflict` for
//! domain rules that the SQL layer enforces (e.g. default-category
//! deletion), `Validation` for shape problems caught before the query
//! hits SQLite, and `Sqlx` for everything else. The Tauri command layer
//! maps these onto the `AppError` enum it exposes to the frontend.

use thiserror::Error;

#[derive(Debug, Error)]
pub enum RepoError {
    #[error("not found: {0}")]
    NotFound(String),

    #[error("conflict: {0}")]
    Conflict(String),

    #[error("validation: {0}")]
    Validation(String),

    #[error(transparent)]
    Sqlx(#[from] sqlx::Error),
}

pub type RepoResult<T> = Result<T, RepoError>;
