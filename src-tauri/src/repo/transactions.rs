//! `transactions` repository.

use chrono::Utc;
use sqlx::{QueryBuilder, Sqlite, SqlitePool};
use uuid::Uuid;

use super::{
    error::{RepoError, RepoResult},
    models::{NewTransaction, Transaction, TransactionFilter, TransactionPatch},
};

const SELECT_COLUMNS: &str = "id, user_id, kind, title, amount_cents, currency, date, \
    category_id, merchant_or_source, payment_method, notes, attachment_id, \
    is_recurring, recurring_schedule_id, created_at, updated_at";

const SELECT_BY_ID_SQL: &str =
    "SELECT id, user_id, kind, title, amount_cents, currency, date, \
     category_id, merchant_or_source, payment_method, notes, attachment_id, \
     is_recurring, recurring_schedule_id, created_at, updated_at \
     FROM transactions WHERE id = ?";

fn validate_new(new: &NewTransaction) -> RepoResult<()> {
    if new.title.trim().is_empty() {
        return Err(RepoError::Validation("title is empty".into()));
    }
    if new.amount_cents <= 0 {
        return Err(RepoError::Validation("amount_cents must be > 0".into()));
    }
    if new.currency.trim().is_empty() {
        return Err(RepoError::Validation("currency is empty".into()));
    }
    if new.date.len() != 10 {
        return Err(RepoError::Validation(
            "date must be YYYY-MM-DD".into(),
        ));
    }
    Ok(())
}

pub async fn create(pool: &SqlitePool, new: NewTransaction) -> RepoResult<Transaction> {
    validate_new(&new)?;
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"INSERT INTO transactions (
            id, user_id, kind, title, amount_cents, currency, date,
            category_id, merchant_or_source, payment_method, notes,
            attachment_id, is_recurring, recurring_schedule_id,
            created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"#,
    )
    .bind(&id)
    .bind(&new.user_id)
    .bind(new.kind.as_str())
    .bind(new.title.trim())
    .bind(new.amount_cents)
    .bind(&new.currency)
    .bind(&new.date)
    .bind(&new.category_id)
    .bind(&new.merchant_or_source)
    .bind(&new.payment_method)
    .bind(&new.notes)
    .bind(&new.attachment_id)
    .bind(i64::from(new.is_recurring))
    .bind(&new.recurring_schedule_id)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    get(pool, &id).await
}

pub async fn find(pool: &SqlitePool, id: &str) -> RepoResult<Option<Transaction>> {
    let row = sqlx::query_as::<_, Transaction>(SELECT_BY_ID_SQL)
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(row)
}

pub async fn get(pool: &SqlitePool, id: &str) -> RepoResult<Transaction> {
    find(pool, id)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("transaction {id}")))
}

pub async fn update(
    pool: &SqlitePool,
    id: &str,
    patch: TransactionPatch,
) -> RepoResult<Transaction> {
    let existing = get(pool, id).await?;

    // Materialise the new row up front so the UPDATE statement is a
    // single fixed-column query — no dynamic SQL.
    let kind = patch
        .kind
        .map(|k| k.as_str().to_string())
        .unwrap_or(existing.kind.clone());
    let title = match &patch.title {
        Some(t) => {
            if t.trim().is_empty() {
                return Err(RepoError::Validation("title is empty".into()));
            }
            t.trim().to_string()
        }
        None => existing.title.clone(),
    };
    let amount_cents = match patch.amount_cents {
        Some(a) => {
            if a <= 0 {
                return Err(RepoError::Validation("amount_cents must be > 0".into()));
            }
            a
        }
        None => existing.amount_cents,
    };
    let currency = patch.currency.clone().unwrap_or(existing.currency.clone());
    let date = match patch.date {
        Some(d) => {
            if d.len() != 10 {
                return Err(RepoError::Validation("date must be YYYY-MM-DD".into()));
            }
            d
        }
        None => existing.date.clone(),
    };
    let category_id = match patch.category_id {
        Some(v) => v,
        None => existing.category_id.clone(),
    };
    let merchant_or_source = match patch.merchant_or_source {
        Some(v) => v,
        None => existing.merchant_or_source.clone(),
    };
    let payment_method = match patch.payment_method {
        Some(v) => v,
        None => existing.payment_method.clone(),
    };
    let notes = match patch.notes {
        Some(v) => v,
        None => existing.notes.clone(),
    };
    let attachment_id = match patch.attachment_id {
        Some(v) => v,
        None => existing.attachment_id.clone(),
    };
    let is_recurring = match patch.is_recurring {
        Some(b) => i64::from(b),
        None => existing.is_recurring,
    };
    let recurring_schedule_id = match patch.recurring_schedule_id {
        Some(v) => v,
        None => existing.recurring_schedule_id.clone(),
    };

    let updated_at = Utc::now().to_rfc3339();

    sqlx::query(
        r#"UPDATE transactions SET
            kind = ?, title = ?, amount_cents = ?, currency = ?, date = ?,
            category_id = ?, merchant_or_source = ?, payment_method = ?,
            notes = ?, attachment_id = ?, is_recurring = ?,
            recurring_schedule_id = ?, updated_at = ?
           WHERE id = ?"#,
    )
    .bind(&kind)
    .bind(&title)
    .bind(amount_cents)
    .bind(&currency)
    .bind(&date)
    .bind(&category_id)
    .bind(&merchant_or_source)
    .bind(&payment_method)
    .bind(&notes)
    .bind(&attachment_id)
    .bind(is_recurring)
    .bind(&recurring_schedule_id)
    .bind(&updated_at)
    .bind(id)
    .execute(pool)
    .await?;

    get(pool, id).await
}

