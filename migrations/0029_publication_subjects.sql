-- Reclassifica publicações que ficaram genéricas e corrige o título das sugestões
-- sem alterar o teor original nem decisões manuais mais específicas.
UPDATE judicial_publications
SET classification = CASE
  WHEN lower(original_text) LIKE '%audi%' THEN 'Audiência'
  WHEN lower(original_text) LIKE '%contrarraz%' THEN 'Contrarrazões'
  WHEN lower(original_text) LIKE '%manifest%' THEN 'Manifestação'
  WHEN lower(original_text) LIKE '%pagamento%'
    OR lower(original_text) LIKE '%pagar%'
    OR lower(original_text) LIKE '%deposito%'
    OR lower(original_text) LIKE '%depósito%'
    OR lower(original_text) LIKE '%levantamento%' THEN 'Pagamento'
  WHEN lower(original_text) LIKE '%contest%' THEN 'Contestação'
  WHEN lower(original_text) LIKE '%embarg%' THEN 'Embargos'
  WHEN lower(original_text) LIKE '%recurso%'
    OR lower(original_text) LIKE '%apelação%'
    OR lower(original_text) LIKE '%apelacao%'
    OR lower(original_text) LIKE '%agravo%' THEN 'Recurso'
  WHEN lower(original_text) LIKE '%perícia%'
    OR lower(original_text) LIKE '%pericia%' THEN 'Perícia'
  WHEN lower(original_text) LIKE '%document%' THEN 'Documentos'
  WHEN lower(original_text) LIKE '%senten%'
    OR lower(original_text) LIKE '%julgo%'
    OR lower(original_text) LIKE '%dispositivo%' THEN 'Sentença / decisão'
  WHEN lower(original_text) LIKE '%acórd%'
    OR lower(original_text) LIKE '%acord%' THEN 'Acórdão'
  ELSE 'Intimação'
END,
updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE classification IS NULL OR classification = 'Outra publicação';

UPDATE calendar_event_suggestions
SET title = (
  SELECT CASE
    WHEN jp.classification LIKE '%audi%' THEN 'Audiência'
    WHEN jp.classification LIKE '%contrarraz%' THEN 'Contrarrazões'
    WHEN jp.classification LIKE '%manifest%' THEN 'Manifestação'
    WHEN jp.classification LIKE '%pagamento%' THEN 'Pagamento'
    WHEN jp.classification LIKE '%contest%' THEN 'Contestação'
    WHEN jp.classification LIKE '%embarg%' THEN 'Embargos'
    WHEN jp.classification LIKE '%recurso%' THEN 'Recurso'
    WHEN jp.classification LIKE '%perí%' OR jp.classification LIKE '%peri%' THEN 'Perícia'
    WHEN jp.classification LIKE '%document%' THEN 'Documentos'
    WHEN jp.classification LIKE '%senten%' OR jp.classification LIKE '%decis%' THEN 'Sentença / decisão'
    WHEN jp.classification LIKE '%acórd%' OR jp.classification LIKE '%acord%' THEN 'Acórdão'
    ELSE 'Intimação'
  END || ' — ' || COALESCE(jp.cnj_number, 'Intimação')
  FROM judicial_publications jp
  WHERE jp.id = calendar_event_suggestions.publication_id
),
updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'pending';
