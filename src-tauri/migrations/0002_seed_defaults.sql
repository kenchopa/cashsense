-- Cashsense seed data.
--
-- Idempotent: every INSERT uses `OR IGNORE` so this migration is safe to
-- re-run against an already-seeded DB. `created_at` for seeded rows uses
-- a hermetic epoch so migrations are reproducible; application code can
-- override `users.created_at` on first launch if it cares.

INSERT OR IGNORE INTO users (id, display_name, default_currency, created_at, settings_json) VALUES
    ('00000000-0000-0000-0000-000000000001', 'Me', 'EUR', '1970-01-01T00:00:00Z', '{}');

-- Income defaults (kind = 'income', is_default = 1).
INSERT OR IGNORE INTO categories (id, user_id, name, kind, is_default, icon, color, created_at) VALUES
    ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Salary',        'income', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'Freelance',     'income', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'Side business', 'income', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'Refund',        'income', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', 'Gift',          'income', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('10000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001', 'Investment',    'income', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('10000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000001', 'Other',         'income', 1, NULL, NULL, '1970-01-01T00:00:00Z');

-- Expense defaults (kind = 'expense', is_default = 1).
INSERT OR IGNORE INTO categories (id, user_id, name, kind, is_default, icon, color, created_at) VALUES
    ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Groceries',     'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'Rent',          'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'Utilities',     'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('20000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'Transport',     'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('20000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', 'Restaurants',   'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('20000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001', 'Subscriptions', 'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('20000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000001', 'Health',        'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('20000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000001', 'Shopping',      'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('20000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000001', 'Business',      'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z'),
    ('2000000a-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000001', 'Other',         'expense', 1, NULL, NULL, '1970-01-01T00:00:00Z');
