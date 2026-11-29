-- Aviso por WhatsApp de processo parado: cada processo é avisado UMA vez por marco (30, 60, 90 e 180 dias sem movimentação).
CREATE TABLE process_stalled_alerts (
  process_id TEXT NOT NULL REFERENCES legal_processes(id) ON DELETE CASCADE,
  milestone INTEGER NOT NULL,
  stalled_days INTEGER NOT NULL,
  notified_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (process_id, milestone)
);
