INSERT INTO legal_referrals (id, conversation_id, contact_id, status, created_by, created_at, updated_at)
SELECT lower(hex(randomblob(16))), c.id, c.contact_id, 'pending', NULL, c.updated_at, c.updated_at
FROM conversations c
WHERE c.stage = 'contract_signed'
  AND NOT EXISTS (SELECT 1 FROM legal_referrals lr WHERE lr.conversation_id = c.id);
