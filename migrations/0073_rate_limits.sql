-- Limite de tentativas (login, cadastro público, registro de aplicativos MCP) por chave: e-mail, IP ou combinação.
-- Janela fixa: a linha é reiniciada quando a janela vence. Linhas antigas são apagadas pela própria rotina.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);
