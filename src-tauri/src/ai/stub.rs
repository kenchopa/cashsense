//! Deterministic stub `InsightProvider` for dev work without an API key.
//!
//! Wired by `provider::current_provider` whenever the user's settings say
//! `ai.provider = "off"` is upgraded to "anthropic" but no key is stored
//! yet, OR explicitly during tests. The response is intentionally bland
//! but on-tone so the dashboard renders something plausible.

use async_trait::async_trait;

use super::error::AiError;
use super::types::{InsightRequest, InsightResponse};
use super::InsightProvider;

#[derive(Debug, Default, Clone)]
pub struct StubProvider;

#[async_trait]
impl InsightProvider for StubProvider {
    async fn generate(&self, _request: InsightRequest) -> Result<InsightResponse, AiError> {
        Ok(InsightResponse {
            headline: "Tracking nicely.".into(),
            body: "Income exceeded expenses this period; that's great. Keep an eye on subscription growth.".into(),
            tone: "constructive".into(),
            suggestions: vec!["Review subscription costs.".into()],
            flags: vec![],
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::types::{PeriodTotals};
    use crate::repo::models::PeriodType;

    #[tokio::test]
    async fn stub_returns_expected_response() {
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
            category_breakdown: vec![],
            previous_period_totals: None,
            recurring_summary: None,
        };
        let r = StubProvider.generate(req).await.expect("stub succeeds");
        assert_eq!(r.headline, "Tracking nicely.");
        assert_eq!(r.tone, "constructive");
        assert_eq!(r.suggestions.len(), 1);
        assert!(r.flags.is_empty());
    }
}
