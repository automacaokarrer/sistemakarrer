CREATE TABLE accessory_client_links (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_accessory_client_links_contact_status
  ON accessory_client_links(contact_id, status, expires_at);

CREATE TABLE accessory_submissions (
  id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL REFERENCES accessory_client_links(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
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
  UNIQUE(link_id, idempotency_key)
);

CREATE INDEX idx_accessory_submissions_status_updated
  ON accessory_submissions(status, updated_at DESC);
CREATE INDEX idx_accessory_submissions_contact_created
  ON accessory_submissions(contact_id, created_at DESC);

CREATE TABLE accessory_submission_files (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES accessory_submissions(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK (file_size >= 0),
  sha256 TEXT,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'stored', 'failed')),
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_accessory_submission_files_submission
  ON accessory_submission_files(submission_id, created_at);

CREATE TABLE accessory_process_cards (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES accessory_submissions(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  process_id TEXT REFERENCES legal_processes(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN (
    'received', 'importing', 'processing', 'pending_review',
    'ready_to_register', 'registration_started', 'registered_and_moved', 'import_error'
  )),
  title TEXT,
  normalized_cnj TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_accessory_process_cards_status_updated
  ON accessory_process_cards(status, updated_at DESC);
CREATE INDEX idx_accessory_process_cards_submission
  ON accessory_process_cards(submission_id);
CREATE INDEX idx_accessory_process_cards_contact
  ON accessory_process_cards(contact_id, updated_at DESC);
CREATE INDEX idx_accessory_process_cards_cnj
  ON accessory_process_cards(normalized_cnj);

CREATE TABLE accessory_card_files (
  card_id TEXT NOT NULL REFERENCES accessory_process_cards(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL REFERENCES accessory_submission_files(id) ON DELETE CASCADE,
  PRIMARY KEY (card_id, file_id)
);

CREATE TABLE accessory_extracted_fields (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES accessory_process_cards(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL,
  raw_value TEXT,
  normalized_value TEXT,
  confidence TEXT NOT NULL DEFAULT 'unknown' CHECK (confidence IN ('high', 'medium', 'low', 'unknown')),
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'confirmed', 'corrected', 'rejected')),
  source_file_id TEXT REFERENCES accessory_submission_files(id) ON DELETE SET NULL,
  source_page INTEGER,
  source_snippet TEXT,
  parser_version TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(card_id, field_key)
);

CREATE INDEX idx_accessory_extracted_fields_review
  ON accessory_extracted_fields(card_id, review_status);

CREATE TABLE accessory_process_drafts (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES accessory_process_cards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(card_id, user_id)
);

CREATE INDEX idx_accessory_process_drafts_updated
  ON accessory_process_drafts(updated_at DESC);
