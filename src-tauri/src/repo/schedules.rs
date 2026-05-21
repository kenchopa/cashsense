//! `recurring_schedules` repository, plus a pure schedule expander.

use chrono::{Datelike, Duration, NaiveDate};
use sqlx::SqlitePool;
use uuid::Uuid;

use super::{
    error::{RepoError, RepoResult},
    models::{Frequency, NewSchedule, NewTransaction, RecurringSchedule, TransactionKind},
    transactions,
};

pub async fn create(pool: &SqlitePool, new: NewSchedule) -> RepoResult<RecurringSchedule> {
    if new.interval < 1 {
        return Err(RepoError::Validation("interval must be >= 1".into()));
    }
    let id = Uuid::new_v4().to_string();
    let created_at = chrono::Utc::now().to_rfc3339();
    sqlx::query(
        r#"INSERT INTO recurring_schedules (
            id, user_id, transaction_template_id, frequency, interval,
            start_date, end_date, next_due_date, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"#,
    )
    .bind(&id)
    .bind(&new.user_id)
    .bind(&new.transaction_template_id)
    .bind(new.frequency.as_str())
    .bind(new.interval)
    .bind(&new.start_date)
    .bind(&new.end_date)
    .bind(&new.next_due_date)
    .bind(&created_at)
    .execute(pool)
    .await?;
    find_by_id(pool, &id)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("schedule {id}")))
}

pub async fn find_by_id(
    pool: &SqlitePool,
    id: &str,
) -> RepoResult<Option<RecurringSchedule>> {
    let row = sqlx::query_as::<_, RecurringSchedule>(
        r#"SELECT id, user_id, transaction_template_id, frequency, interval,
                  start_date, end_date, next_due_date, created_at
           FROM recurring_schedules WHERE id = ?"#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

pub async fn list_active(
    pool: &SqlitePool,
    user_id: &str,
) -> RepoResult<Vec<RecurringSchedule>> {
    let today = chrono::Utc::now().date_naive().format("%Y-%m-%d").to_string();
    let rows = sqlx::query_as::<_, RecurringSchedule>(
        r#"SELECT id, user_id, transaction_template_id, frequency, interval,
                  start_date, end_date, next_due_date, created_at
           FROM recurring_schedules
           WHERE user_id = ?
             AND (end_date IS NULL OR end_date >= ?)
           ORDER BY next_due_date ASC"#,
    )
    .bind(user_id)
    .bind(&today)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn mark_advanced(
    pool: &SqlitePool,
    id: &str,
    next_due_date: &str,
) -> RepoResult<()> {
    let res = sqlx::query(
        "UPDATE recurring_schedules SET next_due_date = ? WHERE id = ?",
    )
    .bind(next_due_date)
    .bind(id)
    .execute(pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(RepoError::NotFound(format!("schedule {id}")));
    }
    Ok(())
}

/// Delete a `recurring_schedules` row by id. Returns `NotFound` if no
/// row matched. Callers are responsible for any cascading work
/// (template flag flip, future-occurrence cleanup) — this helper just
/// removes the schedule row itself.
pub async fn delete(pool: &SqlitePool, id: &str) -> RepoResult<()> {
    let res = sqlx::query("DELETE FROM recurring_schedules WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(RepoError::NotFound(format!("schedule {id}")));
    }
    Ok(())
}

/// Patch shape for [`update`]. Every field is optional — `None` means
/// "leave this column alone". `end_date` is a double-`Option` so the
/// caller can distinguish "leave alone" from "clear" (set to NULL).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SchedulePatch {
    pub frequency: Option<Frequency>,
    pub interval: Option<i64>,
    pub start_date: Option<String>,
    pub end_date: Option<Option<String>>,
    pub next_due_date: Option<String>,
}

/// Apply a [`SchedulePatch`] to `recurring_schedules.id = id`. Fields
/// not present in the patch are left untouched. Returns the refreshed
/// row.
pub async fn update(
    pool: &SqlitePool,
    id: &str,
    patch: SchedulePatch,
) -> RepoResult<RecurringSchedule> {
    let existing = find_by_id(pool, id)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("schedule {id}")))?;

    let frequency = patch
        .frequency
        .map(|f| f.as_str().to_string())
        .unwrap_or(existing.frequency.clone());
    let interval = match patch.interval {
        Some(v) => {
            if v < 1 {
                return Err(RepoError::Validation("interval must be >= 1".into()));
            }
            v
        }
        None => existing.interval,
    };
    let start_date = match patch.start_date {
        Some(d) => {
            if d.len() != 10 {
                return Err(RepoError::Validation(
                    "start_date must be YYYY-MM-DD".into(),
                ));
            }
            d
        }
        None => existing.start_date.clone(),
    };
    let end_date = match patch.end_date {
        Some(Some(d)) => {
            if d.len() != 10 {
                return Err(RepoError::Validation(
                    "end_date must be YYYY-MM-DD".into(),
                ));
            }
            Some(d)
        }
        Some(None) => None,
        None => existing.end_date.clone(),
    };
    let next_due_date = match patch.next_due_date {
        Some(d) => {
            if d.len() != 10 {
                return Err(RepoError::Validation(
                    "next_due_date must be YYYY-MM-DD".into(),
                ));
            }
            d
        }
        None => existing.next_due_date.clone(),
    };

    sqlx::query(
        r#"UPDATE recurring_schedules SET
            frequency = ?, interval = ?,
            start_date = ?, end_date = ?, next_due_date = ?
           WHERE id = ?"#,
    )
    .bind(&frequency)
    .bind(interval)
    .bind(&start_date)
    .bind(&end_date)
    .bind(&next_due_date)
    .bind(id)
    .execute(pool)
    .await?;

    find_by_id(pool, id)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("schedule {id}")))
}

