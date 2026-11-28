-- Fatos estruturados de cada intimação (tipo, evento, prazo do texto, desfecho, partes, audiência), extraídos por regex
-- do que o DJEN entrega. Base da Controladoria. Tabela derivada e reconstruível: pode ser apagada e recalculada a qualquer
-- momento (analyzer_version permite reprocessar quando as regras evoluem). Não altera nenhuma tabela existente.
CREATE TABLE publication_analysis (
  publication_id TEXT PRIMARY KEY REFERENCES judicial_publications(id) ON DELETE CASCADE,
  doc_kind TEXT NOT NULL,
  category TEXT,
  event_name TEXT,
  event_on TEXT,
  client_name TEXT,
  counterparty_name TEXT,
  deadline_days INTEGER,
  deadline_method TEXT CHECK (deadline_method IS NULL OR deadline_method IN ('business', 'calendar')),
  deadline_method_explicit INTEGER NOT NULL DEFAULT 0,
  deadline_on TEXT,
  deadline_generic INTEGER NOT NULL DEFAULT 0,
  deadline_origin TEXT CHECK (deadline_origin IS NULL OR deadline_origin IN ('stub', 'texto')),
  outcome TEXT,
  outcome_excerpt TEXT,
  movement TEXT,
  amounts_json TEXT,
  hearing_on TEXT,
  hearing_time TEXT,
  hearing_kind TEXT,
  session_from TEXT,
  session_to TEXT,
  analyzer_version INTEGER NOT NULL,
  analyzed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_publication_analysis_category ON publication_analysis(category);
CREATE INDEX idx_publication_analysis_outcome ON publication_analysis(outcome) WHERE outcome IS NOT NULL;
CREATE INDEX idx_publication_analysis_hearing ON publication_analysis(hearing_on) WHERE hearing_on IS NOT NULL;
CREATE INDEX idx_publication_analysis_version ON publication_analysis(analyzer_version);
