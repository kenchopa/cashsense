//! AI insight commands.
//!
//! `insight_generate` builds an aggregated [`InsightRequest`] from the
//! repo aggregations, hands it to the active [`InsightProvider`] (Claude
//! when configured, stub otherwise), then upserts the result into
//! `ai_insights`. PRD §15 hard rule: only aggregates leave the app —
//! see the privacy comment near the request assembly.
//!
//! `insight_get_cached` reads from the same table; the dashboard /
//! overview screens call this on every render to surface the most
//! recent insight without re-triggering generation.
//!
//! `ai_set_api_key` mirrors `ocr_set_api_key`: it writes the key to the
//! chmod-0600 secrets file. The key never round-trips to the frontend.

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::ai::provider::{current_provider, set_api_key};
use crate::ai::{
    CategoryBucketAggregate, InsightRequest, PeriodTotals, RecurringSummary,
};
use crate::db::{Db, LOCAL_USER_ID};
use crate::dto::AiInsightDto;
use crate::repo::{
    self,
    models::{NewInsight, Period, PeriodType},
};
use crate::rpc_error::{RpcError, RpcResult};

fn parse_period_type(raw: &str) -> RpcResult<PeriodType> {
    match raw {
        "day" => Ok(PeriodType::Day),
        "month" => Ok(PeriodType::Month),
        "year" => Ok(PeriodType::Year),
        _ => Err(RpcError::Validation(format!(
            "invalid periodType '{raw}'"
        ))),
    }
}

fn validate_iso_date(s: &str, field: &str) -> RpcResult<()> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .map(|_| ())
        .map_err(|_| RpcError::Validation(format!("{field} must be YYYY-MM-DD, got '{s}'")))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InsightPeriodInput {
    pub period_type: String,
    pub period_start: String,
    pub period_end: String,
}

impl InsightPeriodInput {
    fn validated(&self) -> RpcResult<PeriodType> {
        let pt = parse_period_type(&self.period_type)?;
        if self.period_start.is_empty() || self.period_end.is_empty() {
            return Err(RpcError::Validation(
                "periodStart and periodEnd are required".into(),
            ));
        }
        validate_iso_date(&self.period_start, "periodStart")?;
        validate_iso_date(&self.period_end, "periodEnd")?;
        Ok(pt)
    }
}

#[tauri::command]
pub async fn insight_generate(
    app: AppHandle,
    db: State<'_, Db>,
    period: InsightPeriodInput,
) -> RpcResult<AiInsightDto> {
    let pt = period.validated()?;

    // --- Fetch aggregates from the repo. ---
    let user = repo::users::get_by_id(db.pool(), LOCAL_USER_ID).await?;
    let currency = user.default_currency.clone();

    let totals = fetch_totals(db.pool(), &pt, &period.period_start).await?;

    let period_enum = period_for_breakdown(&pt, &period.period_start)?;
    let breakdown_rows =
        repo::aggregations::category_breakdown(db.pool(), LOCAL_USER_ID, period_enum).await?;
    let category_breakdown: Vec<CategoryBucketAggregate> = breakdown_rows
        .into_iter()
        .filter(|b| b.currency == currency)
        .map(|b| CategoryBucketAggregate {
            category_name: b
                .category_name
                .unwrap_or_else(|| "Uncategorised".to_string()),
            kind: b.kind,
            total_cents: b.total_cents,
        })
        .collect();

    let previous_period_totals = fetch_previous_totals(db.pool(), &pt, &period.period_start)
        .await
        .ok();

    let recurring_summary = fetch_recurring_summary(db.pool()).await.ok();

    // PRD §15: only aggregates leave the app. Individual transactions
    // must NEVER be included. The `InsightRequest` type's shape is the
    // structural guarantee; see `ai/mod.rs` privacy_tests for the
    // sentinel-string check that backs this up.
    let request = InsightRequest {
        period_type: pt,
        period_start: period.period_start.clone(),
        period_end: period.period_end.clone(),
        currency: currency.clone(),
        totals,
        category_breakdown,
        previous_period_totals,
        recurring_summary,
    };

    let provider = current_provider(&app, &db).await?;
    let response = provider.generate(request).await?;

    let payload_json = serde_json::to_string(&response).map_err(|e| {
        RpcError::Internal(format!("serialise InsightResponse: {e}"))
    })?;
    let provider_label = if user
        .settings_json
        .contains("\"provider\":\"anthropic\"")
    {
        "anthropic".to_string()
    } else {
        "stub".to_string()
    };

    let row = repo::insights::upsert(
        db.pool(),
        NewInsight {
            user_id: LOCAL_USER_ID.to_string(),
            period_type: pt,
            period_start: period.period_start,
            period_end: period.period_end,
            payload_json,
            provider: provider_label,
        },
    )
    .await?;
    Ok(row.into())
}

