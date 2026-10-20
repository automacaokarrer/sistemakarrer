CREATE TABLE calendar_events (
  id TEXT PRIMARY KEY,
  google_event_id TEXT NOT NULL UNIQUE,
  calendar_id TEXT NOT NULL DEFAULT 'primary',
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  location TEXT,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0, 1)),
  html_link TEXT,
  etag TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_calendar_events_start ON calendar_events(starts_at, ends_at);
CREATE INDEX idx_calendar_events_contact ON calendar_events(contact_id, starts_at);
CREATE INDEX idx_calendar_events_conversation ON calendar_events(conversation_id, starts_at);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done', 'cancelled')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  due_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_tasks_status_due ON tasks(status, due_at, updated_at DESC);
CREATE INDEX idx_tasks_assignee ON tasks(assignee_id, status, due_at);
CREATE INDEX idx_tasks_contact ON tasks(contact_id, updated_at DESC);
CREATE INDEX idx_tasks_conversation ON tasks(conversation_id, updated_at DESC);
