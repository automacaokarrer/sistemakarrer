-- Histórico de tarefas excluídas: o processo continua mostrando a tarefa mesmo depois de ela sair da lista de Tarefas.
CREATE TABLE deleted_tasks (
  id TEXT PRIMARY KEY,
  process_id TEXT,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL,
  priority TEXT,
  due_at TEXT,
  assignee_name TEXT,
  created_by_name TEXT,
  created_at TEXT,
  completed_at TEXT,
  deleted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_by_name TEXT
);
CREATE INDEX idx_deleted_tasks_process ON deleted_tasks(process_id, deleted_at DESC);

-- Equipe que protocola: é marcada no chat interno quando um contrato é assinado e, na ausência da Dra. Kariny, recebe a tarefa
-- em rodízio (position define a ordem; blocos de 5 processos por pessoa).
CREATE TABLE legal_protocol_team (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT OR IGNORE INTO legal_protocol_team (user_id, position)
  SELECT id, CASE WHEN lower(name) LIKE 'andrezza%' THEN 1 WHEN lower(name) LIKE 'rodrigo alencar%' THEN 2 ELSE 3 END FROM users
  WHERE active = 1 AND (lower(name) LIKE 'andrezza%' OR lower(name) LIKE 'rodrigo alencar%' OR lower(name) LIKE 'cellyne%');

-- Cada tarefa de protocolo entregue pelo rodízio (para contar quantos processos cada um já recebeu no bloco).
CREATE TABLE legal_protocol_assignments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_legal_protocol_assignments_created ON legal_protocol_assignments(created_at);
