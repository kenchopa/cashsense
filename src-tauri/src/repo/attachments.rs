//! `attachments` repository.

use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

use super::{
    error::{RepoError, RepoResult},
    models::{Attachment, NewAttachment},
};

pub async fn create(pool: &SqlitePool, new: NewAttachment) -> RepoResult<Attachment> {
    if new.relative_path.trim().is_empty() {
        return Err(RepoError::Validation("attachment relative_path is empty".into()));
    }
    if new.bytes < 0 {
        return Err(RepoError::Validation("attachment bytes is negative".into()));
    }
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"INSERT INTO attachments
            (id, user_id, relative_path, mime_type, bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?)"#,
    )
    .bind(&id)
    .bind(&new.user_id)
    .bind(&new.relative_path)
    .bind(&new.mime_type)
    .bind(new.bytes)
    .bind(&now)
    .execute(pool)
    .await?;
    get(pool, &id).await
}

pub async fn find(pool: &SqlitePool, id: &str) -> RepoResult<Option<Attachment>> {
    let row = sqlx::query_as::<_, Attachment>(
        r#"SELECT id, user_id, relative_path, mime_type, bytes, created_at
           FROM attachments WHERE id = ?"#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

pub async fn get(pool: &SqlitePool, id: &str) -> RepoResult<Attachment> {
    find(pool, id)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("attachment {id}")))
}

pub async fn list(pool: &SqlitePool, user_id: &str) -> RepoResult<Vec<Attachment>> {
    let rows = sqlx::query_as::<_, Attachment>(
        r#"SELECT id, user_id, relative_path, mime_type, bytes, created_at
           FROM attachments
           WHERE user_id = ?
           ORDER BY created_at DESC"#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}
