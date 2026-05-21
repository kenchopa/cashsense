//! `ai_insights` repository.

use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

use super::{
    error::{RepoError, RepoResult},
    models::{AiInsight, NewInsight, PeriodType},
};

/// Insert or replace the cached insight for the given period.
///
/// The unique `(user_id, period_type, period_start, period_end)` index
/// makes this an atomic upsert via SQLite's `ON CONFLICT` clause.
pub async fn upsert(pool: &SqlitePool, new: NewInsight) -> RepoResult<AiInsight> {
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    sqlx::query(
        r#"INSERT INTO ai_insights
            (id, user_id, period_type, period_start, period_end,
             payload_json, provider, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, period_type, period_start, period_end)
           DO UPDATE SET
             payload_json = excluded.payload_json,
             provider     = excluded.provider,
             created_at   = excluded.created_at"#,
    )
    .bind(&id)
    .bind(&new.user_id)
    .bind(new.period_type.as_str())
    .bind(&new.period_start)
    .bind(&new.period_end)
    .bind(&new.payload_json)
    .bind(&new.provider)
    .bind(&created_at)
    .execute(pool)
    .await?;
    get_cached(pool, &new.user_id, new.period_type, &new.period_start, &new.period_end)
        .await?
        .ok_or_else(|| RepoError::NotFound("ai_insight after upsert".into()))
}

pub async fn get_cached(
    pool: &SqlitePool,
    user_id: &str,
    period_type: PeriodType,
    period_start: &str,
    period_end: &str,
) -> RepoResult<Option<AiInsight>> {
    let row = sqlx::query_as::<_, AiInsight>(
        r#"SELECT id, user_id, period_type, period_start, period_end,
                  payload_json, provider, created_at
           FROM ai_insights
           WHERE user_id = ? AND period_type = ?
             AND period_start = ? AND period_end = ?"#,
    )
    .bind(user_id)
    .bind(period_type.as_str())
    .bind(period_start)
    .bind(period_end)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}
