ALTER TABLE publication_tasks ADD COLUMN idempotency_key TEXT;

CREATE UNIQUE INDEX idx_publication_tasks_idempotency
  ON publication_tasks(publication_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
