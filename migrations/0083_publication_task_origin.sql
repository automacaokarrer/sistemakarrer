-- Origem da tarefa ligada a uma intimação: 'controladoria' quando foi criada pela página da Controladoria (cor própria no
-- quadro de tarefas e na aba de tarefas do processo). NULL = criada manualmente, como sempre foi.
ALTER TABLE publication_tasks ADD COLUMN origin TEXT;
