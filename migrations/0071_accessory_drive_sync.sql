-- Arquivamento automático dos documentos da Assessoria no Google Drive.
ALTER TABLE accessory_submission_files ADD COLUMN drive_file_id TEXT;
ALTER TABLE accessory_submission_files ADD COLUMN drive_web_url TEXT;
ALTER TABLE accessory_submission_files ADD COLUMN drive_sync_status TEXT CHECK (drive_sync_status IS NULL OR drive_sync_status IN ('syncing', 'synced', 'failed'));
ALTER TABLE accessory_submission_files ADD COLUMN drive_sync_error TEXT;
ALTER TABLE accessory_submission_files ADD COLUMN drive_synced_at TEXT;

-- Cache de pastas já criadas (caminho lógico -> id da pasta no Drive) para não duplicar pastas.
CREATE TABLE accessory_drive_folders (
  path_key TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
