//! Scan pipeline: vision providers behind a single trait.
//!
//! The frontend never knows which provider is wired up. It calls
//! `scan_extract_receipt(attachment_id)` / `scan_extract_income_doc` and
//! gets back a structured result — or an `RpcError::NotConfigured` when
//! the user hasn't picked a provider yet.
//!
//! Today there's one real provider: [`claude_code::ClaudeCodeProvider`],
//! which shells out to the user's locally-installed `claude` CLI. The
//! default (and tests) use [`stub::StubProvider`], which returns a
//! deterministic fake — useful for dev work without Claude Code
//! installed, but **never** auto-saved: every code path still routes
//! through the mandatory review screen on the frontend (PRD §8.4).

pub mod anthropic;
pub mod claude_code;
pub mod error;
pub mod mappers;
pub mod openai;
pub mod prompts;
pub mod provider;
pub mod stub;
pub mod types;

use async_trait::async_trait;

pub use error::ScanError;
pub use types::{
    ReceiptLineItem, ScanConfidence, ScannedDocument, ScannedKind, StructuredIncomeDoc,
    StructuredReceipt,
};

#[async_trait]
pub trait ScanProvider: Send + Sync {
    async fn extract_receipt(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<StructuredReceipt, ScanError>;

    /// Default implementation returns `NotConfigured` so providers can
    /// opt in incrementally.
    async fn extract_income_doc(
        &self,
        _bytes: &[u8],
        _mime_type: &str,
    ) -> Result<StructuredIncomeDoc, ScanError> {
        Err(ScanError::NotConfigured(
            "income document extraction is not implemented for this provider".into(),
        ))
    }

    /// Unified auto-detect path. Classifies the document as income or
    /// expense and returns the union of fields. Providers that can't
    /// classify return `NotConfigured`; the frontend will then ask the
    /// user to use a manual path.
    async fn extract_document(
        &self,
        _bytes: &[u8],
        _mime_type: &str,
    ) -> Result<ScannedDocument, ScanError> {
        Err(ScanError::NotConfigured(
            "auto-detect extraction is not implemented for this provider".into(),
        ))
    }
}
