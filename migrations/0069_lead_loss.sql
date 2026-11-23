-- Lead perdido: estado atual no canal + histórico de eventos (base para enviar "LeadPerdido" à Meta Ads no futuro).
ALTER TABLE conversation_channels ADD COLUMN lost_at TEXT;
ALTER TABLE conversation_channels ADD COLUMN lost_reason_code TEXT;
ALTER TABLE conversation_channels ADD COLUMN lost_reason_text TEXT;
ALTER TABLE conversation_channels ADD COLUMN lost_by TEXT;

CREATE TABLE IF NOT EXISTS lead_loss_events (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  conversation_id TEXT,
  contact_id TEXT,
  event TEXT NOT NULL CHECK (event IN ('lost', 'reopened')),
  reason_code TEXT,
  reason_text TEXT,
  user_id TEXT,
  meta_status TEXT NOT NULL DEFAULT 'pending' CHECK (meta_status IN ('pending', 'sent', 'failed', 'skipped')),
  meta_sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_lead_loss_events_channel ON lead_loss_events (channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_lead_loss_events_meta ON lead_loss_events (meta_status, created_at);
