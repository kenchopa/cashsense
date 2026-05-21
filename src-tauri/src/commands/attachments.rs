//! Attachment commands.
//!
//! Files are written into `<app_data_dir>/attachments/<uuid>.<ext>`. The
//! row in `attachments` stores the **relative** path (from app data dir)
//! so the bytes are portable across machines should the user migrate
//! their data directory.
//!
//! MVP transport: bytes go over IPC as base64 strings on both sides, with
//! a hard 10 MiB cap to keep IPC frames bounded. Task 11+ may add a
//! streaming variant.

use std::path::{Path, PathBuf};

use base64::Engine;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

use crate::db::{Db, LOCAL_USER_ID};
use crate::dto::{
    AttachmentBytesDto, AttachmentDto, NewAttachmentInput, PickedFileBytesDto,
};
use crate::repo::{self, models::NewAttachment};
use crate::rpc_error::{RpcError, RpcResult};

/// Hard upper bound on attachment payload size. Keeps IPC frames small and
/// stops a single huge upload from blocking the runtime.
pub const MAX_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;

/// Allowed file extensions for attachments and picked files.
///
/// Narrower than the looser `^[a-z0-9]+$` shape from the security review;
/// matches the existing `mime_type` allowlist exactly.
pub const ALLOWED_EXTENSIONS: &[&str] =
    &["jpg", "jpeg", "png", "webp", "heic", "pdf", "gif"];

fn validate_mime(m: &str) -> RpcResult<()> {
    if m.starts_with("image/") || m == "application/pdf" {
        Ok(())
    } else {
        Err(RpcError::Validation(format!(
            "unsupported mimeType '{m}' (image/* or application/pdf only)"
        )))
    }
}

fn ext_from_mime(mime: &str) -> &'static str {
    match mime {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/png" => "png",
        "image/heic" => "heic",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "application/pdf" => "pdf",
        _ => "bin",
    }
}

fn mime_from_ext(ext: &str) -> &'static str {
    match ext {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "heic" => "image/heic",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

/// Normalise a renderer-supplied extension and assert it lives on the
/// allowlist. Rejects path separators, traversal segments, and anything
/// outside the narrow allowlist (see [`ALLOWED_EXTENSIONS`]).
fn validate_extension(raw: &str) -> RpcResult<String> {
    let trimmed = raw.trim().trim_start_matches('.').to_ascii_lowercase();
    if !ALLOWED_EXTENSIONS.contains(&trimmed.as_str()) {
        return Err(RpcError::Validation(
            "unsupported attachment extension".into(),
        ));
    }
    Ok(trimmed)
}

#[tauri::command]
pub async fn attachment_save(
    app: AppHandle,
    db: State<'_, Db>,
    input: NewAttachmentInput,
) -> RpcResult<AttachmentDto> {
    validate_mime(&input.mime_type)?;

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(input.base64.as_bytes())
        .map_err(|e| RpcError::Validation(format!("base64 decode failed: {e}")))?;
    if bytes.is_empty() {
        return Err(RpcError::Validation("attachment is empty".into()));
    }
    if bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err(RpcError::Validation(format!(
            "attachment too large: {} bytes (max {})",
            bytes.len(),
            MAX_ATTACHMENT_BYTES
        )));
    }

    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| RpcError::Internal(format!("resolving app data dir: {e}")))?;
    let attachments_dir = app_data_dir.join("attachments");
    tokio::fs::create_dir_all(&attachments_dir).await?;

    // M1: the renderer-supplied extension is validated against an
    // allowlist. Reject path separators, traversal segments, and anything
    // outside the narrow allowlist.
    let ext_owned: String = match input.file_extension.as_deref() {
        Some(s) if !s.trim().is_empty() => validate_extension(s)?,
        _ => ext_from_mime(&input.mime_type).to_string(),
    };

    let id = Uuid::new_v4().to_string();
    let filename = format!("{id}.{ext_owned}");
    let absolute = attachments_dir.join(&filename);
    let relative = format!("attachments/{filename}");

    let byte_count = bytes.len() as i64;
    tokio::fs::write(&absolute, &bytes).await?;

    let row = repo::attachments::create(
        db.pool(),
        NewAttachment {
            user_id: LOCAL_USER_ID.to_string(),
            relative_path: relative,
            mime_type: input.mime_type,
            bytes: byte_count,
        },
    )
    .await?;

    Ok(row.into())
}

