-- Channel-scoped WhatsApp threads without rebuilding the FK-heavy conversations table.
CREATE TABLE conversation_channels (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  instance_ref TEXT NOT NULL DEFAULT 'env-default',
  assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  stage TEXT NOT NULL DEFAULT 'Primeiro contato',
  classification TEXT NOT NULL DEFAULT 'warm' CHECK (classification IN ('hot', 'warm', 'cold')),
  classification_source TEXT NOT NULL DEFAULT 'automatic' CHECK (classification_source IN ('automatic', 'manual')),
  score INTEGER NOT NULL DEFAULT 50 CHECK (score BETWEEN 0 AND 100),
  last_message_at TEXT,
  unread_count INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  online INTEGER NOT NULL DEFAULT 0 CHECK (online IN (0, 1)),
  last_seen_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  waiting_since TEXT,
  service_status TEXT NOT NULL DEFAULT 'new' CHECK (service_status IN ('new', 'in_progress', 'waiting_customer', 'resolved')),
  luna_autonomous_enabled INTEGER NOT NULL DEFAULT 0 CHECK (luna_autonomous_enabled IN (0, 1)),
  luna_enabled_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  luna_enabled_at TEXT,
  UNIQUE(contact_id, instance_ref)
);

INSERT INTO conversation_channels (
  id, conversation_id, contact_id, instance_ref, assignee_id, stage, classification, classification_source,
  score, last_message_at, unread_count, online, last_seen_at, created_at, updated_at, waiting_since,
  service_status, luna_autonomous_enabled, luna_enabled_by, luna_enabled_at
)
SELECT id, id, contact_id, 'env-default', assignee_id, stage, classification, classification_source,
  score, last_message_at, unread_count, online, last_seen_at, created_at, updated_at, waiting_since,
  service_status, luna_autonomous_enabled, luna_enabled_by, luna_enabled_at
FROM conversations;

ALTER TABLE messages ADD COLUMN channel_id TEXT;
ALTER TABLE messages ADD COLUMN zapi_instance_ref TEXT NOT NULL DEFAULT 'env-default';
UPDATE messages SET channel_id = conversation_id WHERE channel_id IS NULL;

CREATE INDEX idx_conversation_channels_instance_recent
  ON conversation_channels(instance_ref, last_message_at DESC, id DESC);
CREATE INDEX idx_conversation_channels_contact
  ON conversation_channels(contact_id, instance_ref);
CREATE INDEX idx_messages_channel_cursor
  ON messages(channel_id, created_at DESC, id DESC);
CREATE INDEX idx_messages_channel_provider
  ON messages(channel_id, zapi_message_id);
