/**
 * Fase em que o cliente está, do primeiro contato ao acompanhamento do processo, calculada só com registros do banco.
 * Usada no histórico do Jurídico e pensada para ser reaproveitada pela Controladoria.
 */
import { arrangeJourney, fillFromChat, type JourneyKey, type JourneyPhase } from "../shared/journey";
import type { AppEnv } from "./types";

export { arrangeJourney };

export async function clientJourney(env: AppEnv, input: { conversationId: string; contactId: string; processId: string | null }): Promise<JourneyPhase[]> {
  const { conversationId, contactId, processId } = input;
  const first = async (sql: string, ...values: string[]): Promise<string | null> =>
    (await env.DB.prepare(sql).bind(...values).first<{ at: string | null }>())?.at ?? null;
  const stageAt = (stages: string) => first(`SELECT MIN(created_at) AS at FROM audit_logs WHERE entity_type = 'conversation' AND entity_id = ?1
    AND action IN ('conversation.flow.update', 'lead.stage.update') AND json_extract(metadata_json, '$.stage') IN (${stages})`, conversationId);
  const contractAt = (kind: "sent" | "signed") => first(`SELECT MIN(created_at) AS at FROM contract_events WHERE conversation_id = ?1 AND kind = '${kind}'`, conversationId);
  const earliest = (...values: Array<string | null>) => values.filter((value): value is string => Boolean(value)).sort()[0] ?? null;

  const [entry, service, documents, sentStage, sentEvent, signedStage, signedEvent, legal, filed, process] = await Promise.all([
    first("SELECT created_at AS at FROM conversations WHERE id = ?1", conversationId),
    first("SELECT MIN(created_at) AS at FROM conversation_assignment_events WHERE conversation_id = ?1", conversationId),
    stageAt("'awaiting_documents', 'documentation_received'"),
    stageAt("'contract_sent', 'contract_received'"),
    contractAt("sent"),
    stageAt("'contract_signed'"),
    contractAt("signed"),
    first("SELECT MIN(created_at) AS at FROM legal_referrals WHERE contact_id = ?1", contactId),
    first("SELECT COALESCE(filed_on, filed_at) AS at FROM legal_referrals WHERE contact_id = ?1 AND status = 'filed' ORDER BY created_at DESC LIMIT 1", contactId),
    processId ? first("SELECT created_at AS at FROM legal_processes WHERE id = ?1", processId) : Promise.resolve(null),
  ]);
  const dates: Partial<Record<JourneyKey, string | null>> = {
    entry, service, documents,
    contract_sent: earliest(sentStage, sentEvent),
    contract_signed: earliest(signedStage, signedEvent),
    legal, filed, process,
  };
  const [chatDocuments, chatSent] = await Promise.all([first("SELECT MIN(created_at) AS at FROM messages WHERE conversation_id = ?1 AND direction = 'inbound' AND type IN ('document', 'image')", conversationId), first("SELECT MIN(created_at) AS at FROM messages WHERE conversation_id = ?1 AND direction = 'outbound' AND status != 'failed' AND body LIKE '%zapsign.com%'", conversationId)]);
  const used = fillFromChat(dates, { contract_sent: chatSent, documents: chatDocuments });
  return arrangeJourney(dates).map((phase) => used.includes(phase.key) ? { ...phase, fromChat: true } : phase);
}
