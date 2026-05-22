//! Internal types for the scan (OCR) pipeline.
//!
//! These are the provider-agnostic shapes the trait yields. The DTO layer
//! (`crate::dto`) wraps them for IPC, with camelCase serde and the
//! `Cents` integer convention used everywhere else.

use crate::dto::{
    ReceiptLineItemDto, ScannedDocumentDto, StructuredIncomeDocDto, StructuredReceiptDto,
};

#[derive(Debug, Clone, PartialEq)]
pub struct ReceiptLineItem {
    pub description: String,
    pub total_cents: i64,
    pub quantity: Option<f64>,
}

impl From<ReceiptLineItem> for ReceiptLineItemDto {
    fn from(v: ReceiptLineItem) -> Self {
        Self {
            description: v.description,
            total_cents: v.total_cents,
            quantity: v.quantity,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct StructuredReceipt {
    pub merchant: Option<String>,
    pub total_cents: Option<i64>,
    pub currency: Option<String>,
    /// `YYYY-MM-DD` calendar date.
    pub date: Option<String>,
    pub tax_cents: Option<i64>,
    pub suggested_category_id: Option<String>,
    pub line_items: Option<Vec<ReceiptLineItem>>,
}

impl From<StructuredReceipt> for StructuredReceiptDto {
    fn from(v: StructuredReceipt) -> Self {
        Self {
            merchant: v.merchant,
            total_cents: v.total_cents,
            currency: v.currency,
            date: v.date,
            tax_cents: v.tax_cents,
            suggested_category_id: v.suggested_category_id,
            line_items: v
                .line_items
                .map(|items| items.into_iter().map(Into::into).collect()),
        }
    }
}

/// Reserved for Task 12 (income document scanning). Defined here so the
/// `ScanProvider` trait is symmetric across receipts + income docs;
/// Task 12 supplies the body of `extract_income_doc`.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct StructuredIncomeDoc {
    pub source: Option<String>,
    pub amount_cents: Option<i64>,
    pub currency: Option<String>,
    pub date: Option<String>,
    pub reference: Option<String>,
    pub suggested_category_id: Option<String>,
}

impl From<StructuredIncomeDoc> for StructuredIncomeDocDto {
    fn from(v: StructuredIncomeDoc) -> Self {
        Self {
            source: v.source,
            amount_cents: v.amount_cents,
            currency: v.currency,
            date: v.date,
            reference: v.reference,
            suggested_category_id: v.suggested_category_id,
        }
    }
}

/// Classification surface for the auto-detect extractor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScannedKind {
    Expense,
    Income,
}

impl ScannedKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Expense => "expense",
            Self::Income => "income",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "expense" => Some(Self::Expense),
            "income" => Some(Self::Income),
            _ => None,
        }
    }
}

/// Confidence band the model reports alongside its classification.
/// Cheap signal we surface on the review screen so the user knows when
/// to look twice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScanConfidence {
    High,
    Medium,
    Low,
}

impl ScanConfidence {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::High => "high",
            Self::Medium => "medium",
            Self::Low => "low",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "high" => Some(Self::High),
            "medium" | "med" => Some(Self::Medium),
            "low" => Some(Self::Low),
            _ => None,
        }
    }
}

/// Unified shape from the auto-detect extractor. Carries the
/// classification plus the union of receipt + income-doc fields.
#[derive(Debug, Clone, PartialEq)]
pub struct ScannedDocument {
    pub kind: ScannedKind,
    pub title: Option<String>,
    pub amount_cents: Option<i64>,
    pub currency: Option<String>,
    pub date: Option<String>,
    pub tax_cents: Option<i64>,
    pub reference: Option<String>,
    pub line_items: Option<Vec<ReceiptLineItem>>,
    pub confidence: Option<ScanConfidence>,
}

impl From<ScannedDocument> for ScannedDocumentDto {
    fn from(v: ScannedDocument) -> Self {
        Self {
            kind: v.kind.as_str().to_string(),
            title: v.title,
            amount_cents: v.amount_cents,
            currency: v.currency,
            date: v.date,
            tax_cents: v.tax_cents,
            reference: v.reference,
            line_items: v
                .line_items
                .map(|items| items.into_iter().map(Into::into).collect()),
            confidence: v.confidence.map(|c| c.as_str().to_string()),
        }
    }
}
