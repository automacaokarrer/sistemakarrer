import { HttpError, cleanText, json, readJson } from "./http";
import { audit, conversationTimelineRows } from "./repository";
import { criminalConditionSql } from "./publications";
import { logProcessTimeline } from "./process-timeline";
import { postTeamNotice } from "./team-chat";
import { formatCnj, manausDate } from "./publications";
import { contractQuantity, recordContractEvent } from "./contracts";
import { resolveConversationChannel } from "./conversation-channels";
import { clientJourney } from "./client-journey";
import { sendProtocolNotice, type ClientNoticeResult } from "./legal-client-notice";
import { cnjDigits, isValidCnj, maskCnj } from "../shared/cnj";
import type { AppEnv, SessionUser } from "./types";

type ReferralStatus = "pending" | "filed";

interface LegalReferralRow {
  id: string;
  conversationId: string;
  contactId: string;
  taskId: string | null;
  message: string | null;
  status: ReferralStatus;
  filedAt: string | null;
  filedOn: string | null;
  filedByUserId: string | null;
  filedByName: string | null;
  processNumber: string | null;
  contractCount: number | null;
  clientNoticeStatus: string | null;
  clientNoticeAt: string | null;
  clientNoticeError: string | null;
  createdAt: string;
  updatedAt: string;
  createdByName: string;
  contactName: string | null;
  contactPhone: string;
  contactCpf: string | null;
  contactEmail: string | null;
  contactCity: string | null;
  contactState: string | null;
  contactBank: string | null;
  conversationClassification: string;
  assigneeName: string | null;
  taskTitle: string | null;
  taskStatus: string | null;
  taskDueAt: string | null;
  taskAssigneeName: string | null;
  processId: string | null;
}

async function linkedProcessId(env: AppEnv, contactId: string): Promise<string | null> {
  const row = await env.DB.prepare(`SELECT pp.process_id AS processId FROM process_parties pp
    JOIN legal_processes lp ON lp.id = pp.process_id
    WHERE pp.contact_id = ?1 AND pp.role = 'client' ORDER BY lp.updated_at DESC LIMIT 1`)
    .bind(contactId).first<{ processId: string }>();
  return row?.processId ?? null;
}

