-- 1) Intimação repetida (mesmo CNJ, data de disponibilização e teor): em vez de criar outra linha, a ingestão soma a ocorrência.
ALTER TABLE judicial_publications ADD COLUMN occurrences INTEGER NOT NULL DEFAULT 1;

-- 2) Regras CONFIGURÁVEIS de prazo por tipo do ato, usadas só quando o teor não informa prazo.
--    Nasce VAZIA: quem define e valida os prazos é a advogada responsável. Regra só vale com active = 1.
--    Exemplo (NÃO validado, não inserido): ('r1', 'sentenca', NULL, '%juizado%', 10, 'business', 0, 0, 'Recurso inominado — exemplo a validar');
CREATE TABLE IF NOT EXISTS publication_deadline_rules (
  id TEXT PRIMARY KEY,
  act_type TEXT NOT NULL,
  class_like TEXT,
  court_like TEXT,
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 365),
  method TEXT NOT NULL CHECK (method IN ('business', 'calendar')),
  active INTEGER NOT NULL DEFAULT 0,
  validated INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_publication_deadline_rules_act ON publication_deadline_rules(act_type, active);
