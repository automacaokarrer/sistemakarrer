-- Paridade com o WhatsApp: mensagens que não são texto/mídia simples (localização, contato, enquete, evento,
-- figurinha, respostas de botão etc.) guardam o tipo real em `kind` e os dados estruturados em `payload_json`.
-- `type` continua dentro do CHECK existente (text/image/audio/video/document), então a tabela não é reconstruída.
ALTER TABLE messages ADD COLUMN kind TEXT;
ALTER TABLE messages ADD COLUMN payload_json TEXT;

-- Reações são anexadas à mensagem de destino (uma por reator); reação vazia remove.
CREATE TABLE IF NOT EXISTS message_reactions (
  channel_id TEXT NOT NULL,
  target_zapi_message_id TEXT NOT NULL,
  reactor TEXT NOT NULL,
  emoji TEXT NOT NULL,
  from_me INTEGER NOT NULL DEFAULT 0 CHECK (from_me IN (0, 1)),
  reacted_at TEXT NOT NULL,
  PRIMARY KEY (channel_id, target_zapi_message_id, reactor)
);
CREATE INDEX IF NOT EXISTS idx_message_reactions_target ON message_reactions (channel_id, target_zapi_message_id);
