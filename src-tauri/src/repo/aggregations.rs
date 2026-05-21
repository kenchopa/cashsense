//! Aggregation queries for dashboard / overview screens.
//!
//! All money values are integer cents. The MVP does NOT perform any
//! currency conversion: `summary_*` reports sums in the user's default
//! currency (rows with other currencies are excluded — Task 13/PRD §10
//! flags multi-currency as future work). `category_breakdown` returns
//! one bucket per `(category, currency)` pair so foreign-currency
//! transactions remain visible.

use chrono::NaiveDate;
use sqlx::{Row, SqlitePool};

use super::{
    error::RepoResult,
    models::{
        CategoryBucket, DailyPoint, DaySummary, MonthSummary, MonthlyPoint, Period,
        RecurringSchedule, Transaction, UpcomingRecurring, YearSummary,
    },
    schedules, transactions, users,
};

/// `summary_for_day` — totals for a single ISO date in the user's
/// default currency.
pub async fn summary_for_day(
    pool: &SqlitePool,
    user_id: &str,
    date: &str,
) -> RepoResult<DaySummary> {
    let user = users::get_by_id(pool, user_id).await?;
    let row = sqlx::query(
        r#"SELECT
              COALESCE(SUM(CASE WHEN kind = 'income'  THEN amount_cents ELSE 0 END), 0) AS income_cents,
              COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE 0 END), 0) AS expense_cents,
              COUNT(*) AS count
           FROM transactions
           WHERE user_id = ? AND date = ? AND currency = ?"#,
    )
    .bind(user_id)
    .bind(date)
    .bind(&user.default_currency)
    .fetch_one(pool)
    .await?;
    let income_cents: i64 = row.try_get("income_cents")?;
    let expense_cents: i64 = row.try_get("expense_cents")?;
    let count: i64 = row.try_get("count")?;
    Ok(DaySummary {
        date: date.to_string(),
        income_cents,
        expense_cents,
        net_cents: income_cents - expense_cents,
        count,
    })
}

/// `summary_for_month` — totals for the given calendar month plus a
/// per-day breakdown over the month.
pub async fn summary_for_month(
    pool: &SqlitePool,
    user_id: &str,
    year: i32,
    month: u32,
) -> RepoResult<MonthSummary> {
    let (from, to) = month_bounds(year, month);
    let user = users::get_by_id(pool, user_id).await?;

    let totals = sqlx::query(
        r#"SELECT
              COALESCE(SUM(CASE WHEN kind = 'income'  THEN amount_cents ELSE 0 END), 0) AS income_cents,
              COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE 0 END), 0) AS expense_cents,
              COUNT(*) AS count
           FROM transactions
           WHERE user_id = ? AND currency = ? AND date >= ? AND date <= ?"#,
    )
    .bind(user_id)
    .bind(&user.default_currency)
    .bind(&from)
    .bind(&to)
    .fetch_one(pool)
    .await?;
    let income_cents: i64 = totals.try_get("income_cents")?;
    let expense_cents: i64 = totals.try_get("expense_cents")?;
    let count: i64 = totals.try_get("count")?;

    let daily_rows = sqlx::query(
        r#"SELECT
              date,
              COALESCE(SUM(CASE WHEN kind = 'income'  THEN amount_cents ELSE 0 END), 0) AS income_cents,
              COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE 0 END), 0) AS expense_cents
           FROM transactions
           WHERE user_id = ? AND currency = ? AND date >= ? AND date <= ?
           GROUP BY date
           ORDER BY date ASC"#,
    )
    .bind(user_id)
    .bind(&user.default_currency)
    .bind(&from)
    .bind(&to)
    .fetch_all(pool)
    .await?;

    let daily_breakdown = daily_rows
        .into_iter()
        .map(|r| -> RepoResult<DailyPoint> {
            Ok(DailyPoint {
                date: r.try_get("date")?,
                income_cents: r.try_get("income_cents")?,
                expense_cents: r.try_get("expense_cents")?,
            })
        })
        .collect::<RepoResult<Vec<_>>>()?;

    Ok(MonthSummary {
        year,
        month,
        income_cents,
        expense_cents,
        net_cents: income_cents - expense_cents,
        count,
        daily_breakdown,
    })
}

/// `summary_for_year` — totals for the calendar year plus per-month points.
pub async fn summary_for_year(
    pool: &SqlitePool,
    user_id: &str,
    year: i32,
) -> RepoResult<YearSummary> {
    let from = format!("{year:04}-01-01");
    let to = format!("{year:04}-12-31");
    let user = users::get_by_id(pool, user_id).await?;

    let totals = sqlx::query(
        r#"SELECT
              COALESCE(SUM(CASE WHEN kind = 'income'  THEN amount_cents ELSE 0 END), 0) AS income_cents,
              COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE 0 END), 0) AS expense_cents,
              COUNT(*) AS count
           FROM transactions
           WHERE user_id = ? AND currency = ? AND date >= ? AND date <= ?"#,
    )
    .bind(user_id)
    .bind(&user.default_currency)
    .bind(&from)
    .bind(&to)
    .fetch_one(pool)
    .await?;
    let income_cents: i64 = totals.try_get("income_cents")?;
    let expense_cents: i64 = totals.try_get("expense_cents")?;
    let count: i64 = totals.try_get("count")?;

    // SQLite's substr() on `YYYY-MM-DD` gives us the month efficiently.
    let monthly_rows = sqlx::query(
        r#"SELECT
              CAST(substr(date, 6, 2) AS INTEGER) AS month,
              COALESCE(SUM(CASE WHEN kind = 'income'  THEN amount_cents ELSE 0 END), 0) AS income_cents,
              COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE 0 END), 0) AS expense_cents
           FROM transactions
           WHERE user_id = ? AND currency = ? AND date >= ? AND date <= ?
           GROUP BY month
           ORDER BY month ASC"#,
    )
    .bind(user_id)
    .bind(&user.default_currency)
    .bind(&from)
    .bind(&to)
    .fetch_all(pool)
    .await?;

    let monthly_breakdown = monthly_rows
        .into_iter()
        .map(|r| -> RepoResult<MonthlyPoint> {
            let month: i64 = r.try_get("month")?;
            Ok(MonthlyPoint {
                year,
                month: month as u32,
                income_cents: r.try_get("income_cents")?,
                expense_cents: r.try_get("expense_cents")?,
            })
        })
        .collect::<RepoResult<Vec<_>>>()?;

    Ok(YearSummary {
        year,
        income_cents,
        expense_cents,
        net_cents: income_cents - expense_cents,
        count,
        monthly_breakdown,
    })
}

