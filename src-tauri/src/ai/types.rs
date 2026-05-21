//! Provider-agnostic shapes for the AI insight pipeline.
//!
//! `InsightRequest` is the load-bearing privacy boundary (PRD §15). It
//! intentionally contains ONLY aggregates: sums, counts, category-level
//! breakdowns, and deltas. Individual transactions, raw notes, raw
//! titles, and raw merchant strings MUST NEVER appear here. If you find
//! yourself adding a field that carries free-text user data, stop and
//! re-read PRD §15.
//!
//! `InsightResponse` matches PRD §21's canonical insight shape; the
//! cached row in `ai_insights.payload_json` is exactly this object
//! serialized as JSON.

use serde::{Deserialize, Serialize};

use crate::repo::models::PeriodType;

/// Aggregated totals for a period.
///
/// PRD §15: every field below is a sum/count over the period — there is
/// no way to reconstruct an individual transaction from this struct.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodTotals {
    pub income_cents: i64,
    pub expense_cents: i64,
    pub net_cents: i64,
    pub transaction_count: i64,
}

/// One bucket of the category breakdown for the period.
///
/// Carries the category NAME (user-defined label), the kind, and the
/// total cents in that bucket — no per-transaction data.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryBucketAggregate {
    pub category_name: String,
    /// `income` | `expense` | `both` | `uncategorised`.
    pub kind: String,
    pub total_cents: i64,
}

/// Summary of the user's recurring schedule load for the next 30 days.
///
/// Counts + sums only — no individual schedule references.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringSummary {
    pub upcoming_count: i64,
    pub upcoming_total_cents: i64,
}

/// Input payload handed to an `InsightProvider`.
///
/// PRD §15: only aggregates leave the app. Individual transactions must
/// NEVER be included.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InsightRequest {
    pub period_type: PeriodType,
    pub period_start: String,
    pub period_end: String,
    pub currency: String,
    pub totals: PeriodTotals,
    pub category_breakdown: Vec<CategoryBucketAggregate>,
    pub previous_period_totals: Option<PeriodTotals>,
    pub recurring_summary: Option<RecurringSummary>,
}

/// Structured insight returned by an `InsightProvider`.
///
/// Matches the canonical JSON shape from PRD §21.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InsightResponse {
    /// One-line summary, friendly tone.
    pub headline: String,
    /// 2–4 sentences explaining the period.
    pub body: String,
    /// `constructive` | `celebratory` | `cautionary`.
    pub tone: String,
    /// 0–3 short, actionable suggestions.
    pub suggestions: Vec<String>,
    /// e.g. "high_subscriptions", "no_savings", "above_avg_spend".
    pub flags: Vec<String>,
}
