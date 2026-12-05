-- Contestações-modelo do escritório (o Claude redige a partir delas) e a peça inteira de cada caso.
CREATE TABLE contest_models (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
ALTER TABLE contest_cases ADD COLUMN piece_json TEXT;
ALTER TABLE contest_cases ADD COLUMN piece_at TEXT;
