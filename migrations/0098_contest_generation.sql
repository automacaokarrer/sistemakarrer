-- Contestação: quando o botão "Gerar" disparou o Claude e onde acompanhar a execução.
ALTER TABLE contest_cases ADD COLUMN generation_requested_at TEXT;
ALTER TABLE contest_cases ADD COLUMN generation_url TEXT;
-- Tarefa do Claude de CADA usuário (o uso é cobrado na assinatura de quem criou). Endereço e token cifrados.
CREATE TABLE user_claude_triggers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  url_ciphertext TEXT NOT NULL,
  token_ciphertext TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