#[tauri::command]
pub async fn insight_get_cached(
    db: State<'_, Db>,
    period: InsightPeriodInput,
) -> RpcResult<Option<AiInsightDto>> {
    let pt = parse_period_type(&period.period_type)?;
    let row = repo::insights::get_cached(
        db.pool(),
        LOCAL_USER_ID,
        pt,
        &period.period_start,
        &period.period_end,
    )
    .await?;
    Ok(row.map(Into::into))
}

#[tauri::command]
pub async fn ai_set_api_key(
    app: AppHandle,
    provider: String,
    api_key: String,
) -> RpcResult<()> {
    if provider.trim().is_empty() {
        return Err(RpcError::Validation("provider is empty".into()));
    }
    if api_key.trim().is_empty() {
        return Err(RpcError::Validation("apiKey is empty".into()));
    }
    set_api_key(&app, &provider, &api_key).await?;
    Ok(())
}

// ---------- Internal helpers ----------

async fn fetch_totals(
    pool: &sqlx::SqlitePool,
    pt: &PeriodType,
    period_start: &str,
) -> RpcResult<PeriodTotals> {
    // Note: `period_end` is intentionally not consumed here. The repo
    // computes its own period bounds from the period type + start
    // date, so passing the end string in would be redundant.
    match pt {
        PeriodType::Day => {
            let s = repo::aggregations::summary_for_day(pool, LOCAL_USER_ID, period_start).await?;
            Ok(PeriodTotals {
                income_cents: s.income_cents,
                expense_cents: s.expense_cents,
                net_cents: s.net_cents,
                transaction_count: s.count,
            })
        }
        PeriodType::Month => {
            let (year, month) = year_month_from_start(period_start)?;
            let s = repo::aggregations::summary_for_month(pool, LOCAL_USER_ID, year, month).await?;
            Ok(PeriodTotals {
                income_cents: s.income_cents,
                expense_cents: s.expense_cents,
                net_cents: s.net_cents,
                transaction_count: s.count,
            })
        }
        PeriodType::Year => {
            let year = year_from_start(period_start)?;
            let s = repo::aggregations::summary_for_year(pool, LOCAL_USER_ID, year).await?;
            Ok(PeriodTotals {
                income_cents: s.income_cents,
                expense_cents: s.expense_cents,
                net_cents: s.net_cents,
                transaction_count: s.count,
            })
        }
    }
}

async fn fetch_previous_totals(
    pool: &sqlx::SqlitePool,
    pt: &PeriodType,
    period_start: &str,
) -> RpcResult<PeriodTotals> {
    let prev_start = match pt {
        PeriodType::Day => {
            let d = NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
                .map_err(|e| RpcError::Validation(format!("periodStart: {e}")))?;
            (d - chrono::Duration::days(1)).format("%Y-%m-%d").to_string()
        }
        PeriodType::Month => {
            let (y, m) = year_month_from_start(period_start)?;
            let (py, pm) = if m == 1 { (y - 1, 12) } else { (y, m - 1) };
            format!("{py:04}-{pm:02}-01")
        }
        PeriodType::Year => {
            let y = year_from_start(period_start)?;
            format!("{:04}-01-01", y - 1)
        }
    };
    fetch_totals(pool, pt, &prev_start).await
}

async fn fetch_recurring_summary(pool: &sqlx::SqlitePool) -> RpcResult<RecurringSummary> {
    let upcoming = repo::aggregations::recurring_upcoming(pool, LOCAL_USER_ID, 30).await?;
    let upcoming_count = upcoming.len() as i64;
    let upcoming_total_cents: i64 = upcoming.iter().map(|u| u.projected_amount_cents).sum();
    Ok(RecurringSummary {
        upcoming_count,
        upcoming_total_cents,
    })
}

