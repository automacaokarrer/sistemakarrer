-- Quando cada processo foi conferido no DJEN (varredura independente do DataJud).
CREATE TABLE IF NOT EXISTS process_djen_check (
  process_id TEXT PRIMARY KEY,
  checked_at TEXT,
  last_try_at TEXT NOT NULL,
  found INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);
