//! Recurring schedule CRUD + pure-expansion tests.

mod common;

use cashsense_lib::db::LOCAL_USER_ID;
use cashsense_lib::repo::{
    models::{Frequency, NewSchedule, NewTransaction, RecurringSchedule, TransactionKind},
    schedules, transactions,
};
use chrono::NaiveDate;

async fn insert_template(db: &cashsense_lib::db::Db) -> String {
    let tx = transactions::create(
        db.pool(),
        NewTransaction {
            user_id: LOCAL_USER_ID.to_string(),
            kind: TransactionKind::Expense,
            title: "Netflix".into(),
            amount_cents: 1599,
            currency: "EUR".into(),
            date: "2026-01-01".into(),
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
async fn schedule_crud_round_trip() {
    let db = common::setup_test_db().await;
    let template_id = insert_template(&db).await;

    let sched = schedules::create(
        db.pool(),
        NewSchedule {
            user_id: LOCAL_USER_ID.to_string(),
            transaction_template_id: template_id,
            frequency: Frequency::Monthly,
            interval: 1,
            start_date: "2026-01-01".into(),
            end_date: None,
            next_due_date: "2026-02-01".into(),
        },
    )
    .await
    .unwrap();

    schedules::mark_advanced(db.pool(), &sched.id, "2026-03-01")
        .await
        .unwrap();
    let refreshed = schedules::find_by_id(db.pool(), &sched.id).await.unwrap().unwrap();
    assert_eq!(refreshed.next_due_date, "2026-03-01");

    let active = schedules::list_active(db.pool(), LOCAL_USER_ID).await.unwrap();
    assert_eq!(active.len(), 1);
}

fn make_schedule(freq: Frequency, interval: i64, start: &str, end: Option<&str>) -> RecurringSchedule {
    RecurringSchedule {
        id: "test".into(),
        user_id: LOCAL_USER_ID.into(),
        transaction_template_id: "t".into(),
        frequency: freq.as_str().into(),
        interval,
        start_date: start.into(),
        end_date: end.map(|s| s.into()),
        next_due_date: start.into(),
        created_at: "1970-01-01T00:00:00Z".into(),
    }
}

fn d(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}

#[test]
fn expand_weekly_over_90_days() {
    let sched = make_schedule(Frequency::Weekly, 1, "2026-01-01", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-03-31"));
    // 2026-01-01 through 2026-03-31 inclusive is 90 days = 13 weekly occs
    // (Jan 1, 8, 15, 22, 29, Feb 5, 12, 19, 26, Mar 5, 12, 19, 26).
    assert_eq!(occs.len(), 13);
    assert_eq!(occs[0], d("2026-01-01"));
    assert_eq!(*occs.last().unwrap(), d("2026-03-26"));
}

#[test]
fn expand_monthly_over_one_year() {
    let sched = make_schedule(Frequency::Monthly, 1, "2026-01-15", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-12-31"));
    assert_eq!(occs.len(), 12);
    assert_eq!(occs[0], d("2026-01-15"));
    assert_eq!(*occs.last().unwrap(), d("2026-12-15"));
}

#[test]
fn expand_monthly_clamps_day_of_month() {
    // Jan 31 + 1 month should clamp to Feb 28 (2026 is not a leap year).
    let sched = make_schedule(Frequency::Monthly, 1, "2026-01-31", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-03-31"));
    assert_eq!(occs[0], d("2026-01-31"));
    assert_eq!(occs[1], d("2026-02-28"));
    assert_eq!(occs[2], d("2026-03-31"));
}

#[test]
fn expand_yearly_over_five_years() {
    let sched = make_schedule(Frequency::Yearly, 1, "2026-06-01", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2030-12-31"));
    assert_eq!(occs.len(), 5);
    assert_eq!(occs[0], d("2026-06-01"));
    assert_eq!(*occs.last().unwrap(), d("2030-06-01"));
}

#[test]
fn expand_custom_every_three_days() {
    // 30-day window starting on day 1. Custom interval=3 days. Day 1, 4, 7,
    // 10, 13, 16, 19, 22, 25, 28 → 10 occurrences within the window.
    let sched = make_schedule(Frequency::Custom, 3, "2026-01-01", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-01-30"));
    assert_eq!(occs.len(), 10);
    assert_eq!(occs[0], d("2026-01-01"));
    assert_eq!(*occs.last().unwrap(), d("2026-01-28"));
}

#[test]
fn expand_respects_end_date() {
    let sched = make_schedule(Frequency::Weekly, 1, "2026-01-01", Some("2026-01-22"));
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-03-31"));
    // 2026-01-01, 08, 15, 22 — 23rd onward excluded by end_date.
    assert_eq!(occs.len(), 4);
    assert_eq!(*occs.last().unwrap(), d("2026-01-22"));
}

#[test]
fn expand_monthly_jan31_clamps_across_full_year() {
    // Lock in the Jan-31 → Feb clamp behaviour for the whole 12 months.
    // 2026 is not a leap year, so February has 28 days. Months with 30
    // days clamp Jan-31 to the last day of that month.
    let sched = make_schedule(Frequency::Monthly, 1, "2026-01-31", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-12-31"));
    assert_eq!(occs.len(), 12);
    let expected = [
        "2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30",
        "2026-05-31", "2026-06-30", "2026-07-31", "2026-08-31",
        "2026-09-30", "2026-10-31", "2026-11-30", "2026-12-31",
    ];
    for (got, want) in occs.iter().zip(expected.iter()) {
        assert_eq!(*got, d(want));
    }
}

#[test]
fn expand_custom_every_three_days_over_30_day_window() {
    // Same window as the existing case but documented as a regression
    // anchor — keeps the count + first/last identity stable.
    let sched = make_schedule(Frequency::Custom, 3, "2026-01-01", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-01-30"));
    assert_eq!(occs.len(), 10);
    assert_eq!(occs[0], d("2026-01-01"));
    assert_eq!(*occs.last().unwrap(), d("2026-01-28"));
    // Stride invariant — every neighbour should differ by exactly 3 days.
    for pair in occs.windows(2) {
        let diff = (pair[1] - pair[0]).num_days();
        assert_eq!(diff, 3, "non-3-day stride: {pair:?}");
    }
}

#[test]
fn expand_monthly_every_two_months() {
    let sched = make_schedule(Frequency::Monthly, 2, "2026-01-15", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-12-31"));
    assert_eq!(
        occs,
        vec![
            d("2026-01-15"),
            d("2026-03-15"),
            d("2026-05-15"),
            d("2026-07-15"),
            d("2026-09-15"),
            d("2026-11-15"),
        ]
    );
}

#[test]
fn expand_yields_no_occurrences_before_start() {
    let sched = make_schedule(Frequency::Weekly, 1, "2026-06-01", None);
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-05-31"));
    assert!(occs.is_empty());
}

#[test]
fn expand_daily_interval_one_over_60_days() {
    let sched = make_schedule(Frequency::Daily, 1, "2026-01-01", None);
    // 60 days forward from start (inclusive): start..=start+59 → 60 occs.
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-03-01"));
    // 2026-01-01 → 2026-03-01 inclusive is 60 days.
    assert_eq!(occs.len(), 60);
    assert_eq!(occs[0], d("2026-01-01"));
    assert_eq!(*occs.last().unwrap(), d("2026-03-01"));
}

#[test]
fn expand_daily_interval_three_over_60_days() {
    let sched = make_schedule(Frequency::Daily, 3, "2026-01-01", None);
    // 60-day window, stride 3 → 20 occurrences (0, 3, 6, ..., 57).
    let occs = schedules::expand(&sched, d("2026-01-01"), d("2026-03-01"));
    assert_eq!(occs.len(), 20);
    assert_eq!(occs[0], d("2026-01-01"));
    // Last occurrence at index 19 → day 0 + 19*3 = day 57 → 2026-02-27.
    assert_eq!(*occs.last().unwrap(), d("2026-02-27"));
    for pair in occs.windows(2) {
        assert_eq!((pair[1] - pair[0]).num_days(), 3);
    }
}
