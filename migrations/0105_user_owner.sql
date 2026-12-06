-- Administrador principal ("mestre master"): único com acesso a Configurações, Atividade da equipe e ao API Hub completo.
-- Nasce marcado no primeiro administrador criado (quem instalou o sistema).
ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0, 1));
UPDATE users SET is_owner = 1 WHERE id = (SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1);
