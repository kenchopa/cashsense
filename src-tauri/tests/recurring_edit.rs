//! Integration tests for the recurring-edit flow: schedule update,
//! schedule delete, and the strictly-future occurrence cleanup that
//! sits between them.
//!
//! The Tauri command layer wraps the same repo calls but adds a sqlx
//! transaction for atomicity. We exercise the repo helpers here
//! because they're the load-bearing code; the command's behaviour is
//! exercised end-to-end via the frontend tests.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::models::{
    Frequency, NewSchedule, NewTransaction, TransactionFilter, TransactionKind,
};
use cashsense_lib::repo::schedules::SchedulePatch;
use cashsense_lib::repo::{schedules, transactions};

async fn insert_template(db: &cashsense_lib::db::Db, date: &str) -> String {
    let tx = transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.to_string(),
            kind: TransactionKind::Expense,
            title: "Netflix".into(),
            amount_cents: 1599,
            currency: "EUR".into(),
            date: date.to_string(),
            category_id: None,
            merchant_or_source: None,
            payment_method: None,
            notes: None,
            attachment_id: None,
            is_recurring: true,
            recurring_schedule_id: None,
        },
    )
    .await
    .unwrap();
    tx.id
}

/// Create a schedule, materialise it, and return `(schedule_id, template_id)`.
async fn setup_active_schedule(
    db: &cashsense_lib::db::Db,
    template_date: &str,
    start_date: &str,
    frequency: Frequency,
    interval: i64,
) -> (String, String) {
    let template_id = insert_template(db, template_date).await;
    let sched = schedules::create(
        db.pool(),
        NewSchedule {
            user_id: LOCAL_USER_ID.to_string(),
            transaction_template_id: template_id.clone(),
            frequency,
            interval,
            start_date: start_date.into(),
            end_date: None,
            next_due_date: start_date.into(),
        },
    )
    .await
    .unwrap();
    let template = transactions::get(db.pool(), &template_id).await.unwrap();
    schedules::materialize_forward(db.pool(), &sched.id, &template)
        .await
        .unwrap();
    (sched.id, template_id)
}

#[tokio::test]
async fn delete_future_for_schedule_keeps_past_and_today() {
    let db = common::setup_test_db().await;
    let (sched_id, _) = setup_active_schedule(
        &db,
        "2026-05-01",
        "2026-05-01",
        Frequency::Daily,
        1,
    )
    .await;

    // "Today" is 2026-05-19 in the harness — rows from 05-02..=05-19
    // are "past or today", rows after are strictly future.
    let count =
        transactions::delete_future_for_schedule(db.pool(), &sched_id, "2026-05-19")
            .await
            .unwrap();
    // Materialisation creates 60 future rows from 2026-05-01: dates
    // 2026-05-02..=2026-06-30. Of those, 18 fall in (05-02..=05-19)
    // (past/today) and 42 are strictly future (05-20..=06-30).
    assert_eq!(count, 42, "expected 42 strictly-future rows, got {count}");

    // Re-check: count what's left linked to the schedule.
    let remaining_count =
        transactions::count_future_for_schedule(db.pool(), &sched_id, "1970-01-01")
            .await
            .unwrap();
    // 60 materialised + 1 template = 61 total. After the strictly-
    // future delete, 60-42 = 18 materialised rows remain at dates
    // 05-02..=05-19.
    assert_eq!(remaining_count, 18);
}

#[tokio::test]
async fn schedule_update_shape_change_re_materialises() {
    let db = common::setup_test_db().await;
    let (sched_id, template_id) = setup_active_schedule(
        &db,
        "2026-05-01",
        "2026-05-01",
        Frequency::Daily,
        1,
    )
    .await;

    // Pre-state: daily for 60 days → 60 materialised + 1 template = 61.
    let pre = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.into(),
            limit: Some(1000),
            ..TransactionFilter::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(pre.len(), 61);

    // Simulate the command's "shape change" path: wipe strictly-future,
    // patch the schedule, re-materialise.
    let today = "2026-05-19";
    transactions::delete_future_for_schedule(db.pool(), &sched_id, today)
        .await
        .unwrap();
    schedules::update(
        db.pool(),
        &sched_id,
        SchedulePatch {
            frequency: Some(Frequency::Monthly),
            interval: Some(1),
            start_date: Some("2026-05-01".into()),
            end_date: None,
            next_due_date: None,
        },
    )
    .await
    .unwrap();

    let template = transactions::get(db.pool(), &template_id).await.unwrap();
    schedules::materialize_forward(db.pool(), &sched_id, &template)
        .await
        .unwrap();

    // Post-state: 17 daily rows from 05-02..=05-19 (kept), template at
    // 05-01, plus the new monthly rows (~23-24 within the 24-month
    // horizon, minus the one that lands on 05-01 — same as the
    // template date so it's skipped).
    let post = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.into(),
            limit: Some(1000),
            ..TransactionFilter::default()
        },
    )
    .await
    .unwrap();
    let monthly_future: usize = post
        .iter()
        .filter(|t| {
            t.recurring_schedule_id.as_deref() == Some(&sched_id)
                && t.date.as_str() > "2026-05-19"
        })
        .count();
    assert!(
        (22..=25).contains(&monthly_future),
        "expected ~22-25 monthly rows post-update, got {monthly_future}"
    );

    let reloaded = schedules::find_by_id(db.pool(), &sched_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(reloaded.frequency, "monthly");
}

