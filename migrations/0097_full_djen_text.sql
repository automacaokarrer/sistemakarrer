-- Texto integral das comunicações do DJEN (a linha do tempo guardava só o começo) e o último registro do tribunal em cada caixa.
ALTER TABLE process_timeline ADD COLUMN full_text TEXT;
ALTER TABLE process_boxes ADD COLUMN last_event TEXT;
ALTER TABLE process_boxes ADD COLUMN last_event_on TEXT;
ALTER TABLE process_boxes ADD COLUMN last_event_source TEXT;
-- Quem só tem o começo do texto volta para a fila de conferência do DJEN.
UPDATE process_djen_check SET checked_at = '2000-01-01T00:00:00.000Z' WHERE process_id IN
  (SELECT DISTINCT process_id FROM process_timeline WHERE event_type = 'djen' AND length(description) >= 480);
