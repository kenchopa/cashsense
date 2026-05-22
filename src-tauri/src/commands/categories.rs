//! Category commands.
//!
//! Each Tauri command is a thin wrapper around a pool-only `_impl`
//! function. The HTTP server binary (cashsense-server) calls the same
//! `_impl` helpers, so the two transports share validation + business
//! logic without code duplication.

use tauri::State;

use crate::db::{Db, LOCAL_USER_ID};
use crate::dto::{CategoryDto, CategoryPatchInput, NewCategoryInput};
use crate::repo::{
    self,
    models::{CategoryKind, CategoryPatch, NewCategory},
};
use crate::rpc_error::{RpcError, RpcResult};

fn parse_kind(raw: &str) -> RpcResult<CategoryKind> {
    CategoryKind::parse(raw)
        .ok_or_else(|| RpcError::Validation(format!("invalid category kind '{raw}'")))
}

pub async fn category_list_impl(pool: &sqlx::SqlitePool) -> RpcResult<Vec<CategoryDto>> {
    let rows = repo::categories::list(pool, LOCAL_USER_ID).await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

pub async fn category_create_impl(
    pool: &sqlx::SqlitePool,
    input: NewCategoryInput,
) -> RpcResult<CategoryDto> {
    if input.name.trim().is_empty() {
        return Err(RpcError::Validation("name is empty".into()));
    }
    let kind = parse_kind(&input.kind)?;
    let created = repo::categories::create(
        pool,
        NewCategory {
            user_id: LOCAL_USER_ID.to_string(),
            name: input.name,
            kind,
            icon: input.icon,
            color: input.color,
        },
    )
    .await?;
    Ok(created.into())
}

pub async fn category_update_impl(
    pool: &sqlx::SqlitePool,
    id: &str,
    patch: CategoryPatchInput,
) -> RpcResult<CategoryDto> {
    let name = match patch.name {
        Some(n) => {
            if n.trim().is_empty() {
                return Err(RpcError::Validation("name is empty".into()));
            }
            Some(n)
        }
        None => None,
    };
    let kind = match patch.kind {
        Some(k) => Some(parse_kind(&k)?),
        None => None,
    };
    let updated = repo::categories::update(
        pool,
        id,
        CategoryPatch {
            name,
            kind,
            icon: patch.icon,
            color: patch.color,
        },
    )
    .await?;
    Ok(updated.into())
}

pub async fn category_delete_impl(pool: &sqlx::SqlitePool, id: &str) -> RpcResult<()> {
    repo::categories::delete(pool, id).await?;
    Ok(())
}

pub async fn category_reassign_and_delete_impl(
    pool: &sqlx::SqlitePool,
    from_id: &str,
    to_id: &str,
) -> RpcResult<u64> {
    if from_id == to_id {
        return Err(RpcError::Validation("fromId and toId must differ".into()));
    }
    let moved = repo::categories::reassign_transactions(pool, from_id, to_id).await?;
    repo::categories::delete(pool, from_id).await?;
    Ok(moved)
}

#[tauri::command]
pub async fn category_list(db: State<'_, Db>) -> RpcResult<Vec<CategoryDto>> {
    category_list_impl(db.pool()).await
}

#[tauri::command]
pub async fn category_create(
    db: State<'_, Db>,
    input: NewCategoryInput,
) -> RpcResult<CategoryDto> {
    category_create_impl(db.pool(), input).await
}

#[tauri::command]
pub async fn category_update(
    db: State<'_, Db>,
    id: String,
    patch: CategoryPatchInput,
) -> RpcResult<CategoryDto> {
    category_update_impl(db.pool(), &id, patch).await
}

#[tauri::command]
pub async fn category_delete(db: State<'_, Db>, id: String) -> RpcResult<()> {
    category_delete_impl(db.pool(), &id).await
}

#[tauri::command]
pub async fn category_reassign_and_delete(
    db: State<'_, Db>,
    from_id: String,
    to_id: String,
) -> RpcResult<u64> {
    category_reassign_and_delete_impl(db.pool(), &from_id, &to_id).await
}
