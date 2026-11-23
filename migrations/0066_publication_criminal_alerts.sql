CREATE TABLE IF NOT EXISTS publication_criminal_alerts (
  publication_id TEXT PRIMARY KEY REFERENCES judicial_publications(id) ON DELETE CASCADE,
  recipients_json TEXT NOT NULL,
  attempted_at TEXT NOT NULL,
  status TEXT NOT NULL,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_publication_criminal_alerts_attempted_at ON publication_criminal_alerts (attempted_at);
