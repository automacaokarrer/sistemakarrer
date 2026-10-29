-- A chave origin_process_id já existe desde 0026_process_management.sql.
-- Este índice apenas torna a consulta de recursos vinculados eficiente.
CREATE INDEX IF NOT EXISTS idx_legal_processes_origin_process
  ON legal_processes(origin_process_id, updated_at DESC);
