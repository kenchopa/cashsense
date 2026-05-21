//! AI insights repo upsert / read.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::{
    insights,
    models::{NewInsight, PeriodType},
};

#[tokio::test]
async fn upsert_replaces_existing() {
    let db = common::setup_test_db().await;

    let first = insights::upsert(
        db.pool(),
        NewInsight {
            user_id: LOCAL_USER_ID.to_string(),
            period_type: PeriodType::Month,
            period_start: "2026-05-01".into(),
            period_end: "2026-05-31".into(),
            payload_json: "{\"summary\":\"v1\"}".into(),
            provider: "anthropic".into(),
        },
    )
    .await
    .unwrap();

    let second = insights::upsert(
        db.pool(),
        NewInsight {
            user_id: LOCAL_USER_ID.to_string(),
            period_type: PeriodType::Month,
            period_start: "2026-05-01".into(),
            period_end: "2026-05-31".into(),
            payload_json: "{\"summary\":\"v2\"}".into(),
            provider: "anthropic".into(),
        },
    )
    .await
    .unwrap();
    // ON CONFLICT updates in place, so the unique key is reused.
    assert_eq!(first.id, second.id);
    assert_eq!(second.payload_json, "{\"summary\":\"v2\"}");

    let cached = insights::get_cached(
        db.pool(),
        LOCAL_USER_ID,
        PeriodType::Month,
        "2026-05-01",
        "2026-05-31",
    )
    .await
    .unwrap();
    assert_eq!(cached.unwrap().payload_json, "{\"summary\":\"v2\"}");
}
