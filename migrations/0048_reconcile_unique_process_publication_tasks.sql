-- Reconcilia somente tarefas de agenda cujo processo possui uma única publicação.
-- Não altera nem remove tarefas, publicações, prazos ou eventos existentes.
INSERT OR IGNORE INTO publication_tasks (publication_id, task_id)
SELECT p.id, t.id
FROM tasks t
JOIN judicial_publications p ON p.process_id = t.process_id
WHERE t.process_id IS NOT NULL
  AND t.due_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM publication_tasks pt
    WHERE pt.task_id = t.id
  )
  AND (
    SELECT COUNT(*)
    FROM judicial_publications p2
    WHERE p2.process_id = t.process_id
  ) = 1;
