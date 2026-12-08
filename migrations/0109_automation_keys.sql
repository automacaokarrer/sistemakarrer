-- Chaves de automação por máquina: guarda só o hash (SHA-256) da chave; a chave fica apenas no computador autorizado.
-- Primeiro uso: "git-push" — o comando npm run push:github busca o GITHUB_TOKEN do API Hub com esta chave.
CREATE TABLE automation_keys (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('git-push')),
  label TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT,
  use_count INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  revoked_by TEXT
);
CREATE INDEX idx_automation_keys_purpose ON automation_keys(purpose, revoked_at);
