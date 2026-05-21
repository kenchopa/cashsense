//! Integration tests for `schedules::materialize_forward` and the
//! `recurring_create` command wiring.
//!
//! These exercise the end-to-end "create a recurring schedule, get future
//! transactions back" behaviour that the dashboard relies on.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::models::{
    Frequency, NewSchedule, NewTransaction, TransactionFilter, TransactionKind,
};
use cashsense_lib::repo::{schedules, transactions};

async fn insert_template(db: &cashsense_lib::db::Db, date: &str) -> String {
    let tx = transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.to_string(),
            kind: TransactionKind::Expense,
            title: "Coffee".into(),
            amount_cents: 300,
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

#[tokio::test]
async fn materialize_forward_daily_creates_full_horizon() {
    let db = common::setup_test_db().await;
    let template_id = insert_template(&db, "2026-05-19").await;

    let sched = schedules::create(
        db.pool(),
        NewSchedule {
            user_id: LOCAL_USER_ID.to_string(),
            transaction_template_id: template_id.clone(),
            frequency: Frequency::Daily,
            interval: 1,
            start_date: "2026-05-19".into(),
            end_date: None,
            next_due_date: "2026-05-19".into(),
        },
    )
    .await
    .unwrap();

    let template = transactions::get(db.pool(), &template_id).await.unwrap();
    let created = schedules::materialize_forward(db.pool(), &sched.id, &template)
        .await
        .unwrap();

    // Daily horizon = 60 days. The window is [start, start+60] inclusive,
    // which is 61 occurrences. The first occurrence equals the template
    // date so it's skipped; the remaining 60 are materialised.
    assert_eq!(created.len(), 60);

    // Materialised rows are linked to the schedule. The template row's
    // `recurring_schedule_id` is set by `recurring_create`, not by
    // `materialize_forward` directly — see the unit test for the
    // command path. Here we just verify the materialised rows landed.
    let mut filter = TransactionFilter {
        user_id: LOCAL_USER_ID.to_string(),
        ..TransactionFilter::default()
    };
    filter.limit = Some(1000);
    let all = transactions::search(db.pool(), filter).await.unwrap();
    let linked: Vec<_> = all
        .iter()
        .filter(|t| t.recurring_schedule_id.as_deref() == Some(&sched.id))
        .collect();
    assert_eq!(linked.len(), 60);
    // Plus the template (which is the 61st occurrence of the schedule).
    assert_eq!(all.len(), 61);
}

#[tokio::test]
async fn materialize_forward_monthly_creates_two_years_worth() {
    let db = common::setup_test_db().await;
    let template_id = insert_template(&db, "2026-05-19").await;

    let sched = schedules::create(
        db.pool(),
        NewSchedule {
            user_id: LOCAL_USER_ID.to_string(),
            transaction_template_id: template_id.clone(),
            frequency: Frequency::Monthly,
            interval: 1,
            start_date: "2026-05-19".into(),
            end_date: None,
            next_due_date: "2026-05-19".into(),
        },
    )
    .await
    .unwrap();

    let template = transactions::get(db.pool(), &template_id).await.unwrap();
    schedules::materialize_forward(db.pool(), &sched.id, &template)
        .await
        .unwrap();

    let mut filter = TransactionFilter {
        user_id: LOCAL_USER_ID.to_string(),
        ..TransactionFilter::default()
    };
    filter.limit = Some(1000);
    let all = transactions::search(db.pool(), filter).await.unwrap();
    let linked: Vec<_> = all
        .iter()
        .filter(|t| t.recurring_schedule_id.as_deref() == Some(&sched.id))
        .collect();

    // Monthly horizon = 31 * 24 days ≈ 2 years. We expect roughly 23-24
    // future monthly rows materialised (template not counted, since it
    // shares the start date and is skipped). Exact count depends on the
    // cumulative month-length sum near the horizon; we assert a tight
    // band so the test catches drift without being brittle.
    assert!(
        (23..=25).contains(&linked.len()),
        "expected ~23-25 monthly rows, got {}",
        linked.len()
    );
}

#[tokio::test]
async fn materialize_forward_is_idempotent() {
    let db = common::setup_test_db().await;
    let template_id = insert_template(&db, "2026-05-19").await;

    let sched = schedules::create(
        db.pool(),
        NewSchedule {
            user_id: LOCAL_USER_ID.to_string(),
            transaction_template_id: template_id.clone(),
            frequency: Frequency::Daily,
            interval: 1,
            start_date: "2026-05-19".into(),
            end_date: None,
            next_due_date: "2026-05-19".into(),
        },
    )
    .await
    .unwrap();

    let template = transactions::get(db.pool(), &template_id).await.unwrap();
    let first = schedules::materialize_forward(db.pool(), &sched.id, &template)
        .await
        .unwrap();
    let second = schedules::materialize_forward(db.pool(), &sched.id, &template)
        .await
        .unwrap();

    assert_eq!(first.len(), 60);
    // Second pass must be a no-op — the dedupe guard catches each row.
    assert_eq!(second.len(), 0);
}

#[tokio::test]
async fn materialize_forward_respects_end_date() {
    let db = common::setup_test_db().await;
    let template_id = insert_template(&db, "2026-05-19").await;

    // 5-day window via end_date — only 5 rows total.
    let sched = schedules::create(
        db.pool(),
        NewSchedule {
            user_id: LOCAL_USER_ID.to_string(),
            transaction_template_id: template_id.clone(),
            frequency: Frequency::Daily,
            interval: 1,
            start_date: "2026-05-19".into(),
            end_date: Some("2026-05-23".into()),
            next_due_date: "2026-05-19".into(),
        },
    )
    .await
    .unwrap();

    let template = transactions::get(db.pool(), &template_id).await.unwrap();
    let created = schedules::materialize_forward(db.pool(), &sched.id, &template)
        .await
        .unwrap();
    // Template counts as the 19th — materialise 20/21/22/23 (4 rows).
    assert_eq!(created.len(), 4);
}
