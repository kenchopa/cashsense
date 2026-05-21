//! Aggregation query tests.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::{
    aggregations,
    categories,
    models::{
        CategoryKind, Frequency, NewCategory, NewSchedule, NewTransaction, Period,
        TransactionKind,
    },
    schedules, transactions,
};

/// Fixture: ten 2026 transactions across May spanning two categories +
/// uncategorised.
async fn seed_fixture(db: &cashsense_lib::db::Db) -> (String, String) {
    let groceries = categories::list(db.pool(), LOCAL_USER_ID)
        .await
        .unwrap()
        .into_iter()
        .find(|c| c.name == "Groceries")
        .unwrap()
        .id;
    let salary = categories::list(db.pool(), LOCAL_USER_ID)
        .await
        .unwrap()
        .into_iter()
        .find(|c| c.name == "Salary")
        .unwrap()
        .id;

    common::insert_tx(db, TransactionKind::Income,  "salary apr",  300_000, "2026-04-25", Some(&salary)).await;
    common::insert_tx(db, TransactionKind::Income,  "salary may",  300_000, "2026-05-25", Some(&salary)).await;
    common::insert_tx(db, TransactionKind::Expense, "rent may",    120_000, "2026-05-01", None).await;
    common::insert_tx(db, TransactionKind::Expense, "groc 1",        4_500, "2026-05-03", Some(&groceries)).await;
    common::insert_tx(db, TransactionKind::Expense, "groc 2",        3_200, "2026-05-10", Some(&groceries)).await;
    common::insert_tx(db, TransactionKind::Expense, "groc 3",        5_100, "2026-05-17", Some(&groceries)).await;
    common::insert_tx(db, TransactionKind::Expense, "lunch may",     1_400, "2026-05-10", None).await;
    common::insert_tx(db, TransactionKind::Income,  "freelance",    80_000, "2026-05-15", Some(&salary)).await;
    common::insert_tx(db, TransactionKind::Expense, "rent jun",    120_000, "2026-06-01", None).await;
    common::insert_tx(db, TransactionKind::Expense, "dec gift",      9_900, "2026-12-20", None).await;

    (groceries, salary)
}

#[tokio::test]
async fn summary_for_day_counts_only_that_day() {
    let db = common::setup_test_db().await;
    let _ = seed_fixture(&db).await;

    let d = aggregations::summary_for_day(db.pool(), LOCAL_USER_ID, "2026-05-10")
        .await
        .unwrap();
    assert_eq!(d.income_cents, 0);
    assert_eq!(d.expense_cents, 4_600); // groc 2 + lunch
    assert_eq!(d.net_cents, -4_600);
    assert_eq!(d.count, 2);
}

#[tokio::test]
async fn summary_for_month_aggregates_correctly() {
    let db = common::setup_test_db().await;
    let _ = seed_fixture(&db).await;

    let m = aggregations::summary_for_month(db.pool(), LOCAL_USER_ID, 2026, 5)
        .await
        .unwrap();
    assert_eq!(m.income_cents, 380_000); // salary may + freelance
    assert_eq!(m.expense_cents, 134_200); // rent + groc*3 + lunch
    assert_eq!(m.net_cents, 245_800);
    assert_eq!(m.count, 7);
    // Daily breakdown should have one entry per active day.
    let active_days = vec!["2026-05-01", "2026-05-03", "2026-05-10", "2026-05-15", "2026-05-17", "2026-05-25"];
    let dates: Vec<&str> = m.daily_breakdown.iter().map(|p| p.date.as_str()).collect();
    for d in active_days {
        assert!(dates.contains(&d), "missing day {d}");
    }
}

#[tokio::test]
async fn summary_for_year_aggregates_correctly() {
    let db = common::setup_test_db().await;
    let _ = seed_fixture(&db).await;

    let y = aggregations::summary_for_year(db.pool(), LOCAL_USER_ID, 2026)
        .await
        .unwrap();
    assert_eq!(y.income_cents, 680_000); // salary apr + may + freelance
    assert_eq!(y.expense_cents, 264_100); // includes dec gift + rent jun
    assert_eq!(y.net_cents, 415_900);
    // Months present: 4, 5, 6, 12.
    let months: Vec<u32> = y.monthly_breakdown.iter().map(|p| p.month).collect();
    assert_eq!(months, vec![4, 5, 6, 12]);
}

#[tokio::test]
async fn category_breakdown_groups_by_category_and_currency() {
    let db = common::setup_test_db().await;
    let (groceries_id, salary_id) = seed_fixture(&db).await;

    let buckets = aggregations::category_breakdown(
        db.pool(),
        LOCAL_USER_ID,
        Period::Month(2026, 5),
    )
    .await
    .unwrap();

    let groceries_bucket = buckets
        .iter()
        .find(|b| b.category_id.as_deref() == Some(groceries_id.as_str()))
        .expect("groceries bucket");
    assert_eq!(groceries_bucket.total_cents, 12_800);
    assert_eq!(groceries_bucket.transaction_count, 3);
    assert_eq!(groceries_bucket.currency, "EUR");

    let salary_bucket = buckets
        .iter()
        .find(|b| b.category_id.as_deref() == Some(salary_id.as_str()))
        .expect("salary bucket");
    assert_eq!(salary_bucket.total_cents, 380_000);

    let uncategorised = buckets
        .iter()
        .find(|b| b.category_id.is_none())
        .expect("uncategorised bucket");
    assert_eq!(uncategorised.total_cents, 121_400); // rent + lunch
}

