-- Limite mensal de gerações (Inicial + Contestação), crédito extra pago por Pix e pedidos de crédito.
CREATE TABLE generation_usage (
  id TEXT PRIMARY KEY,
  agent TEXT NOT NULL CHECK (agent IN ('inicial', 'contestacao')),
  case_id TEXT,
  user_id TEXT,
  source TEXT NOT NULL CHECK (source IN ('monthly', 'credit')),
  period TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_generation_usage_period ON generation_usage(period, source);

CREATE TABLE generation_credit_orders (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'awaiting_payment', 'paid', 'cancelled')),
  requested_by TEXT,
  requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  units INTEGER,
  amount_cents INTEGER,
  quoted_at TEXT,
  paid_at TEXT,
  confirmed_by TEXT,
  notes TEXT,
  notified_at TEXT
);
CREATE INDEX idx_generation_credit_orders_status ON generation_credit_orders(status, requested_at DESC);

CREATE TABLE generation_billing (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  monthly_limit INTEGER NOT NULL DEFAULT 150 CHECK (monthly_limit BETWEEN 0 AND 100000),
  pix_key TEXT,
  pix_holder TEXT,
  default_units INTEGER NOT NULL DEFAULT 30,
  default_amount_cents INTEGER,
  updated_at TEXT
);
INSERT OR IGNORE INTO generation_billing (id, monthly_limit, default_units) VALUES (1, 150, 30);
