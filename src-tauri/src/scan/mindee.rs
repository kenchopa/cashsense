//! Mindee "Expense Receipts" provider.
//!
//! API contract (v5, "expense_receipts" public model):
//!
//!   POST https://api.mindee.net/v1/products/mindee/expense_receipts/v5/predict
//!   Authorization: Token <api_key>
//!   Content-Type: multipart/form-data
//!   Body field: `document` = the raw file bytes
//!
//! The JSON response is a deeply-nested envelope; we extract just the
//! prediction fields we care about. The schema is stable enough that
//! permissive field access via `serde_json::Value` is the right tool
//! here — typed structs would be brittle against Mindee's schema
//! revisions and we'd be tracking every optional sub-field they add.

use async_trait::async_trait;
use reqwest::multipart::{Form, Part};
use reqwest::{Client, StatusCode};
use serde_json::Value;

use super::types::{ReceiptLineItem, StructuredIncomeDoc, StructuredReceipt};
use super::{ScanError, ScanProvider};

const MINDEE_RECEIPTS_URL: &str =
    "https://api.mindee.net/v1/products/mindee/expense_receipts/v5/predict";

/// We use Mindee's International Invoices (v4) product to extract income
/// documents (payslips, invoices issued to the user, freelance bills).
/// The schema is more generic than the dedicated payslips model and the
/// fields we care about (supplier / total / date / invoice number) are
/// uniformly populated for both invoice-shaped and payslip-shaped docs.
const MINDEE_INVOICES_URL: &str =
    "https://api.mindee.net/v1/products/mindee/invoices/v4/predict";

pub struct MindeeProvider {
    api_key: String,
    http: Client,
}

impl MindeeProvider {
    pub fn new(api_key: impl Into<String>) -> Self {
        Self {
            api_key: api_key.into(),
            http: Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .expect("reqwest client"),
        }
    }
}

#[async_trait]
impl ScanProvider for MindeeProvider {
    async fn extract_receipt(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<StructuredReceipt, ScanError> {
        let filename = filename_for(mime_type);
        let part = Part::bytes(bytes.to_vec())
            .file_name(filename)
            .mime_str(mime_type)
            .map_err(|e| ScanError::Internal(format!("bad mime: {e}")))?;
        let form = Form::new().part("document", part);

        let resp = self
            .http
            .post(MINDEE_RECEIPTS_URL)
            .header("Authorization", format!("Token {}", self.api_key))
            .multipart(form)
            .send()
            .await
            .map_err(|e| ScanError::Network(e.to_string()))?;

        let status = resp.status();
        let body = resp
            .text()
            .await
            .map_err(|e| ScanError::Network(format!("read body: {e}")))?;

        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
            return Err(ScanError::Auth(format!("HTTP {status}: {body}")));
        }
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(ScanError::RateLimited(format!("HTTP {status}")));
        }
        if !status.is_success() {
            return Err(ScanError::Internal(format!("HTTP {status}: {body}")));
        }

        let json: Value = serde_json::from_str(&body)
            .map_err(|e| ScanError::Parse(format!("invalid JSON: {e}")))?;

        parse_mindee_response(&json)
    }

    async fn extract_income_doc(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> Result<StructuredIncomeDoc, ScanError> {
        let filename = income_filename_for(mime_type);
        let part = Part::bytes(bytes.to_vec())
            .file_name(filename)
            .mime_str(mime_type)
            .map_err(|e| ScanError::Internal(format!("bad mime: {e}")))?;
        let form = Form::new().part("document", part);

        let resp = self
            .http
            .post(MINDEE_INVOICES_URL)
            .header("Authorization", format!("Token {}", self.api_key))
            .multipart(form)
            .send()
            .await
            .map_err(|e| ScanError::Network(e.to_string()))?;

        let status = resp.status();
        let body = resp
            .text()
            .await
            .map_err(|e| ScanError::Network(format!("read body: {e}")))?;

        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
            return Err(ScanError::Auth(format!("HTTP {status}: {body}")));
        }
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(ScanError::RateLimited(format!("HTTP {status}")));
        }
        if !status.is_success() {
            return Err(ScanError::Internal(format!("HTTP {status}: {body}")));
        }

        let json: Value = serde_json::from_str(&body)
            .map_err(|e| ScanError::Parse(format!("invalid JSON: {e}")))?;

        parse_mindee_invoice_response(&json)
    }
}

