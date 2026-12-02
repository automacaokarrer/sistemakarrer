-- Protocolo: número do processo e aviso automático ao cliente pelo WhatsApp.
ALTER TABLE legal_referrals ADD COLUMN process_number TEXT;
ALTER TABLE legal_referrals ADD COLUMN client_notice_status TEXT;
ALTER TABLE legal_referrals ADD COLUMN client_notice_at TEXT;
ALTER TABLE legal_referrals ADD COLUMN client_notice_number TEXT;
ALTER TABLE legal_referrals ADD COLUMN client_notice_error TEXT;
