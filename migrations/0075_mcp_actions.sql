-- MCP v2: ações (sugerir prazo, distribuir tarefas, avisar a equipe) só rodam em conexões em que a pessoa liberou "Permitir ações".
-- Distribuição de tarefas é sempre em 2 passos: o MCP grava um PLANO (prévia), a pessoa autoriza e só então ele é executado exatamente como foi mostrado.
ALTER TABLE mcp_grants ADD COLUMN allow_actions INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS mcp_plans (
  id TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  publication_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'executed')),
  result_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  executed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_mcp_plans_user ON mcp_plans(user_id, status);
