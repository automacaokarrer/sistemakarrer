-- Controladoria: situação identificada de cada processo (com a prova) e a conferência da amostra.
CREATE TABLE process_diagnosis (
  process_id TEXT PRIMARY KEY REFERENCES legal_processes(id) ON DELETE CASCADE,
  situation TEXT NOT NULL,
  confidence TEXT NOT NULL,
  source TEXT,
  evidence_date TEXT,
  evidence TEXT,
  computed_at TEXT NOT NULL,
  sample INTEGER NOT NULL DEFAULT 0,
  review_verdict TEXT CHECK (review_verdict IN ('correct', 'wrong')),
  review_of TEXT,
  review_situation TEXT,
  review_note TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT
);
CREATE INDEX idx_process_diagnosis_computed ON process_diagnosis(computed_at);
CREATE INDEX idx_process_diagnosis_sample ON process_diagnosis(sample);
