//! Cashsense database connection pool and migration runner.
//!
//! Owns a single `sqlx::SqlitePool` against the app's local SQLite file.
//! The pool is created with `journal_mode = WAL` and `foreign_keys = ON`.
//! Migrations live in `src-tauri/migrations/*.sql` and are bundled at
//! compile-time via `sqlx::migrate!`.
//!
//! Every query in this crate MUST be parameterised — see the security
//! grep in the plan's validation commands. No `format!`-built SQL.

use std::path::Path;

use anyhow::{Context, Result};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
    SqlitePool,
};

/// Stable UUID for the single bootstrapped local user.
///
/// Matches the row seeded in `migrations/0002_seed_defaults.sql`. Application
/// code uses this to deterministically resolve "the local user" without
/// having to query first.
pub const LOCAL_USER_ID: &str = "00000000-0000-0000-0000-000000000001";

/// Lightweight handle around the SQLite pool.
///
/// Cheap to `clone()` — `SqlitePool` is reference-counted internally.
#[derive(Clone, Debug)]
pub struct Db {
    pool: SqlitePool,
}

impl Db {
    /// Open (or create) the Cashsense database in the given app-data directory.
    ///
    /// The file lives at `<app_data_dir>/cashsense.db`. The directory is
    /// created if it does not exist. WAL journal mode and foreign keys are
    /// enabled, and all bundled migrations are applied before returning.
    pub async fn open(app_data_dir: &Path) -> Result<Self> {
        tokio::fs::create_dir_all(app_data_dir)
            .await
            .with_context(|| format!("creating app data dir {}", app_data_dir.display()))?;
        let db_path = app_data_dir.join("cashsense.db");
        Self::open_file(&db_path).await
    }

    /// Open the database at an explicit file path (used by `open` and tests).
    pub async fn open_file(db_path: &Path) -> Result<Self> {
        let opts = SqliteConnectOptions::new()
            .filename(db_path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal)
            .foreign_keys(true);

        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(opts)
            .await
            .with_context(|| format!("opening sqlite at {}", db_path.display()))?;

        Self::run_migrations(&pool).await?;
        Ok(Self { pool })
    }

    /// Open an in-memory database (for tests).
    pub async fn open_in_memory() -> Result<Self> {
        let opts = SqliteConnectOptions::new()
            .filename(":memory:")
            .create_if_missing(true)
            .foreign_keys(true);

        let pool = SqlitePoolOptions::new()
            // Pin to a single connection so the in-memory DB is shared
            // across operations within a test.
            .max_connections(1)
            .connect_with(opts)
            .await
            .context("opening sqlite in-memory")?;

        Self::run_migrations(&pool).await?;
        Ok(Self { pool })
    }

    async fn run_migrations(pool: &SqlitePool) -> Result<()> {
        sqlx::migrate!("./migrations")
            .run(pool)
            .await
            .context("running sqlite migrations")?;
        Ok(())
    }

    /// Borrow the underlying pool. Repository modules use this.
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }
}
