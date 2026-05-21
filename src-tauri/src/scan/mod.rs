//! Scan pipeline: OCR providers behind a single trait.
//!
//! The frontend never knows which provider is wired up. It calls
//! `scan_extract_receipt(attachment_id)` and gets back a structured
//! receipt — or an `RpcError::NotConfigured` when the user hasn't picked
//! a provider yet.
//!
//! Providers live behind `ScanProvider` (trait-object boxed) so the
//! selection logic in [`provider::current_provider`] can swap them at
//! runtime based on `Settings.ocr.provider` + the user-supplied API key.
//! The default (and tests) use [`stub::StubProvider`], which returns a
//! deterministic fake receipt — useful for dev work without a key, but
//! **never** auto-saved: every code path still routes through the
//! mandatory review screen on the frontend (PRD §8.4).

pub mod error;
pub mod mindee;
pub mod provider;
pub mod stub;
pub mod types;

use async_trait::async_trait;

pub use error::ScanError;
pub use types::{ReceiptLineItem, StructuredIncomeDoc, StructuredReceipt};

#[async_trait]
pub trait ScanProvider: Send + Sync {
    async fn extract_receipt(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<StructuredReceipt, ScanError>;

    /// Reserved for Task 12. Default implementation returns
    /// `ScanError::NotConfigured` so providers can opt in incrementally.
    async fn extract_income_doc(
        &self,
        _bytes: &[u8],
        _mime_type: &str,
    ) -> Result<StructuredIncomeDoc, ScanError> {
        Err(ScanError::NotConfigured(
            "income document extraction is not implemented for this provider (Task 12)".into(),
        ))
    }
}
