-- Cashsense initial schema.
--
-- Matches PRD §14. Notes:
--   * Money is stored as integer minor units (`amount_cents`) to avoid float drift.
--   * Timestamps are ISO-8601 TEXT (UTC) so they sort lexicographically.
--   * Dates are stored as `YYYY-MM-DD` TEXT.
--   * Foreign keys are declared inline. SQLite does not allow
--     `ALTER TABLE ADD CONSTRAINT FOREIGN KEY`, and there is a circular
--     dependency between `transactions` and `recurring_schedules`
--     (a transaction belongs to a schedule; a schedule has a template
--     transaction). Resolution: `transactions.recurring_schedule_id` is a
--     plain TEXT column WITHOUT a SQL-level FK constraint, with the link
--     enforced at the application layer. `recurring_schedules` keeps its
--     SQL-level FK to `transactions`. An index on the column keeps lookups
--     fast.
--   * Foreign keys must be enabled per-connection via `PRAGMA foreign_keys = ON`.

CREATE TABLE IF NOT EXISTS users (
    id               TEXT PRIMARY KEY,
    display_name     TEXT NOT NULL,
    default_currency TEXT NOT NULL DEFAULT 'EUR',
    created_at       TEXT NOT NULL,
    settings_json    TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS categories (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('income','expense','both')),
    is_default INTEGER NOT NULL DEFAULT 0,
    icon       TEXT,
    color      TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, name, kind)
);

CREATE TABLE IF NOT EXISTS attachments (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    relative_path TEXT NOT NULL,
    mime_type     TEXT NOT NULL,
    bytes         INTEGER NOT NULL,
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
    id                    TEXT PRIMARY KEY,
    user_id               TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind                  TEXT NOT NULL CHECK (kind IN ('income','expense')),
    title                 TEXT NOT NULL,
    amount_cents          INTEGER NOT NULL CHECK (amount_cents > 0),
    currency              TEXT NOT NULL,
    date                  TEXT NOT NULL,
    category_id           TEXT REFERENCES categories(id) ON DELETE SET NULL,
    merchant_or_source    TEXT,
    payment_method        TEXT,
    notes                 TEXT,
    attachment_id         TEXT REFERENCES attachments(id) ON DELETE SET NULL,
    is_recurring          INTEGER NOT NULL DEFAULT 0,
    -- Intentionally NOT declared as a SQL FK (see header note).
    -- Enforced at the application layer.
    recurring_schedule_id TEXT,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recurring_schedules (
    id                      TEXT PRIMARY KEY,
    user_id                 TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_template_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    frequency               TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','yearly','custom')),
    interval                INTEGER NOT NULL DEFAULT 1,
    start_date              TEXT NOT NULL,
    end_date                TEXT,
    next_due_date           TEXT NOT NULL,
    created_at              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_insights (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period_type  TEXT NOT NULL CHECK (period_type IN ('day','month','year')),
    period_start TEXT NOT NULL,
    period_end   TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    provider     TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    UNIQUE (user_id, period_type, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS idx_tx_user_date          ON transactions(user_id, date);
CREATE INDEX IF NOT EXISTS idx_tx_category           ON transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_tx_recurring          ON transactions(is_recurring) WHERE is_recurring = 1;
CREATE INDEX IF NOT EXISTS idx_tx_recurring_schedule ON transactions(recurring_schedule_id);
CREATE INDEX IF NOT EXISTS idx_attachments_user      ON attachments(user_id);
CREATE INDEX IF NOT EXISTS idx_schedules_next_due    ON recurring_schedules(next_due_date);
