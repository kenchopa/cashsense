//! Scan commands.
//!
//! Two extraction commands, one each for receipts and income documents.
//! Both:
//!   1. Look up the attachment row by id.
//!   2. Read the file bytes from disk (with the canonicalise-inside
//!      guard from `commands::attachments`).
//!   3. Pick the active provider (`current_provider`) — Claude Code if
//!      configured, stub for the undocumented `"stub"` setting, error
//!      otherwise.
//!   4. Call the provider and return the structured DTO.
//!
//! PRD §8.4 still applies: results are returned to the renderer for
//! mandatory user review; nothing is auto-saved.

use tauri::{AppHandle, Manager, State};

use crate::db::Db;
use crate::dto::{ScannedDocumentDto, StructuredIncomeDocDto, StructuredReceiptDto};
use crate::repo;
use crate::rpc_error::{RpcError, RpcResult};
use crate::scan::provider::current_provider;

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

/// Income-document counterpart to `scan_extract_receipt`. PRD §8.4
/// still applies: the result is returned for review only; the renderer
/// never auto-saves.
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

/// Unified auto-detect path. The provider classifies the document as
/// expense or income and extracts the union of fields in one shot.
/// The frontend uses this to skip the receipt-vs-income choice that
/// older entry points required.
#[tauri::command]
pub async fn scan_extract_auto(
    app: AppHandle,
    db: State<'_, Db>,
    attachment_id: String,
) -> RpcResult<ScannedDocumentDto> {
    let (bytes, mime_type) = load_attachment_bytes(&app, &db, &attachment_id).await?;
    let provider = current_provider(&app, &db).await?;
    let structured = provider.extract_document(&bytes, &mime_type).await?;
    Ok(structured.into())
}
