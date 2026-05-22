//! Map provider JSON responses into the scan trait's structured types.
//!
//! All three scan providers (Claude Code CLI, Anthropic API, OpenAI
//! API) ask the model for the same JSON schemas defined in
//! `super::prompts`. Once the response is parsed into a
//! `serde_json::Value`, the same mapping logic produces a
//! `StructuredReceipt` / `StructuredIncomeDoc` / `ScannedDocument`.

use serde_json::Value;

use super::types::{
    ReceiptLineItem, ScanConfidence, ScannedDocument, ScannedKind, StructuredIncomeDoc,
    StructuredReceipt,
};
use super::ScanError;

pub fn receipt_from_value(v: Value) -> Result<StructuredReceipt, ScanError> {
    let obj = v
        .as_object()
        .ok_or_else(|| ScanError::Parse("receipt JSON is not an object".into()))?;

    let line_items = obj.get("lineItems").and_then(|x| x.as_array()).map(|arr| {
        arr.iter()
            .filter_map(|item| {
                let o = item.as_object()?;
                Some(ReceiptLineItem {
                    description: o.get("description")?.as_str()?.to_string(),
                    total_cents: o.get("totalCents")?.as_i64()?,
                    quantity: o.get("quantity").and_then(|q| q.as_f64()),
                })
            })
            .collect::<Vec<_>>()
    });

    Ok(StructuredReceipt {
        merchant: obj.get("merchant").and_then(|x| x.as_str()).map(String::from),
        total_cents: obj.get("totalCents").and_then(|x| x.as_i64()),
        currency: obj.get("currency").and_then(|x| x.as_str()).map(String::from),
        date: obj.get("date").and_then(|x| x.as_str()).map(String::from),
        tax_cents: obj.get("taxCents").and_then(|x| x.as_i64()),
        suggested_category_id: None,
        line_items,
    })
}

pub fn income_doc_from_value(v: Value) -> Result<StructuredIncomeDoc, ScanError> {
    let obj = v
        .as_object()
        .ok_or_else(|| ScanError::Parse("income doc JSON is not an object".into()))?;

    Ok(StructuredIncomeDoc {
        source: obj.get("source").and_then(|x| x.as_str()).map(String::from),
        amount_cents: obj.get("amountCents").and_then(|x| x.as_i64()),
        currency: obj.get("currency").and_then(|x| x.as_str()).map(String::from),
        date: obj.get("date").and_then(|x| x.as_str()).map(String::from),
        reference: obj.get("reference").and_then(|x| x.as_str()).map(String::from),
        suggested_category_id: None,
    })
}

pub fn document_from_value(v: Value) -> Result<ScannedDocument, ScanError> {
    let obj = v
        .as_object()
        .ok_or_else(|| ScanError::Parse("auto-detect JSON is not an object".into()))?;

    // If the model gave us anything other than expense/income, default
    // to expense — the review screen lets the user flip it. We prefer
    // a usable-with-an-override result over a hard error.
    let kind = obj
        .get("kind")
        .and_then(|x| x.as_str())
        .and_then(ScannedKind::parse)
        .unwrap_or(ScannedKind::Expense);

    let line_items = obj.get("lineItems").and_then(|x| x.as_array()).map(|arr| {
        arr.iter()
            .filter_map(|item| {
                let o = item.as_object()?;
                Some(ReceiptLineItem {
                    description: o.get("description")?.as_str()?.to_string(),
                    total_cents: o.get("totalCents")?.as_i64()?,
                    quantity: o.get("quantity").and_then(|q| q.as_f64()),
                })
            })
            .collect::<Vec<_>>()
    });

    Ok(ScannedDocument {
        kind,
        title: obj.get("title").and_then(|x| x.as_str()).map(String::from),
        amount_cents: obj.get("amountCents").and_then(|x| x.as_i64()),
        currency: obj.get("currency").and_then(|x| x.as_str()).map(String::from),
        date: obj.get("date").and_then(|x| x.as_str()).map(String::from),
        tax_cents: obj.get("taxCents").and_then(|x| x.as_i64()),
        reference: obj.get("reference").and_then(|x| x.as_str()).map(String::from),
        line_items,
        confidence: obj
            .get("confidence")
            .and_then(|x| x.as_str())
            .and_then(ScanConfidence::parse),
    })
}
