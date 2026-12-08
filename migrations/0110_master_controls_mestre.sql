-- Master (is_owner = 1) tem acesso total; o Mestre (role admin sem is_owner) passa a obedecer aos interruptores que o Master liberar.
-- Preserva o que o Mestre via até hoje: todas as páginas e todas as intimações ligadas (o API Hub continua por módulo).
UPDATE users SET can_chat = 1, can_leads = 1, can_clients = 1, can_publications = 1, can_agenda = 1, can_tasks = 1, can_processes = 1,
  can_legal = 1, can_accessory = 1, can_drive = 1, can_contracts = 1, can_controladoria = 1, can_agents = 1, can_publications_all = 1
WHERE role = 'admin' AND is_owner = 0;
