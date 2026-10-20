CREATE TABLE google_drive_watch_channels (
  channel_id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL,
  channel_token TEXT NOT NULL,
  page_token TEXT NOT NULL,
  expiration TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_google_drive_watch_expiration ON google_drive_watch_channels(expiration);
