PRAGMA foreign_keys = ON;

CREATE TABLE monitored_lawyers (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  oab_number TEXT NOT NULL,
  oab_state TEXT NOT NULL,
  normalized_identifier TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (oab_number, oab_state)
);

CREATE INDEX idx_monitored_lawyers_user ON monitored_lawyers(user_id, active);
CREATE INDEX idx_monitored_lawyers_active ON monitored_lawyers(active, oab_state, oab_number);

CREATE TABLE legal_processes (
  id TEXT PRIMARY KEY,
  normalized_cnj TEXT NOT NULL UNIQUE,
  cnj_number TEXT NOT NULL,
  title TEXT,
  court TEXT,
  branch TEXT,
  parties_json TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_legal_processes_cnj ON legal_processes(cnj_number);

CREATE TABLE judicial_publications (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'djen',
  source_publication_id TEXT,
  content_hash TEXT NOT NULL,
  process_id TEXT REFERENCES legal_processes(id) ON DELETE SET NULL,
  cnj_number TEXT,
  tribunal TEXT,
  court_body TEXT,
  procedural_class TEXT,
  communication_type TEXT,
  document_type TEXT,
  available_on TEXT,
  published_on TEXT,
  official_url TEXT,
  certificate_url TEXT,
  parties_json TEXT,
  original_text TEXT NOT NULL,
  processing_status TEXT NOT NULL DEFAULT 'captured' CHECK (processing_status IN ('captured', 'classified', 'needs_review', 'failed', 'cancelled')),
  operational_status TEXT NOT NULL DEFAULT 'new' CHECK (operational_status IN ('new', 'in_analysis', 'action_started', 'awaiting_documents', 'awaiting_guidance', 'action_done', 'acknowledged_no_action', 'completed')),
  classification TEXT,
  classification_confidence REAL,
  classification_reason TEXT,
  summary_json TEXT,
  suggested_action TEXT,
  assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  last_consulted_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE UNIQUE INDEX idx_judicial_publications_source_id ON judicial_publications(source, source_publication_id)
  WHERE source_publication_id IS NOT NULL;
CREATE UNIQUE INDEX idx_judicial_publications_content_hash ON judicial_publications(content_hash);
CREATE INDEX idx_judicial_publications_status ON judicial_publications(operational_status, published_on DESC, updated_at DESC);
CREATE INDEX idx_judicial_publications_process ON judicial_publications(process_id, published_on DESC);
CREATE INDEX idx_judicial_publications_assignee ON judicial_publications(assigned_user_id, operational_status, published_on DESC);
CREATE INDEX idx_judicial_publications_search ON judicial_publications(cnj_number, tribunal, court_body);

CREATE TABLE publication_lawyers (
  publication_id TEXT NOT NULL REFERENCES judicial_publications(id) ON DELETE CASCADE,
  lawyer_id TEXT NOT NULL REFERENCES monitored_lawyers(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL DEFAULT 'mentioned' CHECK (relation_type IN ('recipient', 'mentioned')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (publication_id, lawyer_id)
);

CREATE INDEX idx_publication_lawyers_lawyer ON publication_lawyers(lawyer_id, publication_id);

CREATE TABLE publication_deadlines (
  id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL REFERENCES judicial_publications(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('availability', 'publication', 'start', 'ideal', 'critical', 'legal')),
  due_on TEXT,
  days_count INTEGER,
  counting_method TEXT CHECK (counting_method IN ('business', 'calendar')),
  rule_key TEXT,
  status TEXT NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'confirmed', 'invalidated', 'not_applicable')),
  source_text TEXT,
  notes TEXT,
  validated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  validated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (publication_id, kind)
);

CREATE INDEX idx_publication_deadlines_due ON publication_deadlines(status, due_on);
CREATE INDEX idx_publication_deadlines_publication ON publication_deadlines(publication_id, kind);

CREATE TABLE publication_actions (
  id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL REFERENCES judicial_publications(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('captured', 'classified', 'read', 'status', 'providence', 'completed', 'deadline_validated', 'assigned', 'process_linked', 'sync_error')),
  situation TEXT,
  observation TEXT,
  what_was_done TEXT,
  done_at TEXT,
  protocol_status TEXT CHECK (protocol_status IN ('yes', 'no', 'not_applicable')),
  protocol_number TEXT,
  protocol_date TEXT,
  proof_document_key TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_publication_actions_publication ON publication_actions(publication_id, created_at DESC);

CREATE TABLE publication_tasks (
  publication_id TEXT NOT NULL REFERENCES judicial_publications(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (publication_id, task_id)
);

CREATE TABLE publication_calendar_events (
  publication_id TEXT PRIMARY KEY REFERENCES judicial_publications(id) ON DELETE CASCADE,
  calendar_event_id TEXT NOT NULL UNIQUE REFERENCES calendar_events(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE publication_sync_logs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'partial', 'failed')),
  window_start TEXT,
  window_end TEXT,
  request_count INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX idx_publication_sync_logs_recent ON publication_sync_logs(source, started_at DESC);

CREATE TABLE publication_audit_logs (
  id TEXT PRIMARY KEY,
  publication_id TEXT REFERENCES judicial_publications(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  metadata_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_publication_audit_publication ON publication_audit_logs(publication_id, created_at DESC);

CREATE TABLE publication_settings (
  id TEXT PRIMARY KEY,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  lookback_days INTEGER NOT NULL DEFAULT 7,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO publication_settings (id) VALUES ('default');

INSERT OR IGNORE INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier)
VALUES
  ('lawyer-cellyne-karrer', 'Cellyne Karrer da Costa Monteiro', '20259', 'AM', 'AM20259'),
  ('lawyer-andrezza-andrade', 'Andrezza Adriely de Andrade Bezerra', '18377', 'AM', 'AM18377'),
  ('lawyer-kariny-rodrigues', 'Kariny Bianca Rodrigues da Silva', '3779', 'AM', 'AM3779'),
  ('lawyer-alyssonn-karrer', 'Alyssonn Antonio Karrer de Melo Monteiro', '6310', 'AM', 'AM6310');
