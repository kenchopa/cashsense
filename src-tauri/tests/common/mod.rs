//! Shared test helpers.
//!
//! Each integration test file mounts this module via `mod common;` and
//! uses whichever helpers it needs. Items not referenced by a given
//! crate appear unused to rustc — silence those `dead_code` warnings.

#![allow(dead_code)]

use cashsense_lib::db::{Db, LOCAL_USER_ID};
use cashsense_lib::repo::models::{NewTransaction, TransactionKind};
use cashsense_lib::repo::{transactions, users};

/// Open an in-memory DB and ensure the seed user/categories exist.
pub async fn setup_test_db() -> Db {
    let db = Db::open_in_memory().await.expect("open in-memory db");
    // The seed migration created the local user; double-check.
    users::get_or_create_local_user(db.pool())
        .await
        .expect("seed user");
    db
}

pub fn local_user() -> &'static str {
    LOCAL_USER_ID
}

/// Insert a transaction with the given parameters. Defaults fill in
/// sensible values so each test only specifies what matters.
pub async fn insert_tx(
    db: &Db,
    kind: TransactionKind,
    title: &str,
    amount_cents: i64,
    date: &str,
    category_id: Option<&str>,
) {
    transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.to_string(),
            kind,
            title: title.to_string(),
            amount_cents,
            currency: "EUR".to_string(),
            date: date.to_string(),
            category_id: category_id.map(|s| s.to_string()),
            merchant_or_source: None,
            payment_method: None,
            notes: None,
            attachment_id: None,
            is_recurring: false,
            recurring_schedule_id: None,
        },
    )
    .await
    .expect("insert tx");
}
