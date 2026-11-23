-- Tipo de cadastro do cliente: 'new' = cliente novo (fechando, veio do tráfego/lead) e
-- 'existing' = cliente antigo da Karrer. NULL = contato que nasceu de uma conversa (lead comum).
-- Clientes 'existing' ficam fora das métricas do funil de leads.
ALTER TABLE contacts ADD COLUMN client_type TEXT CHECK (client_type IS NULL OR client_type IN ('new', 'existing'));
CREATE INDEX IF NOT EXISTS idx_contacts_client_type ON contacts(client_type) WHERE client_type IS NOT NULL;
