CREATE TABLE api_hub_zapi_instances (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  instance_id TEXT NOT NULL UNIQUE,
  token_ciphertext TEXT NOT NULL,
  webhook_key_hash TEXT NOT NULL UNIQUE,
  webhook_key_ciphertext TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  connected INTEGER NOT NULL DEFAULT 0 CHECK (connected IN (0, 1)),
  smartphone_connected INTEGER NOT NULL DEFAULT 0 CHECK (smartphone_connected IN (0, 1)),
  phone TEXT,
  last_status_code INTEGER,
  last_checked_at TEXT,
  last_error TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_api_hub_zapi_instances_enabled ON api_hub_zapi_instances(enabled, updated_at DESC);

CREATE TABLE api_hub_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  event_type TEXT NOT NULL,
  instance_ref TEXT,
  status TEXT NOT NULL CHECK (status IN ('success', 'error', 'info')),
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_api_hub_events_created ON api_hub_events(created_at DESC);
CREATE INDEX idx_api_hub_events_source ON api_hub_events(source, created_at DESC);
