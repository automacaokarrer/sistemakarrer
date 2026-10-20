PRAGMA foreign_keys = ON;

CREATE TABLE weekend_auto_replies (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  weekend_key TEXT NOT NULL,
  inbound_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  outbound_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('processing', 'sent', 'failed')),
  error_code TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (conversation_id, weekend_key)
);

CREATE INDEX idx_weekend_auto_replies_conversation
  ON weekend_auto_replies(conversation_id, created_at DESC);
