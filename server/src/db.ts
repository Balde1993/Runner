import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;
export type Row = Record<string, string | number | null>;

/** Opens (or creates) the database and applies the schema. Use ':memory:' in tests. */
export function openDb(path: string): DB {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id                TEXT PRIMARY KEY,
      email             TEXT UNIQUE,
      display_name      TEXT,
      city              TEXT,
      phone             TEXT,
      phone_verified    INTEGER NOT NULL DEFAULT 0,
      birth_date        TEXT,
      runner_active     INTEGER NOT NULL DEFAULT 0,
      runner_terms_at   INTEGER,
      paypal_email      TEXT,
      identity_verified INTEGER NOT NULL DEFAULT 0,
      google_sub        TEXT UNIQUE,
      apple_sub         TEXT UNIQUE,
      -- Development: demo accounts (sign-in without Google/Apple). bot = acts by itself.
      demo              INTEGER NOT NULL DEFAULT 0,
      bot               INTEGER NOT NULL DEFAULT 0,
      created_at        INTEGER NOT NULL
    );

    -- Opaque bearer tokens; only their SHA-256 is stored.
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash   TEXT PRIMARY KEY,
      user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at   INTEGER NOT NULL,
      expires_at   INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

    -- One pending SMS code per account. Only a keyed hash of the code is stored.
    CREATE TABLE IF NOT EXISTS phone_codes (
      user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      phone      TEXT NOT NULL,
      code_hash  TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts   INTEGER NOT NULL DEFAULT 0,
      sent_at    INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_tokens (
      token        TEXT PRIMARY KEY,
      user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
      updated_at   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS push_tokens_user ON push_tokens(user_id);

    CREATE TABLE IF NOT EXISTS tasks (
      id               TEXT PRIMARY KEY,
      owner_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title            TEXT NOT NULL,
      description      TEXT NOT NULL,
      category         TEXT NOT NULL,
      items            TEXT,
      city             TEXT NOT NULL,
      pickup_address   TEXT,
      delivery_address TEXT NOT NULL,
      max_fee_cents    INTEGER NOT NULL,
      instant_accept   INTEGER NOT NULL DEFAULT 0,
      -- Products budget chosen at publication (instant accept) or at acceptance.
      budget_cents     INTEGER,
      deadline         INTEGER NOT NULL,
      status           TEXT NOT NULL,
      accepted_offer_id INTEGER,
      runner_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at       INTEGER NOT NULL,
      started_at       INTEGER,
      delivered_at     INTEGER,
      completed_at     INTEGER,
      cancelled_at     INTEGER,
      cancelled_by     TEXT
    );
    CREATE INDEX IF NOT EXISTS tasks_board ON tasks(status, city, deadline);
    CREATE INDEX IF NOT EXISTS tasks_owner ON tasks(owner_id, created_at);
    CREATE INDEX IF NOT EXISTS tasks_runner ON tasks(runner_id, created_at);

    -- One offer per runner per task (spec).
    CREATE TABLE IF NOT EXISTS offers (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      runner_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      fee_cents  INTEGER NOT NULL,
      eta_at     INTEGER NOT NULL,
      message    TEXT,
      status     TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (task_id, runner_id)
    );

    -- One row per authorization (the main one, plus extras for approved budget increases).
    CREATE TABLE IF NOT EXISTS payments (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id           TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      kind              TEXT NOT NULL,
      provider          TEXT NOT NULL,
      provider_order_id TEXT,
      provider_auth_id  TEXT,
      approve_url       TEXT,
      status            TEXT NOT NULL,
      fee_cents         INTEGER NOT NULL DEFAULT 0,
      budget_cents      INTEGER NOT NULL DEFAULT 0,
      amount_cents      INTEGER NOT NULL,
      captured_cents    INTEGER NOT NULL DEFAULT 0,
      platform_fee_cents INTEGER NOT NULL DEFAULT 0,
      -- The chat request this extra authorization answers.
      message_id        INTEGER,
      created_at        INTEGER NOT NULL,
      updated_at        INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payments_task ON payments(task_id);

    CREATE TABLE IF NOT EXISTS uploads (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mime       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      from_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      to_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind        TEXT NOT NULL,
      text        TEXT,
      image_id    TEXT,
      amount_cents INTEGER,
      answer      TEXT,
      answered_at INTEGER,
      read_at     INTEGER,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_task ON messages(task_id, created_at);
    CREATE INDEX IF NOT EXISTS messages_to ON messages(to_id, read_at);

    CREATE TABLE IF NOT EXISTS proofs (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id      TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      kind         TEXT NOT NULL,
      image_id     TEXT,
      amount_cents INTEGER,
      note         TEXT,
      created_at   INTEGER NOT NULL
    );

    -- Blind reviews: one per author per task.
    CREATE TABLE IF NOT EXISTS reviews (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      author_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_role TEXT NOT NULL,
      stars       INTEGER NOT NULL,
      text        TEXT,
      reply       TEXT,
      created_at  INTEGER NOT NULL,
      UNIQUE (task_id, author_id)
    );
    CREATE INDEX IF NOT EXISTS reviews_target ON reviews(target_id, target_role);

    CREATE TABLE IF NOT EXISTS disputes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id    TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE CASCADE,
      opened_by  TEXT NOT NULL,
      reason     TEXT NOT NULL,
      status     TEXT NOT NULL,
      outcome    TEXT,
      created_at INTEGER NOT NULL
    );

    -- Every notification sent, also kept here: the app shows them while open when push is not
    -- available (Expo Go on Android, project not yet on EAS).
    CREATE TABLE IF NOT EXISTS notifications (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title      TEXT NOT NULL,
      body       TEXT NOT NULL,
      url        TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, id);

    CREATE TABLE IF NOT EXISTS reports (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      author_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      object_type TEXT NOT NULL,
      object_id   TEXT NOT NULL,
      reason      TEXT NOT NULL,
      status      TEXT NOT NULL DEFAULT 'open',
      created_at  INTEGER NOT NULL
    );
  `);
  // Columns added after the first version: also onto databases created before them.
  addColumn(db, 'tasks', 'picked_up_at', 'INTEGER');
  addColumn(db, 'tasks', 'owner_phone_shared', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'tasks', 'runner_phone_shared', 'INTEGER NOT NULL DEFAULT 0');
  return db;
}

function addColumn(db: DB, table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/** Runs `fn` in a transaction: all its writes or none. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