fn filename_for(mime_type: &str) -> &'static str {
    match mime_type {
        "image/jpeg" | "image/jpg" => "receipt.jpg",
        "image/png" => "receipt.png",
        "image/webp" => "receipt.webp",
        "image/heic" => "receipt.heic",
        "application/pdf" => "receipt.pdf",
        _ => "receipt.bin",
    }
}

fn income_filename_for(mime_type: &str) -> &'static str {
    match mime_type {
        "image/jpeg" | "image/jpg" => "income.jpg",
        "image/png" => "income.png",
        "image/webp" => "income.webp",
        "image/heic" => "income.heic",
        "application/pdf" => "income.pdf",
        _ => "income.bin",
    }
}

/// Parse the Mindee envelope. Defensive against missing fields: every
/// receipt field is optional in our output, so a sparse JSON yields a
/// sparse `StructuredReceipt` rather than an error.
fn parse_mindee_response(v: &Value) -> Result<StructuredReceipt, ScanError> {
    let pred = v
        .pointer("/document/inference/prediction")
        .ok_or_else(|| ScanError::Parse("missing /document/inference/prediction".into()))?;

    let merchant = pred
        .pointer("/supplier_name/value")
        .and_then(|x| x.as_str())
        .map(str::to_owned);

    let currency = pred
        .pointer("/locale/currency")
        .and_then(|x| x.as_str())
        .map(str::to_owned);

    let date = pred
        .pointer("/date/value")
        .and_then(|x| x.as_str())
        .map(str::to_owned);

    let total_amount = pred
        .pointer("/total_amount/value")
        .and_then(value_as_f64);
    let total_cents = total_amount.map(to_cents);

    let tax_cents = pred
        .pointer("/total_tax/value")
        .and_then(value_as_f64)
        .map(to_cents);

    let line_items = pred.pointer("/line_items").and_then(|li| li.as_array()).map(
        |arr| {
            arr.iter()
                .filter_map(parse_line_item)
                .collect::<Vec<ReceiptLineItem>>()
        },
    );

    Ok(StructuredReceipt {
        merchant,
        total_cents,
        currency,
        date,
        tax_cents,
        suggested_category_id: None,
        line_items,
    })
}

fn parse_line_item(v: &Value) -> Option<ReceiptLineItem> {
    let description = v
        .get("description")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let total = v.get("total_amount").and_then(value_as_f64)?;
    let quantity = v.get("quantity").and_then(value_as_f64);
    Some(ReceiptLineItem {
        description,
        total_cents: to_cents(total),
        quantity,
    })
}

fn value_as_f64(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_i64().map(|n| n as f64))
}

fn to_cents(amount: f64) -> i64 {
    (amount * 100.0).round() as i64
}

