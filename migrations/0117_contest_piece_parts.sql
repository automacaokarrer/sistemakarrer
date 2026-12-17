-- Peça escrita em partes: cada bloco é gravado direto por quem o escreveu e só depois a peça é fechada.
-- Sem isso, o agente principal teria de repassar a peça inteira na chamada final, que é justamente o que demora.
CREATE TABLE IF NOT EXISTS contest_piece_parts (
  case_id TEXT NOT NULL REFERENCES contest_cases(id) ON DELETE CASCADE,
  part_key TEXT NOT NULL,
  position INTEGER NOT NULL,
  sections_json TEXT NOT NULL,
  points_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (case_id, part_key)
);
CREATE INDEX IF NOT EXISTS idx_contest_piece_parts_case ON contest_piece_parts(case_id, position);
