-- Agente de contestação e cálculo (Fase 2): casos, documentos, páginas lidas e os dados extraídos para conferência.
-- Tabelas próprias (contest_*): o agente de petição inicial (initial_*) não é tocado.
CREATE TABLE IF NOT EXISTS contest_cases (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_read', 'read')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT,
  -- Dados extraídos (campos com a origem arquivo/página, pedidos do autor e pendências), em JSON.
  data_json TEXT,
  -- Conferência pelo advogado: enquanto preenchida, o Claude não sobrescreve os dados.
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS contest_case_files (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES contest_cases(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT NOT NULL,
  pages INTEGER NOT NULL DEFAULT 1,
  -- Tipo do documento, informado pelo Claude ao salvar os dados (peticao_inicial, decisao, citacao, contrato, relatorio_financeiro, notificacao, outro).
  doc_type TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contest_case_files_case ON contest_case_files(case_id);

CREATE TABLE IF NOT EXISTS contest_case_pages (
  file_id TEXT NOT NULL REFERENCES contest_case_files(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  image_key TEXT,
  PRIMARY KEY (file_id, page_number)
);