export async function listLegalReferrals(env: AppEnv): Promise<Response> {
  const rows = await env.DB.prepare(`SELECT lr.id, lr.conversation_id AS conversationId, lr.contact_id AS contactId,
      lr.task_id AS taskId, lr.message, lr.status, lr.filed_at AS filedAt, lr.filed_on AS filedOn, lr.filed_by_user_id AS filedByUserId, fu.name AS filedByName, lr.process_number AS processNumber, lr.client_notice_status AS clientNoticeStatus, lr.client_notice_at AS clientNoticeAt, lr.client_notice_error AS clientNoticeError, lr.created_at AS createdAt, lr.updated_at AS updatedAt,
      COALESCE(cu.name, 'Sistema') AS createdByName, c.name AS contactName, c.phone AS contactPhone,
      c.cpf AS contactCpf, c.email AS contactEmail, c.city AS contactCity, c.state AS contactState, c.bank AS contactBank,
      conv.classification AS conversationClassification, au.name AS assigneeName,
      (SELECT e.quantity FROM contract_events e WHERE e.conversation_id = lr.conversation_id AND e.kind = 'signed' ORDER BY e.created_at DESC LIMIT 1) AS contractCount,
      t.title AS taskTitle, t.status AS taskStatus, t.due_at AS taskDueAt, tu.name AS taskAssigneeName,
      (SELECT pp.process_id FROM process_parties pp JOIN legal_processes lp ON lp.id = pp.process_id
        WHERE pp.contact_id = lr.contact_id AND pp.role = 'client' ORDER BY lp.updated_at DESC LIMIT 1) AS processId
    FROM legal_referrals lr
    JOIN contacts c ON c.id = lr.contact_id
    JOIN conversations conv ON conv.id = lr.conversation_id
    LEFT JOIN users au ON au.id = conv.assignee_id
    LEFT JOIN tasks t ON t.id = lr.task_id
    LEFT JOIN users tu ON tu.id = t.assignee_id
    LEFT JOIN users cu ON cu.id = lr.created_by
    LEFT JOIN users fu ON fu.id = lr.filed_by_user_id
    ORDER BY CASE lr.status WHEN 'pending' THEN 0 ELSE 1 END, lr.created_at DESC LIMIT 300`).all<LegalReferralRow>();

  const processIds = [...new Set(rows.results.map((row) => row.processId).filter((id): id is string => Boolean(id)))];
  const processMap = new Map<string, { internalCode: string; title: string; status: string; court: string | null; comarca: string | null }>();
  const publicationMap = new Map<string, { total: number; criminalTotal: number }>();
  if (processIds.length > 0) {
    const placeholders = processIds.map((_, index) => `?${index + 1}`).join(", ");
    const processRows = await env.DB.prepare(`SELECT id, internal_code AS internalCode, title, status, court, comarca
      FROM legal_processes WHERE id IN (${placeholders})`).bind(...processIds)
      .all<{ id: string; internalCode: string; title: string; status: string; court: string | null; comarca: string | null }>();
    for (const row of processRows.results) processMap.set(row.id, { internalCode: row.internalCode, title: row.title, status: row.status, court: row.court, comarca: row.comarca });
    const publicationRows = await env.DB.prepare(`SELECT process_id AS processId, COUNT(*) AS total,
        SUM(CASE WHEN ${criminalConditionSql("jp")} THEN 1 ELSE 0 END) AS criminalTotal
      FROM judicial_publications jp WHERE process_id IN (${placeholders}) GROUP BY process_id`).bind(...processIds)
      .all<{ processId: string; total: number; criminalTotal: number }>();
    for (const row of publicationRows.results) publicationMap.set(row.processId, { total: row.total, criminalTotal: row.criminalTotal });
  }

  const referrals = rows.results.map((row) => {
    const { processId, ...rest } = row;
    const process = processId ? processMap.get(processId) ?? null : null;
    const publications = processId ? publicationMap.get(processId) ?? { total: 0, criminalTotal: 0 } : { total: 0, criminalTotal: 0 };
    return {
      ...rest,
      process: process && processId ? { id: processId, internalCode: process.internalCode, title: process.title, status: process.status, court: process.court, comarca: process.comarca } : null,
      publicationCount: publications.total,
      criminalPublicationCount: publications.criminalTotal,
    };
  });
  return json({ referrals });
}

