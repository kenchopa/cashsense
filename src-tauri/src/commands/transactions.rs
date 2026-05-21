//! Transaction commands plus aggregation reads used by the dashboard /
//! overview screens.

use chrono::NaiveDate;
use tauri::State;

use crate::db::{Db, LOCAL_USER_ID};
use crate::dto::{
    CategoryBucketDto, DaySummaryDto, MonthSummaryDto, NewTransactionInput, PeriodInput,
    TransactionDto, TransactionFilterInput, TransactionPatchInput, YearSummaryDto,
};
use crate::repo::{
    self,
    models::{NewTransaction, TransactionFilter, TransactionKind, TransactionPatch},
};
use crate::rpc_error::{RpcError, RpcResult};

fn parse_tx_kind(raw: &str) -> RpcResult<TransactionKind> {
    TransactionKind::parse(raw)
        .ok_or_else(|| RpcError::Validation(format!("invalid transaction kind '{raw}'")))
}

/// Strict ISO date check. The repo already enforces length, but parsing
/// here catches obvious mistakes (`"2024-13-40"`) at the boundary.
fn validate_iso_date(s: &str, field: &str) -> RpcResult<()> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .map(|_| ())
        .map_err(|_| RpcError::Validation(format!("{field} must be YYYY-MM-DD, got '{s}'")))
}

fn validate_currency(c: &str) -> RpcResult<()> {
    if c.len() != 3 || !c.chars().all(|ch| ch.is_ascii_alphabetic()) {
        return Err(RpcError::Validation(format!(
            "currency must be a 3-letter ISO-4217 code, got '{c}'"
        )));
    }
    Ok(())
}

fn validate_new_tx(input: &NewTransactionInput) -> RpcResult<()> {
    if input.title.trim().is_empty() {
        return Err(RpcError::Validation("title is empty".into()));
    }
    if input.amount_cents <= 0 {
        return Err(RpcError::Validation("amountCents must be > 0".into()));
    }
    validate_currency(&input.currency)?;
    validate_iso_date(&input.date, "date")?;
    Ok(())
}

#[tauri::command]
pub async fn tx_list(
    db: State<'_, Db>,
    filter: Option<TransactionFilterInput>,
) -> RpcResult<Vec<TransactionDto>> {
    let f = filter.unwrap_or_default();
    let kind = match f.kind {
        Some(k) => Some(parse_tx_kind(&k)?),
        None => None,
    };
    if let Some(d) = &f.date_from {
        validate_iso_date(d, "dateFrom")?;
    }
    if let Some(d) = &f.date_to {
        validate_iso_date(d, "dateTo")?;
    }
    let rows = repo::transactions::list(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.to_string(),
            date_from: f.date_from,
            date_to: f.date_to,
            amount_min_cents: f.amount_min_cents,
            amount_max_cents: f.amount_max_cents,
            kind,
            category_ids: f.category_ids,
            merchant_query: f.merchant_query,
            payment_method: f.payment_method,
            has_attachment: f.has_attachment,
            is_recurring: f.is_recurring,
            limit: f.limit,
            offset: f.offset,
        },
    )
    .await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

#[tauri::command]
pub async fn tx_get(db: State<'_, Db>, id: String) -> RpcResult<TransactionDto> {
    let row = repo::transactions::get(db.pool(), &id).await?;
    Ok(row.into())
}

#[tauri::command]
pub async fn tx_create(
    db: State<'_, Db>,
    input: NewTransactionInput,
) -> RpcResult<TransactionDto> {
    validate_new_tx(&input)?;
    let kind = parse_tx_kind(&input.kind)?;
    let created = repo::transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.to_string(),
            kind,
            title: input.title,
            amount_cents: input.amount_cents,
            currency: input.currency.to_ascii_uppercase(),
            date: input.date,
            category_id: input.category_id,
            merchant_or_source: input.merchant_or_source,
            payment_method: input.payment_method,
            notes: input.notes,
            attachment_id: input.attachment_id,
            is_recurring: input.is_recurring,
            recurring_schedule_id: input.recurring_schedule_id,
        },
    )
    .await?;
    Ok(created.into())
}

#[tauri::command]
pub async fn tx_update(
    db: State<'_, Db>,
    id: String,
    patch: TransactionPatchInput,
) -> RpcResult<TransactionDto> {
    let kind = match patch.kind {
        Some(k) => Some(parse_tx_kind(&k)?),
        None => None,
    };
    if let Some(t) = &patch.title {
        if t.trim().is_empty() {
            return Err(RpcError::Validation("title is empty".into()));
        }
    }
    if let Some(a) = patch.amount_cents {
        if a <= 0 {
            return Err(RpcError::Validation("amountCents must be > 0".into()));
        }
    }
    if let Some(c) = &patch.currency {
        validate_currency(c)?;
    }
    if let Some(d) = &patch.date {
        validate_iso_date(d, "date")?;
    }
    let currency = patch.currency.map(|c| c.to_ascii_uppercase());
    let updated = repo::transactions::update(
        db.pool(),
        &id,
        TransactionPatch {
            kind,
            title: patch.title,
            amount_cents: patch.amount_cents,
            currency,
            date: patch.date,
            category_id: patch.category_id,
            merchant_or_source: patch.merchant_or_source,
            payment_method: patch.payment_method,
            notes: patch.notes,
            attachment_id: patch.attachment_id,
            is_recurring: patch.is_recurring,
            recurring_schedule_id: patch.recurring_schedule_id,
        },
    )
    .await?;
    Ok(updated.into())
}

