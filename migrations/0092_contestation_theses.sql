-- Biblioteca de teses da contestação (Fase 4): texto fixo aprovado pelo escritório, com versão e revisão do advogado.
-- Começa VAZIA de propósito: só entra texto que o escritório escreveu/colou e depois marcou como revisado.
PRAGMA foreign_keys = ON;

CREATE TABLE contest_theses (
  id TEXT PRIMARY KEY,
  thesis_key TEXT NOT NULL,
  scope_rito TEXT NOT NULL DEFAULT 'any' CHECK (scope_rito IN ('any', 'juizado', 'comum')),
  scope_empreendimento TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed')),
  version INTEGER NOT NULL DEFAULT 1,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'claude')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE UNIQUE INDEX idx_contest_theses_scope ON contest_theses(thesis_key, scope_rito, COALESCE(scope_empreendimento, ''));
CREATE INDEX idx_contest_theses_key ON contest_theses(thesis_key, status);

-- Cada versão anterior fica guardada: a minuta registra com qual versão foi montada.
CREATE TABLE contest_thesis_versions (
  id TEXT PRIMARY KEY,
  thesis_id TEXT NOT NULL REFERENCES contest_theses(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  saved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_contest_thesis_versions ON contest_thesis_versions(thesis_id, version DESC);