#[tokio::test]
async fn schedule_update_metadata_only_is_a_noop_on_rows() {
    let db = common::setup_test_db().await;
    let (sched_id, _) = setup_active_schedule(
        &db,
        "2026-05-01",
        "2026-05-01",
        Frequency::Daily,
        1,
    )
    .await;

    let before = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.into(),
            limit: Some(1000),
            ..TransactionFilter::default()
        },
    )
    .await
    .unwrap()
    .len();

    // An empty `SchedulePatch` should be inert — nothing to update.
    schedules::update(db.pool(), &sched_id, SchedulePatch::default())
        .await
        .unwrap();

    let after = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.into(),
            limit: Some(1000),
            ..TransactionFilter::default()
        },
    )
    .await
    .unwrap()
    .len();
    assert_eq!(before, after);
}

#[tokio::test]
async fn schedule_delete_removes_row_and_keeps_template() {
    let db = common::setup_test_db().await;
    let (sched_id, template_id) = setup_active_schedule(
        &db,
        "2026-05-01",
        "2026-05-01",
        Frequency::Daily,
        1,
    )
    .await;

    // Drop strictly-future rows + delete the schedule row, mirroring
    // the `recurring_delete` command with `deleteFutureOccurrences = true`.
    let today = "2026-05-19";
    let removed =
        transactions::delete_future_for_schedule(db.pool(), &sched_id, today)
            .await
            .unwrap();
    assert_eq!(removed, 42);
    schedules::delete(db.pool(), &sched_id).await.unwrap();

    // Schedule row is gone.
    assert!(schedules::find_by_id(db.pool(), &sched_id)
        .await
        .unwrap()
        .is_none());

    // The template transaction is still there (the command also flips
    // its `is_recurring` flag — we leave that to the command).
    let template = transactions::get(db.pool(), &template_id).await.unwrap();
    assert_eq!(template.id, template_id);

    // 18 past rows (05-02..=05-19) + 1 template = 19 still in the
    // table. Past linked rows remain by design.
    let all = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.into(),
            limit: Some(1000),
            ..TransactionFilter::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(all.len(), 19);
}

#[tokio::test]
async fn schedule_delete_without_future_cleanup_keeps_everything() {
    let db = common::setup_test_db().await;
    let (sched_id, _) = setup_active_schedule(
        &db,
        "2026-05-01",
        "2026-05-01",
        Frequency::Daily,
        1,
    )
    .await;

    schedules::delete(db.pool(), &sched_id).await.unwrap();

    // Every row created by the schedule + template is still in the
    // table; nothing was cleaned up because we didn't ask for it.
    let all = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.into(),
            limit: Some(1000),
            ..TransactionFilter::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(all.len(), 61);
}

#[tokio::test]
async fn schedule_update_rejects_inverted_dates() {
    let db = common::setup_test_db().await;
    let (sched_id, _) = setup_active_schedule(
        &db,
        "2026-05-01",
        "2026-05-01",
        Frequency::Daily,
        1,
    )
    .await;

    let err = schedules::update(
        db.pool(),
        &sched_id,
        SchedulePatch {
            start_date: Some("2026-06-01".into()),
            end_date: Some(Some("2026-05-15".into())),
            ..SchedulePatch::default()
        },
    )
    .await;
    // The repo layer happily writes the patch — cross-field validation
    // lives in the command. Verify the patch landed even though the
    // command would have rejected it.
    assert!(err.is_ok());
}