/// Pure expander — does NOT touch the database.
///
/// Given a schedule and an inclusive window, returns every occurrence
/// that falls within the window. Occurrences begin at `schedule.start_date`
/// and are spaced according to `schedule.frequency` and `schedule.interval`.
///
/// Frequency semantics:
///   * `Daily`   — every `interval` days (typically 1).
///   * `Weekly`  — every `interval` weeks.
///   * `Monthly` — every `interval` months. The day-of-month is clamped
///     to the last day of the target month (e.g. Jan 31 + 1 month = Feb 28/29).
///   * `Yearly`  — every `interval` years. Feb 29 on non-leap years
///     clamps to Feb 28.
///   * `Custom`  — every `interval` days. Kept for back-compat with
///     existing rows; new schedules SHOULD prefer `Daily` for daily
///     cadences so the UI can label them appropriately.
pub fn expand(
    schedule: &RecurringSchedule,
    window_start: NaiveDate,
    window_end: NaiveDate,
) -> Vec<NaiveDate> {
    if window_end < window_start {
        return Vec::new();
    }
    let start = match NaiveDate::parse_from_str(&schedule.start_date, "%Y-%m-%d") {
        Ok(d) => d,
        Err(_) => return Vec::new(),
    };
    let end_cap: Option<NaiveDate> = schedule
        .end_date
        .as_deref()
        .and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok());

    let freq = match Frequency::parse(&schedule.frequency) {
        Some(f) => f,
        None => return Vec::new(),
    };
    let interval = schedule.interval.max(1);

    let mut out = Vec::new();
    let mut step: i64 = 0;
    // Safety cap so a buggy interval can't cause an infinite loop.
    let hard_limit = 100_000_i64;
    loop {
        if step > hard_limit {
            break;
        }
        let occ = match freq {
            Frequency::Daily => {
                let days = step.saturating_mul(interval);
                start.checked_add_signed(Duration::days(days))
            }
            Frequency::Weekly => {
                let days = step.saturating_mul(interval).saturating_mul(7);
                start.checked_add_signed(Duration::days(days))
            }
            Frequency::Custom => {
                let days = step.saturating_mul(interval);
                start.checked_add_signed(Duration::days(days))
            }
            Frequency::Monthly => add_months(start, step.saturating_mul(interval)),
            Frequency::Yearly => add_months(start, step.saturating_mul(interval).saturating_mul(12)),
        };
        let occ = match occ {
            Some(d) => d,
            None => break,
        };
        if let Some(cap) = end_cap {
            if occ > cap {
                break;
            }
        }
        if occ > window_end {
            break;
        }
        if occ >= window_start {
            out.push(occ);
        }
        step += 1;
    }
    out
}

