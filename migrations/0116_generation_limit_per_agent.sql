-- Limite mensal por agente: a Inicial e a Contestação custam diferente, então cada uma pode ter o seu teto.
-- NULL = mantém o comportamento de hoje (um limite só, somando os dois agentes), para o deploy não afrouxar o teto sozinho.
ALTER TABLE generation_billing ADD COLUMN monthly_limit_inicial INTEGER;
ALTER TABLE generation_billing ADD COLUMN monthly_limit_contestacao INTEGER;
