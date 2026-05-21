//! Attachments repo round-trip.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::{attachments, models::NewAttachment};

#[tokio::test]
async fn create_get_list_round_trip() {
    let db = common::setup_test_db().await;

    let a = attachments::create(
        db.pool(),
        NewAttachment {
            user_id: LOCAL_USER_ID.to_string(),
            relative_path: "receipts/abc.jpg".into(),
            mime_type: "image/jpeg".into(),
            bytes: 12345,
        },
    )
    .await
    .unwrap();

    let fetched = attachments::get(db.pool(), &a.id).await.unwrap();
    assert_eq!(fetched.relative_path, "receipts/abc.jpg");

    let listed = attachments::list(db.pool(), LOCAL_USER_ID).await.unwrap();
    assert_eq!(listed.len(), 1);
}
