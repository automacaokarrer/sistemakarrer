-- Pedidos de crédito para a IA (OpenAI) feitos pela equipe; o administrador recebe por e-mail e faz a recarga.
CREATE TABLE ai_credit_requests (
  id TEXT PRIMARY KEY,
  requested_by TEXT NOT NULL REFERENCES users(id),
  amount_brl INTEGER NOT NULL CHECK (amount_brl > 0),
  context TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled', 'cancelled')),
  email_to TEXT,
  email_sent_at TEXT,
  email_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_ai_credit_requests_user ON ai_credit_requests(requested_by, created_at DESC);
