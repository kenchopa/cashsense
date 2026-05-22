//! Cashsense HTTP server.
//!
//! Mirrors the Tauri IPC surface as JSON-over-HTTP, intended for the
//! Docker / browser deployment path. The desktop installer keeps using
//! the Tauri binary; this one is only built when the `server` feature
//! is enabled (`cargo build --features server --bin cashsense-server`).
//!
//! Configuration (env vars):
//!   CASHSENSE_DATA_DIR — where SQLite + attachments + secrets live.
//!                        Default: ./data
//!   CASHSENSE_DIST_DIR — static files for the built frontend.
//!                        Default: ./dist
//!   CASHSENSE_PORT     — listen port. Default: 1420.
//!   CASHSENSE_HOST     — listen host. Default: 0.0.0.0.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Context;
use axum::{
    extract::{DefaultBodyLimit, Path as AxumPath, State as AxumState},
    http::{header, StatusCode},
    response::{IntoResponse, Json, Response},
    routing::{get, post},
    Router,
};
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use tower_http::cors::CorsLayer;
use tower_http::services::ServeDir;
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;
use uuid::Uuid;

use cashsense_lib::ai;
use cashsense_lib::ai::types::{
    CategoryBucketAggregate, InsightRequest, PeriodTotals, RecurringSummary,
};
use cashsense_lib::commands::categories::{
    category_create_impl, category_delete_impl, category_list_impl,
    category_reassign_and_delete_impl, category_update_impl,
};
use cashsense_lib::commands::settings::{settings_get_value, settings_set_value};
use cashsense_lib::db::{Db, LOCAL_USER_ID};
use cashsense_lib::dto::{
    AttachmentBytesDto, CategoryPatchInput, NewAttachmentInput, NewCategoryInput,
    NewRecurringScheduleInput, NewTransactionInput, PeriodInput, RecurringSchedulePatchInput,
    TransactionFilterInput, TransactionPatchInput,
};
use cashsense_lib::repo::{
    self,
    models::{
        CategoryKind, Frequency, NewInsight, NewSchedule, NewTransaction, Period, PeriodType,
        TransactionFilter, TransactionPatch,
    },
};
use cashsense_lib::repo::schedules::SchedulePatch;
use cashsense_lib::rpc_error::{RpcError, RpcResult};
use cashsense_lib::scan;

#[derive(Clone)]
struct AppState {
    db: Db,
    data_dir: Arc<PathBuf>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("cashsense_server=info,tower_http=info")),
        )
        .init();

    let data_dir = PathBuf::from(
        std::env::var("CASHSENSE_DATA_DIR").unwrap_or_else(|_| "./data".to_string()),
    );
    let dist_dir = PathBuf::from(
        std::env::var("CASHSENSE_DIST_DIR").unwrap_or_else(|_| "./dist".to_string()),
    );
    let host = std::env::var("CASHSENSE_HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
    let port: u16 = std::env::var("CASHSENSE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1420);

    tokio::fs::create_dir_all(&data_dir)
        .await
        .with_context(|| format!("creating data dir {}", data_dir.display()))?;

    tracing::info!(
        data_dir = %data_dir.display(),
        dist_dir = %dist_dir.display(),
        "opening database"
    );
    let db = Db::open(&data_dir).await?;

    let state = AppState {
        db,
        data_dir: Arc::new(data_dir),
    };

    // 20 MiB cap. Receipt/income photos go through `attachment_save`
    // as base64 in a JSON body — a 10 MiB photo inflates to ~13 MiB
    // after encoding. Axum's default of 2 MiB would silently reject
    // them with HTTP 413, hence the bump.
    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/:command", post(dispatch))
        .layer(DefaultBodyLimit::max(20 * 1024 * 1024))
        .fallback_service(ServeDir::new(&dist_dir).append_index_html_on_directories(true))
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let addr: SocketAddr = format!("{host}:{port}").parse().context("invalid host/port")?;
    tracing::info!(%addr, "cashsense server listening");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "schemaVersion": "0001" }))
}

/// Wraps any handler's `RpcResult<T: Serialize>` as a JSON response.
/// On `Err`, encodes the `RpcError` as the JSON body with HTTP 400 so
/// the frontend's existing `isRpcError` branch picks it up.
struct ApiResult(RpcResult<Value>);

impl IntoResponse for ApiResult {
    fn into_response(self) -> Response {
        match self.0 {
            Ok(v) => (StatusCode::OK, Json(v)).into_response(),
            Err(e) => {
                let status = match e {
                    RpcError::NotFound => StatusCode::NOT_FOUND,
                    RpcError::Validation(_) => StatusCode::BAD_REQUEST,
                    RpcError::Conflict(_) => StatusCode::CONFLICT,
                    RpcError::NotConfigured(_) => StatusCode::SERVICE_UNAVAILABLE,
                    RpcError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
                };
                let body = serde_json::to_value(&e)
                    .unwrap_or_else(|_| json!({ "kind": "internal", "detail": e.to_string() }));
                (status, Json(body)).into_response()
            }
        }
    }
}

