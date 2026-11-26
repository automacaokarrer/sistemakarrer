-- Pasta do Google Drive onde o arquivo da Assessoria foi guardado (para a equipe abrir a pasta do cliente e para mover o arquivo
-- quando o nome do cliente for confirmado). Coluna aditiva e opcional.
ALTER TABLE accessory_submission_files ADD COLUMN drive_folder_id TEXT;
