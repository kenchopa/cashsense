//! Transaction repo CRUD + search/filter.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::{
    error::RepoError,
    models::{
        NewTransaction, TransactionFilter, TransactionKind, TransactionPatch,
    },
    transactions,
};

#[tokio::test]
async fn create_get_update_delete_round_trip() {
    let db = common::setup_test_db().await;

    let created = transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.to_string(),
            kind: TransactionKind::Expense,
            title: "Coffee".into(),
            amount_cents: 350,
            currency: "EUR".into(),
            date: "2026-05-15".into(),
            category_id: None,
            merchant_or_source: Some("Local cafe".into()),
            payment_method: Some("card".into()),
            notes: None,
            attachment_id: None,
            is_recurring: false,
            recurring_schedule_id: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(created.amount_cents, 350);

    let fetched = transactions::get(db.pool(), &created.id).await.unwrap();
    assert_eq!(fetched.id, created.id);

    let updated = transactions::update(
        db.pool(),
        &created.id,
        TransactionPatch {
            amount_cents: Some(425),
            notes: Some(Some("oat milk".into())),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(updated.amount_cents, 425);
    assert_eq!(updated.notes.as_deref(), Some("oat milk"));

    transactions::delete(db.pool(), &created.id).await.unwrap();
    assert!(transactions::find(db.pool(), &created.id)
        .await
        .unwrap()
        .is_none());
}

#[tokio::test]
async fn rejects_non_positive_amount() {
    let db = common::setup_test_db().await;
    let err = transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.to_string(),
            kind: TransactionKind::Expense,
            title: "Bad".into(),
            amount_cents: 0,
            currency: "EUR".into(),
            date: "2026-05-15".into(),
            category_id: None,
            merchant_or_source: None,
            payment_method: None,
            notes: None,
            attachment_id: None,
            is_recurring: false,
            recurring_schedule_id: None,
        },
    )
    .await
    .err();
    assert!(matches!(err, Some(RepoError::Validation(_))));
}

#[tokio::test]
async fn search_filters_apply() {
    let db = common::setup_test_db().await;

    common::insert_tx(&db, TransactionKind::Income, "salary", 250_000, "2026-04-25", None).await;
    common::insert_tx(&db, TransactionKind::Expense, "rent", 120_000, "2026-05-01", None).await;
    common::insert_tx(&db, TransactionKind::Expense, "groceries", 4_500, "2026-05-03", None).await;
    common::insert_tx(&db, TransactionKind::Expense, "lunch", 1_400, "2026-05-10", None).await;
    common::insert_tx(&db, TransactionKind::Income, "freelance", 80_000, "2026-05-15", None).await;

    let all_may = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.to_string(),
            date_from: Some("2026-05-01".into()),
            date_to: Some("2026-05-31".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(all_may.len(), 4);

    let only_expenses = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.to_string(),
            kind: Some(TransactionKind::Expense),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(only_expenses.len(), 3);

    let mid_amount = transactions::search(
        db.pool(),
        TransactionFilter {
            user_id: LOCAL_USER_ID.to_string(),
            amount_min_cents: Some(2_000),
            amount_max_cents: Some(100_000),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let titles: Vec<_> = mid_amount.iter().map(|t| t.title.as_str()).collect();
    assert!(titles.contains(&"groceries"));
    assert!(titles.contains(&"freelance"));
    assert!(!titles.contains(&"lunch"));
    assert!(!titles.contains(&"rent"));
}
