//! Tauri command handlers.
//!
//! Each submodule owns one logical surface area and exposes `#[tauri::command]`
//! functions whose return type is `Result<Dto, RpcError>`. The handlers are
//! purposefully thin: they validate input, call repository functions, and
//! map the result through DTO conversions. No business logic, no SQL.

pub mod attachments;
pub mod categories;
pub mod health;
pub mod insights;
pub mod recurring;
pub mod scan;
pub mod settings;
pub mod transactions;