fn ok<T: serde::Serialize>(value: T) -> ApiResult {
    match serde_json::to_value(value) {
        Ok(v) => ApiResult(Ok(v)),
        Err(e) => ApiResult(Err(RpcError::Internal(format!("serialise: {e}")))),
    }
}

fn ok_unit() -> ApiResult {
    ApiResult(Ok(Value::Null))
}

fn err(e: RpcError) -> ApiResult {
    ApiResult(Err(e))
}

/// Pull a typed field from the JSON body — replicates Tauri's named-
/// argument-style invoke contract.
fn arg<T: for<'de> Deserialize<'de>>(body: &Value, name: &str) -> RpcResult<T> {
    let v = body
        .get(name)
        .ok_or_else(|| RpcError::Validation(format!("missing argument '{name}'")))?;
    serde_json::from_value(v.clone())
        .map_err(|e| RpcError::Validation(format!("argument '{name}': {e}")))
}

fn arg_opt<T: for<'de> Deserialize<'de>>(body: &Value, name: &str) -> RpcResult<Option<T>> {
    match body.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => serde_json::from_value(v.clone())
            .map(Some)
            .map_err(|e| RpcError::Validation(format!("argument '{name}': {e}"))),
    }
}

fn parse_kind(raw: &str) -> RpcResult<CategoryKind> {
    CategoryKind::parse(raw)
        .ok_or_else(|| RpcError::Validation(format!("invalid category kind '{raw}'")))
}

fn parse_period_type(raw: &str) -> RpcResult<PeriodType> {
    match raw {
        "day" => Ok(PeriodType::Day),
        "month" => Ok(PeriodType::Month),
        "year" => Ok(PeriodType::Year),
        _ => Err(RpcError::Validation(format!("invalid periodType '{raw}'"))),
    }
}

fn validate_iso_date(s: &str, field: &str) -> RpcResult<()> {
    chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .map(|_| ())
        .map_err(|_| RpcError::Validation(format!("{field} must be YYYY-MM-DD, got '{s}'")))
}

