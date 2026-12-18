-- Pacotes de crédito que o cliente compra quando acabam as gerações do mês.
-- O cliente vê só quantas peças o pacote gera e o preço: nunca o custo de geração nem a conta por trás.
CREATE TABLE IF NOT EXISTS generation_credit_packages (
  id TEXT PRIMARY KEY,
  agent TEXT NOT NULL CHECK (agent IN ('inicial', 'contestacao')),
  units INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_credit_packages_agent ON generation_credit_packages(agent, position);

-- Crédito passa a ser por agente: pacote de contestação não gera inicial e vice-versa,
-- porque uma contestação custa 4,6 vezes uma inicial.
ALTER TABLE generation_credit_orders ADD COLUMN agent TEXT;
ALTER TABLE generation_credit_orders ADD COLUMN package_id TEXT;

-- Preços de partida, calculados sobre o custo medido em 18/12/2026 (contestação R$ 19,82 e inicial R$ 4,33),
-- com desconto por volume. O administrador ajusta na tela quando quiser.
INSERT INTO generation_credit_packages (id, agent, units, amount_cents, position) VALUES
  ('pkg-cont-5',  'contestacao',  5,  22000, 1),
  ('pkg-cont-10', 'contestacao', 10,  42000, 2),
  ('pkg-cont-20', 'contestacao', 20,  80000, 3),
  ('pkg-ini-10',  'inicial',     10,   9000, 1),
  ('pkg-ini-25',  'inicial',     25,  21500, 2),
  ('pkg-ini-50',  'inicial',     50,  40000, 3);
