CREATE TABLE daily_whatsapp_report_deliveries (
  id TEXT PRIMARY KEY,
  report_date TEXT NOT NULL,
  recipient_key TEXT NOT NULL CHECK (recipient_key IN ('karine', 'thiago')),
  message_index INTEGER NOT NULL CHECK (message_index BETWEEN 1 AND 3),
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'uncertain')),
  provider_message_id TEXT,
  error_message TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (report_date, recipient_key, message_index)
);

CREATE INDEX idx_daily_whatsapp_report_status
  ON daily_whatsapp_report_deliveries(report_date, status, updated_at DESC);
