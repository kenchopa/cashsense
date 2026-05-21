-- Allow `daily` in `recurring_schedules.frequency`.
--
-- SQLite cannot ALTER an existing CHECK constraint, so we rebuild the
-- table. The new schema is identical to `0001_init.sql` except the
-- frequency CHECK list now includes `daily`. We copy every row across,
-- drop the old table, rename, and recreate the index from 0001.
--
-- Foreign keys are temporarily disabled because dropping a table can
-- trip dependent constraints during the rename; we restore them at the
-- end.

PRAGMA foreign_keys = OFF;

CREATE TABLE recurring_schedules_new (
    id                      TEXT PRIMARY KEY,
    user_id                 TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_template_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    frequency               TEXT NOT NULL CHECK (frequency IN ('daily','weekly','monthly','yearly','custom')),
    interval                INTEGER NOT NULL DEFAULT 1,
    start_date              TEXT NOT NULL,
    end_date                TEXT,
    next_due_date           TEXT NOT NULL,
    created_at              TEXT NOT NULL
);

INSERT INTO recurring_schedules_new (
    id, user_id, transaction_template_id, frequency, interval,
    start_date, end_date, next_due_date, created_at
)
SELECT
    id, user_id, transaction_template_id, frequency, interval,
    start_date, end_date, next_due_date, created_at
FROM recurring_schedules;

DROP TABLE recurring_schedules;
ALTER TABLE recurring_schedules_new RENAME TO recurring_schedules;

CREATE INDEX IF NOT EXISTS idx_schedules_next_due ON recurring_schedules(next_due_date);

PRAGMA foreign_keys = ON;
