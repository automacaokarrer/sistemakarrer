/**
 * Etiquetas do lead = ESTADO do lead. Cada etiqueta corresponde a uma etapa (`conversation_channels.stage`), a mesma que aparece no cartão do
 * cliente, na lista de conversas e nos relatórios. Escolher uma etiqueta troca a etapa; trocar a etapa em qualquer outro lugar troca a etiqueta,
 * porque a etapa é a única fonte da verdade (nada é guardado em duplicidade). O histórico vem do registro de auditoria.
 * As cores seguem a operação: verde = contrato assinado; laranja = contrato enviado, pendente de assinatura; amarelo = aguardando algo; etc.
 */
import { HttpError, json, readJson } from "./http";
import { audit } from "./repository";
import { INBOX_ROOM } from "./realtime";
import type { AppEnv, SessionUser } from "./types";
import { resolveConversationChannel } from "./conversation-channels";
import { contractCounts, contractKindForStage, contractQuantity, recordContractEvent } from "./contracts";

/** Etapa guardada quando o lead ainda não foi classificado (padrão do banco). */
export const DEFAULT_STAGE = "Primeiro contato";

export interface LeadState { id: string; stage: string; name: string; color: string }

/** Na ordem do atendimento. `id` = código da etapa (e da etiqueta). Manter igual a `leadStageOptions` do cliente (há teste de paridade). */
export const LEAD_STATES: LeadState[] = [
  { id: "new_contact", stage: DEFAULT_STAGE, name: "Novo contato", color: "#72808a" },
  { id: "in_analysis", stage: "in_analysis", name: "Em análise", color: "#4f6fb0" },
  { id: "awaiting_documents", stage: "awaiting_documents", name: "Aguardando documentos", color: "#c79a1e" },
  { id: "documentation_received", stage: "documentation_received", name: "Documentação recebida", color: "#2f82b8" },
  { id: "awaiting_declaration", stage: "awaiting_declaration", name: "Aguardando declaração", color: "#c79a1e" },
  { id: "awaiting_contract", stage: "awaiting_contract", name: "Aguardando contrato", color: "#c79a1e" },
  { id: "contract_sent", stage: "contract_sent", name: "Contrato enviado", color: "#d9731c" },
  { id: "contract_received", stage: "contract_received", name: "Contrato recebido", color: "#2f9a8a" },
  { id: "contract_signed", stage: "contract_signed", name: "Contrato assinado", color: "#3e8f4f" },
  { id: "forwarded_legal", stage: "forwarded_legal", name: "Encaminhado ao Jurídico", color: "#6b4fa0" },
  { id: "awaiting_payment", stage: "awaiting_payment", name: "Aguardando pagamento", color: "#b5651d" },
  { id: "follow_up", stage: "follow_up", name: "Retorno agendado", color: "#2b8aa0" },
  { id: "not_viable", stage: "not_viable", name: "Sem viabilidade", color: "#b04545" },
];

/** "Lead perdido" não é etapa: é o estado de perda do canal (`lost_at`), com motivo obrigatório. Some do chat e fica só no cartão do cliente. */
export const LOST_TAG: { id: string; name: string; color: string } = { id: "lost", name: "Lead perdido", color: "#9b2c2c" };

/** Etapa guardada → estado (qualquer valor desconhecido, inclusive o padrão, é "Novo contato"). */
export function stateForStage(stage: string | null | undefined): LeadState {
  return LEAD_STATES.find((state) => state.stage === stage) ?? LEAD_STATES[0];
}

interface TagInput { tagId?: unknown; active?: unknown; contractCount?: unknown }

function tagId(value: unknown): string {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result || result.length > 100 || /[\u0000-\u001f]/.test(result)) throw new HttpError("Etiqueta inválida.", 422);
  return result;
}

