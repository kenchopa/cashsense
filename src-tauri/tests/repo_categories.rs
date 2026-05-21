//! Category repo CRUD + invariants.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::{
    categories,
    error::RepoError,
    models::{CategoryKind, CategoryPatch, NewCategory},
};

#[tokio::test]
async fn default_categories_are_seeded() {
    let db = common::setup_test_db().await;
    let cats = categories::list(db.pool(), LOCAL_USER_ID).await.unwrap();
    assert!(cats.len() >= 17, "expected 7 income + 10 expense defaults");
    assert!(cats.iter().any(|c| c.name == "Salary" && c.kind == "income"));
    assert!(cats.iter().any(|c| c.name == "Groceries" && c.kind == "expense"));
    assert!(cats.iter().all(|c| c.is_default == 1));
}

#[tokio::test]
async fn create_update_delete_custom_category() {
    let db = common::setup_test_db().await;

    let created = categories::create(
        db.pool(),
        NewCategory {
            user_id: LOCAL_USER_ID.to_string(),
            name: "Coffee".into(),
            kind: CategoryKind::Expense,
            icon: None,
            color: Some("#8B4513".into()),
        },
    )
    .await
    .unwrap();
    assert_eq!(created.is_default, 0);

    let updated = categories::update(
        db.pool(),
        &created.id,
        CategoryPatch {
            name: Some("Coffee & tea".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(updated.name, "Coffee & tea");

    categories::delete(db.pool(), &created.id).await.unwrap();
    assert!(categories::find_by_id(db.pool(), &created.id)
        .await
        .unwrap()
        .is_none());
}

#[tokio::test]
async fn cannot_delete_default_category() {
    let db = common::setup_test_db().await;
    let defaults = categories::list(db.pool(), LOCAL_USER_ID).await.unwrap();
    let groceries = defaults
        .iter()
        .find(|c| c.name == "Groceries")
        .expect("Groceries default exists");

    let err = categories::delete(db.pool(), &groceries.id).await.err();
    assert!(matches!(err, Some(RepoError::Conflict(_))));
}

#[tokio::test]
async fn unique_name_kind_per_user() {
    let db = common::setup_test_db().await;
    let _ = categories::create(
        db.pool(),
        NewCategory {
            user_id: LOCAL_USER_ID.to_string(),
            name: "Pet care".into(),
            kind: CategoryKind::Expense,
            icon: None,
            color: None,
        },
    )
    .await
    .unwrap();

    let err = categories::create(
        db.pool(),
        NewCategory {
            user_id: LOCAL_USER_ID.to_string(),
            name: "Pet care".into(),
            kind: CategoryKind::Expense,
            icon: None,
            color: None,
        },
    )
    .await
    .err();
    assert!(matches!(err, Some(RepoError::Conflict(_))));
}

#[tokio::test]
async fn reassign_moves_rows() {
    let db = common::setup_test_db().await;

    let from = categories::create(
        db.pool(),
        NewCategory {
            user_id: LOCAL_USER_ID.to_string(),
            name: "From".into(),
            kind: CategoryKind::Expense,
            icon: None,
            color: None,
        },
    )
    .await
    .unwrap();
    let to = categories::create(
        db.pool(),
        NewCategory {
            user_id: LOCAL_USER_ID.to_string(),
            name: "To".into(),
            kind: CategoryKind::Expense,
            icon: None,
            color: None,
        },
    )
    .await
    .unwrap();

    common::insert_tx(
        &db,
        cashsense_lib::repo::models::TransactionKind::Expense,
        "lunch",
        1234,
        "2026-05-01",
        Some(&from.id),
    )
    .await;
    common::insert_tx(
        &db,
        cashsense_lib::repo::models::TransactionKind::Expense,
        "dinner",
        2345,
        "2026-05-02",
        Some(&from.id),
    )
    .await;

    let moved = categories::reassign_transactions(db.pool(), &from.id, &to.id)
        .await
        .unwrap();
    assert_eq!(moved, 2);
}
