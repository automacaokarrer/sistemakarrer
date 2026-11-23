ALTER TABLE users ADD COLUMN can_agenda INTEGER NOT NULL DEFAULT 0 CHECK (can_agenda IN (0, 1));
ALTER TABLE users ADD COLUMN can_tasks INTEGER NOT NULL DEFAULT 0 CHECK (can_tasks IN (0, 1));
ALTER TABLE users ADD COLUMN can_processes INTEGER NOT NULL DEFAULT 0 CHECK (can_processes IN (0, 1));
ALTER TABLE users ADD COLUMN can_legal INTEGER NOT NULL DEFAULT 0 CHECK (can_legal IN (0, 1));
ALTER TABLE users ADD COLUMN can_accessory INTEGER NOT NULL DEFAULT 0 CHECK (can_accessory IN (0, 1));
ALTER TABLE users ADD COLUMN can_drive INTEGER NOT NULL DEFAULT 0 CHECK (can_drive IN (0, 1));

-- Backfill: admin mestre recebe tudo
UPDATE users SET can_agenda = 1, can_tasks = 1, can_processes = 1, can_legal = 1, can_accessory = 1, can_drive = 1 WHERE role = 'admin';

-- Backfill derivado das permissões anteriores, preservando o que cada usuário já conseguia ver
UPDATE users SET can_agenda = 1 WHERE can_chat = 1 OR can_leads = 1;
UPDATE users SET can_tasks = 1 WHERE can_chat = 1 OR can_leads = 1;
UPDATE users SET can_processes = 1 WHERE can_clients = 1 OR can_leads = 1;
UPDATE users SET can_legal = 1 WHERE can_leads = 1 OR can_publications = 1;
UPDATE users SET can_accessory = 1 WHERE can_clients = 1 OR can_leads = 1;
UPDATE users SET can_drive = 1 WHERE can_clients = 1;
