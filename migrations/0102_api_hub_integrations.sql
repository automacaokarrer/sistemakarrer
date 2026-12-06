-- API Hub: integrações cadastradas pela tela (nome, URL base, tipo de autenticação). As credenciais ficam cifradas em api_hub_secrets.
CREATE TABLE api_hub_integrations (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  auth_type TEXT NOT NULL DEFAULT 'bearer',
  auth_name TEXT,
  test_path TEXT,
  notes TEXT,
  extras_json TEXT NOT NULL DEFAULT '[]',
  last_test_status TEXT,
  last_test_code INTEGER,
  last_test_ms INTEGER,
  last_test_at TEXT,
  last_test_detail TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
