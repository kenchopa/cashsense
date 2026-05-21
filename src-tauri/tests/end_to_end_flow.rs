//! End-to-end backend flow.
//!
//! Walks the canonical pipeline a user would trigger from the dashboard:
//!
//!   1. Boot an in-memory DB with the seed migrations applied.
//!   2. Create a recurring expense + schedule.
//!   3. Insert this-month occurrences of that expense.
//!   4. Read `summary_for_month` and `category_breakdown`.
//!   5. Cross-check that both views agree on the totals.
//!
//! Pure-repo level — no Tauri command layer involvement so we don't need
//! an `AppHandle`. The point is to prove the aggregation pipeline lines
//! up with the storage pipeline, not to drive UI.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::{
    aggregations, categories,
    models::{Frequency, NewCategory, NewSchedule, NewTransaction, Period, CategoryKind, TransactionKind},
    schedules, transactions,
};

#[tokio::test]
async fn full_pipeline_recurring_expense_then_aggregations() {
    let db = common::setup_test_db().await;

    // 1. Seed: a custom "Streaming Bundle" category alongside the defaults.
    let subscriptions = categories::create(
        db.pool(),
        NewCategory {
            user_id: LOCAL_USER_ID.into(),
            name: "Streaming Bundle".into(),
            kind: CategoryKind::Expense,
            icon: None,
            color: None,
        },
    )
    .await
    .unwrap();

    // 2. Create a recurring template transaction.
    let template = transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.into(),
            kind: TransactionKind::Expense,
            title: "Streaming".into(),
            amount_cents: 1_999,
            currency: "EUR".into(),
            date: "2026-05-01".into(),
            category_id: Some(subscriptions.id.clone()),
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
    let _sched = schedules::create(
        db.pool(),
        NewSchedule {
            user_id: LOCAL_USER_ID.into(),
            transaction_template_id: template.id.clone(),
            frequency: Frequency::Monthly,
            interval: 1,
            start_date: "2026-05-01".into(),
            end_date: None,
            next_due_date: "2026-06-01".into(),
        },
    )
    .await
    .unwrap();

    // 3. Materialise two more in-month transactions in the same category
    //    so the aggregations have something to roll up.
    common::insert_tx(
        &db,
        TransactionKind::Expense,
        "Music streaming",
        999,
        "2026-05-10",
        Some(&subscriptions.id),
    )
    .await;
    common::insert_tx(
        &db,
        TransactionKind::Expense,
        "Cloud storage",
        499,
        "2026-05-15",
        Some(&subscriptions.id),
    )
    .await;
    // And a salary so net is positive.
    common::insert_tx(
        &db,
        TransactionKind::Income,
        "Salary",
        500_000,
        "2026-05-25",
        None,
    )
    .await;

    // 4. summary_for_month — totals come from the same rows.
    let month = aggregations::summary_for_month(db.pool(), LOCAL_USER_ID, 2026, 5)
        .await
        .unwrap();
    let expected_expense = 1_999 + 999 + 499; // 3_497
    assert_eq!(month.income_cents, 500_000);
    assert_eq!(month.expense_cents, expected_expense);
    assert_eq!(month.net_cents, 500_000 - expected_expense);
    assert_eq!(month.count, 4);

    // 5. category_breakdown — Streaming Bundle bucket totals must equal
    //    the sum of the three template + two materialised transactions
    //    above (excluding the salary, which is uncategorised income).
    let breakdown = aggregations::category_breakdown(
        db.pool(),
        LOCAL_USER_ID,
        Period::Month(2026, 5),
    )
    .await
    .unwrap();

    let subs_bucket = breakdown
        .iter()
        .find(|b| b.category_id.as_deref() == Some(subscriptions.id.as_str()))
        .expect("subscriptions bucket present");
    assert_eq!(subs_bucket.transaction_count, 3);
    assert_eq!(subs_bucket.total_cents, expected_expense);
    assert_eq!(subs_bucket.currency, "EUR");

    // The salary is uncategorised — there should be a null-id bucket
    // covering it.
    let salary_bucket = breakdown
        .iter()
        .find(|b| b.category_id.is_none())
        .expect("salary bucket present");
    assert_eq!(salary_bucket.total_cents, 500_000);

    // 6. Cross-check: sum of every bucket's totals across both kinds
    //    must reconcile against the month summary's income+expense
    //    aggregate. (For this fixture there's no multi-currency.)
    let total_buckets: i64 = breakdown.iter().map(|b| b.total_cents).sum();
    assert_eq!(total_buckets, month.income_cents + month.expense_cents);
}
