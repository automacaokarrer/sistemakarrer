-- Geração que não entregou peça boa não pode consumir vaga do mês.
-- Marcada aqui, ela sai da contagem do limite e do custo, mas continua registrada (não se apaga histórico).
ALTER TABLE generation_usage ADD COLUMN discounted_at TEXT;
ALTER TABLE generation_usage ADD COLUMN discounted_by TEXT;
ALTER TABLE generation_usage ADD COLUMN discount_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_generation_usage_discount ON generation_usage(period, discounted_at);
