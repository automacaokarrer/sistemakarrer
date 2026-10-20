ALTER TABLE contact_documents ADD COLUMN file_size INTEGER;
ALTER TABLE contact_documents ADD COLUMN drive_web_url TEXT;
ALTER TABLE contact_documents ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'synced'
  CHECK (sync_status IN ('pending', 'synced', 'failed', 'local_only'));
ALTER TABLE contact_documents ADD COLUMN sync_last_error TEXT;
ALTER TABLE contact_documents ADD COLUMN sync_last_attempt_at TEXT;
ALTER TABLE contact_documents ADD COLUMN updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE UNIQUE INDEX idx_contact_documents_drive_file ON contact_documents(drive_file_id);
CREATE INDEX idx_contact_documents_sync_status ON contact_documents(sync_status, updated_at DESC);
