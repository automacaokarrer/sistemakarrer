-- Quem manda no nome do cliente (decisão do responsável em 14/12/2026).
-- Regra: nome salvo pela EQUIPE vale para tudo (ficha e chat) e nenhuma rota da Z-API pode sobrescrever.
-- 'whatsapp' = nome que veio do aplicativo (pode ser atualizado automaticamente).
-- 'team'     = nome conferido por uma pessoa do escritório (intocável para a automação).
ALTER TABLE contacts ADD COLUMN name_source TEXT NOT NULL DEFAULT 'whatsapp';

-- Correção retroativa: quem já tem ficha preenchida teve o nome conferido por alguém da equipe.
-- Sem isto, a proteção só valeria para cadastros futuros e as fichas já corrigidas continuariam
-- expostas à próxima importação de conversas do API Hub.
UPDATE contacts
   SET name_source = 'team'
 WHERE profile_complete = 1
   AND name IS NOT NULL
   AND TRIM(name) <> ''
   AND name <> phone;

CREATE INDEX idx_contacts_name_source ON contacts(name_source);