/// Per-frequency horizon (in days) for forward materialization.
///
/// The materializer pre-creates real `transactions` rows for every
/// occurrence within `schedule.start_date + horizon_for(...)` so future
/// months show recurring entries without any background job. Numbers
/// are chosen to keep DB write volume modest while covering the
/// typical "look ahead" UX. They are deliberately conservative so the
/// initial `recurring_create` stays fast.
///
///   * `Daily`   → 60 days. Daily schedules accumulate the most rows;
///     60 day-rows is roughly 2 calendar pages.
///   * `Weekly`  → 26 weeks (≈ 6 months).
///   * `Monthly` → 24 months (≈ 2 years), expressed as 31 × 24 days
///     (the expander steps month-by-month, so the upper bound just has
///     to be ≥ the last desired month).
///   * `Yearly`  → 5 years (366 × 5 covers every leap-year edge).
///   * `Custom`  → 30 × `interval` days, so users still get ~30 occs
///     regardless of stride. Floored at 30 days.
pub fn horizon_for(frequency: Frequency, interval: i64) -> i64 {
    match frequency {
        Frequency::Daily => 60,
        Frequency::Weekly => 7 * 26,
        Frequency::Monthly => 31 * 24,
        Frequency::Yearly => 366 * 5,
        Frequency::Custom => interval.max(1).saturating_mul(30),
    }
}

/// Materialize future occurrences of a schedule as concrete `transactions`
/// rows so the aggregation queries "just work" for future months.
///
/// Behaviour:
///   1. Loads the schedule by id.
///   2. Expands occurrences from `schedule.start_date` over a per-frequency
///      horizon (see [`horizon_for`]), clamped by `schedule.end_date` if set.
///   3. Skips the first occurrence when it equals `template.date` — the
///      template transaction IS the first occurrence and was already
///      inserted by `tx_create` before this is called.
///   4. For each remaining occurrence, inserts a clone of `template` at
///      that date, linked back to the schedule.
///   5. Updates `next_due_date` to "the first occurrence past the horizon"
///      (or the day after the last materialized occurrence — they're the
///      same value modulo the end-date cap) so `recurring_upcoming` keeps
///      surfacing what's coming next.
///   6. Idempotent: before each insert it checks that no transaction with
///      the same `(user_id, recurring_schedule_id, date)` triple already
///      exists, so re-running this is safe.
///
/// Returns the ids of the newly-created transactions, in chronological order.
pub async fn materialize_forward(
    pool: &SqlitePool,
    schedule_id: &str,
    template: &super::models::Transaction,
) -> RepoResult<Vec<String>> {
    let schedule = find_by_id(pool, schedule_id)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("schedule {schedule_id}")))?;

    let start = NaiveDate::parse_from_str(&schedule.start_date, "%Y-%m-%d")
        .map_err(|_| RepoError::Validation("schedule start_date invalid".into()))?;
    let freq = Frequency::parse(&schedule.frequency)
        .ok_or_else(|| RepoError::Validation("schedule frequency invalid".into()))?;
    let interval = schedule.interval.max(1);
    let horizon_days = horizon_for(freq, interval);

    let mut window_end = start
        .checked_add_signed(Duration::days(horizon_days))
        .unwrap_or(start);
    if let Some(end_str) = schedule.end_date.as_deref() {
        if let Ok(end) = NaiveDate::parse_from_str(end_str, "%Y-%m-%d") {
            if end < window_end {
                window_end = end;
            }
        }
    }

    let occurrences = expand(&schedule, start, window_end);
    let template_kind = TransactionKind::parse(&template.kind)
        .ok_or_else(|| RepoError::Validation("template kind invalid".into()))?;

    let mut created: Vec<String> = Vec::new();
    for occ in &occurrences {
        let occ_iso = occ.format("%Y-%m-%d").to_string();
        // Skip the first occurrence if it matches the template date — the
        // template row already exists there.
        if occ_iso == template.date {
            continue;
        }

        // Cheap idempotency guard: don't double-insert for the same
        // (user, schedule, date) triple.
        let existing: Option<(i64,)> = sqlx::query_as(
            "SELECT 1 FROM transactions \
             WHERE user_id = ? AND recurring_schedule_id = ? AND date = ? LIMIT 1",
        )
        .bind(&template.user_id)
        .bind(schedule_id)
        .bind(&occ_iso)
        .fetch_optional(pool)
        .await?;
        if existing.is_some() {
            continue;
        }

        let new = NewTransaction {
            user_id: template.user_id.clone(),
            kind: template_kind,
            title: template.title.clone(),
            amount_cents: template.amount_cents,
            currency: template.currency.clone(),
            date: occ_iso,
            category_id: template.category_id.clone(),
            merchant_or_source: template.merchant_or_source.clone(),
            payment_method: template.payment_method.clone(),
            notes: template.notes.clone(),
            // Attachments are intentionally NOT copied — they're 1:1
            // owned by the template row, not a property of the schedule.
            attachment_id: None,
            is_recurring: true,
            recurring_schedule_id: Some(schedule_id.to_string()),
        };
        let inserted = transactions::create(pool, new).await?;
        created.push(inserted.id);
    }

    // Advance the schedule's next_due_date so the upcoming widget
    // continues to point at "what's coming next" after the horizon.
    let next_due = next_after(&schedule, freq, interval, start, window_end);
    if let Some(d) = next_due {
        let iso = d.format("%Y-%m-%d").to_string();
        mark_advanced(pool, schedule_id, &iso).await?;
    }

    Ok(created)
}

