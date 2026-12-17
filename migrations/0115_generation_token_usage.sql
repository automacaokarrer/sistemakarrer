-- Medição real do consumo de cada geração (Inicial e Contestação).
-- Os números vêm da própria tarefa do Claude, que soma o usage do seu arquivo de sessão
-- e reporta pela ferramenta registrar_consumo do conector. Não há API que devolva isso.
ALTER TABLE generation_usage ADD COLUMN model TEXT;
ALTER TABLE generation_usage ADD COLUMN input_tokens INTEGER;
ALTER TABLE generation_usage ADD COLUMN cache_write_tokens INTEGER;
ALTER TABLE generation_usage ADD COLUMN cache_read_tokens INTEGER;
ALTER TABLE generation_usage ADD COLUMN output_tokens INTEGER;
ALTER TABLE generation_usage ADD COLUMN thinking_tokens INTEGER;
-- Custo em micro-dólares (1 USD = 1.000.000), calculado com os preços vigentes na hora da gravação.
ALTER TABLE generation_usage ADD COLUMN cost_usd_micros INTEGER;
ALTER TABLE generation_usage ADD COLUMN measured_at TEXT;
-- 1 = o último turno (o que gravou a peça) não entrou na conta.
ALTER TABLE generation_usage ADD COLUMN partial INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_generation_usage_measured
  ON generation_usage(period, measured_at)
  WHERE measured_at IS NOT NULL;

-- Preços em centavos de dólar por MILHÃO de tokens (400 = US$ 4,00/milhão) e câmbio em centavos (540 = R$ 5,40).
ALTER TABLE generation_billing ADD COLUMN price_input_cents INTEGER NOT NULL DEFAULT 400;
ALTER TABLE generation_billing ADD COLUMN price_cache_write_cents INTEGER NOT NULL DEFAULT 500;
ALTER TABLE generation_billing ADD COLUMN price_cache_read_cents INTEGER NOT NULL DEFAULT 20;
ALTER TABLE generation_billing ADD COLUMN price_output_cents INTEGER NOT NULL DEFAULT 2000;
ALTER TABLE generation_billing ADD COLUMN usd_brl_cents INTEGER NOT NULL DEFAULT 540;
