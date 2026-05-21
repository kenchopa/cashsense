//! Scan / OCR commands.
//!
//! `scan_extract_receipt` is the only command frontend code calls today.
//! It:
//!   1. Looks up the attachment row by id.
//!   2. Reads the file bytes from disk.
//!   3. Picks a provider (`current_provider`) — Mindee when configured,
//!      stub otherwise.
//!   4. Calls `extract_receipt` and converts the result into a DTO.
//!
//! `ocr_set_api_key` writes the API key to the on-disk secret store
//! (see `scan::provider`). The key NEVER round-trips back to the
//! frontend — there's no "get key" command on purpose.

use tauri::{AppHandle, Manager, State};

use crate::db::Db;
use crate::dto::{StructuredIncomeDocDto, StructuredReceiptDto};
use crate::repo;
use crate::rpc_error::{RpcError, RpcResult};
use crate::scan::provider::{current_provider, set_api_key};

/// Resolve an attachment id to (bytes, mime_type). Shared by the
/// receipt and income-doc commands so the disk-read + not-found
/// mapping lives in one place.
async fn load_attachment_bytes(
    app: &AppHandle,
    db: &State<'_, Db>,
    attachment_id: &str,
) -> RpcResult<(Vec<u8>, String)> {
    if attachment_id.trim().is_empty() {
        return Err(RpcError::Validation("attachmentId is empty".into()));
    }

    let row = repo::attachments::get(db.pool(), attachment_id).await?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| RpcError::Internal(format!("resolving app data dir: {e}")))?;
    let attachments_dir = app_data_dir.join("attachments");
    let absolute = app_data_dir.join(&row.relative_path);

    // M1: defence-in-depth — refuse to read attachment bytes from a
    // location that lives outside the attachments directory, regardless
    // of what `relative_path` claims.
    let canon =
        crate::commands::attachments::canonicalise_inside(&absolute, &attachments_dir)
            .await?;

    let bytes = tokio::fs::read(&canon).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RpcError::NotFound
        } else {
            RpcError::Internal(format!("reading {}: {}", canon.display(), e))
        }
    })?;
    Ok((bytes, row.mime_type))
}

#[tauri::command]
pub async fn scan_extract_receipt(
    app: AppHandle,
    db: State<'_, Db>,
    attachment_id: String,
) -> RpcResult<StructuredReceiptDto> {
    let (bytes, mime_type) = load_attachment_bytes(&app, &db, &attachment_id).await?;
    let provider = current_provider(&app, &db).await?;
    let structured = provider.extract_receipt(&bytes, &mime_type).await?;
    Ok(structured.into())
}

/// Income-document counterpart to `scan_extract_receipt`. Mirrors the
/// same error mapping (auth → `NotConfigured` so the frontend can route
/// the user to Settings). PRD §8.4 still applies: the result is
/// returned for review only; the renderer never auto-saves.
#[tauri::command]
pub async fn scan_extract_income_doc(
    app: AppHandle,
    db: State<'_, Db>,
    attachment_id: String,
) -> RpcResult<StructuredIncomeDocDto> {
    let (bytes, mime_type) = load_attachment_bytes(&app, &db, &attachment_id).await?;
    let provider = current_provider(&app, &db).await?;
    let structured = provider.extract_income_doc(&bytes, &mime_type).await?;
    Ok(structured.into())
}

#[tauri::command]
pub async fn ocr_set_api_key(
    app: AppHandle,
    provider: String,
    api_key: String,
) -> RpcResult<()> {
    if provider.trim().is_empty() {
        return Err(RpcError::Validation("provider is empty".into()));
    }
    if api_key.trim().is_empty() {
        return Err(RpcError::Validation("apiKey is empty".into()));
    }
    set_api_key(&app, &provider, &api_key).await?;
    Ok(())
}
