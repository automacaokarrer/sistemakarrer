-- Controladoria: caixas por processo (automática + movimentação manual), responsável padrão por caixa e cobrança da equipe.
CREATE TABLE process_boxes (
  process_id TEXT PRIMARY KEY REFERENCES legal_processes(id) ON DELETE CASCADE,
  auto_box TEXT NOT NULL,
  confidence TEXT NOT NULL,
  source TEXT,
  evidence_date TEXT,
  evidence TEXT,
  computed_at TEXT NOT NULL,
  manual_box TEXT,
  moved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  moved_at TEXT
);
CREATE TABLE box_owners (box TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE);
-- A cobrança nasce DESLIGADA: só o administrador liga.
CREATE TABLE controladoria_settings (id TEXT PRIMARY KEY, charge_enabled INTEGER NOT NULL DEFAULT 0, last_charge_day TEXT, updated_by TEXT, updated_at TEXT);
INSERT INTO controladoria_settings (id, charge_enabled) VALUES ('default', 0);
