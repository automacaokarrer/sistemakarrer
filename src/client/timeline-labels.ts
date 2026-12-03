/** Nomes em português claro para tudo que aparece no histórico. Nunca mostrar o código interno do evento. */
const ACTION_LABEL: Record<string, string> = {
  "conversation.assign": "Atendimento atribuído",
  "conversation.status.update": "Situação do atendimento atualizada",
  "conversation.flow.update": "Fase do cliente atualizada",
  "conversation.instance.transfer": "Conversa transferida para outro número",
  "conversation.archive": "Conversa arquivada",
  "conversation.unarchive": "Conversa reaberta",
  "conversation.luna.enable": "Atendimento automático (Luna) ligado",
  "conversation.luna.disable": "Atendimento automático (Luna) desligado",
  "conversation.tag.add": "Etiqueta adicionada",
  "conversation.tag.remove": "Etiqueta removida",
  "lead.stage.update": "Fase do cliente atualizada",
  "lead.classification.update": "Interesse do cliente reclassificado",
  "lead.lost": "Cliente marcado como perdido",
  "lead.reopened": "Cliente voltou ao funil",
  "luna.weekend_auto_reply": "Resposta automática de fim de semana enviada",
  "note.create": "Nota interna adicionada",
  "message.send": "Mensagem enviada",
  "message.edit": "Mensagem editada",
  "message.delete_for_everyone": "Mensagem apagada",
  "task.create": "Tarefa criada",
  "contract.recorded": "Contrato registrado",
  "contract.quantity.update": "Quantidade de contratos corrigida",
  "legal.contract.forward.message": "Enviado ao Jurídico: Dra. Kariny avisada",
  "legal.contract.alysson.message": "Dr. Alysson avisado do contrato assinado",
  "legal.contract.team_notice": "Equipe avisada no chat interno",
  "legal.referral.status.update": "Situação no Jurídico atualizada",
  "legal.referral.client_notice": "Mensagem de protocolo ao cliente",
  "legal.referral.process_registered": "Processo cadastrado no sistema",
};

function metadata(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value = JSON.parse(json) as unknown;
    return value && typeof value === "object" ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

export function timelineTitle(action: string, metadataJson: string | null, stageLabel: string | null): string {
  const data = metadata(metadataJson);
  if (stageLabel === "Contrato assinado") return "Contrato assinado";
  if ((action === "conversation.flow.update" || action === "lead.stage.update") && stageLabel) return `Cliente passou para: ${stageLabel}`;
  if (action === "legal.referral.status.update") return data.status === "filed" ? "Processo protocolado" : "Voltou a aguardar protocolo";
  if (action === "legal.referral.client_notice") return data.status === "failed" ? "Mensagem de protocolo NÃO chegou a ser enviada" : "Cliente avisado do protocolo";
  if (action === "contract.recorded" && typeof data.quantity === "number") {
    const plural = data.quantity === 1 ? "" : "s";
    return `${data.quantity} contrato${plural} ${data.kind === "sent" ? "enviado" : "assinado"}${plural}`;
  }
  if (action === "contract.quantity.update" && typeof data.from === "number" && typeof data.to === "number") return `Quantidade de contratos corrigida: de ${data.from} para ${data.to}`;
  return ACTION_LABEL[action] ?? "Atualização no atendimento";
}
