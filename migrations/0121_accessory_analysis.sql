-- Análise dos documentos da Assessoria por TAREFA DO CLAUDE, entre o envio do cliente e a montagem do card.
-- Decisão do responsável em 18/12/2026: mesmo fluxo dos agentes de inicial e contestação (tarefa na nuvem
-- disparada pelo sistema, conector restrito, skill própria), porque roda dentro da assinatura Max e não cobra
-- por documento. A OpenAI foi descartada: automação lá só existe pela API, que é paga à parte da assinatura.
--
-- Por que uma tabela própria: o disparo é assíncrono (o sistema só recebe a URL da sessão) e precisa sobreviver a
-- reinício. E o custo fica MEDIDO por análise, pela própria tarefa, como nos outros dois agentes — nunca estimado.
CREATE TABLE IF NOT EXISTS accessory_analysis_runs (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES accessory_submissions(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
  task_url TEXT,                    -- sessão do Claude, para acompanhar a execução
  error_message TEXT,
  -- Consumo medido, somado pela própria tarefa e gravado por registrar_consumo (mesma régua de generation_usage).
  model TEXT,
  input_tokens INTEGER,
  cache_write_tokens INTEGER,
  cache_read_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd_micros INTEGER,
  measured_at TEXT,
  files_analyzed INTEGER NOT NULL DEFAULT 0,
  fields_saved INTEGER NOT NULL DEFAULT 0,
  requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_accessory_analysis_submission ON accessory_analysis_runs(submission_id, started_at DESC);
-- A consulta de acompanhamento é "o que ainda não terminou": índice parcial, para não inchar o banco.
CREATE INDEX IF NOT EXISTS idx_accessory_analysis_pending ON accessory_analysis_runs(status, started_at)
  WHERE status IN ('queued', 'running');

-- Gatilho da tarefa da Assessoria, no mesmo molde do que já existe para inicial e contestação (valor cifrado).
CREATE TABLE IF NOT EXISTS accessory_claude_trigger (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  url_ciphertext TEXT NOT NULL,
  token_ciphertext TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
