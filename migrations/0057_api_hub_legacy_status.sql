CREATE TABLE IF NOT EXISTS api_hub_legacy_status (
  instance_ref TEXT PRIMARY KEY,
  phone TEXT,
  connected INTEGER NOT NULL DEFAULT 0,
  smartphone_connected INTEGER NOT NULL DEFAULT 0,
  last_status_code INTEGER,
  last_checked_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);