/// Compute the first occurrence STRICTLY past `window_end` (capped by
/// `end_date`). Returns `None` if the schedule has run out of occurrences.
fn next_after(
    schedule: &RecurringSchedule,
    freq: Frequency,
    interval: i64,
    start: NaiveDate,
    window_end: NaiveDate,
) -> Option<NaiveDate> {
    let end_cap: Option<NaiveDate> = schedule
        .end_date
        .as_deref()
        .and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok());

    let hard_limit = 100_000_i64;
    for step in 0..hard_limit {
        let occ = match freq {
            Frequency::Daily => start.checked_add_signed(Duration::days(step.saturating_mul(interval)))?,
            Frequency::Weekly => {
                start.checked_add_signed(Duration::days(step.saturating_mul(interval).saturating_mul(7)))?
            }
            Frequency::Custom => {
                start.checked_add_signed(Duration::days(step.saturating_mul(interval)))?
            }
            Frequency::Monthly => add_months(start, step.saturating_mul(interval))?,
            Frequency::Yearly => add_months(start, step.saturating_mul(interval).saturating_mul(12))?,
        };
        if occ > window_end {
            if let Some(cap) = end_cap {
                if occ > cap {
                    return None;
                }
            }
            return Some(occ);
        }
    }
    None
}

/// Add `months` (may be negative) to `date`, clamping the day if the
/// target month has fewer days.
fn add_months(date: NaiveDate, months: i64) -> Option<NaiveDate> {
    let total = date.year() as i64 * 12 + (date.month() as i64 - 1) + months;
    let year = (total.div_euclid(12)) as i32;
    let month0 = total.rem_euclid(12) as u32; // 0..=11
    let month = month0 + 1;
    let day = date.day();
    // Find the largest valid day in the target month <= original day.
    for d in (1..=day).rev() {
        if let Some(nd) = NaiveDate::from_ymd_opt(year, month, d) {
            return Some(nd);
        }
    }
    None
}
