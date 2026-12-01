-- Agente de petição inicial (venda casada): casos com os documentos do cliente, páginas lidas e as petições (uma por banco) para revisão.
CREATE TABLE IF NOT EXISTS initial_cases (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_read', 'read')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT
);

CREATE TABLE IF NOT EXISTS initial_case_files (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES initial_cases(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT NOT NULL,
  pages INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_initial_case_files_case ON initial_case_files(case_id);

-- Uma linha por página: texto extraído do PDF (quando houver) e a imagem da página guardada no R2.
CREATE TABLE IF NOT EXISTS initial_case_pages (
  file_id TEXT NOT NULL REFERENCES initial_case_files(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  image_key TEXT,
  PRIMARY KEY (file_id, page_number)
);

-- Uma petição por banco. data_json guarda autora, banco, produto e contratos (com o recorte do print do seguro).
CREATE TABLE IF NOT EXISTS initial_petitions (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES initial_cases(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 1,
  bank_name TEXT NOT NULL,
  bank_cnpj TEXT,
  data_json TEXT NOT NULL,
  cause_value_cents INTEGER,
  reviewed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_initial_petitions_case ON initial_petitions(case_id);
