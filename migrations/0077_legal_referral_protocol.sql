-- Dados do protocolo informados no Jurídico: quem protocolou e em que dia.
ALTER TABLE legal_referrals ADD COLUMN filed_on TEXT;
ALTER TABLE legal_referrals ADD COLUMN filed_by_user_id TEXT;