#[tauri::command]
pub async fn tx_delete(db: State<'_, Db>, id: String) -> RpcResult<()> {
    repo::transactions::delete(db.pool(), &id).await?;
    Ok(())
}

#[tauri::command]
pub async fn tx_search(
    db: State<'_, Db>,
    filter: TransactionFilterInput,
) -> RpcResult<Vec<TransactionDto>> {
    // Reuse `tx_list`'s validation + mapping by delegating.
    tx_list(db, Some(filter)).await
}

// ---------- Aggregations ----------

#[tauri::command]
pub async fn summary_day(db: State<'_, Db>, date: String) -> RpcResult<DaySummaryDto> {
    validate_iso_date(&date, "date")?;
    let s = repo::aggregations::summary_for_day(db.pool(), LOCAL_USER_ID, &date).await?;
    Ok(s.into())
}

#[tauri::command]
pub async fn summary_month(
    db: State<'_, Db>,
    year: i32,
    month: u32,
) -> RpcResult<MonthSummaryDto> {
    if !(1..=12).contains(&month) {
        return Err(RpcError::Validation(format!(
            "month must be 1..=12, got {month}"
        )));
    }
    let s = repo::aggregations::summary_for_month(db.pool(), LOCAL_USER_ID, year, month).await?;
    Ok(s.into())
}

#[tauri::command]
pub async fn summary_year(db: State<'_, Db>, year: i32) -> RpcResult<YearSummaryDto> {
    let s = repo::aggregations::summary_for_year(db.pool(), LOCAL_USER_ID, year).await?;
    Ok(s.into())
}

#[tauri::command]
pub async fn recent_transactions(
    db: State<'_, Db>,
    limit: Option<i64>,
) -> RpcResult<Vec<TransactionDto>> {
    let limit = limit.unwrap_or(10).clamp(1, 200);
    let rows =
        repo::aggregations::recent_transactions(db.pool(), LOCAL_USER_ID, limit).await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

/// Validate a `PeriodInput` payload before handing it to the repo.
///
/// The repo eventually parses the dates via SQLite, but obvious errors
/// (empty `Day` string, month out of range) are best caught here so the
/// frontend gets a tagged `Validation` error instead of an `Internal`
/// SQL surprise.
fn validate_period(period: &PeriodInput) -> RpcResult<()> {
    match period {
        PeriodInput::Day { date } => {
            if date.trim().is_empty() {
                return Err(RpcError::Validation("date is empty".into()));
            }
            validate_iso_date(date, "date")?;
        }
        PeriodInput::Month { year: _, month } => {
            if !(1..=12).contains(month) {
                return Err(RpcError::Validation(format!(
                    "month must be 1..=12, got {month}"
                )));
            }
        }
        PeriodInput::Year { year: _ } => {}
        PeriodInput::Range { from, to } => {
            validate_iso_date(from, "from")?;
            validate_iso_date(to, "to")?;
            if from > to {
                return Err(RpcError::Validation(format!(
                    "range 'from' ({from}) must be <= 'to' ({to})"
                )));
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn category_breakdown(
    db: State<'_, Db>,
    period: PeriodInput,
) -> RpcResult<Vec<CategoryBucketDto>> {
    validate_period(&period)?;
    let rows = repo::aggregations::category_breakdown(db.pool(), LOCAL_USER_ID, period.into())
        .await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_period_rejects_invalid_month() {
        let bad = PeriodInput::Month {
            year: 2024,
            month: 13,
        };
        let err = validate_period(&bad).expect_err("month 13 should fail");
        match err {
            RpcError::Validation(msg) => assert!(msg.contains("month must be 1..=12")),
            other => panic!("expected Validation, got {other:?}"),
        }

        let zero = PeriodInput::Month {
            year: 2024,
            month: 0,
        };
        assert!(matches!(
            validate_period(&zero),
            Err(RpcError::Validation(_))
        ));
    }

    #[test]
    fn validate_period_rejects_empty_day() {
        let bad = PeriodInput::Day { date: "".into() };
        assert!(matches!(
            validate_period(&bad),
            Err(RpcError::Validation(_))
        ));
    }

    #[test]
    fn validate_period_rejects_inverted_range() {
        let bad = PeriodInput::Range {
            from: "2024-05-10".into(),
            to: "2024-05-01".into(),
        };
        assert!(matches!(
            validate_period(&bad),
            Err(RpcError::Validation(_))
        ));
    }

    #[test]
    fn validate_period_accepts_valid_inputs() {
        assert!(validate_period(&PeriodInput::Day {
            date: "2024-05-18".into()
        })
        .is_ok());
        assert!(validate_period(&PeriodInput::Month {
            year: 2024,
            month: 5,
        })
        .is_ok());
        assert!(validate_period(&PeriodInput::Year { year: 2024 }).is_ok());
        assert!(validate_period(&PeriodInput::Range {
            from: "2024-01-01".into(),
            to: "2024-12-31".into(),
        })
        .is_ok());
    }
}