pub async fn delete(pool: &SqlitePool, id: &str) -> RepoResult<()> {
    let res = sqlx::query("DELETE FROM transactions WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(RepoError::NotFound(format!("transaction {id}")));
    }
    Ok(())
}

/// Delete every materialised transaction linked to `schedule_id` whose
/// date is strictly after `today_iso`. Returns the row count deleted.
///
/// "Strictly future" is the contract: today's occurrence, if it has
/// already been materialised, is kept — the user has had a chance to
/// react to it and history should remain real. The caller passes the
/// today value so test code and the materialiser can agree on a fixed
/// "today" without timezone wobble.
pub async fn delete_future_for_schedule(
    pool: &SqlitePool,
    schedule_id: &str,
    today_iso: &str,
) -> RepoResult<u64> {
    if schedule_id.trim().is_empty() {
        return Err(RepoError::Validation("schedule_id is empty".into()));
    }
    if today_iso.len() != 10 {
        return Err(RepoError::Validation(
            "today_iso must be YYYY-MM-DD".into(),
        ));
    }
    let res = sqlx::query(
        "DELETE FROM transactions WHERE recurring_schedule_id = ? AND date > ?",
    )
    .bind(schedule_id)
    .bind(today_iso)
    .execute(pool)
    .await?;
    Ok(res.rows_affected())
}

/// Count materialised transactions strictly after `today_iso` for the
/// given schedule. Useful for "N upcoming entries will be removed"
/// preview messages and for tests that want to assert the post-state
/// without re-querying.
pub async fn count_future_for_schedule(
    pool: &SqlitePool,
    schedule_id: &str,
    today_iso: &str,
) -> RepoResult<i64> {
    if schedule_id.trim().is_empty() {
        return Err(RepoError::Validation("schedule_id is empty".into()));
    }
    if today_iso.len() != 10 {
        return Err(RepoError::Validation(
            "today_iso must be YYYY-MM-DD".into(),
        ));
    }
    let row: (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM transactions \
         WHERE recurring_schedule_id = ? AND date > ?",
    )
    .bind(schedule_id)
    .bind(today_iso)
    .fetch_one(pool)
    .await?;
    Ok(row.0)
}

pub async fn list(pool: &SqlitePool, filter: TransactionFilter) -> RepoResult<Vec<Transaction>> {
    search(pool, filter).await
}

/// Parameterised, dynamic-WHERE search.
///
/// Uses `sqlx::QueryBuilder` to build the WHERE clause from whichever
/// filter fields are populated. **All user values go through `.push_bind`**;
/// the only `push`-ed strings are static SQL fragments (column names and
/// operators). This makes the SQL safe to ship.
pub async fn search(
    pool: &SqlitePool,
    filter: TransactionFilter,
) -> RepoResult<Vec<Transaction>> {
    let mut qb: QueryBuilder<Sqlite> = QueryBuilder::new("SELECT ");
    qb.push(SELECT_COLUMNS);
    qb.push(" FROM transactions WHERE user_id = ");
    qb.push_bind(filter.user_id.clone());

    if let Some(v) = filter.date_from {
        qb.push(" AND date >= ");
        qb.push_bind(v);
    }
    if let Some(v) = filter.date_to {
        qb.push(" AND date <= ");
        qb.push_bind(v);
    }
    if let Some(v) = filter.amount_min_cents {
        qb.push(" AND amount_cents >= ");
        qb.push_bind(v);
    }
    if let Some(v) = filter.amount_max_cents {
        qb.push(" AND amount_cents <= ");
        qb.push_bind(v);
    }
    if let Some(v) = filter.kind {
        qb.push(" AND kind = ");
        qb.push_bind(v.as_str().to_string());
    }
    if let Some(ids) = filter.category_ids {
        if ids.is_empty() {
            // An explicit empty set matches nothing.
            qb.push(" AND 1 = 0");
        } else {
            qb.push(" AND category_id IN (");
            let mut sep = qb.separated(", ");
            for id in ids {
                sep.push_bind(id);
            }
            qb.push(")");
        }
    }
    if let Some(q) = filter.merchant_query {
        let pattern = format!("%{}%", q.trim());
        qb.push(" AND COALESCE(merchant_or_source, '') LIKE ");
        qb.push_bind(pattern);
    }
    if let Some(pm) = filter.payment_method {
        qb.push(" AND payment_method = ");
        qb.push_bind(pm);
    }
    if let Some(b) = filter.has_attachment {
        if b {
            qb.push(" AND attachment_id IS NOT NULL");
        } else {
            qb.push(" AND attachment_id IS NULL");
        }
    }
    if let Some(b) = filter.is_recurring {
        qb.push(" AND is_recurring = ");
        qb.push_bind(i64::from(b));
    }

    qb.push(" ORDER BY date DESC, created_at DESC");

    if let Some(limit) = filter.limit {
        qb.push(" LIMIT ");
        qb.push_bind(limit);
    }
    if let Some(offset) = filter.offset {
        qb.push(" OFFSET ");
        qb.push_bind(offset);
    }

    let rows = qb.build_query_as::<Transaction>().fetch_all(pool).await?;
    Ok(rows)
}
