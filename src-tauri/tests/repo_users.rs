//! User repo round-trips.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::users;

#[tokio::test]
async fn bootstrap_user_exists_after_migrations() {
    let db = common::setup_test_db().await;
    let u = users::get_by_id(db.pool(), LOCAL_USER_ID)
        .await
        .expect("user");
    assert_eq!(u.id, LOCAL_USER_ID);
    assert_eq!(u.default_currency, "EUR");
}

#[tokio::test]
async fn update_settings_json_round_trip() {
    let db = common::setup_test_db().await;
    users::update_settings_json(db.pool(), LOCAL_USER_ID, "{\"theme\":\"dark\"}")
        .await
        .expect("update settings");
    let u = users::get_by_id(db.pool(), LOCAL_USER_ID).await.unwrap();
    assert_eq!(u.settings_json, "{\"theme\":\"dark\"}");
}

#[tokio::test]
async fn get_missing_user_errors() {
    let db = common::setup_test_db().await;
    let err = users::get_by_id(db.pool(), "no-such-user").await.err();
    assert!(err.is_some());
}
