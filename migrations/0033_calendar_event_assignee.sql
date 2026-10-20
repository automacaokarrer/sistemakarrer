ALTER TABLE calendar_events ADD COLUMN assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX idx_calendar_events_assignee ON calendar_events(assignee_id);
