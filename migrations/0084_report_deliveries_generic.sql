-- Corrige o relatório do Dr. Alysson: a tabela só aceitava recipient_key 'karine' e 'thiago' (CHECK), então o INSERT dele falhava
-- antes de qualquer envio e ele NUNCA recebeu o relatório diário. Passa a aceitar qualquer destinatário e a separar os tipos de
-- relatório (diário das 17h, contratos das 16h...). Os envios já feitos são preservados como report_kind = 'daily'.
CREATE TABLE daily_whatsapp_report_deliveries_new (
  id TEXT PRIMARY KEY,
  report_kind TEXT NOT NULL DEFAULT 'daily',
  report_date TEXT NOT NULL,
  recipient_key TEXT NOT NULL CHECK (length(recipient_key) BETWEEN 1 AND 40),
  message_index INTEGER NOT NULL CHECK (message_index BETWEEN 1 AND 12),
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'uncertain')),
  provider_message_id TEXT,
  error_message TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (report_kind, report_date, recipient_key, message_index)
);

INSERT INTO daily_whatsapp_report_deliveries_new (id, report_kind, report_date, recipient_key, message_index, content_hash, status, provider_message_id, error_message, sent_at, created_at, updated_at)
  SELECT id, 'daily', report_date, recipient_key, message_index, content_hash, status, provider_message_id, error_message, sent_at, created_at, updated_at
  FROM daily_whatsapp_report_deliveries;

DROP TABLE daily_whatsapp_report_deliveries;
ALTER TABLE daily_whatsapp_report_deliveries_new RENAME TO daily_whatsapp_report_deliveries;

CREATE INDEX idx_daily_whatsapp_report_status ON daily_whatsapp_report_deliveries(report_kind, report_date, status, updated_at DESC);
