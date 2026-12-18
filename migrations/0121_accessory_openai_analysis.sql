-- Análise dos documentos da Assessoria por agente da OpenAI, entre o envio do cliente e a montagem do card.
-- Decisão do responsável em 18/12/2026: alta precisão, modelo de ponta, agente gravando pelo nosso conector MCP.
--
-- Por que uma tabela própria: a Responses API em modo background devolve só um id; o resultado é consultado
-- depois (GET /v1/responses/{id}, campo status). Sem guardar o id, a análise se perde no primeiro reinício.
-- E o custo precisa ficar MEDIDO por análise, não estimado — mesma regra dos agentes de inicial e contestação.
CREATE TABLE IF NOT EXISTS accessory_analysis_runs (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES accessory_submissions(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'openai',
  model TEXT,
  response_id TEXT,                 -- id da Response em background, para consultar o resultado
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'in_progress', 'completed', 'failed', 'cancelled')),
  error_message TEXT,
  -- Consumo medido, em tokens, como a própria API devolve. Preço em centavos de dólar por MILHÃO de tokens,
  -- igual a generation_billing, para a conta ser feita do mesmo jeito em todo o sistema.
  input_tokens INTEGER,
  cached_input_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd_micros INTEGER,
  files_analyzed INTEGER NOT NULL DEFAULT 0,
  fields_saved INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_accessory_analysis_submission ON accessory_analysis_runs(submission_id, started_at DESC);
-- A consulta do cron é "o que ainda não terminou": índice só sobre essas linhas, para não inchar o banco.
CREATE INDEX IF NOT EXISTS idx_accessory_analysis_pending ON accessory_analysis_runs(status, started_at)
  WHERE status IN ('queued', 'in_progress');

-- Preço do modelo e esforço de raciocínio ficam configuráveis na tela, como os preços do Claude já são.
-- Partida: gpt-6.3-astra, preços oficiais lidos na doc em 18/12/2026 (US$ 8,00 entrada / 0,40 cache / 40,00 saída
-- por milhão, contexto até 272K). Em centavos de dólar por milhão: 800 / 40 / 4000.
ALTER TABLE generation_billing ADD COLUMN accessory_model TEXT NOT NULL DEFAULT 'gpt-6.3-astra';
ALTER TABLE generation_billing ADD COLUMN accessory_reasoning TEXT NOT NULL DEFAULT 'high';
ALTER TABLE generation_billing ADD COLUMN accessory_price_input_cents INTEGER NOT NULL DEFAULT 800;
ALTER TABLE generation_billing ADD COLUMN accessory_price_cached_cents INTEGER NOT NULL DEFAULT 40;
ALTER TABLE generation_billing ADD COLUMN accessory_price_output_cents INTEGER NOT NULL DEFAULT 4000;
