/**
 * Fases de todos os clientes (Controladoria) e números comerciais (ferramenta do Claude).
 * Mesma regra de fases do histórico do Jurídico (client-journey.ts), calculada em uma consulta só.
 * Origem: o número principal (instância "env-default") é o do tráfego; os demais são "Karrer" (mesma regra da página Contratos).
 */
import { arrangeJourney, fillFromChat, type ClientPhaseRow, type JourneyKey, type Origin } from "../shared/journey";
import { HttpError, json } from "./http";
import { manausDate } from "./publications";
import type { AppEnv, SessionUser } from "./types";

const STAGES = "'conversation.flow.update', 'lead.stage.update'";

export async function loadClientPhases(env: AppEnv): Promise<ClientPhaseRow[]> {
  const result = await env.DB.prepare(`WITH
    ch AS (SELECT conversation_id AS cid,
        MAX(CASE WHEN instance_ref = 'env-default' THEN 1 ELSE 0 END) AS traffic,
        MAX(CASE WHEN stage = 'not_viable' OR lost_at IS NOT NULL THEN 1 ELSE 0 END) AS lost,
        MAX(CASE WHEN stage IN ('awaiting_documents', 'documentation_received', 'awaiting_contract', 'awaiting_declaration') THEN updated_at END) AS stageDocuments,
        MAX(CASE WHEN stage IN ('contract_sent', 'contract_received') THEN updated_at END) AS stageSent
      FROM conversation_channels GROUP BY conversation_id),
    st AS (SELECT entity_id AS cid,
        MIN(CASE WHEN json_extract(metadata_json, '$.stage') IN ('awaiting_documents', 'documentation_received') THEN created_at END) AS documents,
        MIN(CASE WHEN json_extract(metadata_json, '$.stage') IN ('contract_sent', 'contract_received') THEN created_at END) AS sent,
        MIN(CASE WHEN json_extract(metadata_json, '$.stage') = 'contract_signed' THEN created_at END) AS signed
      FROM audit_logs WHERE entity_type = 'conversation' AND action IN (${STAGES}) GROUP BY entity_id),
    asg AS (SELECT conversation_id AS cid, MIN(created_at) AS at FROM conversation_assignment_events GROUP BY conversation_id),
    msg AS (SELECT conversation_id AS cid,
        MIN(CASE WHEN direction = 'inbound' AND type IN ('document', 'image') THEN created_at END) AS documents,
        MIN(CASE WHEN direction = 'outbound' AND status != 'failed' AND body LIKE '%zapsign.com%' THEN created_at END) AS sent
      FROM messages WHERE (direction = 'inbound' AND type IN ('document', 'image')) OR (direction = 'outbound' AND body LIKE '%zapsign.com%') GROUP BY conversation_id),
    ce AS (SELECT conversation_id AS cid, MIN(CASE WHEN kind = 'sent' THEN created_at END) AS sent, MIN(CASE WHEN kind = 'signed' THEN created_at END) AS signed,
        SUM(CASE WHEN kind = 'signed' THEN quantity ELSE 0 END) AS quantity FROM contract_events GROUP BY conversation_id),
    lr AS (SELECT contact_id AS pid, MIN(created_at) AS legal, MAX(CASE WHEN status = 'filed' THEN COALESCE(filed_on, filed_at) END) AS filed,
        MAX(task_id) AS taskId FROM legal_referrals GROUP BY contact_id),
    pr AS (SELECT pp.contact_id AS pid, MIN(lp.created_at) AS at, COUNT(DISTINCT lp.id) AS total FROM process_parties pp
        JOIN legal_processes lp ON lp.id = pp.process_id WHERE pp.role = 'client' AND pp.contact_id IS NOT NULL GROUP BY pp.contact_id)
    SELECT c.id AS conversationId, ct.id AS contactId, COALESCE(NULLIF(TRIM(ct.name), ''), ct.phone) AS name, ct.phone AS phone,
      COALESCE(ch.traffic, 0) AS traffic, COALESCE(ch.lost, 0) AS lost, c.created_at AS entry, asg.at AS service,
      COALESCE(st.documents, ch.stageDocuments) AS documents, st.sent AS sentStage, ce.sent AS sentEvent, ch.stageSent AS sentChannel,
      st.signed AS signedStage, ce.signed AS signedEvent, lr.legal AS legal, lr.filed AS filed, pr.at AS process,
      COALESCE(ce.quantity, 0) AS contracts, COALESCE(pr.total, 0) AS processes, msg.documents AS chatDocuments, msg.sent AS chatSent,
      COALESCE(au.name,
        (SELECT u2.name FROM conversation_channels c2 JOIN users u2 ON u2.id = c2.assignee_id WHERE c2.conversation_id = c.id ORDER BY c2.updated_at DESC LIMIT 1),
        (SELECT e.to_user_name FROM conversation_assignment_events e WHERE e.conversation_id = c.id ORDER BY e.created_at DESC LIMIT 1)) AS attendant, tu.name AS filingOwner
    FROM conversations c
    JOIN contacts ct ON ct.id = c.contact_id
    LEFT JOIN ch ON ch.cid = c.id
    LEFT JOIN st ON st.cid = c.id
    LEFT JOIN asg ON asg.cid = c.id
    LEFT JOIN msg ON msg.cid = c.id
    LEFT JOIN ce ON ce.cid = c.id
    LEFT JOIN lr ON lr.pid = ct.id
    LEFT JOIN pr ON pr.pid = ct.id
    LEFT JOIN users au ON au.id = c.assignee_id
    LEFT JOIN tasks t ON t.id = lr.taskId
    LEFT JOIN users tu ON tu.id = t.assignee_id
    WHERE COALESCE(ct.is_group, 0) = 0
    ORDER BY c.created_at DESC LIMIT 5000`).all<Record<string, string | number | null>>();

  const text = (value: string | number | null | undefined) => (typeof value === "string" && value ? value : null);
  const earliest = (...values: Array<string | null>) => values.filter((value): value is string => Boolean(value)).sort()[0] ?? null;
  return (result.results ?? []).map((row) => {
    const dates: ClientPhaseRow["dates"] = {
      entry: text(row.entry), service: text(row.service), documents: text(row.documents),
      contract_sent: earliest(text(row.sentStage), text(row.sentEvent)) ?? text(row.sentChannel),
      contract_signed: earliest(text(row.signedStage), text(row.signedEvent)),
      legal: text(row.legal), filed: text(row.filed), process: text(row.process),
    };
    const fromChat = fillFromChat(dates, { contract_sent: text(row.chatSent), documents: text(row.chatDocuments) });
    const current = arrangeJourney(dates).find((phase) => phase.state === "current")!;
    return {
      conversationId: String(row.conversationId), contactId: String(row.contactId), name: String(row.name), phone: String(row.phone ?? ""),
      origin: row.traffic ? "traffic" : "karrer", lost: Boolean(row.lost) && !dates.contract_signed,
      phase: current.key, since: current.at, dates, contracts: Number(row.contracts ?? 0), processes: Number(row.processes ?? 0),
      attendant: text(row.attendant), filingOwner: text(row.filingOwner), fromChat,
    };
  });
}