#[tokio::test]
async fn category_breakdown_emits_separate_buckets_per_currency() {
    let db = common::setup_test_db().await;
    // Two transactions, same category, different currencies.
    let cat = categories::create(
        db.pool(),
        NewCategory {
            user_id: LOCAL_USER_ID.into(),
            name: "Trips".into(),
            kind: CategoryKind::Expense,
            icon: None,
            color: None,
        },
    )
    .await
    .unwrap();

    transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.into(),
            kind: TransactionKind::Expense,
            title: "Lisbon hotel".into(),
            amount_cents: 12_000,
            currency: "EUR".into(),
            date: "2026-05-10".into(),
            category_id: Some(cat.id.clone()),
            merchant_or_source: None,
            payment_method: None,
            notes: None,
            attachment_id: None,
            is_recurring: false,
            recurring_schedule_id: None,
        },
    )
    .await
    .unwrap();
    transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.into(),
            kind: TransactionKind::Expense,
            title: "London tube".into(),
            amount_cents: 800,
            currency: "GBP".into(),
            date: "2026-05-12".into(),
            category_id: Some(cat.id.clone()),
            merchant_or_source: None,
            payment_method: None,
            notes: None,
            attachment_id: None,
            is_recurring: false,
            recurring_schedule_id: None,
        },
    )
    .await
    .unwrap();

    let buckets = aggregations::category_breakdown(
        db.pool(),
        LOCAL_USER_ID,
        Period::Month(2026, 5),
    )
    .await
    .unwrap();
    let trip_buckets: Vec<_> = buckets
        .iter()
        .filter(|b| b.category_id.as_deref() == Some(cat.id.as_str()))
        .collect();
    assert_eq!(trip_buckets.len(), 2);
}

#[tokio::test]
async fn recent_transactions_orders_correctly() {
    let db = common::setup_test_db().await;
    let _ = seed_fixture(&db).await;

    let recent = aggregations::recent_transactions(db.pool(), LOCAL_USER_ID, 3)
        .await
        .unwrap();
    assert_eq!(recent.len(), 3);
    // Newest date first; dec gift is the latest.
    assert_eq!(recent[0].date, "2026-12-20");
    assert_eq!(recent[1].date, "2026-06-01");
    assert_eq!(recent[2].date, "2026-05-25");
}

#[tokio::test]
async fn category_breakdown_empty_when_no_matching_transactions() {
    let db = common::setup_test_db().await;
    let _ = seed_fixture(&db).await;

    // March 2026 has no fixture transactions — the breakdown should be empty.
    let buckets = aggregations::category_breakdown(
        db.pool(),
        LOCAL_USER_ID,
        Period::Month(2026, 3),
    )
    .await
    .unwrap();
    assert!(buckets.is_empty(), "expected zero buckets, got {buckets:?}");
}

#[tokio::test]
async fn category_breakdown_zero_summary_on_empty_db() {
    let db = common::setup_test_db().await;
    // No transactions inserted.
    let d = aggregations::summary_for_day(db.pool(), LOCAL_USER_ID, "2026-05-10")
        .await
        .unwrap();
    assert_eq!(d.count, 0);
    assert_eq!(d.income_cents, 0);
    assert_eq!(d.expense_cents, 0);

    let buckets = aggregations::category_breakdown(
        db.pool(),
        LOCAL_USER_ID,
        Period::Day("2026-05-10".into()),
    )
    .await
    .unwrap();
    assert!(buckets.is_empty());
}

#[tokio::test]
async fn category_breakdown_emits_null_bucket_for_uncategorised() {
    // Lock in the contract: rows with NULL category_id surface as a
    // bucket whose `category_id` is `None`.
    let db = common::setup_test_db().await;
    common::insert_tx(
        &db,
        TransactionKind::Expense,
        "ad-hoc",
        500,
        "2026-07-10",
        None,
    )
    .await;

    let buckets = aggregations::category_breakdown(
        db.pool(),
        LOCAL_USER_ID,
        Period::Month(2026, 7),
    )
    .await
    .unwrap();
    assert_eq!(buckets.len(), 1);
    assert!(buckets[0].category_id.is_none());
    assert!(buckets[0].category_name.is_none());
    assert_eq!(buckets[0].total_cents, 500);
    assert_eq!(buckets[0].transaction_count, 1);
}

#[tokio::test]
async fn recurring_upcoming_lists_window() {
    let db = common::setup_test_db().await;
    // Template transaction.
    let tx = transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.into(),
            kind: TransactionKind::Expense,
            title: "Netflix".into(),
            amount_cents: 1_599,
            currency: "EUR".into(),
            date: "2020-01-01".into(),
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

    let today = chrono::Utc::now().date_naive();
    let start = today.format("%Y-%m-%d").to_string();
    schedules::create(
        db.pool(),
        NewSchedule {
            user_id: LOCAL_USER_ID.into(),
            transaction_template_id: tx.id.clone(),
            frequency: Frequency::Weekly,
            interval: 1,
            start_date: start.clone(),
            end_date: None,
            next_due_date: start,
        },
    )
    .await
    .unwrap();

    let upcoming = aggregations::recurring_upcoming(db.pool(), LOCAL_USER_ID, 30)
        .await
        .unwrap();
    // Today + each of the next 4 weeks = 5 occurrences within 30 days.
    assert_eq!(upcoming.len(), 5);
    assert!(upcoming.iter().all(|u| u.projected_amount_cents == 1_599));
}
