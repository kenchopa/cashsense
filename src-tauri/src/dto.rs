//! Data transfer objects — the stable IPC boundary.
//!
//! Repository structs use SQLite-shaped fields (`i64` booleans, snake_case),
//! which is great for the data layer but wrong for the frontend. Every DTO
//! here:
//!
//!   * exposes booleans as `bool` (with explicit `i64 → bool` conversions),
//!   * uses `Option<T>` for nullable columns,
//!   * serialises field names as camelCase via `serde(rename_all)`,
//!   * is a separate type from the repo struct, so DB shape changes can be
//!     absorbed in one place without rippling to TypeScript.
//!
//! Dates are ISO-8601 strings — `YYYY-MM-DD` for calendar dates, RFC-3339
//! for timestamps. The repo stores them as TEXT already, so DTO conversion
//! is just a rename.

use serde::{Deserialize, Serialize};

use crate::repo::models::{
    AiInsight, Attachment, CategoryBucket, Category, DailyPoint, DaySummary, MonthSummary,
    MonthlyPoint, Period, RecurringSchedule, Transaction, UpcomingRecurring, YearSummary,
};

// ---------- Categories ----------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryDto {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub kind: String,
    pub is_default: bool,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub created_at: String,
}

impl From<Category> for CategoryDto {
    fn from(c: Category) -> Self {
        Self {
            id: c.id,
            user_id: c.user_id,
            name: c.name,
            kind: c.kind,
            is_default: c.is_default != 0,
            icon: c.icon,
            color: c.color,
            created_at: c.created_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewCategoryInput {
    pub name: String,
    pub kind: String,
    pub icon: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CategoryPatchInput {
    pub name: Option<String>,
    pub kind: Option<String>,
    /// Double-`Option` so the frontend can distinguish "leave alone" (absent)
    /// from "clear" (`null`). We serialise the inner `Option<String>` as
    /// `null` when present-and-empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Option<String>>,
}

// ---------- Transactions ----------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionDto {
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
    pub is_recurring: bool,
    pub recurring_schedule_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl From<Transaction> for TransactionDto {
    fn from(t: Transaction) -> Self {
        Self {
            id: t.id,
            user_id: t.user_id,
            kind: t.kind,
            title: t.title,
            amount_cents: t.amount_cents,
            currency: t.currency,
            date: t.date,
            category_id: t.category_id,
            merchant_or_source: t.merchant_or_source,
            payment_method: t.payment_method,
            notes: t.notes,
            attachment_id: t.attachment_id,
            is_recurring: t.is_recurring != 0,
            recurring_schedule_id: t.recurring_schedule_id,
            created_at: t.created_at,
            updated_at: t.updated_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTransactionInput {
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
    #[serde(default)]
    pub is_recurring: bool,
    pub recurring_schedule_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TransactionPatchInput {
    pub kind: Option<String>,
    pub title: Option<String>,
    pub amount_cents: Option<i64>,
    pub currency: Option<String>,
    pub date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category_id: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merchant_or_source: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payment_method: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attachment_id: Option<Option<String>>,
    pub is_recurring: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurring_schedule_id: Option<Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TransactionFilterInput {
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub amount_min_cents: Option<i64>,
    pub amount_max_cents: Option<i64>,
    pub kind: Option<String>,
    pub category_ids: Option<Vec<String>>,
    pub merchant_query: Option<String>,
    pub payment_method: Option<String>,
    pub has_attachment: Option<bool>,
    pub is_recurring: Option<bool>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

// ---------- Attachments ----------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDto {
    pub id: String,
    pub user_id: String,
    pub relative_path: String,
    pub mime_type: String,
    pub bytes: i64,
    pub created_at: String,
}

impl From<Attachment> for AttachmentDto {
    fn from(a: Attachment) -> Self {
        Self {
            id: a.id,
            user_id: a.user_id,
            relative_path: a.relative_path,
            mime_type: a.mime_type,
            bytes: a.bytes,
            created_at: a.created_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewAttachmentInput {
    pub mime_type: String,
    /// Base64-encoded file bytes. The MVP caps this at 10 MiB.
    pub base64: String,
    /// Optional file extension hint (no leading dot). Used for disk filename;
    /// derived from `mime_type` when absent.
    pub file_extension: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentBytesDto {
    pub id: String,
    pub mime_type: String,
    pub bytes: i64,
    /// Base64-encoded file bytes. MVP only — Task 11+ may stream large files.
    pub base64: String,
}

/// Payload returned by `read_picked_file`. Mirrors the shape of
/// [`AttachmentBytesDto`] but is not tied to an `Attachment` row — the
/// renderer uses it as a one-shot "read these bytes from a user-picked
/// path" pipe.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedFileBytesDto {
    /// Base64-encoded file bytes. Capped at 10 MiB (same as attachments).
    pub bytes_base64: String,
    /// MIME type derived from the file extension.
    pub mime_type: String,
    pub byte_count: i64,
}

// ---------- Recurring schedules ----------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringScheduleDto {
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

impl From<RecurringSchedule> for RecurringScheduleDto {
    fn from(s: RecurringSchedule) -> Self {
        Self {
            id: s.id,
            user_id: s.user_id,
            transaction_template_id: s.transaction_template_id,
            frequency: s.frequency,
            interval: s.interval,
            start_date: s.start_date,
            end_date: s.end_date,
            next_due_date: s.next_due_date,
            created_at: s.created_at,
        }
    }
}

/// Payload accepted by the `recurring_create` command.
///
/// The transaction template referenced by `transaction_template_id`
/// must already exist (the frontend creates it via `tx_create` first,
/// then chains this call). After insertion, the same template row's
/// `recurring_schedule_id` is updated to point back at the new
/// schedule — a single round-trip from the frontend's perspective.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRecurringScheduleInput {
    pub transaction_template_id: String,
    pub frequency: String,
    pub interval: i64,
    pub start_date: String,
    pub end_date: Option<String>,
    pub next_due_date: String,
}

/// Patch payload accepted by `recurring_update`.
///
/// Every field is optional — fields left as `None` are not touched.
/// `end_date` is a double-`Option` so the frontend can distinguish
/// "leave alone" (absent) from "clear to null" (`null` in the JSON).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RecurringSchedulePatchInput {
    pub frequency: Option<String>,
    pub interval: Option<i64>,
    pub start_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_date: Option<Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpcomingRecurringDto {
    pub schedule: RecurringScheduleDto,
    pub next_due_date: String,
    pub projected_amount_cents: i64,
}

impl From<UpcomingRecurring> for UpcomingRecurringDto {
    fn from(u: UpcomingRecurring) -> Self {
        Self {
            schedule: u.schedule.into(),
            next_due_date: u.next_due_date,
            projected_amount_cents: u.projected_amount_cents,
        }
    }
}

// ---------- Aggregations ----------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaySummaryDto {
    pub date: String,
    pub income_cents: i64,
    pub expense_cents: i64,
    pub net_cents: i64,
    pub count: i64,
}

impl From<DaySummary> for DaySummaryDto {
    fn from(s: DaySummary) -> Self {
        Self {
            date: s.date,
            income_cents: s.income_cents,
            expense_cents: s.expense_cents,
            net_cents: s.net_cents,
            count: s.count,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyPointDto {
    pub date: String,
    pub income_cents: i64,
    pub expense_cents: i64,
}

impl From<DailyPoint> for DailyPointDto {
    fn from(p: DailyPoint) -> Self {
        Self {
            date: p.date,
            income_cents: p.income_cents,
            expense_cents: p.expense_cents,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthSummaryDto {
    pub year: i32,
    pub month: u32,
    pub income_cents: i64,
    pub expense_cents: i64,
    pub net_cents: i64,
    pub count: i64,
    pub daily_breakdown: Vec<DailyPointDto>,
}

impl From<MonthSummary> for MonthSummaryDto {
    fn from(s: MonthSummary) -> Self {
        Self {
            year: s.year,
            month: s.month,
            income_cents: s.income_cents,
            expense_cents: s.expense_cents,
            net_cents: s.net_cents,
            count: s.count,
            daily_breakdown: s.daily_breakdown.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthlyPointDto {
    pub year: i32,
    pub month: u32,
    pub income_cents: i64,
    pub expense_cents: i64,
}

impl From<MonthlyPoint> for MonthlyPointDto {
    fn from(p: MonthlyPoint) -> Self {
        Self {
            year: p.year,
            month: p.month,
            income_cents: p.income_cents,
            expense_cents: p.expense_cents,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YearSummaryDto {
    pub year: i32,
    pub income_cents: i64,
    pub expense_cents: i64,
    pub net_cents: i64,
    pub count: i64,
    pub monthly_breakdown: Vec<MonthlyPointDto>,
}

impl From<YearSummary> for YearSummaryDto {
    fn from(s: YearSummary) -> Self {
        Self {
            year: s.year,
            income_cents: s.income_cents,
            expense_cents: s.expense_cents,
            net_cents: s.net_cents,
            count: s.count,
            monthly_breakdown: s.monthly_breakdown.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryBucketDto {
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    /// Transaction kind (`income` | `expense`). See `repo::models::CategoryBucket`.
    pub kind: String,
    pub currency: String,
    pub total_cents: i64,
    pub transaction_count: i64,
}

impl From<CategoryBucket> for CategoryBucketDto {
    fn from(b: CategoryBucket) -> Self {
        Self {
            category_id: b.category_id,
            category_name: b.category_name,
            kind: b.kind,
            currency: b.currency,
            total_cents: b.total_cents,
            transaction_count: b.transaction_count,
        }
    }
}

/// Tagged DTO mirroring the internal [`Period`] enum.
///
/// `Period` itself is a plain Rust enum (no serde derives) so it can stay
/// out of the IPC vocabulary. The frontend speaks `PeriodInput`, which
/// serialises as one of:
///
///   * `{ "type": "day",   "date": "YYYY-MM-DD" }`
///   * `{ "type": "month", "year": 2024, "month": 5 }`
///   * `{ "type": "year",  "year": 2024 }`
///   * `{ "type": "range", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PeriodInput {
    Day {
        date: String,
    },
    Month {
        year: i32,
        month: u32,
    },
    Year {
        year: i32,
    },
    Range {
        from: String,
        to: String,
    },
}

impl From<PeriodInput> for Period {
    fn from(p: PeriodInput) -> Self {
        match p {
            PeriodInput::Day { date } => Period::Day(date),
            PeriodInput::Month { year, month } => Period::Month(year, month),
            PeriodInput::Year { year } => Period::Year(year),
            PeriodInput::Range { from, to } => Period::Range { from, to },
        }
    }
}

// ---------- Insights ----------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiInsightDto {
    pub id: String,
    pub user_id: String,
    pub period_type: String,
    pub period_start: String,
    pub period_end: String,
    pub payload_json: String,
    pub provider: String,
    pub created_at: String,
}

impl From<AiInsight> for AiInsightDto {
    fn from(i: AiInsight) -> Self {
        Self {
            id: i.id,
            user_id: i.user_id,
            period_type: i.period_type,
            period_start: i.period_start,
            period_end: i.period_end,
            payload_json: i.payload_json,
            provider: i.provider,
            created_at: i.created_at,
        }
    }
}

// ---------- Scan / OCR ----------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptLineItemDto {
    pub description: String,
    pub total_cents: i64,
    pub quantity: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StructuredReceiptDto {
    pub merchant: Option<String>,
    pub total_cents: Option<i64>,
    pub currency: Option<String>,
    pub date: Option<String>,
    pub tax_cents: Option<i64>,
    pub suggested_category_id: Option<String>,
    pub line_items: Option<Vec<ReceiptLineItemDto>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StructuredIncomeDocDto {
    pub source: Option<String>,
    pub amount_cents: Option<i64>,
    pub currency: Option<String>,
    pub date: Option<String>,
    pub reference: Option<String>,
    pub suggested_category_id: Option<String>,
}

/// Unified scan result from the auto-detect path. Carries both the
/// classification (`kind`) and the union of fields from receipts +
/// income docs. The frontend reads `kind` and pre-fills the review
/// form accordingly; users can override the kind in the review step.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedDocumentDto {
    /// `"expense"` or `"income"`. The model classifies based on the
    /// document content; if unsure it defaults to `"expense"` (the
    /// review screen lets the user flip it).
    pub kind: String,
    /// Merchant (expense) or payer / issuer name (income).
    pub title: Option<String>,
    pub amount_cents: Option<i64>,
    pub currency: Option<String>,
    pub date: Option<String>,
    /// Expense only — VAT / tax in minor units.
    pub tax_cents: Option<i64>,
    /// Income only — invoice / payslip number, if any.
    pub reference: Option<String>,
    /// Expense only.
    pub line_items: Option<Vec<ReceiptLineItemDto>>,
    /// Model's self-reported confidence: `"high" | "medium" | "low"`.
    pub confidence: Option<String>,
}

// ---------- Health ----------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthInfo {
    pub ok: bool,
    pub schema_version: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repo::models::{Category, Transaction};

    #[test]
    fn category_i64_default_round_trips_to_bool() {
        let row = Category {
            id: "c1".into(),
            user_id: "u".into(),
            name: "Salary".into(),
            kind: "income".into(),
            is_default: 1,
            icon: None,
            color: None,
            created_at: "2024-01-01T00:00:00Z".into(),
        };
        let dto: CategoryDto = row.into();
        assert!(dto.is_default);

        let row_off = Category {
            id: "c2".into(),
            user_id: "u".into(),
            name: "Custom".into(),
            kind: "expense".into(),
            is_default: 0,
            icon: None,
            color: None,
            created_at: "2024-01-01T00:00:00Z".into(),
        };
        let dto_off: CategoryDto = row_off.into();
        assert!(!dto_off.is_default);
    }

    #[test]
    fn transaction_is_recurring_i64_round_trips_to_bool() {
        let row = Transaction {
            id: "t".into(),
            user_id: "u".into(),
            kind: "expense".into(),
            title: "Rent".into(),
            amount_cents: 100_000,
            currency: "EUR".into(),
            date: "2024-05-01".into(),
            category_id: None,
            merchant_or_source: None,
            payment_method: None,
            notes: None,
            attachment_id: None,
            is_recurring: 1,
            recurring_schedule_id: None,
            created_at: "2024-05-01T00:00:00Z".into(),
            updated_at: "2024-05-01T00:00:00Z".into(),
        };
        let dto: TransactionDto = row.into();
        assert!(dto.is_recurring);
        assert_eq!(dto.amount_cents, 100_000);
    }

    fn sample_transaction_dto() -> TransactionDto {
        TransactionDto {
            id: "t-rt".into(),
            user_id: "u".into(),
            kind: "expense".into(),
            title: "Round trip".into(),
            amount_cents: 4_242,
            currency: "EUR".into(),
            date: "2026-05-18".into(),
            category_id: Some("c-1".into()),
            merchant_or_source: Some("Mart".into()),
            payment_method: Some("Card".into()),
            notes: Some("note".into()),
            attachment_id: None,
            is_recurring: true,
            recurring_schedule_id: Some("s-1".into()),
            created_at: "2026-05-18T00:00:00Z".into(),
            updated_at: "2026-05-18T00:00:00Z".into(),
        }
    }

    fn sample_category_dto() -> CategoryDto {
        CategoryDto {
            id: "c-rt".into(),
            user_id: "u".into(),
            name: "Groceries".into(),
            kind: "expense".into(),
            is_default: true,
            icon: Some("🛒".into()),
            color: Some("#abc".into()),
            created_at: "2026-01-01T00:00:00Z".into(),
        }
    }

    fn sample_recurring_dto() -> RecurringScheduleDto {
        RecurringScheduleDto {
            id: "s-rt".into(),
            user_id: "u".into(),
            transaction_template_id: "t-1".into(),
            frequency: "monthly".into(),
            interval: 2,
            start_date: "2026-01-01".into(),
            end_date: Some("2026-12-31".into()),
            next_due_date: "2026-02-01".into(),
            created_at: "2026-01-01T00:00:00Z".into(),
        }
    }

    fn sample_bucket_dto() -> CategoryBucketDto {
        CategoryBucketDto {
            category_id: None,
            category_name: None,
            kind: "expense".into(),
            currency: "EUR".into(),
            total_cents: 12_345,
            transaction_count: 7,
        }
    }

    fn sample_month_dto() -> MonthSummaryDto {
        MonthSummaryDto {
            year: 2026,
            month: 5,
            income_cents: 1,
            expense_cents: 2,
            net_cents: -1,
            count: 3,
            daily_breakdown: vec![DailyPointDto {
                date: "2026-05-18".into(),
                income_cents: 1,
                expense_cents: 2,
            }],
        }
    }

    fn sample_year_dto() -> YearSummaryDto {
        YearSummaryDto {
            year: 2026,
            income_cents: 100,
            expense_cents: 50,
            net_cents: 50,
            count: 4,
            monthly_breakdown: vec![MonthlyPointDto {
                year: 2026,
                month: 5,
                income_cents: 100,
                expense_cents: 50,
            }],
        }
    }

    fn sample_insight_dto() -> AiInsightDto {
        AiInsightDto {
            id: "ins-1".into(),
            user_id: "u".into(),
            period_type: "month".into(),
            period_start: "2026-05-01".into(),
            period_end: "2026-05-31".into(),
            payload_json: "{}".into(),
            provider: "stub".into(),
            created_at: "2026-05-18T00:00:00Z".into(),
        }
    }

    fn assert_json_round_trip<T>(value: T)
    where
        T: serde::Serialize + serde::de::DeserializeOwned + PartialEq + std::fmt::Debug,
    {
        let s = serde_json::to_string(&value).expect("serialise");
        let back: T = serde_json::from_str(&s).expect("deserialise");
        assert_eq!(value, back);
    }

    #[test]
    fn transaction_dto_round_trips_via_json() {
        assert_json_round_trip(sample_transaction_dto());
    }

    #[test]
    fn category_dto_round_trips_via_json() {
        assert_json_round_trip(sample_category_dto());
    }

    #[test]
    fn recurring_dto_round_trips_via_json() {
        assert_json_round_trip(sample_recurring_dto());
    }

    #[test]
    fn category_bucket_dto_round_trips_via_json() {
        assert_json_round_trip(sample_bucket_dto());
    }

    #[test]
    fn month_summary_dto_round_trips_via_json() {
        assert_json_round_trip(sample_month_dto());
    }

    #[test]
    fn year_summary_dto_round_trips_via_json() {
        assert_json_round_trip(sample_year_dto());
    }

    #[test]
    fn ai_insight_dto_round_trips_via_json() {
        assert_json_round_trip(sample_insight_dto());
    }

    #[test]
    fn period_input_round_trips_for_each_variant() {
        for value in [
            PeriodInput::Day { date: "2026-05-18".into() },
            PeriodInput::Month { year: 2026, month: 5 },
            PeriodInput::Year { year: 2026 },
            PeriodInput::Range { from: "2026-01-01".into(), to: "2026-12-31".into() },
        ] {
            assert_json_round_trip(value);
        }
    }

    #[test]
    fn transaction_dto_serialises_with_camel_case_and_iso_date() {
        let dto = TransactionDto {
            id: "t".into(),
            user_id: "u".into(),
            kind: "expense".into(),
            title: "Coffee".into(),
            amount_cents: 350,
            currency: "EUR".into(),
            date: "2024-05-18".into(),
            category_id: None,
            merchant_or_source: None,
            payment_method: None,
            notes: None,
            attachment_id: None,
            is_recurring: false,
            recurring_schedule_id: None,
            created_at: "2024-05-18T12:00:00Z".into(),
            updated_at: "2024-05-18T12:00:00Z".into(),
        };
        let v = serde_json::to_value(&dto).unwrap();
        assert_eq!(v["amountCents"], 350);
        assert_eq!(v["isRecurring"], false);
        assert_eq!(v["date"], "2024-05-18");
        assert_eq!(v["createdAt"], "2024-05-18T12:00:00Z");
        assert!(v.get("amount_cents").is_none());
    }
}
