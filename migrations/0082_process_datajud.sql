-- Cache do DataJud (API pública do CNJ) por processo e grau. Usado só pela Controladoria. Tabela derivada: pode ser apagada e
-- recarregada. `status`: ok | not_found | error | unsupported. `next_try_at` controla a repetição quando o CNJ recusa (HTTP 429).
CREATE TABLE process_datajud (
  cnj TEXT NOT NULL,
  grau TEXT NOT NULL DEFAULT 'G1',
  tribunal_alias TEXT,
  status TEXT NOT NULL CHECK (status IN ('ok', 'not_found', 'error', 'unsupported')),
  classe TEXT,
  assuntos_json TEXT,
  orgao_julgador TEXT,
  sistema TEXT,
  data_ajuizamento TEXT,
  nivel_sigilo INTEGER,
  ultima_atualizacao TEXT,
  movimentos_json TEXT,
  total_movimentos INTEGER,
  facts_json TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  fetched_at TEXT,
  next_try_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (cnj, grau)
);
CREATE INDEX idx_process_datajud_next ON process_datajud(status, next_try_at);
