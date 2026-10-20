ALTER TABLE calendar_event_suggestions ADD COLUMN edited_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE calendar_event_suggestions ADD COLUMN edited_at TEXT;
