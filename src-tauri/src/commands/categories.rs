//! Category commands.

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

#[tauri::command]
pub async fn category_list(db: State<'_, Db>) -> RpcResult<Vec<CategoryDto>> {
    let rows = repo::categories::list(db.pool(), LOCAL_USER_ID).await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

#[tauri::command]
pub async fn category_create(
    db: State<'_, Db>,
    input: NewCategoryInput,
) -> RpcResult<CategoryDto> {
    if input.name.trim().is_empty() {
        return Err(RpcError::Validation("name is empty".into()));
    }
    let kind = parse_kind(&input.kind)?;
    let created = repo::categories::create(
        db.pool(),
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

#[tauri::command]
pub async fn category_update(
    db: State<'_, Db>,
    id: String,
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
        db.pool(),
        &id,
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

#[tauri::command]
pub async fn category_delete(db: State<'_, Db>, id: String) -> RpcResult<()> {
    repo::categories::delete(db.pool(), &id).await?;
    Ok(())
}

/// Reassign every transaction from `fromId` to `toId`, then delete `fromId`.
/// Both categories must exist; the source must not be a default category.
#[tauri::command]
pub async fn category_reassign_and_delete(
    db: State<'_, Db>,
    from_id: String,
    to_id: String,
) -> RpcResult<u64> {
    if from_id == to_id {
        return Err(RpcError::Validation(
            "fromId and toId must differ".into(),
        ));
    }
    let moved = repo::categories::reassign_transactions(db.pool(), &from_id, &to_id).await?;
    repo::categories::delete(db.pool(), &from_id).await?;
    Ok(moved)
}
