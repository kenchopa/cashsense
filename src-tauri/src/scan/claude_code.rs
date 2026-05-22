//! `ClaudeCodeProvider` — extract receipt / income-doc / unified
//! document data by spawning the user's locally-installed `claude`
//! CLI in headless mode.
//!
//! All subprocess plumbing lives in `crate::claude_cli`; this file
//! provides the scan-specific prompts and the JSON-value-to-struct
//! mappers. The flow per call:
//!
//!   1. Write the attachment bytes to a `tempfile::NamedTempFile`.
//!   2. Build a prompt that references the path; Claude reads it via
//!      its `Read` tool (which handles images).
//!   3. Hand off to `claude_cli::run_claude`, which spawns the binary
//!      and returns the parsed inner JSON as a `serde_json::Value`.
//!   4. Map the Value into the appropriate `StructuredReceipt` /
//!      `StructuredIncomeDoc` / `ScannedDocument` type.
//!
//! Errors from the CLI are mapped onto `ScanError`.

use std::io::Write;
use std::path::{Path, PathBuf};

use async_trait::async_trait;
use serde_json::Value;

use super::mappers::{document_from_value, income_doc_from_value, receipt_from_value};
use super::prompts;
use super::types::{ScannedDocument, StructuredIncomeDoc, StructuredReceipt};
use super::{ScanError, ScanProvider};
use crate::claude_cli::{self, ClaudeCliError, RunOptions};

pub struct ClaudeCodeProvider {
    binary_path_override: Option<PathBuf>,
}

impl ClaudeCodeProvider {
    pub fn new(binary_path_override: Option<PathBuf>) -> Self {
        Self {
            binary_path_override,
        }
    }

    async fn run(&self, prompt: &str) -> Result<Value, ScanError> {
        let binary = claude_cli::resolve_binary(self.binary_path_override.as_ref())
            .await
            .map_err(map_cli_error)?;
        claude_cli::run_claude(&binary, prompt, RunOptions::scan_defaults())
            .await
            .map_err(map_cli_error)
    }
}

fn map_cli_error(err: ClaudeCliError) -> ScanError {
    match err {
        ClaudeCliError::NotConfigured(m) => ScanError::NotConfigured(m),
        ClaudeCliError::Internal(m) => ScanError::Internal(m),
        ClaudeCliError::Parse(m) => ScanError::Parse(m),
    }
}

