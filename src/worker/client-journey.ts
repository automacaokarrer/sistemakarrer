/**
 * Fase em que o cliente está, do primeiro contato ao acompanhamento do processo, calculada só com registros do banco.
 * Usada no histórico do Jurídico e pensada para ser reaproveitada pela Controladoria.
 */
import type { AppEnv } from "./types";

export type JourneyKey = "entry" | "service" | "documents" | "contract_sent" | "contract_signed" | "legal" | "filed" | "process";
/** done = já passou; current = onde está; next = próximo passo; pending = ainda falta. */
export type JourneyState = "done" | "current" | "next" | "pending";
export interface JourneyPhase { key: JourneyKey; label: string; at: string | null; state: JourneyState }

const PHASES: Array<{ key: JourneyKey; label: string }> = [
  { key: "entry", label: "Cliente entrou em contato" },
  { key: "service", label: "Em atendimento" },
  { key: "documents", label: "Documentação" },
  { key: "contract_sent", label: "Contrato enviado" },
  { key: "contract_signed", label: "Contrato assinado" },
  { key: "legal", label: "No Jurídico" },
  { key: "filed", label: "Processo protocolado" },
  { key: "process", label: "Processo em acompanhamento" },
];

export function arrangeJourney(dates: Partial<Record<JourneyKey, string | null>>): JourneyPhase[] {
  const reached = PHASES.reduce((last, phase, index) => (dates[phase.key] ? index : last), 0);
  return PHASES.map((phase, index) => ({
    ...phase,
    at: dates[phase.key] ?? null,
    state: index < reached ? "done" : index === reached ? "current" : index === reached + 1 ? "next" : "pending",
  }));
}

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
  return arrangeJourney({
    entry, service, documents,
    contract_sent: earliest(sentStage, sentEvent),
    contract_signed: earliest(signedStage, signedEvent),
    legal, filed, process,
  });
}
