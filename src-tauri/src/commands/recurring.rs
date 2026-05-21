//! Recurring-schedule commands.

use chrono::NaiveDate;
use tauri::State;

use crate::db::{Db, LOCAL_USER_ID};
use crate::dto::{
    NewRecurringScheduleInput, RecurringScheduleDto, RecurringSchedulePatchInput,
    UpcomingRecurringDto,
};
use crate::repo;
use crate::repo::models::{Frequency, NewSchedule, TransactionPatch};
use crate::repo::schedules::SchedulePatch;
use crate::rpc_error::{RpcError, RpcResult};

fn today_iso() -> String {
    chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string()
}

fn validate_iso_date(s: &str, field: &str) -> RpcResult<()> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .map(|_| ())
        .map_err(|_| RpcError::Validation(format!("{field} must be YYYY-MM-DD, got '{s}'")))
}

#[tauri::command]
pub async fn recurring_list_active(
    db: State<'_, Db>,
) -> RpcResult<Vec<RecurringScheduleDto>> {
    let rows = repo::schedules::list_active(db.pool(), LOCAL_USER_ID).await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

#[tauri::command]
pub async fn recurring_upcoming(
    db: State<'_, Db>,
    window_days: Option<i64>,
) -> RpcResult<Vec<UpcomingRecurringDto>> {
    let window = window_days.unwrap_or(30).clamp(1, 365);
    let rows =
        repo::aggregations::recurring_upcoming(db.pool(), LOCAL_USER_ID, window).await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

/// Mark the current `nextDueDate` of a schedule as recorded and advance to
/// the supplied date. The caller (frontend) computes the next occurrence
/// using `recurring_upcoming` and then calls this to persist the advance.
#[tauri::command]
pub async fn recurring_advance(
    db: State<'_, Db>,
    id: String,
    next_due_date: String,
) -> RpcResult<()> {
    NaiveDate::parse_from_str(&next_due_date, "%Y-%m-%d").map_err(|_| {
        RpcError::Validation(format!(
            "nextDueDate must be YYYY-MM-DD, got '{next_due_date}'"
        ))
    })?;
    repo::schedules::mark_advanced(db.pool(), &id, &next_due_date).await?;
    Ok(())
}

/// Create a recurring schedule for an existing transaction "template"
/// row, then point the template's `recurring_schedule_id` back at the
/// new schedule.
///
/// The frontend calls `tx_create({..., isRecurring: true})` first to
/// obtain the template `id`, then calls this command to attach the
/// schedule. We do not transact across the two commands — the second
/// step is idempotent enough (if it fails, the transaction still exists
/// but is unscheduled) that the frontend can surface a warning and
/// the user can retry from a future "schedule" UI without losing data.
#[tauri::command]
pub async fn recurring_create(
    db: State<'_, Db>,
    input: NewRecurringScheduleInput,
) -> RpcResult<RecurringScheduleDto> {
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
        db.pool(),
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

    // Patch the template transaction so it points back at the schedule
    // (and is flagged `is_recurring = true` even if the caller forgot).
    let patch = TransactionPatch {
        is_recurring: Some(true),
        recurring_schedule_id: Some(Some(created.id.clone())),
        ..TransactionPatch::default()
    };
    let template_after =
        repo::transactions::update(db.pool(), &input.transaction_template_id, patch).await?;

    // Materialize future occurrences as real transaction rows so future
    // months render recurring entries automatically. If materialization
    // fails partway (e.g. a transient sqlx error), we swallow the error
    // and return the schedule itself — the user's primary intent
    // (creating the schedule) succeeded, and missing rows can be
    // backfilled by re-calling the command (it's idempotent).
    if let Err(err) =
        repo::schedules::materialize_forward(db.pool(), &created.id, &template_after).await
    {
        // We can't easily reach the Tauri logger from here; eprintln is
        // visible in dev logs and tests. The schedule + template row
        // still exist, so the user keeps their data.
        eprintln!(
            "warning: failed to materialize occurrences for schedule {}: {err}",
            created.id
        );
    }

    // Re-fetch the schedule so the caller gets the up-to-date
    // `next_due_date` set by the materializer.
    let refreshed = repo::schedules::find_by_id(db.pool(), &created.id)
        .await?
        .unwrap_or(created);

    Ok(refreshed.into())
}

/// Stop a recurring schedule.
///
/// When `delete_future_occurrences` is true, every materialised
/// transaction linked to this schedule whose date is **strictly** after
/// today is removed. Past occurrences are always kept — they're real
/// history. The template transaction (the row referenced by
/// `schedule.transaction_template_id`) gets its `is_recurring` flag
/// flipped off and its `recurring_schedule_id` cleared so the existing
/// row continues to render as a one-off entry.
///
/// All inserts/updates run inside a single sqlx transaction so a
/// partial failure rolls everything back. The schedule row itself is
/// deleted last; on success the call returns `()`.
#[tauri::command]
pub async fn recurring_delete(
    db: State<'_, Db>,
    schedule_id: String,
    delete_future_occurrences: bool,
) -> RpcResult<()> {
    if schedule_id.trim().is_empty() {
        return Err(RpcError::Validation("scheduleId is empty".into()));
    }

    // Look up the schedule up-front so we can fail fast with a precise
    // error and so we know the template id before the transaction starts.
    let schedule = repo::schedules::find_by_id(db.pool(), &schedule_id)
        .await?
        .ok_or_else(|| {
            RpcError::Validation(format!("schedule {schedule_id} not found"))
        })?;

    let today = today_iso();

    let mut tx = db.pool().begin().await.map_err(|e| {
        RpcError::Internal(format!("begin tx: {e}"))
    })?;

    if delete_future_occurrences {
        sqlx::query(
            "DELETE FROM transactions WHERE recurring_schedule_id = ? AND date > ?",
        )
        .bind(&schedule.id)
        .bind(&today)
        .execute(&mut *tx)
        .await
        .map_err(|e| RpcError::Internal(format!("delete future occurrences: {e}")))?;
    }

    // Detach the template transaction so it lingers as a normal entry.
    sqlx::query(
        "UPDATE transactions SET is_recurring = 0, recurring_schedule_id = NULL \
         WHERE id = ?",
    )
    .bind(&schedule.transaction_template_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| RpcError::Internal(format!("detach template: {e}")))?;

    sqlx::query("DELETE FROM recurring_schedules WHERE id = ?")
        .bind(&schedule.id)
        .execute(&mut *tx)
        .await
        .map_err(|e| RpcError::Internal(format!("delete schedule row: {e}")))?;

    tx.commit()
        .await
        .map_err(|e| RpcError::Internal(format!("commit tx: {e}")))?;

    Ok(())
}

/// Update a recurring schedule's shape and, if the recurrence pattern
/// changed, regenerate its future occurrences.
///
/// "Shape change" means any of frequency, interval, start date or end
/// date moved. When the shape changes we:
///   1. Wipe strictly-future occurrences for this schedule.
///   2. Persist the new fields.
///   3. Call [`repo::schedules::materialize_forward`] against the
///      template transaction so the calendar refills.
///
/// When the patch only touches metadata not exposed here (i.e. nothing
/// — every field in the patch IS a shape field) the call still works:
/// passing an empty patch is a cheap no-op that returns the current
/// schedule.
#[tauri::command]
pub async fn recurring_update(
    db: State<'_, Db>,
    schedule_id: String,
    patch: RecurringSchedulePatchInput,
) -> RpcResult<RecurringScheduleDto> {
    if schedule_id.trim().is_empty() {
        return Err(RpcError::Validation("scheduleId is empty".into()));
    }

    let existing = repo::schedules::find_by_id(db.pool(), &schedule_id)
        .await?
        .ok_or_else(|| {
            RpcError::Validation(format!("schedule {schedule_id} not found"))
        })?;

    // Translate the IPC patch into the repo patch with validation along
    // the way. This also lets us detect "shape changed?" before we
    // bother loading the template transaction.
    let mut repo_patch = SchedulePatch::default();
    let mut shape_changed = false;

    if let Some(f) = patch.frequency.as_deref() {
        let parsed = Frequency::parse(f).ok_or_else(|| {
            RpcError::Validation(format!(
                "invalid frequency '{f}': expected daily|weekly|monthly|yearly|custom"
            ))
        })?;
        if parsed.as_str() != existing.frequency {
            shape_changed = true;
        }
        repo_patch.frequency = Some(parsed);
    }
    if let Some(i) = patch.interval {
        if i < 1 {
            return Err(RpcError::Validation("interval must be >= 1".into()));
        }
        if i != existing.interval {
            shape_changed = true;
        }
        repo_patch.interval = Some(i);
    }
    if let Some(s) = patch.start_date.as_deref() {
        validate_iso_date(s, "startDate")?;
        if s != existing.start_date {
            shape_changed = true;
        }
        repo_patch.start_date = Some(s.to_string());
    }
    if let Some(end_outer) = patch.end_date {
        // Outer Some = "field present"; inner None = clear.
        if let Some(end) = end_outer.as_deref() {
            validate_iso_date(end, "endDate")?;
        }
        if end_outer.as_deref() != existing.end_date.as_deref() {
            shape_changed = true;
        }
        repo_patch.end_date = Some(end_outer);
    }

    if !shape_changed {
        // Nothing meaningful to do — return the current schedule.
        return Ok(existing.into());
    }

    // Cross-field check: if both start and end are present (or one of
    // each is present + the existing other), make sure end >= start.
    let effective_start = repo_patch
        .start_date
        .clone()
        .unwrap_or(existing.start_date.clone());
    let effective_end = match &repo_patch.end_date {
        Some(Some(d)) => Some(d.clone()),
        Some(None) => None,
        None => existing.end_date.clone(),
    };
    if let Some(end) = &effective_end {
        if end < &effective_start {
            return Err(RpcError::Validation(format!(
                "endDate ({end}) must be >= startDate ({effective_start})"
            )));
        }
    }

    // 1. Wipe strictly-future occurrences linked to this schedule.
    let today = today_iso();
    repo::transactions::delete_future_for_schedule(db.pool(), &existing.id, &today)
        .await?;

    // 2. Persist the schedule fields.
    let updated = repo::schedules::update(db.pool(), &existing.id, repo_patch).await?;

    // 3. Re-materialise. We need the template transaction so the
    //    materialiser can clone it forward.
    let template = repo::transactions::get(db.pool(), &updated.transaction_template_id)
        .await?;
    if let Err(err) =
        repo::schedules::materialize_forward(db.pool(), &updated.id, &template).await
    {
        eprintln!(
            "warning: failed to re-materialise schedule {} after update: {err}",
            updated.id
        );
    }

    // 4. Return the freshest schedule view (materialise_forward bumps
    //    `next_due_date`).
    let refreshed = repo::schedules::find_by_id(db.pool(), &updated.id)
        .await?
        .unwrap_or(updated);
    Ok(refreshed.into())
}
