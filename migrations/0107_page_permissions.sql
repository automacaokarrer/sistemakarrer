-- Um interruptor por página do menu: Contratos, Controladoria e Agentes ganham permissão própria.
-- Backfill preserva o acesso de hoje (ninguém perde nada na publicação):
-- Contratos abria com Leads; Controladoria abria com Intimações; Agentes estava liberado para todos.
ALTER TABLE users ADD COLUMN can_contracts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN can_controladoria INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN can_agents INTEGER NOT NULL DEFAULT 0;
UPDATE users SET can_contracts = can_leads, can_controladoria = can_publications, can_agents = 1;
