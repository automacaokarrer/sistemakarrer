ALTER TABLE tasks ADD COLUMN idempotency_key TEXT;

CREATE UNIQUE INDEX idx_tasks_idempotency
  ON tasks(idempotency_key)
  WHERE idempotency_key IS NOT NULL;
