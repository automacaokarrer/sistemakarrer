-- Inicial de venda casada: botão "Gerar" dispara a tarefa do Claude (agente independente da contestação).
ALTER TABLE initial_cases ADD COLUMN generation_requested_at TEXT;
ALTER TABLE initial_cases ADD COLUMN generation_url TEXT;
ALTER TABLE initial_cases ADD COLUMN progress_json TEXT;
-- Tarefa do Claude de CADA usuário para a inicial (separada da tarefa da contestação). Endereço e token cifrados.
CREATE TABLE user_initial_triggers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  url_ciphertext TEXT NOT NULL,
  token_ciphertext TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
