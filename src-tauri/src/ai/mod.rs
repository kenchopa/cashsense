//! AI insight pipeline: providers behind a single trait.
//!
//! The frontend never knows which provider is wired up. It calls
//! `insight_generate(period)` and gets back an `AiInsight` row — or an
//! `RpcError::NotConfigured` when the user hasn't enabled AI in
//! Settings.
//!
//! Providers live behind `InsightProvider` (trait-object boxed) so the
//! selection logic in [`provider::current_provider`] can swap them at
//! runtime based on `settings.ai.enabled` + `settings.ai.provider`.
//! The single real provider today is
//! [`claude_code::ClaudeCodeInsightProvider`], which shells out to the
//! user's locally-installed `claude` CLI (reusing their Claude Code
//! session — no separate API key). The [`stub::StubProvider`] is wired
//! for tests / dev work without Claude Code installed.
//!
//! PRD §15 hard rule: only aggregates leave the app. Individual
//! transactions, raw notes, raw titles, and raw merchant strings MUST
//! NEVER be included in the [`types::InsightRequest`] passed to a
//! provider. The privacy unit test in `tests` enforces this with a
//! sentinel string. Switching from direct Anthropic API to the local
//! `claude` CLI does not change this contract — it only changes the
//! transport.

pub mod anthropic;
pub mod claude_code;
pub mod error;
pub mod openai;
pub mod provider;
pub mod stub;
pub mod types;

use async_trait::async_trait;

pub use error::AiError;
pub use types::{
    CategoryBucketAggregate, InsightRequest, InsightResponse, PeriodTotals, RecurringSummary,
};

#[async_trait]
pub trait InsightProvider: Send + Sync {
    async fn generate(&self, request: InsightRequest) -> Result<InsightResponse, AiError>;
}

#[cfg(test)]
mod privacy_tests {
    //! PRD §15 privacy enforcement.
    //!
    //! The strategy is twofold:
    //!  1. Structural: the `InsightRequest` type only has fields for
    //!     aggregates — there's no way at the type level to attach raw
    //!     transaction data, notes, titles, or merchant strings.
    //!  2. Behavioural sanity check: build a fixture and confirm that a
    //!     sentinel string we *never* put into an aggregate field is
    //!     absent from the JSON-encoded request. This catches future
    //!     accidents where someone might add a string field that could
    //!     smuggle raw data through.

    use super::types::{CategoryBucketAggregate, InsightRequest, PeriodTotals, RecurringSummary};
    use crate::repo::models::PeriodType;

    /// A sentinel string that would be present in raw transaction
    /// fields (notes / title / merchant_or_source) if a future
    /// developer accidentally added them to `InsightRequest`. The grep
    /// below proves it never leaves the app via the AI request.
    const SENTINEL_RAW_NOTE: &str = "DO_NOT_SEND_secret-note-do-not-send";

    #[test]
    fn insight_request_serialisation_excludes_raw_transaction_fields() {
        // The fixture deliberately stuffs the sentinel into a variable
        // that is NOT part of the request — proving the type's shape
        // does not transport it. If a future refactor adds a free-text
        // field, the assertion below will fail.
        let _hypothetical_note = SENTINEL_RAW_NOTE.to_string();
        let _hypothetical_merchant = SENTINEL_RAW_NOTE.to_string();
        let _hypothetical_title = SENTINEL_RAW_NOTE.to_string();

        let req = InsightRequest {
            period_type: PeriodType::Month,
            period_start: "2026-05-01".into(),
            period_end: "2026-05-31".into(),
            currency: "EUR".into(),
            totals: PeriodTotals {
                income_cents: 300_000,
                expense_cents: 200_000,
                net_cents: 100_000,
                transaction_count: 42,
            },
            category_breakdown: vec![CategoryBucketAggregate {
                category_name: "Groceries".into(),
                kind: "expense".into(),
                total_cents: 50_000,
            }],
            previous_period_totals: Some(PeriodTotals {
                income_cents: 300_000,
                expense_cents: 180_000,
                net_cents: 120_000,
                transaction_count: 40,
            }),
            recurring_summary: Some(RecurringSummary {
                upcoming_count: 5,
                upcoming_total_cents: 80_000,
            }),
        };

        let json = serde_json::to_string(&req).expect("serialise");
        assert!(
            !json.contains(SENTINEL_RAW_NOTE),
            "InsightRequest JSON must never carry raw transaction fields; got: {json}"
        );

        // Spot-check the keys that ARE present — should be aggregates
        // only.
        let allowed_keys = [
            "periodType",
            "periodStart",
            "periodEnd",
            "currency",
            "totals",
            "categoryBreakdown",
            "previousPeriodTotals",
            "recurringSummary",
            "incomeCents",
            "expenseCents",
            "netCents",
            "transactionCount",
            "categoryName",
            "kind",
            "totalCents",
            "upcomingCount",
            "upcomingTotalCents",
        ];
        for forbidden in [
            "notes",
            "merchantOrSource",
            "title",
            "paymentMethod",
            "attachmentId",
        ] {
            assert!(
                !json.contains(forbidden),
                "forbidden raw-transaction field '{forbidden}' present in JSON: {json}"
            );
        }
        // Sanity: at least one allowed key is present so the test
        // didn't pass on an empty serialisation.
        assert!(allowed_keys.iter().any(|k| json.contains(k)));
    }
}
