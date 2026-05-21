//! `categories` repository.

use chrono::Utc;
use sqlx::SqlitePool;
use uuid::Uuid;

use super::{
    error::{RepoError, RepoResult},
    models::{Category, CategoryPatch, NewCategory},
};

pub async fn list(pool: &SqlitePool, user_id: &str) -> RepoResult<Vec<Category>> {
    let rows = sqlx::query_as::<_, Category>(
        r#"SELECT id, user_id, name, kind, is_default, icon, color, created_at
           FROM categories
           WHERE user_id = ?
           ORDER BY is_default DESC, kind, name"#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn find_by_id(pool: &SqlitePool, id: &str) -> RepoResult<Option<Category>> {
    let row = sqlx::query_as::<_, Category>(
        r#"SELECT id, user_id, name, kind, is_default, icon, color, created_at
           FROM categories WHERE id = ?"#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

pub async fn get_by_id(pool: &SqlitePool, id: &str) -> RepoResult<Category> {
    find_by_id(pool, id)
        .await?
        .ok_or_else(|| RepoError::NotFound(format!("category {id}")))
}

pub async fn create(pool: &SqlitePool, new: NewCategory) -> RepoResult<Category> {
    if new.name.trim().is_empty() {
        return Err(RepoError::Validation("category name is empty".into()));
    }
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"INSERT INTO categories
            (id, user_id, name, kind, is_default, icon, color, created_at)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?)"#,
    )
    .bind(&id)
    .bind(&new.user_id)
    .bind(new.name.trim())
    .bind(new.kind.as_str())
    .bind(&new.icon)
    .bind(&new.color)
    .bind(&now)
    .execute(pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.message().contains("UNIQUE") => {
            RepoError::Conflict("category with same name and kind already exists".into())
        }
        _ => RepoError::Sqlx(e),
    })?;

    get_by_id(pool, &id).await
}

pub async fn update(pool: &SqlitePool, id: &str, patch: CategoryPatch) -> RepoResult<Category> {
    let existing = get_by_id(pool, id).await?;

    // We rebuild the row from existing + patch and issue a single UPDATE.
    // No dynamic SQL string concatenation — the column list is fixed.
    let name = match &patch.name {
        Some(n) => {
            if n.trim().is_empty() {
                return Err(RepoError::Validation("category name is empty".into()));
            }
            n.trim().to_string()
        }
        None => existing.name.clone(),
    };
    let kind = match patch.kind {
        Some(k) => k.as_str().to_string(),
        None => existing.kind.clone(),
    };
    let icon = match &patch.icon {
        Some(v) => v.clone(),
        None => existing.icon.clone(),
    };
    let color = match &patch.color {
        Some(v) => v.clone(),
        None => existing.color.clone(),
    };

    sqlx::query(
        r#"UPDATE categories
           SET name = ?, kind = ?, icon = ?, color = ?
           WHERE id = ?"#,
    )
    .bind(&name)
    .bind(&kind)
    .bind(&icon)
    .bind(&color)
    .bind(id)
    .execute(pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.message().contains("UNIQUE") => {
            RepoError::Conflict("category with same name and kind already exists".into())
        }
        _ => RepoError::Sqlx(e),
    })?;

    get_by_id(pool, id).await
}

/// Delete a category. Default categories (is_default = 1) cannot be deleted.
/// Caller is expected to have reassigned transactions first via
/// `reassign_transactions`; otherwise the FK `ON DELETE SET NULL` will
/// orphan them.
pub async fn delete(pool: &SqlitePool, id: &str) -> RepoResult<()> {
    let existing = get_by_id(pool, id).await?;
    if existing.is_default != 0 {
        return Err(RepoError::Conflict(
            "default categories cannot be deleted".into(),
        ));
    }
    let res = sqlx::query("DELETE FROM categories WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(RepoError::NotFound(format!("category {id}")));
    }
    Ok(())
}

/// Reassign every transaction currently pointing at `from_id` to `to_id`.
/// Returns the number of rows changed. Used by the category-management
/// UI when deleting a category that has transactions.
pub async fn reassign_transactions(
    pool: &SqlitePool,
    from_id: &str,
    to_id: &str,
) -> RepoResult<u64> {
    // Verify both categories exist (Validation, not silent no-op).
    get_by_id(pool, from_id).await?;
    get_by_id(pool, to_id).await?;
    let res = sqlx::query(
        r#"UPDATE transactions
           SET category_id = ?, updated_at = ?
           WHERE category_id = ?"#,
    )
    .bind(to_id)
    .bind(Utc::now().to_rfc3339())
    .bind(from_id)
    .execute(pool)
    .await?;
    Ok(res.rows_affected())
}
