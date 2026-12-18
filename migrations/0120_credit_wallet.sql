-- Crédito vira CARTEIRA ÚNICA, contada em créditos, e não mais um saldo de gerações por agente.
-- Decisão do responsável em 18/12/2026: 1 geração = 7 créditos, 1 crédito = R$ 1,50 (R$ 10,50 por peça).
-- O crédito comprado vale para os dois agentes e o cliente escolhe onde gastar; ele não expira.
-- O que renova todo mês é só a cota incluída: 75 iniciais + 50 contestações.
--
-- Por que a carteira voltou a ser única (a 0119 separou por agente): lá o motivo era o preço diferente
-- por agente. Com preço único de 7 créditos por peça, separar só atrapalharia o cliente.
ALTER TABLE generation_billing ADD COLUMN credit_price_cents INTEGER NOT NULL DEFAULT 150;
ALTER TABLE generation_billing ADD COLUMN credits_per_generation INTEGER NOT NULL DEFAULT 7;

-- Pedidos passam a guardar CRÉDITOS. Backfill: cada unidade já paga valia uma geração, que agora são 7 créditos,
-- para ninguém perder saldo na virada.
ALTER TABLE generation_credit_orders ADD COLUMN credits INTEGER;
UPDATE generation_credit_orders SET credits = units * 7 WHERE units IS NOT NULL;

-- Quanto cada geração tirou da carteira fica gravado NA PRÓPRIA geração: assim, mudar o preço do crédito
-- amanhã não reescreve o passado nem inventa saldo. Backfill no mesmo critério do de cima.
ALTER TABLE generation_usage ADD COLUMN credits_spent INTEGER NOT NULL DEFAULT 0;
UPDATE generation_usage SET credits_spent = 7 WHERE source = 'credit';

-- Pacotes deixam de ser por agente e passam a vender créditos, com a estimativa de peças calculada na tela.
DROP TABLE IF EXISTS generation_credit_packages;
CREATE TABLE generation_credit_packages (
  id TEXT PRIMARY KEY,
  credits INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_credit_packages_position ON generation_credit_packages(position);

-- Todos múltiplos de 7, para nunca sobrar crédito quebrado. R$ 1,50 por crédito em todos.
INSERT INTO generation_credit_packages (id, credits, amount_cents, position) VALUES
  ('pkg-cr-7',     7,    1050, 1),
  ('pkg-cr-70',   70,   10500, 2),
  ('pkg-cr-175', 175,   26250, 3),
  ('pkg-cr-350', 350,   52500, 4),
  ('pkg-cr-700', 700,  105000, 5);

-- Cota incluída que renova todo mês, definida pelo responsável.
UPDATE generation_billing SET monthly_limit = 125, monthly_limit_inicial = 75, monthly_limit_contestacao = 50 WHERE id = 1;

-- Pacote padrao sugerido no formulario do administrador: 70 creditos (10 pecas).
UPDATE generation_billing SET default_units = 70 WHERE id = 1;