/// Single dispatch entry point. `POST /api/<command>` with the args as
/// a JSON object body; the body is matched against the command name.
async fn dispatch(
    AxumPath(command): AxumPath<String>,
    AxumState(state): AxumState<AppState>,
    body: Option<Json<Value>>,
) -> ApiResult {
    let body = body.map(|Json(v)| v).unwrap_or(Value::Object(Default::default()));
    let pool = state.db.pool();
    let data_dir: &std::path::Path = state.data_dir.as_ref();

    match command.as_str() {
        // ---------- Health ----------
        "health_check" => ok(json!({ "ok": true, "schemaVersion": "0001" })),

        // ---------- Categories ----------
        "category_list" => match category_list_impl(pool).await {
            Ok(v) => ok(v),
            Err(e) => err(e),
        },
        "category_create" => match arg::<NewCategoryInput>(&body, "input") {
            Ok(input) => match category_create_impl(pool, input).await {
                Ok(v) => ok(v),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "category_update" => {
            let id = match arg::<String>(&body, "id") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let patch = match arg::<CategoryPatchInput>(&body, "patch") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            match category_update_impl(pool, &id, patch).await {
                Ok(v) => ok(v),
                Err(e) => err(e),
            }
        }
        "category_delete" => match arg::<String>(&body, "id") {
            Ok(id) => match category_delete_impl(pool, &id).await {
                Ok(()) => ok_unit(),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "category_reassign_and_delete" => {
            let from_id = match arg::<String>(&body, "fromId") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let to_id = match arg::<String>(&body, "toId") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            match category_reassign_and_delete_impl(pool, &from_id, &to_id).await {
                Ok(v) => ok(v),
                Err(e) => err(e),
            }
        }

        // ---------- Transactions ----------
        "tx_list" | "tx_search" => {
            let filter: Option<TransactionFilterInput> = match arg_opt(&body, "filter") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let f = filter.unwrap_or_default();
            let kind = match &f.kind {
                Some(k) => match cashsense_lib::repo::models::TransactionKind::parse(k) {
                    Some(v) => Some(v),
                    None => {
                        return err(RpcError::Validation(format!(
                            "invalid transaction kind '{k}'"
                        )))
                    }
                },
                None => None,
            };
            let filter = TransactionFilter {
                user_id: LOCAL_USER_ID.to_string(),
                date_from: f.date_from,
                date_to: f.date_to,
                amount_min_cents: f.amount_min_cents,
                amount_max_cents: f.amount_max_cents,
                kind,
                category_ids: f.category_ids,
                merchant_query: f.merchant_query,
                payment_method: f.payment_method,
                has_attachment: f.has_attachment,
                is_recurring: f.is_recurring,
                limit: f.limit,
                offset: f.offset,
            };
            match repo::transactions::list(pool, filter).await {
                Ok(rows) => ok(rows
                    .into_iter()
                    .map(cashsense_lib::dto::TransactionDto::from)
                    .collect::<Vec<_>>()),
                Err(e) => err(e.into()),
            }
        }
        "tx_get" => match arg::<String>(&body, "id") {
            Ok(id) => match repo::transactions::get(pool, &id).await {
                Ok(row) => ok(cashsense_lib::dto::TransactionDto::from(row)),
                Err(e) => err(e.into()),
            },
            Err(e) => err(e),
        },
        "tx_create" => match arg::<NewTransactionInput>(&body, "input") {
            Ok(input) => match tx_create_impl(pool, input).await {
                Ok(row) => ok(cashsense_lib::dto::TransactionDto::from(row)),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "tx_update" => {
            let id = match arg::<String>(&body, "id") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let patch = match arg::<TransactionPatchInput>(&body, "patch") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            match tx_update_impl(pool, &id, patch).await {
                Ok(row) => ok(cashsense_lib::dto::TransactionDto::from(row)),
                Err(e) => err(e),
            }
        }
        "tx_delete" => match arg::<String>(&body, "id") {
            Ok(id) => match repo::transactions::delete(pool, &id).await {
                Ok(()) => ok_unit(),
                Err(e) => err(e.into()),
            },
            Err(e) => err(e),
        },
        "recent_transactions" => {
            let limit: Option<i64> = match arg_opt(&body, "limit") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let limit = limit.unwrap_or(10).clamp(1, 200);
            match repo::aggregations::recent_transactions(pool, LOCAL_USER_ID, limit).await {
                Ok(rows) => ok(rows
                    .into_iter()
                    .map(cashsense_lib::dto::TransactionDto::from)
                    .collect::<Vec<_>>()),
                Err(e) => err(e.into()),
            }
        }
        "summary_day" => match arg::<String>(&body, "date") {
            Ok(date) => {
                if let Err(e) = validate_iso_date(&date, "date") {
                    return err(e);
                }
                match repo::aggregations::summary_for_day(pool, LOCAL_USER_ID, &date).await {
                    Ok(s) => ok(cashsense_lib::dto::DaySummaryDto::from(s)),
                    Err(e) => err(e.into()),
                }
            }
            Err(e) => err(e),
        },
        "summary_month" => {
            let year: i32 = match arg(&body, "year") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let month: u32 = match arg(&body, "month") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            if !(1..=12).contains(&month) {
                return err(RpcError::Validation(format!(
                    "month must be 1..=12, got {month}"
                )));
            }
            match repo::aggregations::summary_for_month(pool, LOCAL_USER_ID, year, month).await {
                Ok(s) => ok(cashsense_lib::dto::MonthSummaryDto::from(s)),
                Err(e) => err(e.into()),
            }
        }
        "summary_year" => match arg::<i32>(&body, "year") {
            Ok(year) => match repo::aggregations::summary_for_year(pool, LOCAL_USER_ID, year)
                .await
            {
                Ok(s) => ok(cashsense_lib::dto::YearSummaryDto::from(s)),
                Err(e) => err(e.into()),
            },
            Err(e) => err(e),
        },
        "category_breakdown" => match arg::<PeriodInput>(&body, "period") {
            Ok(period) => {
                let period: Period = period.into();
                match repo::aggregations::category_breakdown(pool, LOCAL_USER_ID, period).await {
                    Ok(rows) => ok(rows
                        .into_iter()
                        .map(cashsense_lib::dto::CategoryBucketDto::from)
                        .collect::<Vec<_>>()),
                    Err(e) => err(e.into()),
                }
            }
            Err(e) => err(e),
        },

        // ---------- Recurring ----------
        "recurring_list_active" => match repo::schedules::list_active(pool, LOCAL_USER_ID).await {
            Ok(rows) => ok(rows
                .into_iter()
                .map(cashsense_lib::dto::RecurringScheduleDto::from)
                .collect::<Vec<_>>()),
            Err(e) => err(e.into()),
        },
        "recurring_upcoming" => {
            let window_days: Option<i64> = match arg_opt(&body, "windowDays") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let window = window_days.unwrap_or(30).clamp(1, 365);
            match repo::aggregations::recurring_upcoming(pool, LOCAL_USER_ID, window).await {
                Ok(rows) => ok(rows
                    .into_iter()
                    .map(cashsense_lib::dto::UpcomingRecurringDto::from)
                    .collect::<Vec<_>>()),
                Err(e) => err(e.into()),
            }
        }
        "recurring_advance" => {
            let id = match arg::<String>(&body, "id") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let next = match arg::<String>(&body, "nextDueDate") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            if let Err(e) = validate_iso_date(&next, "nextDueDate") {
                return err(e);
            }
            match repo::schedules::mark_advanced(pool, &id, &next).await {
                Ok(()) => ok_unit(),
                Err(e) => err(e.into()),
            }
        }
        "recurring_create" => match arg::<NewRecurringScheduleInput>(&body, "input") {
            Ok(input) => match recurring_create_impl(pool, input).await {
                Ok(row) => ok(cashsense_lib::dto::RecurringScheduleDto::from(row)),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "recurring_delete" => {
            let schedule_id = match arg::<String>(&body, "scheduleId") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let delete_future = match arg::<bool>(&body, "deleteFutureOccurrences") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            match recurring_delete_impl(pool, &schedule_id, delete_future).await {
                Ok(()) => ok_unit(),
                Err(e) => err(e),
            }
        }
        "recurring_update" => {
            let schedule_id = match arg::<String>(&body, "scheduleId") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let patch = match arg::<RecurringSchedulePatchInput>(&body, "patch") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            match recurring_update_impl(pool, &schedule_id, patch).await {
                Ok(row) => ok(cashsense_lib::dto::RecurringScheduleDto::from(row)),
                Err(e) => err(e),
            }
        }

        // ---------- Settings ----------
        "settings_get" => match settings_get_value(pool).await {
            Ok(v) => ApiResult(Ok(v)),
            Err(e) => err(e),
        },
        "settings_set" => match arg::<Value>(&body, "patch") {
            Ok(patch) => match settings_set_value(pool, patch).await {
                Ok(v) => ApiResult(Ok(v)),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },

        // ---------- Attachments ----------
        "attachment_list" => match repo::attachments::list(pool, LOCAL_USER_ID).await {
            Ok(rows) => ok(rows
                .into_iter()
                .map(cashsense_lib::dto::AttachmentDto::from)
                .collect::<Vec<_>>()),
            Err(e) => err(e.into()),
        },
        "attachment_save" => match arg::<NewAttachmentInput>(&body, "input") {
            Ok(input) => match attachment_save_impl(pool, data_dir, input).await {
                Ok(dto) => ok(dto),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "attachment_get" => match arg::<String>(&body, "id") {
            Ok(id) => match attachment_get_impl(pool, data_dir, &id).await {
                Ok(dto) => ok(dto),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        // `read_picked_file` is intentionally unsupported in the
        // browser deployment — the dialog flow lives in Tauri. The
        // browser frontend uses a regular <input type="file"> and
        // pipes bytes through `attachment_save` instead.
        "read_picked_file" => err(RpcError::NotConfigured(
            "read_picked_file is desktop-only — use <input type=file> in the browser path".into(),
        )),

        // ---------- Insights ----------
        "insight_generate" => match arg::<cashsense_lib::commands::insights::InsightPeriodInput>(
            &body, "period",
        ) {
            Ok(period) => match insight_generate_impl(pool, data_dir, period).await {
                Ok(dto) => ok(dto),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "insight_get_cached" => match arg::<cashsense_lib::commands::insights::InsightPeriodInput>(
            &body, "period",
        ) {
            Ok(period) => match parse_period_type(&period.period_type) {
                Ok(pt) => match repo::insights::get_cached(
                    pool,
                    LOCAL_USER_ID,
                    pt,
                    &period.period_start,
                    &period.period_end,
                )
                .await
                {
                    Ok(row) => match row {
                        Some(r) => ok(Some(cashsense_lib::dto::AiInsightDto::from(r))),
                        None => ok(Option::<cashsense_lib::dto::AiInsightDto>::None),
                    },
                    Err(e) => err(e.into()),
                },
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "ai_set_api_key" => {
            let provider = match arg::<String>(&body, "provider") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            let api_key = match arg::<String>(&body, "apiKey") {
                Ok(v) => v,
                Err(e) => return err(e),
            };
            if provider.trim().is_empty() {
                return err(RpcError::Validation("provider is empty".into()));
            }
            if api_key.trim().is_empty() {
                return err(RpcError::Validation("apiKey is empty".into()));
            }
            if !matches!(provider.as_str(), "anthropic" | "openai") {
                return err(RpcError::Validation(format!(
                    "provider '{provider}' does not use an API key"
                )));
            }
            match ai::provider::set_api_key_at(data_dir, &provider, &api_key).await {
                Ok(()) => ok_unit(),
                Err(e) => err(e.into()),
            }
        }

        // ---------- Scan ----------
        "scan_extract_receipt" => match arg::<String>(&body, "attachmentId") {
            Ok(id) => match scan_extract_impl(pool, data_dir, &id, ScanKind::Receipt).await {
                Ok(v) => ApiResult(Ok(v)),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "scan_extract_income_doc" => match arg::<String>(&body, "attachmentId") {
            Ok(id) => match scan_extract_impl(pool, data_dir, &id, ScanKind::IncomeDoc).await {
                Ok(v) => ApiResult(Ok(v)),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
        "scan_extract_auto" => match arg::<String>(&body, "attachmentId") {
            Ok(id) => match scan_extract_impl(pool, data_dir, &id, ScanKind::Auto).await {
                Ok(v) => ApiResult(Ok(v)),
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },

        other => err(RpcError::Validation(format!("unknown command '{other}'"))),
    }
}

// ---------- Attachment helpers (mirror commands::attachments) ----------

const MAX_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "heic", "pdf", "gif"];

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

fn validate_extension(raw: &str) -> RpcResult<String> {
    let trimmed = raw.trim().trim_start_matches('.').to_ascii_lowercase();
    if !ALLOWED_EXTENSIONS.contains(&trimmed.as_str()) {
        return Err(RpcError::Validation(
            "unsupported attachment extension".into(),
        ));
    }
    Ok(trimmed)
}

async fn attachment_save_impl(
    pool: &sqlx::SqlitePool,
    data_dir: &std::path::Path,
    input: NewAttachmentInput,
) -> RpcResult<cashsense_lib::dto::AttachmentDto> {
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

    let attachments_dir = data_dir.join("attachments");
    tokio::fs::create_dir_all(&attachments_dir).await?;

    let ext_owned = match input.file_extension.as_deref() {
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
        pool,
        cashsense_lib::repo::models::NewAttachment {
            user_id: LOCAL_USER_ID.to_string(),
            relative_path: relative,
            mime_type: input.mime_type,
            bytes: byte_count,
        },
    )
    .await?;
    Ok(row.into())
}

async fn attachment_get_impl(
    pool: &sqlx::SqlitePool,
    data_dir: &std::path::Path,
    id: &str,
) -> RpcResult<AttachmentBytesDto> {
    let row = repo::attachments::get(pool, id).await?;
    let attachments_dir = data_dir.join("attachments");
    let absolute = data_dir.join(&row.relative_path);

    // Mirror the canonicalise-inside check from commands::attachments.
    let candidate_canon = tokio::fs::canonicalize(&absolute).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RpcError::NotFound
        } else {
            RpcError::Internal(format!("canonicalising {}: {}", absolute.display(), e))
        }
    })?;
    let base_canon = tokio::fs::canonicalize(&attachments_dir).await.map_err(|e| {
        RpcError::Internal(format!("canonicalising base: {e}"))
    })?;
    if !candidate_canon.starts_with(&base_canon) {
        return Err(RpcError::Validation("invalid attachment path".into()));
    }

    let bytes = tokio::fs::read(&candidate_canon).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RpcError::NotFound
        } else {
            RpcError::Internal(format!("reading {}: {}", candidate_canon.display(), e))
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

// ---------- Scan helpers ----------

enum ScanKind {
    Receipt,
    IncomeDoc,
    Auto,
}

async fn load_attachment_bytes(
    pool: &sqlx::SqlitePool,
    data_dir: &std::path::Path,
    attachment_id: &str,
) -> RpcResult<(Vec<u8>, String)> {
    if attachment_id.trim().is_empty() {
        return Err(RpcError::Validation("attachmentId is empty".into()));
    }
    let row = repo::attachments::get(pool, attachment_id).await?;
    let attachments_dir = data_dir.join("attachments");
    let absolute = data_dir.join(&row.relative_path);
    let candidate_canon = tokio::fs::canonicalize(&absolute).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RpcError::NotFound
        } else {
            RpcError::Internal(format!("canonicalising {}: {}", absolute.display(), e))
        }
    })?;
    let base_canon = tokio::fs::canonicalize(&attachments_dir).await.map_err(|e| {
        RpcError::Internal(format!("canonicalising base: {e}"))
    })?;
    if !candidate_canon.starts_with(&base_canon) {
        return Err(RpcError::Validation("invalid attachment path".into()));
    }
    let bytes = tokio::fs::read(&candidate_canon).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RpcError::NotFound
        } else {
            RpcError::Internal(format!("reading {}: {}", candidate_canon.display(), e))
        }
    })?;
    Ok((bytes, row.mime_type))
}

async fn scan_extract_impl(
    pool: &sqlx::SqlitePool,
    data_dir: &std::path::Path,
    attachment_id: &str,
    kind: ScanKind,
) -> RpcResult<Value> {
    let (bytes, mime_type) = load_attachment_bytes(pool, data_dir, attachment_id).await?;
    let provider = scan::provider::current_provider_at(data_dir, pool)
        .await
        .map_err(RpcError::from)?;
    match kind {
        ScanKind::Receipt => {
            let r = provider
                .extract_receipt(&bytes, &mime_type)
                .await
                .map_err(RpcError::from)?;
            let dto: cashsense_lib::dto::StructuredReceiptDto = r.into();
            Ok(serde_json::to_value(dto).map_err(|e| RpcError::Internal(e.to_string()))?)
        }
        ScanKind::IncomeDoc => {
            let r = provider
                .extract_income_doc(&bytes, &mime_type)
                .await
                .map_err(RpcError::from)?;
            let dto: cashsense_lib::dto::StructuredIncomeDocDto = r.into();
            Ok(serde_json::to_value(dto).map_err(|e| RpcError::Internal(e.to_string()))?)
        }
        ScanKind::Auto => {
            let r = provider
                .extract_document(&bytes, &mime_type)
                .await
                .map_err(RpcError::from)?;
            let dto: cashsense_lib::dto::ScannedDocumentDto = r.into();
            Ok(serde_json::to_value(dto).map_err(|e| RpcError::Internal(e.to_string()))?)
        }
    }
}

// ---------- Insights ----------

async fn insight_generate_impl(
    pool: &sqlx::SqlitePool,
    data_dir: &std::path::Path,
    period: cashsense_lib::commands::insights::InsightPeriodInput,
) -> RpcResult<cashsense_lib::dto::AiInsightDto> {
    let pt = parse_period_type(&period.period_type)?;
    if period.period_start.is_empty() || period.period_end.is_empty() {
        return Err(RpcError::Validation(
            "periodStart and periodEnd are required".into(),
        ));
    }
    validate_iso_date(&period.period_start, "periodStart")?;
    validate_iso_date(&period.period_end, "periodEnd")?;

    let user = repo::users::get_by_id(pool, LOCAL_USER_ID).await?;
    let currency = user.default_currency.clone();

    let totals = fetch_totals(pool, &pt, &period.period_start).await?;
    let period_enum = period_for_breakdown(&pt, &period.period_start)?;
    let breakdown_rows =
        repo::aggregations::category_breakdown(pool, LOCAL_USER_ID, period_enum).await?;
    let category_breakdown: Vec<CategoryBucketAggregate> = breakdown_rows
        .into_iter()
        .filter(|b| b.currency == currency)
        .map(|b| CategoryBucketAggregate {
            category_name: b
                .category_name
                .unwrap_or_else(|| "Uncategorised".to_string()),
            kind: b.kind,
            total_cents: b.total_cents,
        })
        .collect();

    let previous_period_totals = fetch_previous_totals(pool, &pt, &period.period_start)
        .await
        .ok();
    let recurring_summary = fetch_recurring_summary(pool).await.ok();

    let request = InsightRequest {
        period_type: pt,
        period_start: period.period_start.clone(),
        period_end: period.period_end.clone(),
        currency: currency.clone(),
        totals,
        category_breakdown,
        previous_period_totals,
        recurring_summary,
    };

    let provider = ai::provider::current_provider_at(data_dir, pool)
        .await
        .map_err(RpcError::from)?;
    let response = provider.generate(request).await.map_err(RpcError::from)?;

    let payload_json = serde_json::to_string(&response).map_err(|e| {
        RpcError::Internal(format!("serialise InsightResponse: {e}"))
    })?;
    let provider_label = match serde_json::from_str::<Value>(&user.settings_json)
        .ok()
        .as_ref()
        .and_then(|v| v.pointer("/ai/provider"))
        .and_then(|x| x.as_str())
    {
        Some(p) if matches!(p, "claudeCode" | "anthropic" | "openai" | "stub") => p.to_string(),
        _ => "stub".to_string(),
    };

    let row = repo::insights::upsert(
        pool,
        NewInsight {
            user_id: LOCAL_USER_ID.to_string(),
            period_type: pt,
            period_start: period.period_start,
            period_end: period.period_end,
            payload_json,
            provider: provider_label,
        },
    )
    .await?;
    Ok(row.into())
}

async fn fetch_totals(
    pool: &sqlx::SqlitePool,
    pt: &PeriodType,
    period_start: &str,
) -> RpcResult<PeriodTotals> {
    use chrono::Datelike;
    match pt {
        PeriodType::Day => {
            let s = repo::aggregations::summary_for_day(pool, LOCAL_USER_ID, period_start)
                .await?;
            Ok(PeriodTotals {
                income_cents: s.income_cents,
                expense_cents: s.expense_cents,
                net_cents: s.net_cents,
                transaction_count: s.count,
            })
        }
        PeriodType::Month => {
            let d = chrono::NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
                .map_err(|e| RpcError::Validation(format!("periodStart: {e}")))?;
            let s =
                repo::aggregations::summary_for_month(pool, LOCAL_USER_ID, d.year(), d.month())
                    .await?;
            Ok(PeriodTotals {
                income_cents: s.income_cents,
                expense_cents: s.expense_cents,
                net_cents: s.net_cents,
                transaction_count: s.count,
            })
        }
        PeriodType::Year => {
            let d = chrono::NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
                .map_err(|e| RpcError::Validation(format!("periodStart: {e}")))?;
            let s = repo::aggregations::summary_for_year(pool, LOCAL_USER_ID, d.year()).await?;
            Ok(PeriodTotals {
                income_cents: s.income_cents,
                expense_cents: s.expense_cents,
                net_cents: s.net_cents,
                transaction_count: s.count,
            })
        }
    }
}

async fn fetch_previous_totals(
    pool: &sqlx::SqlitePool,
    pt: &PeriodType,
    period_start: &str,
) -> RpcResult<PeriodTotals> {
    use chrono::Datelike;
    let prev_start = match pt {
        PeriodType::Day => {
            let d = chrono::NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
                .map_err(|e| RpcError::Validation(format!("periodStart: {e}")))?;
            (d - chrono::Duration::days(1)).format("%Y-%m-%d").to_string()
        }
        PeriodType::Month => {
            let d = chrono::NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
                .map_err(|e| RpcError::Validation(format!("periodStart: {e}")))?;
            let (py, pm) = if d.month() == 1 {
                (d.year() - 1, 12)
            } else {
                (d.year(), d.month() - 1)
            };
            format!("{py:04}-{pm:02}-01")
        }
        PeriodType::Year => {
            let d = chrono::NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
                .map_err(|e| RpcError::Validation(format!("periodStart: {e}")))?;
            format!("{:04}-01-01", d.year() - 1)
        }
    };
    fetch_totals(pool, pt, &prev_start).await
}

async fn fetch_recurring_summary(pool: &sqlx::SqlitePool) -> RpcResult<RecurringSummary> {
    let upcoming = repo::aggregations::recurring_upcoming(pool, LOCAL_USER_ID, 30).await?;
    let count = upcoming.len() as i64;
    let total_cents = upcoming.iter().map(|r| r.projected_amount_cents).sum();
    Ok(RecurringSummary {
        upcoming_count: count,
        upcoming_total_cents: total_cents,
    })
}

fn period_for_breakdown(pt: &PeriodType, period_start: &str) -> RpcResult<Period> {
    use chrono::Datelike;
    let date = chrono::NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
        .map_err(|_| RpcError::Validation(format!("periodStart invalid: {period_start}")))?;
    Ok(match pt {
        PeriodType::Day => Period::Day(date.to_string()),
        PeriodType::Month => Period::Month(date.year(), date.month()),
        PeriodType::Year => Period::Year(date.year()),
    })
}

fn previous_period(pt: &PeriodType, period_start: &str) -> RpcResult<Period> {
    use chrono::Datelike;
    let date = chrono::NaiveDate::parse_from_str(period_start, "%Y-%m-%d")
        .map_err(|_| RpcError::Validation(format!("periodStart invalid: {period_start}")))?;
    Ok(match pt {
        PeriodType::Day => {
            Period::Day((date - chrono::Duration::days(1)).to_string())
        }
        PeriodType::Month => {
            let (year, month) = if date.month() == 1 {
                (date.year() - 1, 12)
            } else {
                (date.year(), date.month() - 1)
            };
            Period::Month(year, month)
        }
        PeriodType::Year => Period::Year(date.year() - 1),
    })
}

// ---------- Transaction helpers (validation mirrored from commands::transactions) ----------

async fn tx_create_impl(
    pool: &sqlx::SqlitePool,
    input: NewTransactionInput,
) -> RpcResult<cashsense_lib::repo::models::Transaction> {
    if input.title.trim().is_empty() {
        return Err(RpcError::Validation("title is empty".into()));
    }
    if input.amount_cents <= 0 {
        return Err(RpcError::Validation("amountCents must be > 0".into()));
    }
    if input.currency.len() != 3 {
        return Err(RpcError::Validation(
            "currency must be a 3-letter ISO-4217 code".into(),
        ));
    }
    validate_iso_date(&input.date, "date")?;
    let kind = cashsense_lib::repo::models::TransactionKind::parse(&input.kind)
        .ok_or_else(|| RpcError::Validation(format!("invalid kind '{}'", input.kind)))?;
    Ok(repo::transactions::create(
        pool,
        NewTransaction {
            user_id: LOCAL_USER_ID.to_string(),
            kind,
            title: input.title,
            amount_cents: input.amount_cents,
            currency: input.currency.to_ascii_uppercase(),
            date: input.date,
            category_id: input.category_id,
            merchant_or_source: input.merchant_or_source,
            payment_method: input.payment_method,
            notes: input.notes,
            attachment_id: input.attachment_id,
            is_recurring: input.is_recurring,
            recurring_schedule_id: input.recurring_schedule_id,
        },
    )
    .await?)
}

async fn tx_update_impl(
    pool: &sqlx::SqlitePool,
    id: &str,
    patch: TransactionPatchInput,
) -> RpcResult<cashsense_lib::repo::models::Transaction> {
    let kind = match &patch.kind {
        Some(k) => Some(
            cashsense_lib::repo::models::TransactionKind::parse(k)
                .ok_or_else(|| RpcError::Validation(format!("invalid kind '{k}'")))?,
        ),
        None => None,
    };
    if let Some(t) = &patch.title {
        if t.trim().is_empty() {
            return Err(RpcError::Validation("title is empty".into()));
        }
    }
    if let Some(a) = patch.amount_cents {
        if a <= 0 {
            return Err(RpcError::Validation("amountCents must be > 0".into()));
        }
    }
    if let Some(c) = &patch.currency {
        if c.len() != 3 {
            return Err(RpcError::Validation(
                "currency must be a 3-letter ISO-4217 code".into(),
            ));
        }
    }
    if let Some(d) = &patch.date {
        validate_iso_date(d, "date")?;
    }
    let currency = patch.currency.clone().map(|c| c.to_ascii_uppercase());
    Ok(repo::transactions::update(
        pool,
        id,
        TransactionPatch {
            kind,
            title: patch.title,
            amount_cents: patch.amount_cents,
            currency,
            date: patch.date,
            category_id: patch.category_id,
            merchant_or_source: patch.merchant_or_source,
            payment_method: patch.payment_method,
            notes: patch.notes,
            attachment_id: patch.attachment_id,
            is_recurring: patch.is_recurring,
            recurring_schedule_id: patch.recurring_schedule_id,
        },
    )
    .await?)
}

// ---------- Recurring helpers ----------

async fn recurring_create_impl(
    pool: &sqlx::SqlitePool,
    input: NewRecurringScheduleInput,
) -> RpcResult<cashsense_lib::repo::models::RecurringSchedule> {
    if input.transaction_template_id.trim().is_empty() {
        return Err(RpcError::Validation(
            "transactionTemplateId is empty".into(),
        ));
    }
    if input.interval < 1 {
        return Err(RpcError::Validation("interval must be >= 1".into()));
    }
    let frequency = Frequency::parse(&input.frequency).ok_or_else(|| {
        RpcError::Validation(format!(
            "invalid frequency '{}': expected daily|weekly|monthly|yearly|custom",
            input.frequency
        ))
    })?;
    validate_iso_date(&input.start_date, "startDate")?;
    if let Some(end) = &input.end_date {
        validate_iso_date(end, "endDate")?;
        if end < &input.start_date {
            return Err(RpcError::Validation(format!(
                "endDate ({end}) must be >= startDate ({})",
                input.start_date
            )));
        }
    }
    validate_iso_date(&input.next_due_date, "nextDueDate")?;

    let created = repo::schedules::create(
        pool,
        NewSchedule {
            user_id: LOCAL_USER_ID.to_string(),
            transaction_template_id: input.transaction_template_id.clone(),
            frequency,
            interval: input.interval,
            start_date: input.start_date,
            end_date: input.end_date,
            next_due_date: input.next_due_date,
        },
    )
    .await?;

    let patch = TransactionPatch {
        is_recurring: Some(true),
        recurring_schedule_id: Some(Some(created.id.clone())),
        ..TransactionPatch::default()
    };
    let template_after =
        repo::transactions::update(pool, &input.transaction_template_id, patch).await?;

    if let Err(e) = repo::schedules::materialize_forward(pool, &created.id, &template_after).await
    {
        tracing::warn!(
            "failed to materialise occurrences for schedule {}: {e}",
            created.id
        );
    }

    let refreshed = repo::schedules::find_by_id(pool, &created.id)
        .await?
        .unwrap_or(created);
    Ok(refreshed)
}

async fn recurring_delete_impl(
    pool: &sqlx::SqlitePool,
    schedule_id: &str,
    delete_future_occurrences: bool,
) -> RpcResult<()> {
    if delete_future_occurrences {
        let today = chrono::Local::now().date_naive().format("%Y-%m-%d").to_string();
        let existing = repo::schedules::find_by_id(pool, schedule_id)
            .await?
            .ok_or_else(|| RpcError::NotFound)?;
        repo::transactions::delete_future_for_schedule(pool, &existing.id, &today).await?;
    }
    repo::schedules::delete(pool, schedule_id).await?;
    Ok(())
}

async fn recurring_update_impl(
    pool: &sqlx::SqlitePool,
    schedule_id: &str,
    patch: RecurringSchedulePatchInput,
) -> RpcResult<cashsense_lib::repo::models::RecurringSchedule> {
    let frequency = match &patch.frequency {
        Some(f) => Some(Frequency::parse(f).ok_or_else(|| {
            RpcError::Validation(format!("invalid frequency '{f}'"))
        })?),
        None => None,
    };
    if let Some(d) = &patch.start_date {
        validate_iso_date(d, "startDate")?;
    }
    if let Some(Some(d)) = &patch.end_date {
        validate_iso_date(d, "endDate")?;
    }
    if let Some(i) = patch.interval {
        if i < 1 {
            return Err(RpcError::Validation("interval must be >= 1".into()));
        }
    }
    let p = SchedulePatch {
        frequency,
        interval: patch.interval,
        start_date: patch.start_date,
        end_date: patch.end_date,
        next_due_date: None,
    };
    let updated = repo::schedules::update(pool, schedule_id, p).await?;

    // Re-materialize forward — same behaviour as the Tauri command's
    // post-update step.
    let template = repo::transactions::get(pool, &updated.transaction_template_id).await?;
    if let Err(e) = repo::schedules::materialize_forward(pool, &updated.id, &template).await {
        tracing::warn!(
            "failed to re-materialise occurrences for schedule {}: {e}",
            updated.id
        );
    }
    Ok(updated)
}

#[allow(dead_code)]
fn _force_imports() {
    let _ = header::CONTENT_TYPE;
}
