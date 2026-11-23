-- Suporte a grupos WhatsApp recebidos por instâncias gerenciadas (Karrer e futuras).
-- Instância legada (Tráfego) continua sem receber grupos — o filtro vive no código.

ALTER TABLE contacts ADD COLUMN is_group INTEGER NOT NULL DEFAULT 0 CHECK (is_group IN (0, 1));

-- Participante que enviou a mensagem dentro de um grupo (telefone ou nome).
-- Vazio para mensagens de conversas 1:1 e para mensagens outbound.
ALTER TABLE messages ADD COLUMN sender_participant TEXT;

CREATE INDEX IF NOT EXISTS idx_contacts_group ON contacts(is_group) WHERE is_group = 1;