/// `category_breakdown` — sums per `(category, currency)` within a period.
///
/// Includes transactions whose category was deleted (`category_id IS NULL`)
/// in a single "uncategorised" bucket per currency. Returns one row per
/// `(category, currency)` pair to make multi-currency visibility explicit.
pub async fn category_breakdown(
    pool: &SqlitePool,
    user_id: &str,
    period: Period,
) -> RepoResult<Vec<CategoryBucket>> {
    let (from, to) = period_bounds(&period);
    // Group by the transaction's `kind` (not the category's kind). The
    // chart filters buckets into income vs expense donuts; a category of
    // `kind = "both"` (or a deleted/NULL category) would otherwise leak
    // across donuts.
    let rows = sqlx::query(
        r#"SELECT
              t.category_id    AS category_id,
              c.name           AS category_name,
              t.kind           AS transaction_kind,
              t.currency       AS currency,
              SUM(t.amount_cents) AS total_cents,
              COUNT(*)            AS transaction_count
           FROM transactions t
           LEFT JOIN categories c ON c.id = t.category_id
           WHERE t.user_id = ? AND t.date >= ? AND t.date <= ?
           GROUP BY t.category_id, c.name, t.kind, t.currency
           ORDER BY total_cents DESC"#,
    )
    .bind(user_id)
    .bind(&from)
    .bind(&to)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        out.push(CategoryBucket {
            category_id: r.try_get("category_id")?,
            category_name: r.try_get("category_name")?,
            kind: r.try_get("transaction_kind")?,
            currency: r.try_get("currency")?,
            total_cents: r.try_get("total_cents")?,
            transaction_count: r.try_get("transaction_count")?,
        });
    }
    Ok(out)
}

pub async fn recent_transactions(
    pool: &SqlitePool,
    user_id: &str,
    limit: i64,
) -> RepoResult<Vec<Transaction>> {
    let rows = sqlx::query_as::<_, Transaction>(
        r#"SELECT id, user_id, kind, title, amount_cents, currency, date,
                  category_id, merchant_or_source, payment_method, notes,
                  attachment_id, is_recurring, recurring_schedule_id,
                  created_at, updated_at
           FROM transactions
           WHERE user_id = ?
           ORDER BY date DESC, created_at DESC
           LIMIT ?"#,
    )
    .bind(user_id)
    .bind(limit.max(0))
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Upcoming recurring occurrences within a forward-looking day window.
///
/// For each active schedule, expands the schedule across
/// `[today, today + window_days]` and yields each occurrence with the
/// projected amount taken from the template transaction.
pub async fn recurring_upcoming(
    pool: &SqlitePool,
    user_id: &str,
    window_days: i64,
) -> RepoResult<Vec<UpcomingRecurring>> {
    let today = chrono::Utc::now().date_naive();
    let end = today + chrono::Duration::days(window_days.max(0));

    let schedules: Vec<RecurringSchedule> = schedules::list_active(pool, user_id).await?;
    let mut out = Vec::new();
    for sched in schedules {
        let template = transactions::find(pool, &sched.transaction_template_id).await?;
        let amount = template.as_ref().map(|t| t.amount_cents).unwrap_or(0);
        for occ in schedules::expand(&sched, today, end) {
            out.push(UpcomingRecurring {
                schedule: sched.clone(),
                next_due_date: occ.format("%Y-%m-%d").to_string(),
                projected_amount_cents: amount,
            });
        }
    }
    out.sort_by(|a, b| a.next_due_date.cmp(&b.next_due_date));
    Ok(out)
}

// ---- helpers ----

fn month_bounds(year: i32, month: u32) -> (String, String) {
    let from = NaiveDate::from_ymd_opt(year, month, 1).expect("valid month");
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    let first_next = NaiveDate::from_ymd_opt(next_year, next_month, 1).expect("valid month");
    let to = first_next - chrono::Duration::days(1);
    (
        from.format("%Y-%m-%d").to_string(),
        to.format("%Y-%m-%d").to_string(),
    )
}

fn period_bounds(period: &Period) -> (String, String) {
    match period {
        Period::Day(d) => (d.clone(), d.clone()),
        Period::Month(y, m) => month_bounds(*y, *m),
        Period::Year(y) => (format!("{y:04}-01-01"), format!("{y:04}-12-31")),
        Period::Range { from, to } => (from.clone(), to.clone()),
    }
}
