//! Error taxonomy for the AI insight pipeline.
//!
//! Mapped to `RpcError` at the command boundary — see
//! `commands::insights::insight_generate`. The variants mirror those used
//! by `ScanError` so the two pipelines share a familiar shape; we
//! deliberately don't unify them in one enum because the providers fail
//! in slightly different ways (Mindee returns multipart errors; Anthropic
//! returns JSON envelopes).

use thiserror::Error;

use crate::rpc_error::RpcError;

#[derive(Debug, Error)]
pub enum AiError {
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

    /// The provider responded but we couldn't decode its JSON or it
    /// emitted something that doesn't match `InsightResponse`.
    #[error("parse: {0}")]
    Parse(String),

    /// Catch-all internal failure.
    #[error("internal: {0}")]
    Internal(String),
}

impl From<AiError> for RpcError {
    fn from(e: AiError) -> Self {
        match e {
            // Auth failures look like misconfiguration from the user's
            // perspective ("your key is wrong") — surface them through
            // `NotConfigured` so the frontend can route to settings.
            AiError::NotConfigured(m) | AiError::Auth(m) => RpcError::NotConfigured(m),
            AiError::RateLimited(m) => {
                RpcError::Internal(format!("AI provider rate-limited: {m}"))
            }
            AiError::Network(m) => RpcError::Internal(format!("AI provider network: {m}")),
            AiError::Parse(m) => RpcError::Internal(format!("AI provider parse error: {m}")),
            AiError::Internal(m) => RpcError::Internal(m),
        }
    }
}
