UPDATE tasks SET process_id = (
  SELECT jp.process_id FROM publication_tasks pt JOIN judicial_publications jp ON jp.id = pt.publication_id
  WHERE pt.task_id = tasks.id AND jp.process_id IS NOT NULL LIMIT 1
)
WHERE process_id IS NULL AND id IN (
  SELECT pt.task_id FROM publication_tasks pt JOIN judicial_publications jp ON jp.id = pt.publication_id WHERE jp.process_id IS NOT NULL
);
