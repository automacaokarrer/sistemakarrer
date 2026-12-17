-- Links curtos de download para arquivo que o WhatsApp não aceita como anexo (acima de 100 MB).
-- Antes o endereço carregava os dados assinados e ficava gigante no cartão do WhatsApp; aqui o
-- endereço vira um código curto e os dados ficam nesta tabela, que também permite revogar um link,
-- saber se o cliente baixou e, mais à frente, apontar o mesmo link para a cópia no Google Drive.
CREATE TABLE share_links (
  id TEXT PRIMARY KEY,
  media_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  conversation_id TEXT,
  message_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  download_count INTEGER NOT NULL DEFAULT 0,
  last_download_at TEXT,
  -- Reservado para a fase do Google Drive: quando a cópia existir, o download passa a usá-la.
  drive_file_id TEXT,
  drive_web_url TEXT
);
CREATE INDEX idx_share_links_media ON share_links(media_key);
CREATE INDEX idx_share_links_message ON share_links(message_id);