/** Chamado quando um processo é cadastrado a partir de um encaminhamento jurídico: marca como protocolado, liga a tarefa ao processo e avisa a equipe no chat. Nunca lança. */
export async function onProcessRegisteredFromReferral(env: AppEnv, user: SessionUser, referralId: string, process: { id: string; internalCode: string; cnj: string | null }): Promise<void> {
  try {
    const referral = await env.DB.prepare(`SELECT lr.id, lr.status, lr.task_id AS taskId, lr.created_by AS createdBy, c.name AS contactName, c.phone AS contactPhone, conv.assignee_id AS assigneeId
      FROM legal_referrals lr JOIN contacts c ON c.id = lr.contact_id JOIN conversations conv ON conv.id = lr.conversation_id WHERE lr.id = ?1`)
      .bind(referralId).first<{ id: string; status: ReferralStatus; taskId: string | null; createdBy: string | null; contactName: string | null; contactPhone: string; assigneeId: string | null }>();
    if (!referral) return;
    const now = new Date().toISOString();
    if (referral.status !== "filed") {
      await env.DB.prepare("UPDATE legal_referrals SET status = 'filed', filed_at = ?1, filed_on = COALESCE(filed_on, ?3), filed_by_user_id = COALESCE(filed_by_user_id, ?4), updated_at = ?1 WHERE id = ?2").bind(now, referralId, manausDate(), user.id).run();
      if (isValidCnj(process.cnj)) {
        await env.DB.prepare("UPDATE legal_referrals SET process_number = ?1 WHERE id = ?2").bind(maskCnj(process.cnj!), referralId).run();
        await sendProtocolNotice(env, user, referralId);
      }
    }
    if (referral.taskId) await env.DB.prepare("UPDATE tasks SET process_id = COALESCE(process_id, ?1), updated_at = ?2 WHERE id = ?3").bind(process.id, now, referral.taskId).run();
    await logProcessTimeline(env, process.id, "legal_referral_filed", "Processo cadastrado após o encaminhamento jurídico", `Cadastrado por ${user.name}.`, "internal", user.id);
    await audit(env, user, "legal.referral.process_registered", "legal_referral", referralId, { processId: process.id });
    const clientName = referral.contactName?.trim() || referral.contactPhone;
    const cnj = process.cnj ? formatCnj(process.cnj) : null;
    await postTeamNotice(env, user, `✅ Processo cadastrado — foi dada entrada no processo de ${clientName}.\nProcesso: ${process.internalCode}${cnj ? ` · CNJ ${cnj}` : ""}\nCadastrado por ${user.name}.`, [referral.assigneeId ?? "", referral.createdBy ?? ""]);
  } catch (reason) {
    console.error(JSON.stringify({ event: "legal_referral.process_registered_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
}

/** Pessoas ativas para escolher "quem protocolou". */
export async function listLegalTeam(env: AppEnv): Promise<Response> {
  const rows = await env.DB.prepare("SELECT id, name, professional_role AS professionalRole FROM users WHERE active = 1 AND email_verified = 1 ORDER BY name COLLATE NOCASE LIMIT 100").all<{ id: string; name: string; professionalRole: string | null }>();
  return json({ team: rows.results ?? [] });
}

export async function updateLegalReferral(request: Request, env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const body = await readJson<{ status?: string; message?: string; filedOn?: unknown; filedByUserId?: unknown; processNumber?: unknown; contractCount?: unknown }>(request);
  const referral = await env.DB.prepare("SELECT id, conversation_id AS conversationId, contact_id AS contactId, status, process_number AS processNumber FROM legal_referrals WHERE id = ?1")
    .bind(id).first<{ id: string; conversationId: string; contactId: string; status: ReferralStatus; processNumber: string | null }>();
  if (!referral) throw new HttpError("Encaminhamento não encontrado.", 404);

  const fields: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  const now = new Date().toISOString();

  if (body.message !== undefined) {
    fields.push(`message = ?${index++}`);
    values.push(cleanText(body.message, 2000));
  }

  let nextStatus = referral.status;
  if (body.status !== undefined) {
    if (body.status !== "pending" && body.status !== "filed") throw new HttpError("Status de encaminhamento inválido.", 422);
    nextStatus = body.status;
    fields.push(`status = ?${index++}`);
    values.push(nextStatus);
    fields.push(`filed_at = ?${index++}`);
    values.push(nextStatus === "filed" ? now : null);
  }

  // Dados do protocolo: dia (não pode ser futuro) e quem protocolou (pessoa ativa). Voltar para "aguardando" limpa os dois.
  const settingProtocol = nextStatus === "filed" && (body.status === "filed" || body.filedOn !== undefined || body.filedByUserId !== undefined);
  if (nextStatus === "pending" && body.status !== undefined) {
    fields.push("filed_on = NULL", "filed_by_user_id = NULL");
  } else if (settingProtocol) {
    const today = manausDate();
    // Só vira "protocolado" agora? Então faltou valor = padrão (hoje / quem está agindo). Edição parcial de um protocolo existente mantém o que não foi enviado.
    const becomingFiled = referral.status !== "filed";
    const providedOn = typeof body.filedOn === "string" && body.filedOn.trim() ? body.filedOn.trim() : null;
    if (providedOn && !/^\d{4}-\d{2}-\d{2}$/.test(providedOn)) throw new HttpError("Informe a data do protocolo no formato AAAA-MM-DD.", 422);
    if (providedOn && providedOn > today) throw new HttpError("A data do protocolo não pode ser no futuro.", 422);
    const providedBy = typeof body.filedByUserId === "string" && body.filedByUserId.trim() ? body.filedByUserId.trim() : null;
    if (providedBy && !(await env.DB.prepare("SELECT id FROM users WHERE id = ?1 AND active = 1").bind(providedBy).first())) throw new HttpError("A pessoa que protocolou não foi encontrada ou está inativa.", 422);
    const filedOn = providedOn ?? (becomingFiled ? today : null);
    const filedBy = providedBy ?? (becomingFiled ? user.id : null);
    if (filedOn) { fields.push(`filed_on = ?${index++}`); values.push(filedOn); }
    if (filedBy) { fields.push(`filed_by_user_id = ?${index++}`); values.push(filedBy); }
  }

  const providedNumber = typeof body.processNumber === "string" ? body.processNumber.trim() : "";
  if (providedNumber) {
    if (nextStatus !== "filed") throw new HttpError("O número do processo só é informado no protocolo.", 422);
    if (!isValidCnj(providedNumber)) throw new HttpError("Número do processo inválido. Confira os 20 dígitos.", 422);
    fields.push(`process_number = ?${index++}`);
    values.push(maskCnj(cnjDigits(providedNumber)));
  }
  const becomingFiledNow = referral.status !== "filed" && nextStatus === "filed";
  if (becomingFiledNow && !providedNumber && !referral.processNumber) throw new HttpError("Informe o número do processo para marcar como protocolado.", 422);

  const quantity = body.contractCount === undefined ? null : contractQuantity(body.contractCount);
  if (body.contractCount !== undefined) {
    if (quantity === null) throw new HttpError("Informe uma quantidade de contratos de 1 a 50.", 422);
    await saveContractCount(env, user, referral.conversationId, quantity);
    if (fields.length === 0) return json({ ok: true, clientNotice: null });
  }

  if (fields.length === 0) throw new HttpError("Nenhuma alteração informada.", 422);
  fields.push(`updated_at = ?${index++}`);
  values.push(now);
  values.push(id);
  await env.DB.prepare(`UPDATE legal_referrals SET ${fields.join(", ")} WHERE id = ?${index}`).bind(...values).run();

  if (body.status !== undefined && nextStatus !== referral.status) {
    await audit(env, user, "legal.referral.status.update", "conversation", referral.conversationId, { status: nextStatus, ...(settingProtocol ? { filedOn: body.filedOn ?? null, filedByUserId: body.filedByUserId ?? null } : {}) });
    if (nextStatus === "filed") {
      const processId = await linkedProcessId(env, referral.contactId);
      if (processId) await logProcessTimeline(env, processId, "legal_referral_filed", "Processo protocolado", "Encaminhamento jurídico marcado como protocolado.", "internal", user.id);
    }
  }
  // Aviso automático ao cliente: só no momento em que passa a "protocolado" (protocolos antigos não recebem nada).
  const clientNotice: ClientNoticeResult | null = becomingFiledNow ? await sendProtocolNotice(env, user, id) : null;
  return json({ ok: true, clientNotice });
}

/** Corrige a quantidade de contratos assinados (a mesma que aparece na página Contratos). */
async function saveContractCount(env: AppEnv, user: SessionUser, conversationId: string, quantity: number): Promise<void> {
  const event = await env.DB.prepare("SELECT id, quantity, channel_id AS channelId FROM contract_events WHERE conversation_id = ?1 AND kind = 'signed' ORDER BY created_at DESC LIMIT 1")
    .bind(conversationId).first<{ id: string; quantity: number; channelId: string }>();
  if (!event) {
    await recordContractEvent(env, user, await resolveConversationChannel(env, conversationId), "signed", quantity);
    return;
  }
  if (event.quantity === quantity) return;
  await env.DB.prepare("UPDATE contract_events SET quantity = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4").bind(quantity, new Date().toISOString(), user.id, event.id).run();
  await audit(env, user, "contract.quantity.update", "conversation", event.channelId, { kind: "signed", from: event.quantity, to: quantity, via: "legal_page" });
}

/** Reenvio manual quando o aviso falhou. */
export async function resendProtocolNotice(env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const referral = await env.DB.prepare("SELECT status, client_notice_status AS noticeStatus FROM legal_referrals WHERE id = ?1")
    .bind(id).first<{ status: ReferralStatus; noticeStatus: string | null }>();
  if (!referral) throw new HttpError("Encaminhamento não encontrado.", 404);
  if (referral.status !== "filed" || referral.noticeStatus !== "failed") throw new HttpError("Não há aviso pendente de reenvio.", 409);
  const clientNotice = await sendProtocolNotice(env, user, id);
  return json({ ok: true, clientNotice });
}

const noisyConversationActions = new Set(["message.send", "message.edit", "message.delete_for_everyone", "message.recipient_mismatch", "conversation.assign", "luna.weekend_auto_reply"]);

const stageLabel: Record<string, string> = {
  in_analysis: "Em análise",
  awaiting_documents: "Aguardando documentos",
  awaiting_payment: "Aguardando pagamento",
  follow_up: "Retorno agendado",
  documentation_received: "Documentação recebida",
  awaiting_contract: "Aguardando contrato",
  awaiting_declaration: "Aguardando declaração",
  contract_sent: "Contrato enviado",
  contract_received: "Contrato recebido",
  contract_signed: "Contrato assinado",
  forwarded_legal: "Encaminhado ao Jurídico",
  not_viable: "Sem viabilidade",
};

function stageFromMetadata(metadataJson: string | null): string | null {
  if (!metadataJson) return null;
  try {
    const parsed = JSON.parse(metadataJson) as { stage?: unknown };
    return typeof parsed.stage === "string" ? parsed.stage : null;
  } catch { return null; }
}

export async function legalReferralHistory(env: AppEnv, id: string): Promise<Response> {
  const referral = await env.DB.prepare("SELECT id, conversation_id AS conversationId, contact_id AS contactId FROM legal_referrals WHERE id = ?1")
    .bind(id).first<{ id: string; conversationId: string; contactId: string }>();
  if (!referral) throw new HttpError("Encaminhamento não encontrado.", 404);

  const conversationEvents = (await conversationTimelineRows(env, referral.conversationId))
    .filter((item) => !noisyConversationActions.has(item.action));
  const assignmentEvents = await env.DB.prepare(`SELECT id, from_user_name AS fromUserName, to_user_name AS toUserName, created_at AS createdAt
      FROM conversation_assignment_events WHERE conversation_id = ?1 ORDER BY created_at DESC`).bind(referral.conversationId)
    .all<{ id: string; fromUserName: string | null; toUserName: string; createdAt: string }>();
  const documentEvents = await env.DB.prepare(`SELECT d.id, d.file_name AS fileName, d.mime_type AS mimeType, d.created_at AS createdAt,
      COALESCE(u.name, 'Sistema') AS actorName
    FROM contact_documents d LEFT JOIN users u ON u.id = d.uploaded_by
    WHERE d.contact_id = ?1 ORDER BY d.created_at DESC`).bind(referral.contactId)
    .all<{ id: string; fileName: string; mimeType: string; createdAt: string; actorName: string }>();
  const processId = await linkedProcessId(env, referral.contactId);
  const processEvents = processId
    ? (await env.DB.prepare(`SELECT pt.id, pt.event_type AS eventType, pt.title, pt.description, pt.source,
        pt.happened_at AS happenedAt, COALESCE(u.name, 'Sistema') AS actorName
      FROM process_timeline pt LEFT JOIN users u ON u.id = pt.created_by
      WHERE pt.process_id = ?1 ORDER BY pt.happened_at DESC LIMIT 100`).bind(processId)
        .all<{ id: string; eventType: string; title: string; description: string | null; source: string; happenedAt: string; actorName: string }>()).results
    : [];

  const timeline = [
    ...conversationEvents.map((item) => {
      const stage = (item.action === "conversation.flow.update" || item.action === "lead.stage.update") ? stageFromMetadata(item.metadataJson) : null;
      return { kind: "conversation" as const, id: item.id, action: item.action, entityType: item.entityType,
        entityId: item.entityId, metadataJson: item.metadataJson, actorName: item.actorName, createdAt: item.createdAt,
        stage, stageLabel: stage ? stageLabel[stage] ?? stage : null };
    }),
    ...assignmentEvents.results.map((item) => ({ kind: "assignment" as const, id: item.id, fromUserName: item.fromUserName, toUserName: item.toUserName, createdAt: item.createdAt })),
    ...documentEvents.results.map((item) => ({ kind: "document" as const, id: item.id, fileName: item.fileName, mimeType: item.mimeType, actorName: item.actorName, createdAt: item.createdAt })),
    ...processEvents.map((item) => ({ kind: "process" as const, id: item.id, eventType: item.eventType, title: item.title,
      description: item.description, source: item.source, actorName: item.actorName, createdAt: item.happenedAt })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const journey = await clientJourney(env, { conversationId: referral.conversationId, contactId: referral.contactId, processId });
  return json({ timeline, processId, journey });
}
