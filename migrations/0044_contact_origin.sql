ALTER TABLE contacts ADD COLUMN origin TEXT CHECK (origin IN ('instagram', 'traffic', 'referral'));
ALTER TABLE contacts ADD COLUMN referrer_name TEXT;
