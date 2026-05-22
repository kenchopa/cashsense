//! Deterministic stub provider used for tests / E2E flows.
//!
//! Wired by `provider::current_provider` only when the user sets
//! `ocr.provider = "stub"` — an undocumented value that exists so the
//! review-screen flow can be exercised end-to-end without Claude Code
//! installed. Real users see this path through the `"claudeCode"`
//! provider.
//!
//! IMPORTANT: a stub result is still subject to PRD §8.4 — the frontend
//! must NEVER auto-save it. The mandatory review gate in
//! `src/components/scan/ScanReview.tsx` enforces that on the UI side.

use async_trait::async_trait;
use chrono::Local;

use super::types::{
    ReceiptLineItem, ScanConfidence, ScannedDocument, ScannedKind, StructuredIncomeDoc,
    StructuredReceipt,
};
use super::{ScanError, ScanProvider};

#[derive(Debug, Default, Clone)]
pub struct StubProvider;

#[async_trait]
impl ScanProvider for StubProvider {
    async fn extract_receipt(
        &self,
        _bytes: &[u8],
        _mime_type: &str,
    ) -> Result<StructuredReceipt, ScanError> {
        let today = Local::now().date_naive().format("%Y-%m-%d").to_string();
        Ok(StructuredReceipt {
            merchant: Some("Local Bakery".to_string()),
            total_cents: Some(8_750),
            currency: Some("EUR".to_string()),
            date: Some(today),
            tax_cents: Some(570),
            suggested_category_id: None,
            line_items: Some(vec![
                ReceiptLineItem {
                    description: "Bread".to_string(),
                    total_cents: 350,
                    quantity: Some(1.0),
                },
                ReceiptLineItem {
                    description: "Croissant".to_string(),
                    total_cents: 400,
                    quantity: Some(1.0),
                },
            ]),
        })
    }

    async fn extract_income_doc(
        &self,
        _bytes: &[u8],
        _mime_type: &str,
    ) -> Result<StructuredIncomeDoc, ScanError> {
        // Provide a deterministic income document for Task 12 dev work.
        let today = Local::now().date_naive().format("%Y-%m-%d").to_string();
        Ok(StructuredIncomeDoc {
            source: Some("Acme Corp Payroll".to_string()),
            amount_cents: Some(250_000),
            currency: Some("EUR".to_string()),
            date: Some(today),
            reference: Some("PAYSLIP-0001".to_string()),
            suggested_category_id: None,
        })
    }

    async fn extract_document(
        &self,
        _bytes: &[u8],
        _mime_type: &str,
    ) -> Result<ScannedDocument, ScanError> {
        let today = Local::now().date_naive().format("%Y-%m-%d").to_string();
        Ok(ScannedDocument {
            kind: ScannedKind::Expense,
            title: Some("Local Bakery".to_string()),
            amount_cents: Some(8_750),
            currency: Some("EUR".to_string()),
            date: Some(today),
            tax_cents: Some(570),
            reference: None,
            line_items: Some(vec![ReceiptLineItem {
                description: "Bread".to_string(),
                total_cents: 350,
                quantity: Some(1.0),
            }]),
            confidence: Some(ScanConfidence::High),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stub_returns_expected_receipt() {
        let p = StubProvider;
        let r = p
            .extract_receipt(&[1, 2, 3], "image/png")
            .await
            .expect("stub succeeds");
        assert_eq!(r.merchant.as_deref(), Some("Local Bakery"));
        assert_eq!(r.total_cents, Some(8_750));
        assert_eq!(r.currency.as_deref(), Some("EUR"));
        assert!(r.date.is_some(), "date should be filled");
        let items = r.line_items.expect("line items present");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].description, "Bread");
        assert_eq!(items[1].description, "Croissant");
    }

    #[tokio::test]
    async fn stub_income_doc_is_deterministic() {
        let p = StubProvider;
        let d = p
            .extract_income_doc(&[1, 2, 3], "application/pdf")
            .await
            .expect("stub succeeds");
        assert_eq!(d.source.as_deref(), Some("Acme Corp Payroll"));
        assert_eq!(d.amount_cents, Some(250_000));
    }
}
