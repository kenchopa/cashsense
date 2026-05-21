//! `users` repository.

use chrono::Utc;
use sqlx::SqlitePool;

use crate::db::LOCAL_USER_ID;

use super::{
    error::{RepoError, RepoResult},
    models::User,
};

/// Fetch the bootstrap local user, inserting a row if the seed migration
/// has not yet populated one. Idempotent.
pub async fn get_or_create_local_user(pool: &SqlitePool) -> RepoResult<User> {
    if let Some(existing) = find_by_id(pool, LOCAL_USER_ID).await? {
        return Ok(existing);
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"INSERT OR IGNORE INTO users
            (id, display_name, default_currency, created_at, settings_json)
           VALUES (?, 'Me', 'EUR', ?, '{}')"#,
    )
    .bind(LOCAL_USER_ID)
    .bind(&now)
    .execute(pool)
    .await?;

    find_by_id(pool, LOCAL_USER_ID)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("user {LOCAL_USER_ID}")))
}

pub async fn find_by_id(pool: &SqlitePool, id: &str) -> RepoResult<Option<User>> {
    let row: Option<User> = sqlx::query_as(
        r#"SELECT id, display_name, default_currency, created_at, settings_json
           FROM users WHERE id = ?"#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

pub async fn get_by_id(pool: &SqlitePool, id: &str) -> RepoResult<User> {
    find_by_id(pool, id)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("user {id}")))
}

pub async fn update_settings_json(pool: &SqlitePool, id: &str, json: &str) -> RepoResult<()> {
    let res = sqlx::query("UPDATE users SET settings_json = ? WHERE id = ?")
        .bind(json)
        .bind(id)
        .execute(pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(RepoError::NotFound(format!("user {id}")));
    }
    Ok(())
}
