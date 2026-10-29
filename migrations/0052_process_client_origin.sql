ALTER TABLE legal_processes ADD COLUMN client_origin TEXT CHECK (client_origin IN ('instagram', 'facebook', 'person_referral'));
ALTER TABLE legal_processes ADD COLUMN client_referrer_name TEXT;
