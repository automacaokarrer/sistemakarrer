CREATE TABLE accessory_companies (
  id TEXT PRIMARY KEY,
  legal_name TEXT NOT NULL,
  trade_name TEXT,
  cnpj TEXT NOT NULL UNIQUE,
  phone TEXT,
  email TEXT,
  responsible_name TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_accessory_companies_active_name
  ON accessory_companies(active, legal_name COLLATE NOCASE, trade_name COLLATE NOCASE);

PRAGMA foreign_keys = OFF;

CREATE TABLE accessory_client_links_next (
  id TEXT PRIMARY KEY,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES accessory_companies(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((contact_id IS NOT NULL AND company_id IS NULL) OR (contact_id IS NULL AND company_id IS NOT NULL))
);

INSERT INTO accessory_client_links_next (
  id, contact_id, company_id, token_hash, status, expires_at, last_used_at,
  created_by, created_at, updated_at
)
SELECT id, contact_id, NULL, token_hash, status, expires_at, last_used_at,
  created_by, created_at, updated_at
FROM accessory_client_links;

DROP TABLE accessory_client_links;
ALTER TABLE accessory_client_links_next RENAME TO accessory_client_links;

CREATE INDEX idx_accessory_client_links_contact_status
  ON accessory_client_links(contact_id, status, expires_at);
CREATE INDEX idx_accessory_client_links_company_status
  ON accessory_client_links(company_id, status, expires_at);

CREATE TABLE accessory_submissions_next (
  id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL REFERENCES accessory_client_links(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES accessory_companies(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN (
    'received', 'importing', 'processing', 'pending_review',
    'ready_to_register', 'registration_started', 'registered_and_moved', 'import_error'
  )),
  idempotency_key TEXT NOT NULL,
  client_message TEXT,
  error_message TEXT,
  imported_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(link_id, idempotency_key),
  CHECK ((contact_id IS NOT NULL AND company_id IS NULL) OR (contact_id IS NULL AND company_id IS NOT NULL))
);

INSERT INTO accessory_submissions_next (
  id, link_id, contact_id, company_id, status, idempotency_key, client_message,
  error_message, imported_at, created_at, updated_at
)
SELECT id, link_id, contact_id, NULL, status, idempotency_key, client_message,
  error_message, imported_at, created_at, updated_at
FROM accessory_submissions;

DROP TABLE accessory_submissions;
ALTER TABLE accessory_submissions_next RENAME TO accessory_submissions;

CREATE INDEX idx_accessory_submissions_status_updated
  ON accessory_submissions(status, updated_at DESC);
CREATE INDEX idx_accessory_submissions_contact_created
  ON accessory_submissions(contact_id, created_at DESC);
CREATE INDEX idx_accessory_submissions_company_created
  ON accessory_submissions(company_id, created_at DESC);

CREATE TABLE accessory_process_cards_next (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES accessory_submissions(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  company_id TEXT REFERENCES accessory_companies(id) ON DELETE CASCADE,
  process_id TEXT REFERENCES legal_processes(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN (
    'received', 'importing', 'processing', 'pending_review',
    'ready_to_register', 'registration_started', 'registered_and_moved', 'import_error'
  )),
  title TEXT,
  normalized_cnj TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((contact_id IS NOT NULL AND company_id IS NULL) OR (contact_id IS NULL AND company_id IS NOT NULL))
);

INSERT INTO accessory_process_cards_next (
  id, submission_id, contact_id, company_id, process_id, status, title,
  normalized_cnj, error_message, created_at, updated_at
)
SELECT id, submission_id, contact_id, NULL, process_id, status, title,
  normalized_cnj, error_message, created_at, updated_at
FROM accessory_process_cards;

DROP TABLE accessory_process_cards;
ALTER TABLE accessory_process_cards_next RENAME TO accessory_process_cards;

CREATE INDEX idx_accessory_process_cards_status_updated
  ON accessory_process_cards(status, updated_at DESC);
CREATE INDEX idx_accessory_process_cards_submission
  ON accessory_process_cards(submission_id);
CREATE INDEX idx_accessory_process_cards_contact
  ON accessory_process_cards(contact_id, updated_at DESC);
CREATE INDEX idx_accessory_process_cards_company
  ON accessory_process_cards(company_id, updated_at DESC);
CREATE INDEX idx_accessory_process_cards_cnj
  ON accessory_process_cards(normalized_cnj);

PRAGMA foreign_keys = ON;