export async function controladoriaClientPhases(env: AppEnv): Promise<Response> {
  return json({ clients: await loadClientPhases(env) });
}

const PHASE_NAME: Record<JourneyKey, string> = {
  entry: "entrou_em_contato", service: "em_atendimento", documents: "documentacao", contract_sent: "contrato_enviado",
  contract_signed: "contrato_assinado", legal: "no_juridico_aguardando_protocolo", filed: "protocolado", process: "processo_em_acompanhamento",
};

function day(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError("Use datas no formato AAAA-MM-DD.", 422);
  return value;
}

/** Leads, contratos e funil por origem num período (dias de Manaus). Somente leitura. */
export async function commercialNumbers(env: AppEnv, user: SessionUser, args: { de?: unknown; ate?: unknown; origem?: unknown }): Promise<Record<string, unknown>> {
  if (!(user.role === "admin" || user.permissions.leads)) throw new HttpError("Seu usuário não tem acesso aos leads.", 403);
  const to = day(args.ate, manausDate());
  const from = day(args.de, `${to.slice(0, 7)}-01`);
  if (from > to) throw new HttpError("A data inicial é maior que a final.", 422);
  const wanted: Origin[] = args.origem === "trafego" ? ["traffic"] : args.origem === "karrer" ? ["karrer"] : ["traffic", "karrer"];
  const local = (value: string) => new Date(Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`) - 4 * 3_600_000).toISOString().slice(0, 10);
  const inRange = (value: string) => value >= from && value <= to;

  const clients = await loadClientPhases(env);
  const events = (await env.DB.prepare(`SELECT e.kind, e.quantity, e.occurred_on AS day, CASE WHEN e.instance_ref = 'env-default' THEN 'traffic' ELSE 'karrer' END AS origin,
      COALESCE(NULLIF(TRIM(ct.name), ''), ct.phone) AS client, u.name AS byName
    FROM contract_events e LEFT JOIN contacts ct ON ct.id = e.contact_id LEFT JOIN users u ON u.id = e.created_by
    WHERE e.occurred_on BETWEEN ?1 AND ?2 ORDER BY e.occurred_on DESC LIMIT 3000`).bind(from, to)
    .all<{ kind: "sent" | "signed"; quantity: number; day: string; origin: Origin; client: string | null; byName: string | null }>()).results ?? [];

  const summary = (origin: Origin) => {
    const mine = clients.filter((client) => client.origin === origin);
    const newLeads = mine.filter((client) => client.dates.entry && inRange(local(client.dates.entry)));
    const of = (kind: "sent" | "signed") => events.filter((event) => event.origin === origin && event.kind === kind);
    const contracts = (kind: "sent" | "signed") => of(kind).reduce((total, event) => total + event.quantity, 0);
    const funnel: Record<string, number> = {};
    for (const client of mine) {
      const key = client.lost ? "perdido_ou_sem_viabilidade" : PHASE_NAME[client.phase];
      funnel[key] = (funnel[key] ?? 0) + 1;
    }
    return {
      leads_novos_no_periodo: newLeads.length,
      leads_novos_que_ja_assinaram: newLeads.filter((client) => client.dates.contract_signed).length,
      contratos_enviados_no_periodo: contracts("sent"),
      contratos_assinados_no_periodo: contracts("signed"),
      clientes_que_assinaram_no_periodo: of("signed").length,
      assinaturas: of("signed").slice(0, 200).map((event) => ({ cliente: event.client, data: event.day, contratos: event.quantity, registrado_por: event.byName })),
      funil_atual_todos_os_leads: funnel,
    };
  };
  return {
    periodo: { de: from, ate: to },
    ...(wanted.includes("traffic") ? { trafego: summary("traffic") } : {}),
    ...(wanted.includes("karrer") ? { karrer: summary("karrer") } : {}),
    observacoes: "Tráfego = número principal de WhatsApp; Karrer = demais números. Contratos contam pela quantidade informada. Lead novo = conversa criada no período. funil_atual é a situação de hoje, não do período.",
  };
}
