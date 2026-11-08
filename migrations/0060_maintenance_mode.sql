CREATE TABLE maintenance_settings (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO maintenance_settings (id, active)
VALUES ('default', 0);
