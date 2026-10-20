CREATE TABLE calendar_event_suggestions (
  id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL REFERENCES judicial_publications(id) ON DELETE CASCADE,
  deadline_id TEXT NOT NULL UNIQUE REFERENCES publication_deadlines(id) ON DELETE CASCADE,
  calendar_event_id TEXT UNIQUE REFERENCES calendar_events(id) ON DELETE SET NULL,
  deadline_kind TEXT NOT NULL CHECK (deadline_kind IN ('availability', 'publication', 'start', 'ideal', 'critical', 'legal')),
  title TEXT NOT NULL,
  description TEXT,
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 1 CHECK (all_day IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  confirmed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_calendar_suggestions_date ON calendar_event_suggestions(status, starts_on, ends_on);
CREATE INDEX idx_calendar_suggestions_publication ON calendar_event_suggestions(publication_id, status, starts_on);

INSERT INTO calendar_event_suggestions (
  id, publication_id, deadline_id, deadline_kind, title, description, starts_on, ends_on, status
)
SELECT
  'suggestion-' || d.id,
  d.publication_id,
  d.id,
  d.kind,
  CASE d.kind
    WHEN 'availability' THEN 'Disponibilização'
    WHEN 'publication' THEN 'Publicação'
    WHEN 'start' THEN 'Início da contagem'
    WHEN 'ideal' THEN 'Meta ideal'
    WHEN 'critical' THEN 'Prazo crítico'
    ELSE 'Prazo legal sugerido'
  END || ' — ' || COALESCE(jp.cnj_number, 'Intimação'),
  'Sugestão extraída da intimação. Confirmar a data e o lançamento na agenda antes de considerar o compromisso definitivo.',
  d.due_on,
  date(d.due_on, '+1 day'),
  'pending'
FROM publication_deadlines d
JOIN judicial_publications jp ON jp.id = d.publication_id
WHERE d.due_on IS NOT NULL;

UPDATE calendar_event_suggestions
SET status = 'confirmed',
    calendar_event_id = (
      SELECT pce.calendar_event_id
      FROM publication_calendar_events pce
      WHERE pce.publication_id = calendar_event_suggestions.publication_id
      LIMIT 1
    ),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE EXISTS (
  SELECT 1 FROM publication_calendar_events pce
  WHERE pce.publication_id = calendar_event_suggestions.publication_id
);
