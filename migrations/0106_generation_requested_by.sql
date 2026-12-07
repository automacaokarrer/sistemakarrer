-- Quem clicou em Gerar (a tarefa do Claude é a conta compartilhada do escritório, então quem grava pelo conector é sempre o mesmo usuário).
ALTER TABLE initial_cases ADD COLUMN generation_requested_by TEXT;
ALTER TABLE contest_cases ADD COLUMN generation_requested_by TEXT;
