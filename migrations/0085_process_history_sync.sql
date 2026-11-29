-- Histórico dos processos vindo do DataJud (CNJ) e do DJEN, preenchido aos poucos pelo cron (a maioria dos processos foi cadastrada sem nenhum
-- registro). `external_key` evita lançar o mesmo movimento duas vezes (NULL = lançamento manual/antigo, sem chave).
ALTER TABLE process_timeline ADD COLUMN external_key TEXT;
CREATE UNIQUE INDEX idx_process_timeline_external ON process_timeline(process_id, external_key) WHERE external_key IS NOT NULL;

-- Andamento da sincronização por processo (uma linha por processo já tentado). `next_try_at` controla repetição (erro) e atualização periódica (ok).
CREATE TABLE process_history_sync (
  process_id TEXT PRIMARY KEY REFERENCES legal_processes(id) ON DELETE CASCADE,
  cnj TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'not_found', 'unsupported', 'error')),
  datajud_events INTEGER NOT NULL DEFAULT 0,
  djen_events INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  last_try_at TEXT NOT NULL,
  next_try_at TEXT
);
CREATE INDEX idx_process_history_sync_next ON process_history_sync(status, next_try_at);
