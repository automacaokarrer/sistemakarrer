-- Mensagem de grupo marcada como "tarefa concluída" no CRM (ficha verde): quando e por quem.
ALTER TABLE messages ADD COLUMN task_done_at TEXT;
ALTER TABLE messages ADD COLUMN task_done_by TEXT REFERENCES users(id) ON DELETE SET NULL;
