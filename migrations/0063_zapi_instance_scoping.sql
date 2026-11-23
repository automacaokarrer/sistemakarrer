/*
-- Superseded by 0064_zapi_channel_threads.sql after D1 foreign-key validation.
-- Existing records are preserved on the legacy channel (env-default/Tráfego).
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

ALTER TABLE conversations RENAME TO conversations_legacy;
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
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
  zapi_instance_ref TEXT NOT NULL DEFAULT 'env-default'
);
INSERT INTO conversations (
  id, contact_id, assignee_id, stage, classification, classification_source, score,
  last_message_at, unread_count, online, last_seen_at, created_at, updated_at,
  waiting_since, service_status, luna_autonomous_enabled, luna_enabled_by, luna_enabled_at,
  zapi_instance_ref
)
SELECT id, contact_id, assignee_id, stage, classification, classification_source, score,
  last_message_at, unread_count, online, last_seen_at, created_at, updated_at,
  waiting_since, service_status, luna_autonomous_enabled, luna_enabled_by, luna_enabled_at,
  'env-default'
FROM conversations_legacy;
DROP TABLE conversations_legacy;

ALTER TABLE messages RENAME TO messages_legacy;
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  type TEXT NOT NULL CHECK (type IN ('text', 'image', 'audio', 'video', 'document')),
  body TEXT,
  media_key TEXT,
  thumbnail_key TEXT,
  file_name TEXT,
  mime TEXT,
  size INTEGER,
  duration INTEGER,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'received', 'failed')),
  zapi_message_id TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  recipient_phone TEXT,
  edited_at TEXT,
  deleted_at TEXT,
  recipient_mismatch_at TEXT,
  mutation_token TEXT,
  zapi_instance_ref TEXT NOT NULL DEFAULT 'env-default'
);
INSERT INTO messages (
  id, conversation_id, sender_user_id, direction, type, body, media_key, thumbnail_key,
  file_name, mime, size, duration, status, zapi_message_id, error_message, created_at,
  recipient_phone, edited_at, deleted_at, recipient_mismatch_at, mutation_token, zapi_instance_ref
)
SELECT id, conversation_id, sender_user_id, direction, type, body, media_key, thumbnail_key,
  file_name, mime, size, duration, status, zapi_message_id, error_message, created_at,
  recipient_phone, edited_at, deleted_at, recipient_mismatch_at, mutation_token,
  'env-default'
FROM messages_legacy;
DROP TABLE messages_legacy;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;

CREATE UNIQUE INDEX idx_conversations_contact_instance
  ON conversations(contact_id, zapi_instance_ref);
CREATE INDEX idx_conversations_instance_recent
  ON conversations(zapi_instance_ref, last_message_at DESC, id DESC);
CREATE INDEX idx_messages_instance_provider
  ON messages(zapi_instance_ref, zapi_message_id);
*/