export async function listConversationTags(env: AppEnv, conversationId: string): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const [current, events] = await Promise.all([
    env.DB.prepare("SELECT stage, lost_at AS lostAt FROM conversation_channels WHERE id = ?1").bind(channel.channelId).first<{ stage: string; lostAt: string | null }>(),
    env.DB.prepare(`SELECT a.id, a.created_at AS createdAt, json_extract(a.metadata_json, '$.stage') AS stage, COALESCE(u.name, 'Sistema') AS actorName
      FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.entity_type = 'conversation' AND a.entity_id IN (?1, ?2) AND (a.action = 'lead.lost' OR (a.action IN ('conversation.flow.update', 'lead.stage.update') AND json_extract(a.metadata_json, '$.stage') IS NOT NULL))
      ORDER BY a.created_at DESC, a.rowid DESC LIMIT 100`).bind(channel.conversationId, channel.channelId).all<{ id: string; createdAt: string; stage: string | null; actorName: string }>(),
  ]);
  const lost = Boolean(current?.lostAt);
  const stateSelected = stateForStage(current?.stage);
  const selected = lost ? { id: LOST_TAG.id } : stateSelected;
  const history = (events.results ?? []).map((event) => {
    if (event.stage === null) return { id: event.id, action: "added" as const, createdAt: event.createdAt, tagId: LOST_TAG.id, name: LOST_TAG.name, color: LOST_TAG.color, actorName: event.actorName };
    const state = stateForStage(event.stage);
    return { id: event.id, action: "added" as const, createdAt: event.createdAt, tagId: state.id, name: state.name, color: state.color, actorName: event.actorName };
  });
  const lastForSelected = history.find((entry) => entry.tagId === selected.id);
  return json({
    contracts: await contractCounts(env, channel.channelId),
    tags: [...LEAD_STATES, LOST_TAG].map((state) => ({
      id: state.id, name: state.name, color: state.color, selected: state.id === selected.id,
      assignedAt: state.id === selected.id ? lastForSelected?.createdAt ?? null : null,
      assignedByName: state.id === selected.id ? lastForSelected?.actorName ?? null : null,
    })),
    history,
  });
}

export async function updateConversationTag(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<TagInput>(request);
  const id = tagId(input.tagId);
  if (typeof input.active !== "boolean") throw new HttpError("Informe se a etiqueta deve permanecer ativa.", 422);
  if (id === LOST_TAG.id) throw new HttpError("Para marcar o lead como perdido é preciso informar o motivo: use a janela \"Lead perdido\". Para reabrir, use o cartão do cliente.", 422);
  const target = LEAD_STATES.find((state) => state.id === id);
  if (!target) throw new HttpError("Etiqueta não encontrada.", 404);
  const channel = await resolveConversationChannel(env, conversationId);
  const current = await env.DB.prepare("SELECT stage FROM conversation_channels WHERE id = ?1").bind(channel.channelId).first<{ stage: string }>();
  if (!current) throw new HttpError("Conversa não encontrada.", 404);
  const currentState = stateForStage(current.stage);
  // Ligar = o lead passa a esse estado. Desligar o estado atual = volta para "Novo contato". Desligar um estado que já não é o atual não muda nada.
  const next = input.active ? target : currentState.id === target.id ? LEAD_STATES[0] : currentState;
  let legalForwardError: string | null = null;
  const contractKind = contractKindForStage(next.stage);
  const quantity = contractQuantity(input.contractCount);
  // Já estava em "Contrato enviado/assinado" e só a quantidade mudou: corrige a quantidade, sem mexer na etapa.
  if (input.active && next.id === currentState.id && contractKind) await recordContractEvent(env, user, channel, contractKind, quantity);
  if (next.id !== currentState.id) {
    await env.DB.prepare("UPDATE conversation_channels SET stage = ?1, updated_at = ?2 WHERE id = ?3").bind(next.stage, new Date().toISOString(), channel.channelId).run();
    await audit(env, user, "lead.stage.update", "conversation", conversationId, { stage: next.stage, via: "tag" });
    if (contractKind) await recordContractEvent(env, user, channel, contractKind, quantity, { keepExisting: next.stage === "forwarded_legal" });
    await Promise.all([
      env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "conversation.tags", conversationId }),
      env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId }),
    ]);
    // Contrato assinado / encaminhado: a Dra. Kariny é avisada automaticamente (idempotente), como no seletor de status.
    if (next.stage === "contract_signed" || next.stage === "forwarded_legal") {
      try {
        const { forwardContractToLegal } = await import("./tasks");
        await forwardContractToLegal(env, user, conversationId, null);
      } catch (reason) {
        legalForwardError = reason instanceof Error ? reason.message : "Não foi possível avisar a Dra. Kariny.";
      }
    }
  }
  const listed = await listConversationTags(env, conversationId);
  if (!legalForwardError) return listed;
  const payload = await listed.json() as Record<string, unknown>;
  return json({ ...payload, legalForwardError });
}
