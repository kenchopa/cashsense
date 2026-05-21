//! Plain-Rust row types returned from the repository layer.
//!
//! These are the *internal* shapes. Task 3 (api-boundary) wraps these in
//! serde DTOs for the Tauri IPC surface; it should not expose these
//! directly to the frontend because field names / ordering may evolve.

use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct User {
    pub id: String,
    pub display_name: String,
    pub default_currency: String,
    pub created_at: String,
    pub settings_json: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CategoryKind {
    Income,
    Expense,
    Both,
}

impl CategoryKind {
    pub fn as_str(self) -> &'static str {
        match self {
            CategoryKind::Income => "income",
            CategoryKind::Expense => "expense",
            CategoryKind::Both => "both",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "income" => Some(CategoryKind::Income),
            "expense" => Some(CategoryKind::Expense),
            "both" => Some(CategoryKind::Both),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct Category {
    pub id: String,
    pub user_id: String,
    pub name: String,
    /// One of `income`, `expense`, `both`.
    pub kind: String,
    pub is_default: i64,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewCategory {
    pub user_id: String,
    pub name: String,
    pub kind: CategoryKind,
    pub icon: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CategoryPatch {
    pub name: Option<String>,
    pub kind: Option<CategoryKind>,
    pub icon: Option<Option<String>>,
    pub color: Option<Option<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TransactionKind {
    Income,
    Expense,
}

impl TransactionKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TransactionKind::Income => "income",
            TransactionKind::Expense => "expense",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "income" => Some(TransactionKind::Income),
            "expense" => Some(TransactionKind::Expense),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct Transaction {
    pub id: String,
    pub user_id: String,
    pub kind: String,
    pub title: String,
    pub amount_cents: i64,
    pub currency: String,
    pub date: String,
    pub category_id: Option<String>,
    pub merchant_or_source: Option<String>,
    pub payment_method: Option<String>,
    pub notes: Option<String>,
    pub attachment_id: Option<String>,
    pub is_recurring: i64,
    pub recurring_schedule_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewTransaction {
    pub user_id: String,
    pub kind: TransactionKind,
    pub title: String,
    pub amount_cents: i64,
    pub currency: String,
    pub date: String,
    pub category_id: Option<String>,
    pub merchant_or_source: Option<String>,
    pub payment_method: Option<String>,
    pub notes: Option<String>,
    pub attachment_id: Option<String>,
    pub is_recurring: bool,
    pub recurring_schedule_id: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TransactionPatch {
    pub kind: Option<TransactionKind>,
    pub title: Option<String>,
    pub amount_cents: Option<i64>,
    pub currency: Option<String>,
    pub date: Option<String>,
    pub category_id: Option<Option<String>>,
    pub merchant_or_source: Option<Option<String>>,
    pub payment_method: Option<Option<String>>,
    pub notes: Option<Option<String>>,
    pub attachment_id: Option<Option<String>>,
    pub is_recurring: Option<bool>,
    pub recurring_schedule_id: Option<Option<String>>,
}

/// Search/list filter for transactions. Every field is optional —
/// `None` means "no constraint". The repository builds a parameterised
/// query with `WHERE` clauses for whichever fields are populated.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TransactionFilter {
    pub user_id: String,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub amount_min_cents: Option<i64>,
    pub amount_max_cents: Option<i64>,
    pub kind: Option<TransactionKind>,
    pub category_ids: Option<Vec<String>>,
    pub merchant_query: Option<String>,
    pub payment_method: Option<String>,
    pub has_attachment: Option<bool>,
    pub is_recurring: Option<bool>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct Attachment {
    pub id: String,
    pub user_id: String,
    pub relative_path: String,
    pub mime_type: String,
    pub bytes: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewAttachment {
    pub user_id: String,
    pub relative_path: String,
    pub mime_type: String,
    pub bytes: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Frequency {
    /// Every `interval` days (first-class). Semantically the same as
    /// `Custom` with `interval` days, but exposed as a named option for
    /// clearer UX and so the materializer can pick a tighter horizon.
    Daily,
    Weekly,
    Monthly,
    Yearly,
    /// `interval` is interpreted as "every N days" for `Custom`.
    Custom,
}

impl Frequency {
    pub fn as_str(self) -> &'static str {
        match self {
            Frequency::Daily => "daily",
            Frequency::Weekly => "weekly",
            Frequency::Monthly => "monthly",
            Frequency::Yearly => "yearly",
            Frequency::Custom => "custom",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "daily" => Some(Frequency::Daily),
            "weekly" => Some(Frequency::Weekly),
            "monthly" => Some(Frequency::Monthly),
            "yearly" => Some(Frequency::Yearly),
            "custom" => Some(Frequency::Custom),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct RecurringSchedule {
    pub id: String,
    pub user_id: String,
    pub transaction_template_id: String,
    pub frequency: String,
    pub interval: i64,
    pub start_date: String,
    pub end_date: Option<String>,
    pub next_due_date: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewSchedule {
    pub user_id: String,
    pub transaction_template_id: String,
    pub frequency: Frequency,
    pub interval: i64,
    pub start_date: String,
    pub end_date: Option<String>,
    pub next_due_date: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PeriodType {
    Day,
    Month,
    Year,
}

impl PeriodType {
    pub fn as_str(self) -> &'static str {
        match self {
            PeriodType::Day => "day",
            PeriodType::Month => "month",
            PeriodType::Year => "year",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct AiInsight {
    pub id: String,
    pub user_id: String,
    pub period_type: String,
    pub period_start: String,
    pub period_end: String,
    pub payload_json: String,
    pub provider: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewInsight {
    pub user_id: String,
    pub period_type: PeriodType,
    pub period_start: String,
    pub period_end: String,
    pub payload_json: String,
    pub provider: String,
}

// ---- Aggregation result shapes ----

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DaySummary {
    pub date: String,
    pub income_cents: i64,
    pub expense_cents: i64,
    pub net_cents: i64,
    pub count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DailyPoint {
    pub date: String,
    pub income_cents: i64,
    pub expense_cents: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MonthSummary {
    pub year: i32,
    pub month: u32,
    pub income_cents: i64,
    pub expense_cents: i64,
    pub net_cents: i64,
    pub count: i64,
    pub daily_breakdown: Vec<DailyPoint>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MonthlyPoint {
    pub year: i32,
    pub month: u32,
    pub income_cents: i64,
    pub expense_cents: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct YearSummary {
    pub year: i32,
    pub income_cents: i64,
    pub expense_cents: i64,
    pub net_cents: i64,
    pub count: i64,
    pub monthly_breakdown: Vec<MonthlyPoint>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CategoryBucket {
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    /// Transaction kind for this bucket (`income` | `expense`). Always
    /// present — a transaction always has a kind even if its category
    /// was deleted (`category_id IS NULL`).
    pub kind: String,
    /// Currency of the transactions in this bucket. The MVP only
    /// aggregates one currency at a time; mixed-currency buckets are
    /// flagged via the `has_mixed_currency` field on the parent result.
    pub currency: String,
    pub total_cents: i64,
    pub transaction_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpcomingRecurring {
    pub schedule: RecurringSchedule,
    /// Next occurrence at or after "now" within the requested window.
    pub next_due_date: String,
    /// Projected amount in cents, copied from the template transaction.
    pub projected_amount_cents: i64,
}

/// Period descriptor used by `category_breakdown`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Period {
    /// `YYYY-MM-DD`.
    Day(String),
    /// `(year, month)` with month 1..=12.
    Month(i32, u32),
    /// `year`.
    Year(i32),
    /// Inclusive `(from, to)` `YYYY-MM-DD` range.
    Range { from: String, to: String },
}
