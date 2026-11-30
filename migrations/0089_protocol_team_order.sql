-- Ordem do rodízio de ajuizamento (5 processos por pessoa, depois recomeça): Rodrigo, Andrezza, Cellyne.
UPDATE legal_protocol_team SET position = 1 WHERE user_id IN (SELECT id FROM users WHERE lower(email) = 'raacadv@gmail.com');
UPDATE legal_protocol_team SET position = 2 WHERE user_id IN (SELECT id FROM users WHERE lower(email) = 'adrielyandrezzaadv@gmail.com');
UPDATE legal_protocol_team SET position = 3 WHERE user_id IN (SELECT id FROM users WHERE lower(email) = 'cellynekarrer@hotmail.com');