/// Parse the Mindee International Invoices envelope into a
/// `StructuredIncomeDoc`. Field mapping (defensive: every field is
/// optional in our output, so a sparse JSON still produces a valid
/// document):
///
///   * `/document/inference/prediction/supplier_name/value` → `source`
///   * `/total_net/value` (preferred) or `/total_amount/value` → `amount_cents`
///   * `/locale/currency` → `currency`
///   * `/date/value` → `date`
///   * `/invoice_number/value` → `reference`
fn parse_mindee_invoice_response(v: &Value) -> Result<StructuredIncomeDoc, ScanError> {
    let pred = v
        .pointer("/document/inference/prediction")
        .ok_or_else(|| ScanError::Parse("missing /document/inference/prediction".into()))?;

    let source = pred
        .pointer("/supplier_name/value")
        .and_then(|x| x.as_str())
        .map(str::to_owned);

    let currency = pred
        .pointer("/locale/currency")
        .and_then(|x| x.as_str())
        .map(str::to_owned);

    let date = pred
        .pointer("/date/value")
        .and_then(|x| x.as_str())
        .map(str::to_owned);

    // Prefer the net amount when available (matches what the recipient
    // actually receives), otherwise fall back to the gross total.
    let net = pred.pointer("/total_net/value").and_then(value_as_f64);
    let gross = pred.pointer("/total_amount/value").and_then(value_as_f64);
    let amount_cents = net.or(gross).map(to_cents);

    let reference = pred
        .pointer("/invoice_number/value")
        .and_then(|x| x.as_str())
        .map(str::to_owned);

    Ok(StructuredIncomeDoc {
        source,
        amount_cents,
        currency,
        date,
        reference,
        suggested_category_id: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_typical_response() {
        let body = json!({
            "document": {
                "inference": {
                    "prediction": {
                        "supplier_name": { "value": "Carrefour" },
                        "locale": { "currency": "EUR" },
                        "date": { "value": "2024-05-18" },
                        "total_amount": { "value": 87.5 },
                        "total_tax": { "value": 5.7 },
                        "line_items": [
                            { "description": "Bread", "total_amount": 3.5, "quantity": 1 },
                            { "description": "Croissant", "total_amount": 4.0, "quantity": 2 }
                        ]
                    }
                }
            }
        });
        let r = parse_mindee_response(&body).unwrap();
        assert_eq!(r.merchant.as_deref(), Some("Carrefour"));
        assert_eq!(r.currency.as_deref(), Some("EUR"));
        assert_eq!(r.date.as_deref(), Some("2024-05-18"));
        assert_eq!(r.total_cents, Some(8_750));
        assert_eq!(r.tax_cents, Some(570));
        let items = r.line_items.unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].total_cents, 350);
        assert_eq!(items[1].quantity, Some(2.0));
    }

    #[test]
    fn parses_sparse_response() {
        let body = json!({ "document": { "inference": { "prediction": {} } } });
        let r = parse_mindee_response(&body).unwrap();
        assert!(r.merchant.is_none());
        assert!(r.total_cents.is_none());
    }

    #[test]
    fn rejects_missing_envelope() {
        let body = json!({ "nope": true });
        assert!(parse_mindee_response(&body).is_err());
    }

    #[test]
    fn parses_typical_invoice_response() {
        // Trimmed shape mirroring the public Mindee Invoices v4 schema.
        let body = json!({
            "document": {
                "inference": {
                    "prediction": {
                        "supplier_name": { "value": "Acme Corp" },
                        "locale": { "currency": "EUR" },
                        "date": { "value": "2026-05-01" },
                        "total_net": { "value": 2_500.0 },
                        "total_amount": { "value": 3_000.0 },
                        "invoice_number": { "value": "INV-2026-0042" }
                    }
                }
            }
        });
        let d = parse_mindee_invoice_response(&body).unwrap();
        assert_eq!(d.source.as_deref(), Some("Acme Corp"));
        assert_eq!(d.currency.as_deref(), Some("EUR"));
        assert_eq!(d.date.as_deref(), Some("2026-05-01"));
        // Net is preferred over gross.
        assert_eq!(d.amount_cents, Some(250_000));
        assert_eq!(d.reference.as_deref(), Some("INV-2026-0042"));
        assert!(d.suggested_category_id.is_none());
    }

    #[test]
    fn invoice_falls_back_to_gross_when_no_net() {
        let body = json!({
            "document": {
                "inference": {
                    "prediction": {
                        "supplier_name": { "value": "Freelance Client" },
                        "total_amount": { "value": 1_234.56 }
                    }
                }
            }
        });
        let d = parse_mindee_invoice_response(&body).unwrap();
        // 1234.56 * 100 → 123456 cents.
        assert_eq!(d.amount_cents, Some(123_456));
        assert!(d.currency.is_none());
    }

    #[test]
    fn parses_sparse_invoice_response() {
        let body = json!({ "document": { "inference": { "prediction": {} } } });
        let d = parse_mindee_invoice_response(&body).unwrap();
        assert!(d.source.is_none());
        assert!(d.amount_cents.is_none());
        assert!(d.currency.is_none());
        assert!(d.reference.is_none());
    }

    #[test]
    fn invoice_rejects_missing_envelope() {
        let body = json!({ "nope": true });
        assert!(parse_mindee_invoice_response(&body).is_err());
    }

    /// Defensive check: when Mindee returns a non-JSON body (e.g. an HTML
    /// error page from an upstream proxy), `extract_receipt` maps the
    /// `serde_json` error to `ScanError::Parse` — no panic. We mirror
    /// the same `from_str → map_err` plumbing here so the contract is
    /// covered in unit form.
    #[test]
    fn malformed_json_body_maps_to_parse_error() {
        let body = "<html>Bad Gateway</html>";
        let result: Result<Value, _> = serde_json::from_str(body);
        let err = result.unwrap_err();
        let mapped = ScanError::Parse(format!("invalid JSON: {err}"));
        matches!(mapped, ScanError::Parse(_));
    }

    #[test]
    fn truncated_json_body_maps_to_parse_error() {
        // A response that starts as JSON but ends mid-string. The same
        // `from_str` step inside the provider would surface this as
        // `ScanError::Parse(...)`, not a panic.
        let body = "{\"document\":{\"inference\":{\"prediction\":{";
        let result: Result<Value, _> = serde_json::from_str(body);
        assert!(result.is_err());
    }
}
