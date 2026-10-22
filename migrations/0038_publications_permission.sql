ALTER TABLE users ADD COLUMN can_publications INTEGER NOT NULL DEFAULT 0 CHECK (can_publications IN (0, 1));

UPDATE users SET can_publications = 1 WHERE can_leads = 1 OR can_settings = 1;
