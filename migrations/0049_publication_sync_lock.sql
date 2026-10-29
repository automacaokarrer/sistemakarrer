CREATE TABLE publication_sync_locks (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sync_id TEXT NOT NULL,
  started_at TEXT NOT NULL
);
