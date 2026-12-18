-- 1) O agente precisa reconhecer documento de processo que JÁ EXISTE, vindo num envio novo.
-- Card já cadastrado como processo sai da lista; se chegar documento novo nele, ele tem de voltar a aparecer,
-- senão uma intimação nova de um processo antigo fica invisível — risco de prazo perdido.
ALTER TABLE accessory_process_cards ADD COLUMN needs_attention INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_accessory_cards_cnj ON accessory_process_cards(normalized_cnj);
