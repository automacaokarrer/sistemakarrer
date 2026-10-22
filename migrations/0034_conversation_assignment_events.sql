CREATE TABLE conversation_assignment_events (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  from_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  from_user_name TEXT,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_conversation_assignment_events_conversation ON conversation_assignment_events(conversation_id, created_at);
