//! Cashsense data-layer repositories.
//!
//! Each submodule wraps one logical table (or a coherent grouping of
//! queries) with thin, parameterised SQL. The shapes returned here are
//! plain Rust structs; the Tauri command layer (Task 3) is responsible
//! for converting them into serde DTOs at the IPC boundary.
//!
//! Convention: `find_*` returns `Option<T>` for "may not exist", `get_*`
//! returns `Result<T>` and errors when the row is missing. CRUD writers
//! return the inserted/updated row whenever possible.

pub mod aggregations;
pub mod attachments;
pub mod categories;
pub mod error;
pub mod insights;
pub mod models;
pub mod schedules;
pub mod transactions;
pub mod users;

pub use error::{RepoError, RepoResult};