/// Canonicalise both the candidate path and the attachments directory,
/// then assert containment. Returns `RpcError::Validation` if the
/// candidate escapes the attachments dir.
///
/// We canonicalise the candidate path AFTER confirming the file exists
/// on disk; for a missing file (DB row but no bytes) `attachment_get`
/// translates the I/O error to `NotFound` before this check runs.
pub(crate) async fn canonicalise_inside(
    candidate: &Path,
    base: &Path,
) -> RpcResult<PathBuf> {
    let candidate_canon = tokio::fs::canonicalize(candidate).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RpcError::NotFound
        } else {
            RpcError::Internal(format!(
                "canonicalising {}: {}",
                candidate.display(),
                e
            ))
        }
    })?;
    let base_canon = tokio::fs::canonicalize(base).await.map_err(|e| {
        RpcError::Internal(format!("canonicalising base {}: {}", base.display(), e))
    })?;
    if !candidate_canon.starts_with(&base_canon) {
        return Err(RpcError::Validation("invalid attachment path".into()));
    }
    Ok(candidate_canon)
}

#[tauri::command]
pub async fn attachment_get(
    app: AppHandle,
    db: State<'_, Db>,
    id: String,
) -> RpcResult<AttachmentBytesDto> {
    let row = repo::attachments::get(db.pool(), &id).await?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| RpcError::Internal(format!("resolving app data dir: {e}")))?;
    let attachments_dir = app_data_dir.join("attachments");
    let absolute = app_data_dir.join(&row.relative_path);

    // M1: defence-in-depth — canonicalise the candidate path and assert
    // it lives under the attachments dir. Even if a DB row was crafted
    // with `relative_path = "../../etc/passwd"` we refuse to serve bytes
    // from outside the attachments directory.
    let canon = canonicalise_inside(&absolute, &attachments_dir).await?;

    let bytes = tokio::fs::read(&canon).await.map_err(|e| {
        // Translate missing-file into NotFound — the DB row exists but the
        // file is gone (user nuked the data dir, etc.).
        if e.kind() == std::io::ErrorKind::NotFound {
            RpcError::NotFound
        } else {
            RpcError::Internal(format!("reading {}: {}", canon.display(), e))
        }
    })?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(AttachmentBytesDto {
        id: row.id,
        mime_type: row.mime_type,
        bytes: row.bytes,
        base64: encoded,
    })
}

