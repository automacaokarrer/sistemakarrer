-- MCP (Claude / Codex) conectado ao CRM por conta individual, via OAuth 2.1 com PKCE.
-- Nada aqui guarda segredo em texto claro: códigos e tokens ficam só como hash SHA-256.

-- Aplicativos (clientes) registrados dinamicamente pelo Claude/Codex.
CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  redirect_uris_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Códigos de autorização de uso único (5 minutos).
CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'mcp',
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_codes_expires ON mcp_oauth_codes(expires_at);

-- Uma conexão = um usuário do CRM autorizou um aplicativo (Claude, Codex...). Revogar a conexão derruba todos os tokens dela.
CREATE TABLE IF NOT EXISTS mcp_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  client_name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'mcp',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_mcp_grants_user ON mcp_grants(user_id, revoked_at);

-- Tokens de acesso (1 hora) e de renovação (60 dias, rotativos).
CREATE TABLE IF NOT EXISTS mcp_tokens (
  id TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_mcp_tokens_grant ON mcp_tokens(grant_id);

-- Registro de cada relatório enviado por WhatsApp pelo MCP (auditoria e limite diário).
CREATE TABLE IF NOT EXISTS mcp_report_log (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  grant_id TEXT,
  report_date TEXT NOT NULL,
  recipient TEXT NOT NULL,
  parts INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_mcp_report_log_day ON mcp_report_log(report_date, user_id);
