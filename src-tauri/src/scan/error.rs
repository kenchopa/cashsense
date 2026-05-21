//! Error taxonomy for the scan / OCR pipeline.
//!
//! Mapped to `RpcError` at the command boundary — see
//! `commands::scan::scan_extract_receipt`. Keeping the variants distinct
//! here lets us emit friendly messages to the user without leaking raw
//! HTTP errors from the provider.

use thiserror::Error;

use crate::rpc_error::RpcError;

#[derive(Debug, Error)]
pub enum ScanError {
    /// No provider selected, or API key missing for the selected provider.
    #[error("not configured: {0}")]
    NotConfigured(String),

    /// Provider refused our key (401 / 403 etc.).
    #[error("auth failed: {0}")]
    Auth(String),

    /// Provider returned a rate-limit / quota error.
    #[error("rate limited: {0}")]
    RateLimited(String),

    /// Transport / connection failure.
    #[error("network: {0}")]
    Network(String),

    /// The provider responded but we couldn't make sense of its JSON.
    #[error("parse: {0}")]
    Parse(String),

    /// Catch-all internal failure.
    #[error("internal: {0}")]
    Internal(String),
}

impl From<ScanError> for RpcError {
    fn from(e: ScanError) -> Self {
        match e {
            // Auth failures look like misconfiguration from the user's
            // perspective ("your key is wrong") — surface them through
            // `NotConfigured` so the frontend can route to settings.
            ScanError::NotConfigured(m) | ScanError::Auth(m) => RpcError::NotConfigured(m),
            ScanError::RateLimited(m) => {
                RpcError::Internal(format!("OCR provider rate-limited: {m}"))
            }
            ScanError::Network(m) => RpcError::Internal(format!("OCR provider network: {m}")),
            ScanError::Parse(m) => RpcError::Internal(format!("OCR provider parse error: {m}")),
            ScanError::Internal(m) => RpcError::Internal(m),
        }
    }
}