#[tauri::command]
pub async fn attachment_list(db: State<'_, Db>) -> RpcResult<Vec<AttachmentDto>> {
    let rows = repo::attachments::list(db.pool(), LOCAL_USER_ID).await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

/// Read a user-picked file from disk and return the base64-encoded bytes.
///
/// The frontend obtains `path` from `@tauri-apps/plugin-dialog`'s `open`
/// dialog. Tauri's `fs:default` permission set scopes file reads to app
/// dirs only, so the renderer cannot use the FS plugin to read Desktop /
/// Downloads / Pictures paths a user might pick. Routing this through
/// Rust sidesteps that limitation while letting us enforce the same
/// size + extension allowlist as `attachment_save`.
///
/// MVP threat model: the dialog is user-driven (no programmatic picks),
/// so we trust the path the dialog returns. We still cap size and
/// validate the extension to prevent arbitrary-format ingest. We
/// explicitly refuse paths that would let the renderer "read" the app
/// secrets file: paths under the app data dir are rejected.
#[tauri::command]
pub async fn read_picked_file(
    app: AppHandle,
    path: String,
) -> RpcResult<PickedFileBytesDto> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(RpcError::Validation("path is empty".into()));
    }

    let candidate = PathBuf::from(trimmed);
    let ext_raw = candidate
        .extension()
        .and_then(|os| os.to_str())
        .unwrap_or("")
        .to_string();
    let ext = validate_extension(&ext_raw)?;
    let mime_type = mime_from_ext(&ext).to_string();

    // Canonicalise so we can compare against the app data dir.
    let canon = tokio::fs::canonicalize(&candidate).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RpcError::NotFound
        } else {
            RpcError::Internal(format!("canonicalising picked path: {e}"))
        }
    })?;

    // Refuse to read anything under the app data dir — the renderer must
    // not be able to use this command to read its own secrets file.
    if let Ok(app_data_dir) = app.path().app_data_dir() {
        if let Ok(app_data_canon) = tokio::fs::canonicalize(&app_data_dir).await {
            if canon.starts_with(&app_data_canon) {
                return Err(RpcError::Validation("invalid picked path".into()));
            }
        }
    }

    // Stat first so we can reject oversize files without buffering them.
    let meta = tokio::fs::metadata(&canon)
        .await
        .map_err(|e| RpcError::Internal(format!("stat {}: {}", canon.display(), e)))?;
    let byte_count = meta.len();
    if byte_count == 0 {
        return Err(RpcError::Validation("file is empty".into()));
    }
    if byte_count > MAX_ATTACHMENT_BYTES as u64 {
        return Err(RpcError::Validation(format!(
            "file too large: {} bytes (max {})",
            byte_count, MAX_ATTACHMENT_BYTES
        )));
    }

    let bytes = tokio::fs::read(&canon)
        .await
        .map_err(|e| RpcError::Internal(format!("reading {}: {}", canon.display(), e)))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(PickedFileBytesDto {
        bytes_base64: encoded,
        mime_type,
        byte_count: byte_count as i64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_extension_accepts_allowlisted_forms() {
        assert_eq!(validate_extension("jpg").unwrap(), "jpg");
        assert_eq!(validate_extension(".PNG").unwrap(), "png");
        assert_eq!(validate_extension("  PDF  ").unwrap(), "pdf");
        assert_eq!(validate_extension("jpeg").unwrap(), "jpeg");
    }

    #[test]
    fn validate_extension_rejects_path_separators() {
        // M1: the original sink — a malicious extension with traversal
        // segments now fails at the boundary.
        let err = validate_extension("jpg/../../etc/passwd").unwrap_err();
        assert!(matches!(err, RpcError::Validation(_)));
    }

    #[test]
    fn validate_extension_rejects_backslash_traversal() {
        let err = validate_extension("jpg\\..\\windows").unwrap_err();
        assert!(matches!(err, RpcError::Validation(_)));
    }

    #[test]
    fn validate_extension_rejects_dot_dot() {
        let err = validate_extension("..").unwrap_err();
        assert!(matches!(err, RpcError::Validation(_)));
    }

    #[test]
    fn validate_extension_rejects_random_extensions() {
        let err = validate_extension("exe").unwrap_err();
        assert!(matches!(err, RpcError::Validation(_)));

        let err = validate_extension("html").unwrap_err();
        assert!(matches!(err, RpcError::Validation(_)));
    }

    #[tokio::test]
    async fn canonicalise_inside_rejects_paths_outside_base() {
        let base = tempfile::tempdir().expect("tempdir for base");
        let outside = tempfile::NamedTempFile::new().expect("tempfile outside base");
        let _outside_path = outside.path().to_path_buf();
        drop(outside); // close handle; the file persists until tempfile drop

        // Recreate the outside file so canonicalize succeeds. The file
        // intentionally lives outside `base`.
        let outside_path = {
            let p = std::env::temp_dir().join(format!(
                "cashsense-outside-{}.bin",
                Uuid::new_v4()
            ));
            tokio::fs::write(&p, b"outside").await.expect("write outside");
            p
        };

        let res = canonicalise_inside(&outside_path, base.path()).await;
        let err = res.expect_err("expected validation error");
        match err {
            RpcError::Validation(msg) => {
                assert!(msg.contains("invalid attachment path"), "msg: {msg}");
            }
            other => panic!("expected Validation, got {other:?}"),
        }

        let _ = tokio::fs::remove_file(&outside_path).await;
    }

    #[tokio::test]
    async fn canonicalise_inside_accepts_paths_under_base() {
        let base = tempfile::tempdir().expect("tempdir for base");
        let inside = base.path().join("file.txt");
        tokio::fs::write(&inside, b"hi").await.expect("write inside");

        let canon = canonicalise_inside(&inside, base.path())
            .await
            .expect("inside path should canonicalise");
        let base_canon = tokio::fs::canonicalize(base.path())
            .await
            .expect("canonicalise base");
        assert!(canon.starts_with(&base_canon));
    }

    #[tokio::test]
    async fn canonicalise_inside_rejects_dot_dot_traversal() {
        // Simulates a DB row crafted with `relative_path = "../../etc/passwd"`.
        let app_data = tempfile::tempdir().expect("tempdir for app data");
        let attachments_dir = app_data.path().join("attachments");
        tokio::fs::create_dir_all(&attachments_dir)
            .await
            .expect("mkdir attachments");

        // Write a file outside the attachments dir but inside app_data —
        // representing a hypothetical secrets file.
        let outside = app_data.path().join("secrets.json");
        tokio::fs::write(&outside, b"{}")
            .await
            .expect("write outside");

        // The malicious relative path: starts under attachments_dir but
        // escapes via "..".
        let malicious = attachments_dir.join("../secrets.json");

        let res = canonicalise_inside(&malicious, &attachments_dir).await;
        let err = res.expect_err("expected validation error for traversal");
        match err {
            RpcError::Validation(msg) => {
                assert!(msg.contains("invalid attachment path"), "msg: {msg}");
            }
            other => panic!("expected Validation, got {other:?}"),
        }
    }
}
