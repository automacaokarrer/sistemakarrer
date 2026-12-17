-- De onde veio a intimação: NULL = busca por OAB dos advogados monitorados (sincronização diária);
-- 'varredura' = varredura por número de processo (DJEN consultado processo a processo).
-- Aditiva: nenhuma consulta existente muda, e a coluna nasce nula em tudo que já está gravado.
ALTER TABLE judicial_publications ADD COLUMN found_by TEXT;

CREATE INDEX IF NOT EXISTS idx_judicial_publications_found_by
  ON judicial_publications(found_by, available_on DESC)
  WHERE found_by IS NOT NULL;