#[async_trait]
impl ScanProvider for ClaudeCodeProvider {
    async fn extract_receipt(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<StructuredReceipt, ScanError> {
        let temp = write_temp(bytes, mime_type)?;
        let prompt = receipt_prompt(temp.path());
        let inner = self.run(&prompt).await?;
        receipt_from_value(inner)
    }

    async fn extract_income_doc(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<StructuredIncomeDoc, ScanError> {
        let temp = write_temp(bytes, mime_type)?;
        let prompt = income_doc_prompt(temp.path());
        let inner = self.run(&prompt).await?;
        income_doc_from_value(inner)
    }

    async fn extract_document(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<ScannedDocument, ScanError> {
        let temp = write_temp(bytes, mime_type)?;
        let prompt = auto_prompt(temp.path());
        let inner = self.run(&prompt).await?;
        document_from_value(inner)
    }
}

/// Write bytes to a NamedTempFile with a sensible extension so Claude's
/// Read tool dispatches the right MIME-handling path. Returned handle
/// is dropped (and the file removed) when the caller's stack unwinds.
fn write_temp(bytes: &[u8], mime_type: &str) -> Result<tempfile::NamedTempFile, ScanError> {
    let suffix = match mime_type {
        "image/jpeg" | "image/jpg" => ".jpg",
        "image/png" => ".png",
        "image/webp" => ".webp",
        "image/heic" => ".heic",
        "application/pdf" => ".pdf",
        _ => "",
    };
    let mut file = tempfile::Builder::new()
        .prefix("cashsense-scan-")
        .suffix(suffix)
        .tempfile()
        .map_err(|e| ScanError::Internal(format!("create tempfile: {e}")))?;
    file.write_all(bytes)
        .map_err(|e| ScanError::Internal(format!("write tempfile: {e}")))?;
    file.flush()
        .map_err(|e| ScanError::Internal(format!("flush tempfile: {e}")))?;
    Ok(file)
}

fn receipt_prompt(image_path: &Path) -> String {
    format!(
        "Extract structured data from the receipt image at this path:\n\
{path}\n\n\
Use the Read tool to view the image, then output a SINGLE JSON object \
matching this schema EXACTLY:\n\n\
{schema}\n\n\
{rules}",
        path = image_path.display(),
        schema = prompts::RECEIPT_SCHEMA,
        rules = prompts::RECEIPT_RULES,
    )
}

fn auto_prompt(image_path: &Path) -> String {
    format!(
        "Classify the document at this path:\n\
{path}\n\n\
Use the Read tool to view the image. {preamble}\n\n\
{schema}\n\n\
{rules}",
        path = image_path.display(),
        preamble = prompts::AUTO_CLASSIFY_PREAMBLE,
        schema = prompts::AUTO_SCHEMA,
        rules = prompts::AUTO_RULES,
    )
}

fn income_doc_prompt(image_path: &Path) -> String {
    format!(
        "Extract structured data from the income document image at this path:\n\
{path}\n\n\
Use the Read tool to view the image, then output a SINGLE JSON object \
matching this schema EXACTLY:\n\n\
{schema}\n\n\
{rules}",
        path = image_path.display(),
        schema = prompts::INCOME_DOC_SCHEMA,
        rules = prompts::INCOME_DOC_RULES,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::types::{ScanConfidence, ScannedKind};

    #[test]
    fn receipt_from_value_maps_all_fields() {
        let v = serde_json::json!({
            "merchant": "Coffee Co",
            "totalCents": 450,
            "currency": "EUR",
            "date": "2026-05-21",
            "taxCents": 50,
            "lineItems": [
                { "description": "Espresso", "totalCents": 250, "quantity": 1.0 },
                { "description": "Cookie",   "totalCents": 200, "quantity": null }
            ]
        });
        let r = receipt_from_value(v).unwrap();
        assert_eq!(r.merchant.as_deref(), Some("Coffee Co"));
        assert_eq!(r.total_cents, Some(450));
        assert_eq!(r.currency.as_deref(), Some("EUR"));
        assert_eq!(r.date.as_deref(), Some("2026-05-21"));
        assert_eq!(r.tax_cents, Some(50));
        let items = r.line_items.unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].description, "Espresso");
        assert_eq!(items[1].quantity, None);
    }

    #[test]
    fn income_doc_from_value_maps_all_fields() {
        let v = serde_json::json!({
            "source": "Client X",
            "amountCents": 120000,
            "currency": "EUR",
            "date": "2026-05-01",
            "reference": "INV-42"
        });
        let d = income_doc_from_value(v).unwrap();
        assert_eq!(d.source.as_deref(), Some("Client X"));
        assert_eq!(d.amount_cents, Some(120000));
        assert_eq!(d.reference.as_deref(), Some("INV-42"));
    }

    #[test]
    fn document_from_value_classifies_expense() {
        let v = serde_json::json!({
            "kind": "expense",
            "title": "Albert Heijn",
            "amountCents": 1234,
            "currency": "EUR",
            "date": "2026-05-21",
            "taxCents": 100,
            "reference": null,
            "lineItems": [
                { "description": "Bread", "totalCents": 350, "quantity": 1.0 }
            ],
            "confidence": "high"
        });
        let d = document_from_value(v).unwrap();
        assert_eq!(d.kind, ScannedKind::Expense);
        assert_eq!(d.title.as_deref(), Some("Albert Heijn"));
        assert_eq!(d.amount_cents, Some(1234));
        assert_eq!(d.tax_cents, Some(100));
        assert!(d.reference.is_none());
        let items = d.line_items.unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(d.confidence, Some(ScanConfidence::High));
    }

    #[test]
    fn document_from_value_classifies_income() {
        let v = serde_json::json!({
            "kind": "income",
            "title": "Client X",
            "amountCents": 120000,
            "currency": "EUR",
            "date": "2026-05-01",
            "reference": "INV-42",
            "confidence": "medium"
        });
        let d = document_from_value(v).unwrap();
        assert_eq!(d.kind, ScannedKind::Income);
        assert_eq!(d.title.as_deref(), Some("Client X"));
        assert_eq!(d.reference.as_deref(), Some("INV-42"));
        assert_eq!(d.confidence, Some(ScanConfidence::Medium));
    }

    #[test]
    fn document_from_value_defaults_unknown_kind_to_expense() {
        let v = serde_json::json!({ "kind": "unsure", "amountCents": 100 });
        let d = document_from_value(v).unwrap();
        assert_eq!(d.kind, ScannedKind::Expense);
        assert_eq!(d.amount_cents, Some(100));
    }
}