fn period_for_breakdown(pt: &PeriodType, period_start: &str) -> RpcResult<Period> {
    match pt {
        PeriodType::Day => Ok(Period::Day(period_start.to_string())),
        PeriodType::Month => {
            let (y, m) = year_month_from_start(period_start)?;
            Ok(Period::Month(y, m))
        }
        PeriodType::Year => {
            let y = year_from_start(period_start)?;
            Ok(Period::Year(y))
        }
    }
}

fn year_month_from_start(start: &str) -> RpcResult<(i32, u32)> {
    let d = NaiveDate::parse_from_str(start, "%Y-%m-%d")
        .map_err(|e| RpcError::Validation(format!("periodStart: {e}")))?;
    Ok((
        d.format("%Y").to_string().parse::<i32>().unwrap_or(0),
        d.format("%m").to_string().parse::<u32>().unwrap_or(0),
    ))
}

fn year_from_start(start: &str) -> RpcResult<i32> {
    let d = NaiveDate::parse_from_str(start, "%Y-%m-%d")
        .map_err(|e| RpcError::Validation(format!("periodStart: {e}")))?;
    Ok(d.format("%Y").to_string().parse::<i32>().unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    async fn fresh_db() -> Db {
        Db::open_in_memory().await.expect("in-memory db")
    }

    #[tokio::test]
    async fn year_month_from_start_parses() {
        let (y, m) = year_month_from_start("2026-05-01").unwrap();
        assert_eq!(y, 2026);
        assert_eq!(m, 5);
    }

    #[tokio::test]
    async fn year_from_start_parses() {
        let y = year_from_start("2026-05-01").unwrap();
        assert_eq!(y, 2026);
    }

    #[tokio::test]
    async fn fetch_totals_zero_on_empty_db() {
        let db = fresh_db().await;
        let totals = fetch_totals(db.pool(), &PeriodType::Month, "2026-05-01")
            .await
            .unwrap();
        assert_eq!(totals.income_cents, 0);
        assert_eq!(totals.expense_cents, 0);
        assert_eq!(totals.transaction_count, 0);
    }

    #[tokio::test]
    async fn fetch_recurring_summary_zero_on_empty_db() {
        let db = fresh_db().await;
        let r = fetch_recurring_summary(db.pool()).await.unwrap();
        assert_eq!(r.upcoming_count, 0);
        assert_eq!(r.upcoming_total_cents, 0);
    }

    #[tokio::test]
    async fn period_input_validation_rejects_invalid() {
        let bad = InsightPeriodInput {
            period_type: "fortnight".into(),
            period_start: "2026-05-01".into(),
            period_end: "2026-05-31".into(),
        };
        assert!(matches!(bad.validated(), Err(RpcError::Validation(_))));

        let empty_dates = InsightPeriodInput {
            period_type: "month".into(),
            period_start: "".into(),
            period_end: "".into(),
        };
        assert!(matches!(
            empty_dates.validated(),
            Err(RpcError::Validation(_))
        ));

        let bad_date = InsightPeriodInput {
            period_type: "month".into(),
            period_start: "2026-13-01".into(),
            period_end: "2026-05-31".into(),
        };
        assert!(matches!(bad_date.validated(), Err(RpcError::Validation(_))));
    }

    #[tokio::test]
    async fn cache_roundtrip_via_repo_upsert() {
        // Exercises the path insight_generate uses after the provider
        // returns: upsert payload_json, then read it back via the same
        // cache helper that `insight_get_cached` calls. We avoid
        // calling the command function directly (it needs AppHandle).
        let db = fresh_db().await;

        let payload = serde_json::json!({
            "headline": "Stub headline.",
            "body": "Stub body.",
            "tone": "constructive",
            "suggestions": [],
            "flags": []
        });
        let payload_json = serde_json::to_string(&payload).unwrap();

        let row = repo::insights::upsert(
            db.pool(),
            NewInsight {
                user_id: LOCAL_USER_ID.to_string(),
                period_type: PeriodType::Month,
                period_start: "2026-05-01".into(),
                period_end: "2026-05-31".into(),
                payload_json: payload_json.clone(),
                provider: "stub".into(),
            },
        )
        .await
        .unwrap();
        assert_eq!(row.payload_json, payload_json);

        let cached = repo::insights::get_cached(
            db.pool(),
            LOCAL_USER_ID,
            PeriodType::Month,
            "2026-05-01",
            "2026-05-31",
        )
        .await
        .unwrap()
        .expect("cached row exists");
        assert_eq!(cached.payload_json, payload_json);
        assert_eq!(cached.provider, "stub");
    }
}
