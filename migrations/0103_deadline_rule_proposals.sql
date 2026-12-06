-- Propostas de regras de prazo por tipo de ato, para a advogada responsável revisar. TODAS nascem INATIVAS e NÃO validadas:
-- nenhum prazo é sugerido até que alguém ative a regra na tela (Central de Intimações > Regras de prazo).
INSERT OR IGNORE INTO publication_deadline_rules (id, act_type, class_like, court_like, days, method, active, validated, notes) VALUES
  ('prop-sentenca-juizado', 'sentenca', NULL, '%juizado%', 10, 'business', 0, 0, 'PROPOSTA: recurso inominado (Lei 9.099/95, arts. 42 e 12-A); embargos de declaração 5 dias úteis (art. 49)'),
  ('prop-sentenca-civel', 'sentenca', NULL, '%cível%', 15, 'business', 0, 0, 'PROPOSTA: apelação (CPC, arts. 1.003, §5º e 1.009); embargos de declaração 5 dias úteis (art. 1.023)'),
  ('prop-sentenca-familia', 'sentenca', NULL, '%família%', 15, 'business', 0, 0, 'PROPOSTA: apelação (CPC, arts. 1.003, §5º e 1.009); embargos de declaração 5 dias úteis (art. 1.023)'),
  ('prop-sentenca-fazenda', 'sentenca', NULL, '%fazenda%', 15, 'business', 0, 0, 'PROPOSTA: apelação (CPC, arts. 1.003, §5º e 1.009); embargos de declaração 5 dias úteis (art. 1.023); prazo em dobro da Fazenda se for parte'),
  ('prop-sentenca-trabalho', 'sentenca', NULL, '%trabalho%', 8, 'business', 0, 0, 'PROPOSTA: recurso ordinário (CLT, art. 895); embargos de declaração 5 dias úteis (art. 897-A)'),
  ('prop-acordao-turma', 'acordao', NULL, '%turma recursal%', 15, 'business', 0, 0, 'PROPOSTA: recurso extraordinário (CPC, art. 1.003, §5º); embargos de declaração 5 dias úteis (Lei 9.099/95, art. 49)'),
  ('prop-acordao-civel', 'acordao', NULL, '%cível%', 15, 'business', 0, 0, 'PROPOSTA: recurso especial/extraordinário (CPC, arts. 1.003, §5º e 1.029); embargos de declaração 5 dias úteis (art. 1.023)'),
  ('prop-decisao-camara', 'decisao_monocratica', NULL, '%câmara%', 15, 'business', 0, 0, 'PROPOSTA: agravo interno (CPC, art. 1.021)'),
  ('prop-decisao-civel', 'decisao_monocratica', NULL, '%cível%', 15, 'business', 0, 0, 'PROPOSTA: agravo de instrumento, se a decisão for agravável (CPC, arts. 1.015 e 1.003, §5º), ou agravo interno em decisão de relator');
