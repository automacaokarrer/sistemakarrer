-- Consolida o cadastro duplicado confirmado pela identidade nacional do telefone.
-- O contato mais antigo preserva o ID, a conversa principal, a foto e o historico.

UPDATE contacts
SET bank = COALESCE((SELECT bank FROM contacts WHERE id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452'), bank),
    service_area = COALESCE((SELECT service_area FROM contacts WHERE id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452'), service_area),
    service_area_details_json = COALESCE((SELECT service_area_details_json FROM contacts WHERE id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452'), service_area_details_json),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = '4e3209c4-84d9-4f84-b564-551eb31d3c86'
  AND EXISTS (SELECT 1 FROM contacts WHERE id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452');

UPDATE conversations
SET assignee_id = COALESCE(assignee_id, (SELECT assignee_id FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241')),
    score = MAX(score, (SELECT score FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241')),
    last_message_at = CASE WHEN last_message_at IS NULL OR (SELECT last_message_at FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241') > last_message_at THEN (SELECT last_message_at FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241') ELSE last_message_at END,
    unread_count = unread_count + (SELECT unread_count FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241'),
    online = MAX(online, (SELECT online FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241')),
    last_seen_at = CASE WHEN last_seen_at IS NULL OR (SELECT last_seen_at FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241') > last_seen_at THEN (SELECT last_seen_at FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241') ELSE last_seen_at END,
    service_status = CASE WHEN service_status = 'resolved' AND (SELECT service_status FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241') <> 'resolved' THEN (SELECT service_status FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241') ELSE service_status END,
    luna_autonomous_enabled = MAX(luna_autonomous_enabled, (SELECT luna_autonomous_enabled FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241')),
    luna_enabled_by = COALESCE(luna_enabled_by, (SELECT luna_enabled_by FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241')),
    luna_enabled_at = COALESCE(luna_enabled_at, (SELECT luna_enabled_at FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241')),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'e8f42895-8367-4047-9e4f-e376741821d9'
  AND EXISTS (SELECT 1 FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241');

UPDATE messages SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE notes SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE conversation_assignment_events SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE conversation_entry_events SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE conversation_tag_history SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE luna_autonomous_replies SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE luna_document_analyses SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9', contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241' OR contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
UPDATE luna_pending_items SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9', contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241' OR contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
UPDATE luna_memories SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9', contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241' OR contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
UPDATE luna_runs SET conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9', contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86' WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241' OR contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
UPDATE tasks SET contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86', conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452' OR conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE calendar_events SET contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86', conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452' OR conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE process_parties SET contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86' WHERE contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
UPDATE client_documents SET contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86' WHERE contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
UPDATE contact_documents SET contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86' WHERE contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
UPDATE legal_referrals SET contact_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86', conversation_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE contact_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452' OR conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
UPDATE audit_logs SET entity_id = '4e3209c4-84d9-4f84-b564-551eb31d3c86' WHERE entity_type = 'contact' AND entity_id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
UPDATE audit_logs SET entity_id = 'e8f42895-8367-4047-9e4f-e376741821d9' WHERE entity_type = 'conversation' AND entity_id = '51d26378-4512-43f4-925e-fdc0e1e25241';

INSERT OR IGNORE INTO conversation_tags (conversation_id, tag_id, assigned_by, assigned_at)
  SELECT 'e8f42895-8367-4047-9e4f-e376741821d9', tag_id, assigned_by, assigned_at FROM conversation_tags WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
DELETE FROM conversation_tags WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
INSERT OR IGNORE INTO conversation_archives (conversation_id, user_id, archived_at)
  SELECT 'e8f42895-8367-4047-9e4f-e376741821d9', user_id, archived_at FROM conversation_archives WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
DELETE FROM conversation_archives WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
INSERT OR IGNORE INTO weekend_auto_replies (id, conversation_id, weekend_key, inbound_message_id, outbound_message_id, status, error_code, created_at, updated_at)
  SELECT id, 'e8f42895-8367-4047-9e4f-e376741821d9', weekend_key, inbound_message_id, outbound_message_id, status, error_code, created_at, updated_at FROM weekend_auto_replies WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
DELETE FROM weekend_auto_replies WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';
DELETE FROM luna_conversation_summaries WHERE conversation_id = '51d26378-4512-43f4-925e-fdc0e1e25241';

INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, metadata_json)
SELECT 'merge-francisca-20261030', NULL, 'contact.merge', 'contact', '4e3209c4-84d9-4f84-b564-551eb31d3c86',
  '{"sourceContactId":"1b7d3208-ec50-4bd8-8f31-8567c8b83452","sourceConversationId":"51d26378-4512-43f4-925e-fdc0e1e25241","messagesMerged":4}'
WHERE EXISTS (SELECT 1 FROM contacts WHERE id = '4e3209c4-84d9-4f84-b564-551eb31d3c86')
  AND EXISTS (SELECT 1 FROM contacts WHERE id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452');

DELETE FROM conversations WHERE id = '51d26378-4512-43f4-925e-fdc0e1e25241';
DELETE FROM contacts WHERE id = '1b7d3208-ec50-4bd8-8f31-8567c8b83452';
