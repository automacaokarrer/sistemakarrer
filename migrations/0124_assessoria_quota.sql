-- A Assessoria vira o TERCEIRO agente com limite e credito, como inicial e contestacao.
-- Separada da 0123 porque reconstroi generation_usage, que nem todo teste carrega.
-- O CHECK antigo só aceitava dois, e SQLite não altera CHECK: a tabela é reconstruída preservando tudo.
CREATE TABLE generation_usage_next (
  id TEXT PRIMARY KEY,
  agent TEXT NOT NULL CHECK (agent IN ('inicial', 'contestacao', 'assessoria')),
  case_id TEXT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'monthly',
  period TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  model TEXT,
  input_tokens INTEGER,
  cache_write_tokens INTEGER,
  cache_read_tokens INTEGER,
  output_tokens INTEGER,
  thinking_tokens INTEGER,
  cost_usd_micros INTEGER,
  measured_at TEXT,
  partial INTEGER,
  discounted_at TEXT,
  discounted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  discount_reason TEXT,
  credits_spent INTEGER NOT NULL DEFAULT 0
);
INSERT INTO generation_usage_next (id, agent, case_id, user_id, source, period, created_at, model, input_tokens,
  cache_write_tokens, cache_read_tokens, output_tokens, thinking_tokens, cost_usd_micros, measured_at, partial,
  discounted_at, discounted_by, discount_reason, credits_spent)
SELECT id, agent, case_id, user_id, source, period, created_at, model, input_tokens,
  cache_write_tokens, cache_read_tokens, output_tokens, thinking_tokens, cost_usd_micros, measured_at, partial,
  discounted_at, discounted_by, discount_reason, credits_spent FROM generation_usage;
DROP TABLE generation_usage;
ALTER TABLE generation_usage_next RENAME TO generation_usage;
CREATE INDEX IF NOT EXISTS idx_generation_usage_period ON generation_usage(period, source);
CREATE INDEX IF NOT EXISTS idx_generation_usage_agent ON generation_usage(agent, period);
CREATE INDEX IF NOT EXISTS idx_generation_usage_case ON generation_usage(case_id);

-- Limite da Assessoria definido pelo responsável: 60 análises por mês, depois cobra crédito.
-- Anulavel como as outras duas cotas por agente: em branco volta a valer so o limite geral.
ALTER TABLE generation_billing ADD COLUMN monthly_limit_assessoria INTEGER;
UPDATE generation_billing SET monthly_limit_assessoria = 60 WHERE id = 1;
UPDATE generation_billing SET monthly_limit = 185 WHERE id = 1;  -- 75 iniciais + 50 contestações + 60 análises
