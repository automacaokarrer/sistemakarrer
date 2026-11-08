CREATE TABLE IF NOT EXISTS api_hub_secrets (
  name TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT,
  value_ciphertext TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_api_hub_secrets_updated ON api_hub_secrets(updated_at DESC);
