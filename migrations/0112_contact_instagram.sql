-- Instagram do cliente na ficha (pedido do responsável em 14/12/2026).
-- Sem índice único, ao contrário do Instagram do usuário do sistema: ali o perfil identifica a pessoa
-- que entra no sistema; aqui é só um contato a mais do cliente, e dois cadastros podem apontar para
-- o mesmo perfil (empresa familiar, perfil do responsável pelo caso).
ALTER TABLE contacts ADD COLUMN instagram TEXT;
