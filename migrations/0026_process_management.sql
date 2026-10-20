PRAGMA foreign_keys = OFF;

CREATE TABLE legal_processes_next (
  id TEXT PRIMARY KEY,
  internal_code TEXT NOT NULL UNIQUE,
  normalized_cnj TEXT UNIQUE,
  cnj_number TEXT,
  protocol_number TEXT,
  title TEXT NOT NULL DEFAULT 'Processo sem título',
  nature TEXT NOT NULL DEFAULT 'judicial' CHECK (nature IN ('judicial', 'administrative')),
  legal_area TEXT,
  action_group TEXT,
  action_type TEXT,
  subject TEXT,
  secondary_subjects_json TEXT,
  phase TEXT,
  stage TEXT,
  situation TEXT,
  court TEXT,
  branch TEXT,
  comarca TEXT,
  court_division TEXT,
  court_body TEXT,
  instance TEXT,
  distribution_date TEXT,
  filing_date TEXT,
  request_date TEXT,
  origin_process_id TEXT REFERENCES legal_processes_next(id) ON DELETE SET NULL,
  notes TEXT,
  internal_notes TEXT,
  tags_json TEXT,
  financial_json TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'closed')),
  parties_json TEXT,
  responsible_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO legal_processes_next (
  id, internal_code, normalized_cnj, cnj_number, title, court, branch, parties_json,
  created_by, created_at, updated_at
)
SELECT
  id,
  'KRR-LEGACY-' || substr(id, 1, 12),
  normalized_cnj,
  cnj_number,
  COALESCE(NULLIF(title, ''), 'Processo sem título'),
  court,
  branch,
  parties_json,
  created_by,
  created_at,
  updated_at
FROM legal_processes;

DROP TABLE legal_processes;
ALTER TABLE legal_processes_next RENAME TO legal_processes;

CREATE UNIQUE INDEX idx_legal_processes_cnj ON legal_processes(normalized_cnj) WHERE normalized_cnj IS NOT NULL;
CREATE INDEX idx_legal_processes_number ON legal_processes(cnj_number);
CREATE INDEX idx_legal_processes_status ON legal_processes(status, updated_at DESC);
CREATE INDEX idx_legal_processes_search ON legal_processes(title, court, comarca, legal_area);

ALTER TABLE tasks ADD COLUMN process_id TEXT REFERENCES legal_processes(id) ON DELETE SET NULL;
ALTER TABLE calendar_events ADD COLUMN process_id TEXT REFERENCES legal_processes(id) ON DELETE SET NULL;
CREATE INDEX idx_tasks_process ON tasks(process_id, status, due_at);
CREATE INDEX idx_calendar_events_process ON calendar_events(process_id, starts_at);

CREATE TABLE process_parties (
  id TEXT PRIMARY KEY,
  process_id TEXT NOT NULL REFERENCES legal_processes(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('client', 'active', 'passive', 'third_party', 'representative', 'other')),
  document TEXT,
  email TEXT,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_process_parties_process ON process_parties(process_id, role, name COLLATE NOCASE);
CREATE INDEX idx_process_parties_contact ON process_parties(contact_id, process_id);

CREATE TABLE process_lawyers (
  process_id TEXT NOT NULL REFERENCES legal_processes(id) ON DELETE CASCADE,
  lawyer_id TEXT NOT NULL REFERENCES monitored_lawyers(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL DEFAULT 'participant' CHECK (relation_type IN ('primary', 'participant')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (process_id, lawyer_id)
);

CREATE INDEX idx_process_lawyers_lawyer ON process_lawyers(lawyer_id, process_id);

CREATE TABLE process_timeline (
  id TEXT PRIMARY KEY,
  process_id TEXT NOT NULL REFERENCES legal_processes(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL DEFAULT 'note',
  title TEXT NOT NULL,
  description TEXT,
  source TEXT NOT NULL DEFAULT 'internal' CHECK (source IN ('internal', 'judicial', 'system')),
  happened_at TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_process_timeline_process ON process_timeline(process_id, happened_at DESC);

CREATE TABLE process_audit_logs (
  id TEXT PRIMARY KEY,
  process_id TEXT NOT NULL REFERENCES legal_processes(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  metadata_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_process_audit_process ON process_audit_logs(process_id, created_at DESC);

PRAGMA foreign_keys = ON;
