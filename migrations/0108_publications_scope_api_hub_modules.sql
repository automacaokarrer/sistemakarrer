-- "Ver todas as intimações" por usuário: desligado = só as intimações com tarefa para a pessoa (ou em que ela é a responsável).
-- Nasce desligado para todos; o administrador principal liga na central (ex.: cobertura durante viagem).
ALTER TABLE users ADD COLUMN can_publications_all INTEGER NOT NULL DEFAULT 0;

-- API Hub por módulo (lista JSON). Preserva o acesso de hoje: quem já via o cartão de reconectar números
-- (administrador, subadministrador, chat ou leads) começa com o módulo "conexoes".
ALTER TABLE users ADD COLUMN api_hub_modules TEXT NOT NULL DEFAULT '[]';
UPDATE users SET api_hub_modules = '["conexoes"]' WHERE role IN ('admin', 'manager') OR can_chat = 1 OR can_leads = 1;
