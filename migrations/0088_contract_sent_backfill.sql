-- Na prática da equipe, "Aguardando contrato" = contrato enviado, aguardando assinatura. Os clientes que estão hoje nessa etapa entram como
-- "enviado" (1 contrato cada; a quantidade se corrige na página Contratos), na data da última marcação da etapa.
INSERT OR IGNORE INTO contract_events (id, kind, quantity, channel_id, conversation_id, contact_id, instance_ref, created_by, created_at, occurred_on, source)
SELECT lower(hex(randomblob(16))), 'sent', 1, ch.id, ch.conversation_id, ch.contact_id, ch.instance_ref, NULL, COALESCE(m.last_at, ch.updated_at), date(COALESCE(m.last_at, ch.updated_at), '-4 hours'), 'backfill'
FROM conversation_channels ch
LEFT JOIN (
  SELECT entity_id, MAX(created_at) AS last_at FROM audit_logs
  WHERE entity_type = 'conversation' AND action IN ('conversation.flow.update', 'lead.stage.update') AND json_extract(metadata_json, '$.stage') = 'awaiting_contract'
  GROUP BY entity_id
) m ON m.entity_id = ch.id
WHERE ch.stage = 'awaiting_contract' AND ch.lost_at IS NULL;
