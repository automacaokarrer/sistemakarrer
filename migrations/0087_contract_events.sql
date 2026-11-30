-- Contratos enviados e assinados por cliente (página "Contratos"). Uma linha por canal e tipo: `quantity` = quantos contratos o cliente
-- recebeu/assinou (a equipe informa no chat; o mesmo cliente costuma ter mais de um). `created_at` = quando foi marcado pela primeira vez;
-- `occurred_on` = esse dia em Manaus (UTC-4), para somar por dia, semana e mês.
CREATE TABLE IF NOT EXISTS contract_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('sent', 'signed')),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 50),
  channel_id TEXT NOT NULL,
  conversation_id TEXT,
  contact_id TEXT,
  instance_ref TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  occurred_on TEXT NOT NULL,
  updated_at TEXT,
  updated_by TEXT,
  source TEXT NOT NULL DEFAULT 'chat',
  UNIQUE (channel_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_contract_events_kind_day ON contract_events (kind, occurred_on);
CREATE INDEX IF NOT EXISTS idx_contract_events_contact ON contract_events (contact_id);

-- Já existiam contratos assinados antes desta tabela: entram com 1 contrato cada (a equipe corrige a quantidade no chat quando for mais de um),
-- na data em que a etapa foi marcada pela primeira vez (ou, na falta do registro, na última atualização da conversa).
INSERT OR IGNORE INTO contract_events (id, kind, quantity, channel_id, conversation_id, contact_id, instance_ref, created_by, created_at, occurred_on, source)
SELECT lower(hex(randomblob(16))), 'signed', 1, ch.id, ch.conversation_id, ch.contact_id, ch.instance_ref, NULL, e.first_at, date(e.first_at, '-4 hours'), 'backfill'
FROM conversation_channels ch
JOIN (
  SELECT entity_id, MIN(created_at) AS first_at FROM audit_logs
  WHERE entity_type = 'conversation' AND action IN ('conversation.flow.update', 'lead.stage.update')
    AND json_extract(metadata_json, '$.stage') IN ('contract_signed', 'forwarded_legal')
  GROUP BY entity_id
) e ON e.entity_id = ch.id;

INSERT OR IGNORE INTO contract_events (id, kind, quantity, channel_id, conversation_id, contact_id, instance_ref, created_by, created_at, occurred_on, source)
SELECT lower(hex(randomblob(16))), 'signed', 1, ch.id, ch.conversation_id, ch.contact_id, ch.instance_ref, NULL, ch.updated_at, date(ch.updated_at, '-4 hours'), 'backfill'
FROM conversation_channels ch WHERE ch.stage IN ('contract_signed', 'forwarded_legal');

INSERT OR IGNORE INTO contract_events (id, kind, quantity, channel_id, conversation_id, contact_id, instance_ref, created_by, created_at, occurred_on, source)
SELECT lower(hex(randomblob(16))), 'signed', 1, ch.id, ch.conversation_id, ch.contact_id, ch.instance_ref, NULL, r.first_at, date(r.first_at, '-4 hours'), 'backfill'
FROM conversation_channels ch
JOIN (SELECT conversation_id, MIN(created_at) AS first_at FROM legal_referrals GROUP BY conversation_id) r ON r.conversation_id = ch.conversation_id
WHERE ch.instance_ref = 'env-default' OR NOT EXISTS (SELECT 1 FROM conversation_channels other WHERE other.conversation_id = ch.conversation_id AND other.id <> ch.id AND other.instance_ref = 'env-default');
