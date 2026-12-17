import { HttpError, cleanText, json, readJson } from "./http";
import { audit, messageSelect, presentMessage, type StoredMessageRow } from "./repository";
import { INBOX_ROOM } from "./realtime";
import { normalizeZApiRecipient } from "./recipient-safety";
import { applyProvidenceCompletion, isCriminalPublication, type ProvidenceCompletionInput } from "./publications";
import { sendTextDetailed } from "./zapi";
import type { AppEnv, SessionUser } from "./types";
import { getApiHubSecret } from "./api-hub-secrets";
import { postSystemNotice } from "./team-chat";
import { ensureConversationChannel, resolveConversationChannel } from "./conversation-channels";
import { contractCounts, manausDay } from "./contracts";

type TaskRow = {
  id: string;
  processId: string | null;
  contactId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  conversationId: string | null;
  title: string;
  description: string | null;
  status: "todo" | "in_progress" | "done" | "cancelled";
  priority: "low" | "normal" | "high" | "urgent";
  assigneeId: string | null;
  assigneeName: string | null;
  dueAt: string | null;
  createdBy: string | null;
  createdByName: string | null;
  creationSource: "contract_signed" | "controladoria" | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  publicationId: string | null;
  publicationCnj: string | null;
  publicationCourtBody: string | null;
  publicationProceduralClass: string | null;
  processInternalCode: string | null;
  processTitle: string | null;
  linkUrl: string | null;
};

const taskSelect = `SELECT t.id, t.process_id AS processId, t.contact_id AS contactId, c.name AS contactName, c.phone AS contactPhone,
  t.conversation_id AS conversationId, t.title, t.description, t.status, t.priority, t.link_url AS linkUrl,
  t.assignee_id AS assigneeId, a.name AS assigneeName, t.due_at AS dueAt,
  t.created_by AS createdBy, CASE WHEN EXISTS (SELECT 1 FROM legal_referrals lr WHERE lr.task_id = t.id) THEN 'Encaminhamento jurídico' WHEN EXISTS (SELECT 1 FROM publication_tasks pto WHERE pto.task_id = t.id AND pto.origin = 'controladoria') THEN 'Controladoria' ELSE creator.name END AS createdByName, t.created_at AS createdAt, t.updated_at AS updatedAt, t.completed_at AS completedAt,
  CASE WHEN EXISTS (SELECT 1 FROM legal_referrals lr WHERE lr.task_id = t.id) THEN 'contract_signed' WHEN EXISTS (SELECT 1 FROM publication_tasks pto WHERE pto.task_id = t.id AND pto.origin = 'controladoria') THEN 'controladoria' ELSE NULL END AS creationSource,
  (SELECT pt.publication_id FROM publication_tasks pt WHERE pt.task_id = t.id LIMIT 1) AS publicationId,
  (SELECT jp.cnj_number FROM publication_tasks pt JOIN judicial_publications jp ON jp.id = pt.publication_id WHERE pt.task_id = t.id LIMIT 1) AS publicationCnj,
  (SELECT jp.court_body FROM publication_tasks pt JOIN judicial_publications jp ON jp.id = pt.publication_id WHERE pt.task_id = t.id LIMIT 1) AS publicationCourtBody,
  (SELECT jp.procedural_class FROM publication_tasks pt JOIN judicial_publications jp ON jp.id = pt.publication_id WHERE pt.task_id = t.id LIMIT 1) AS publicationProceduralClass,
  lp.internal_code AS processInternalCode, lp.title AS processTitle
  FROM tasks t LEFT JOIN contacts c ON c.id = t.contact_id LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users creator ON creator.id = t.created_by LEFT JOIN legal_processes lp ON lp.id = t.process_id`;

function presentTask<T extends TaskRow>(row: T): Omit<T, "publicationCourtBody" | "publicationProceduralClass"> & { isCriminal: boolean } {
  const { publicationCourtBody, publicationProceduralClass, ...rest } = row;
  return { ...rest, isCriminal: isCriminalPublication(publicationCourtBody, publicationProceduralClass) };
}

function taskStatus(value: unknown, fallback: TaskRow["status"] = "todo"): TaskRow["status"] {
  if (value === undefined) return fallback;
  if (value !== "todo" && value !== "in_progress" && value !== "done" && value !== "cancelled") throw new HttpError("Status de tarefa inválido.", 422);
  return value;
}

function taskPriority(value: unknown, fallback: TaskRow["priority"] = "normal"): TaskRow["priority"] {
  if (value === undefined) return fallback;
  if (value !== "low" && value !== "normal" && value !== "high" && value !== "urgent") throw new HttpError("Prioridade de tarefa inválida.", 422);
  return value;
}

function dateValue(value: unknown, required = false): string | null {
  const text = cleanText(value, 80, required);
  if (!text) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw new HttpError("Prazo inválido.", 422);
  return date.toISOString();
}

function linkUrlValue(value: unknown): string | null {
  const text = cleanText(value, 2000);
  if (!text) return null;
  if (!/^https?:\/\//i.test(text)) throw new HttpError("Informe um link válido, começando com http:// ou https://.", 422);
  return text;
}

async function validateTaskReferences(
  env: AppEnv,
  references: { assigneeId: string | null; contactId: string | null; conversationId: string | null; processId: string | null },
): Promise<void> {
  if (references.assigneeId && !await env.DB.prepare("SELECT id FROM users WHERE id = ?1 AND active = 1").bind(references.assigneeId).first()) {
    throw new HttpError("Responsável da tarefa não encontrado ou está inativo.", 422);
  }
  if (references.contactId && !await env.DB.prepare("SELECT id FROM contacts WHERE id = ?1").bind(references.contactId).first()) {
    throw new HttpError("Cliente vinculado à tarefa não encontrado.", 422);
  }
  if (references.conversationId && !await env.DB.prepare("SELECT id FROM conversation_channels WHERE id = ?1").bind(references.conversationId).first()) {
    throw new HttpError("Conversa vinculada à tarefa não encontrada.", 422);
  }
  if (references.processId && !await env.DB.prepare("SELECT id FROM legal_processes WHERE id = ?1").bind(references.processId).first()) {
    throw new HttpError("Processo não encontrado.", 404);
  }
}

export async function listTasks(env: AppEnv, url: URL, user: SessionUser): Promise<Response> {
  const query = cleanText(url.searchParams.get("q"), 240);
  const status = cleanText(url.searchParams.get("status"), 30);
  const assigneeId = cleanText(url.searchParams.get("assigneeId"), 160);
  const processId = cleanText(url.searchParams.get("processId"), 160);
  const createdBy = cleanText(url.searchParams.get("createdBy"), 160);
  const requestedConversationId = cleanText(url.searchParams.get("conversationId"), 160);
  const conversationId = requestedConversationId ? (await resolveConversationChannel(env, requestedConversationId)).conversationId : null;
  const dueFrom = cleanText(url.searchParams.get("dueFrom"), 40);
  const dueTo = cleanText(url.searchParams.get("dueTo"), 40);
  const conditions: string[] = [];
  const values: string[] = [];
  // Tarefa criada pela Controladoria: só o responsável e os administradores a veem.
  if (user.role !== "admin") { conditions.push(`(NOT EXISTS (SELECT 1 FROM publication_tasks pto WHERE pto.task_id = t.id AND pto.origin = 'controladoria') OR t.assignee_id = ?${values.length + 1})`); values.push(user.id); }
  if (url.searchParams.get("mine") === "1") { conditions.push(`t.assignee_id = ?${values.length + 1}`); values.push(user.id); }
  if (query) {
    const text = `%${query.replace(/[%_]/g, "")}%`;
    const index = values.length + 1;
    conditions.push(`(t.title LIKE ?${index} OR t.description LIKE ?${index + 1} OR a.name LIKE ?${index + 2} OR c.name LIKE ?${index + 3} OR c.phone LIKE ?${index + 4} OR lp.internal_code LIKE ?${index + 5} OR lp.cnj_number LIKE ?${index + 6} OR lp.normalized_cnj LIKE ?${index + 7} OR lp.title LIKE ?${index + 8})`);
    values.push(text, text, text, text, text, text, text, text, text);
  }
  if (status) { conditions.push(`t.status = ?${values.length + 1}`); values.push(status); }
  if (assigneeId) { conditions.push(`t.assignee_id = ?${values.length + 1}`); values.push(assigneeId); }
  if (processId) { conditions.push(`t.process_id = ?${values.length + 1}`); values.push(processId); }
  if (createdBy) { conditions.push(`t.created_by = ?${values.length + 1}`); values.push(createdBy); }
  if (conversationId) { conditions.push(`t.conversation_id = ?${values.length + 1}`); values.push(conversationId); }
  // Filtro por data (dias no fuso de Manaus, UTC-4): campo = prazo, criação ou conclusão; "de" inclusivo, "até" inclusivo.
  const dateField = url.searchParams.get("dateField");
  const dateColumn = dateField === "created" ? "t.created_at" : dateField === "completed" ? "t.completed_at" : "t.due_at";
  const dayStart = (value: string | null): string | null => {
    if (!value) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new HttpError("Data inválida no filtro.", 422);
    return `${value}T04:00:00.000Z`;
  };
  const rangeFrom = dayStart(url.searchParams.get("dateFrom"));
  const dateToValue = url.searchParams.get("dateTo");
  const rangeTo = dayStart(dateToValue) ? new Date(Date.parse(`${dateToValue}T04:00:00.000Z`) + 86_400_000).toISOString() : null;
  if (rangeFrom) { conditions.push(`${dateColumn} >= ?${values.length + 1}`); values.push(rangeFrom); }
  if (rangeTo) { conditions.push(`${dateColumn} < ?${values.length + 1}`); values.push(rangeTo); }
  if (dueFrom) { conditions.push(`t.due_at >= ?${values.length + 1}`); values.push(dueFrom); }
  if (dueTo) { conditions.push(`t.due_at < ?${values.length + 1}`); values.push(dueTo); }
  const page = Math.max(1, Math.min(Number(url.searchParams.get("page") ?? 1) || 1, 500));
  const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 20) || 20, 200));
  const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
  const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM tasks t LEFT JOIN contacts c ON c.id = t.contact_id LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN legal_processes lp ON lp.id = t.process_id${where}`).bind(...values).first<{ total: number }>();
  const offset = (page - 1) * limit;
  // Tarefas criadas nas últimas 24 h (a fazer / em andamento) aparecem primeiro na coluna: a tarefa nova não fica escondida atrás das antigas.
  const newSince = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const result = await env.DB.prepare(`${taskSelect}${where} ORDER BY CASE t.status WHEN 'todo' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'done' THEN 3 ELSE 4 END, CASE WHEN t.status IN ('todo', 'in_progress') AND t.created_at > ?${values.length + 3} THEN 0 ELSE 1 END, CASE WHEN t.status IN ('todo', 'in_progress') AND t.created_at > ?${values.length + 3} THEN t.created_at END DESC, CASE t.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END, t.due_at IS NULL, t.due_at ASC, t.updated_at DESC LIMIT ?${values.length + 1} OFFSET ?${values.length + 2}`).bind(...values, limit, offset, newSince).all<TaskRow>();
  const total = Number(count?.total ?? 0);
  return json({ tasks: result.results.map(presentTask), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

export async function createTask(request: Request, env: AppEnv, user: SessionUser, forcedProcessId?: string): Promise<Response> {
  const input = await readJson<{ title?: unknown; description?: unknown; status?: unknown; priority?: unknown; assigneeId?: unknown; dueAt?: unknown; contactId?: unknown; conversationId?: unknown; processId?: unknown; linkUrl?: unknown; idempotencyKey?: unknown }>(request);
  const title = cleanText(input.title, 240, true)!;
  const description = cleanText(input.description, 4000);
  const status = taskStatus(input.status);
  const priority = taskPriority(input.priority);
  const assigneeId = cleanText(input.assigneeId, 160);
  const dueAt = dateValue(input.dueAt);
  const contactId = cleanText(input.contactId, 160);
  const requestedConversationId = cleanText(input.conversationId, 160);
  const conversationId = requestedConversationId ? (await resolveConversationChannel(env, requestedConversationId)).conversationId : null;
  const processId = forcedProcessId ?? cleanText(input.processId, 160);
  const linkUrl = linkUrlValue(input.linkUrl);
  const idempotencyKey = cleanText(input.idempotencyKey, 160);
  await validateTaskReferences(env, { assigneeId, contactId, conversationId, processId });
  if (idempotencyKey) {
    const existing = await env.DB.prepare("SELECT id FROM tasks WHERE idempotency_key = ?1").bind(idempotencyKey).first<{ id: string }>();
    if (existing) return json({ task: { id: existing.id }, alreadyExists: true });
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await env.DB.prepare(`INSERT INTO tasks (id, process_id, contact_id, conversation_id, title, description, status, priority, assignee_id, due_at, link_url, idempotency_key, created_by, completed_at, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, CASE WHEN ?7 = 'done' THEN ?14 ELSE NULL END, ?14, ?14)`)
      .bind(id, processId, contactId, conversationId, title, description, status, priority, assigneeId, dueAt, linkUrl, idempotencyKey, user.id, now).run();
  } catch (error) {
    if (idempotencyKey) {
      const existing = await env.DB.prepare("SELECT id FROM tasks WHERE idempotency_key = ?1").bind(idempotencyKey).first<{ id: string }>();
      if (existing) return json({ task: { id: existing.id }, alreadyExists: true });
    }
    throw error;
  }
  await audit(env, user, "task.create", "task", id, { status, priority, hasContact: Boolean(contactId), hasConversation: Boolean(conversationId) });
  return json({ task: { id } }, { status: 201 });
}

const AUTO_COMPLETED_NOTE = "Providência concluída automaticamente: todas as tarefas vinculadas foram finalizadas.";

/** Tarefa reaberta: desfaz só a baixa automática. Baixa dada por uma pessoa na intimação permanece. */
async function reopenPublicationsFromTask(env: AppEnv, user: SessionUser, taskId: string): Promise<void> {
  const links = await env.DB.prepare("SELECT publication_id AS publicationId FROM publication_tasks WHERE task_id = ?1").bind(taskId).all<{ publicationId: string }>();
  for (const { publicationId } of links.results) {
    const publication = await env.DB.prepare("SELECT operational_status AS status FROM judicial_publications WHERE id = ?1").bind(publicationId).first<{ status: string }>();
    if (publication?.status !== "completed") continue;
    // Última ação que mudou a situação (comentários, redistribuição e afins não contam).
    const last = await env.DB.prepare(`SELECT action_type AS actionType, observation FROM publication_actions
      WHERE publication_id = ?1 AND (action_type IN ('completed', 'read') OR (action_type = 'status' AND situation IS NOT NULL))
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).bind(publicationId).first<{ actionType: string; observation: string | null }>();
    if (last?.actionType !== "completed" || last.observation !== AUTO_COMPLETED_NOTE) continue;
    await env.DB.prepare("UPDATE judicial_publications SET operational_status = 'action_started', updated_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), publicationId).run();
    await env.DB.prepare(`INSERT INTO publication_actions (id, publication_id, actor_id, action_type, situation, observation)
      VALUES (?1, ?2, ?3, 'status', 'action_started', ?4)`)
      .bind(crypto.randomUUID(), publicationId, user.id, "Providência reaberta: uma tarefa vinculada a esta intimação voltou a ficar pendente.").run();
  }
}

async function syncPublicationStatusFromTask(env: AppEnv, user: SessionUser, taskId: string): Promise<void> {
  const links = await env.DB.prepare("SELECT publication_id AS publicationId FROM publication_tasks WHERE task_id = ?1").bind(taskId).all<{ publicationId: string }>();
  for (const link of links.results) {
    const publicationId = link.publicationId;
    const pending = await env.DB.prepare(`SELECT 1 FROM publication_tasks pt JOIN tasks t ON t.id = pt.task_id
      WHERE pt.publication_id = ?1 AND t.status NOT IN ('done', 'cancelled') LIMIT 1`).bind(publicationId).first();
    const publication = await env.DB.prepare("SELECT operational_status AS status FROM judicial_publications WHERE id = ?1").bind(publicationId).first<{ status: string }>();
    if (!publication) continue;
    const now = new Date().toISOString();
    if (!pending && publication.status !== "completed") {
      await env.DB.prepare("UPDATE judicial_publications SET operational_status = 'completed', updated_at = ?1 WHERE id = ?2").bind(now, publicationId).run();
      await env.DB.prepare(`INSERT INTO publication_actions (id, publication_id, actor_id, action_type, situation, observation)
        VALUES (?1, ?2, ?3, 'completed', 'completed', ?4)`)
        .bind(crypto.randomUUID(), publicationId, user.id, AUTO_COMPLETED_NOTE).run();
    } else if (pending && (publication.status === "new" || publication.status === "in_analysis")) {
      await env.DB.prepare("UPDATE judicial_publications SET operational_status = 'action_started', updated_at = ?1 WHERE id = ?2").bind(now, publicationId).run();
      await env.DB.prepare(`INSERT INTO publication_actions (id, publication_id, actor_id, action_type, situation, observation)
        VALUES (?1, ?2, ?3, 'status', 'action_started', ?4)`)
        .bind(crypto.randomUUID(), publicationId, user.id, "Providência iniciada: uma tarefa vinculada a esta intimação foi concluída.").run();
    }
  }
}

export async function updateTask(request: Request, env: AppEnv, user: SessionUser, taskId: string): Promise<Response> {
  const row = await env.DB.prepare(`${taskSelect} WHERE t.id = ?1`).bind(taskId).first<TaskRow>();
  if (!row) throw new HttpError("Tarefa não encontrada.", 404);
  const input = await readJson<{ title?: unknown; description?: unknown; status?: unknown; priority?: unknown; assigneeId?: unknown; dueAt?: unknown; contactId?: unknown; conversationId?: unknown; processId?: unknown; linkUrl?: unknown }>(request);
  const title = input.title === undefined ? row.title : cleanText(input.title, 240, true)!;
  const description = input.description === undefined ? row.description : cleanText(input.description, 4000);
  const status = taskStatus(input.status, row.status);
  const priority = taskPriority(input.priority, row.priority);
  const assigneeId = input.assigneeId === undefined ? row.assigneeId : cleanText(input.assigneeId, 160);
  const dueAt = input.dueAt === undefined ? row.dueAt : dateValue(input.dueAt);
  const contactId = input.contactId === undefined ? row.contactId : cleanText(input.contactId, 160);
  const requestedConversationId = input.conversationId === undefined ? row.conversationId : cleanText(input.conversationId, 160);
  const conversationId = requestedConversationId ? (await resolveConversationChannel(env, requestedConversationId)).conversationId : null;
  const processId = input.processId === undefined ? row.processId : cleanText(input.processId, 160);
  const linkUrl = input.linkUrl === undefined ? row.linkUrl : linkUrlValue(input.linkUrl);
  await validateTaskReferences(env, { assigneeId, contactId, conversationId, processId });
  const now = new Date().toISOString();
  await env.DB.prepare(`UPDATE tasks SET title = ?1, description = ?2, status = ?3, priority = ?4, assignee_id = ?5, due_at = ?6,
    contact_id = ?7, conversation_id = ?8, process_id = ?9, link_url = ?10, completed_at = CASE WHEN ?3 = 'done' THEN COALESCE(completed_at, ?11) ELSE NULL END, updated_at = ?11 WHERE id = ?12`)
    .bind(title, description, status, priority, assigneeId, dueAt, contactId, conversationId, processId, linkUrl, now, taskId).run();
  await audit(env, user, "task.update", "task", taskId, { status, priority });
  if (status === "done") await syncPublicationStatusFromTask(env, user, taskId);
  else if (row.status === "done" && status !== "cancelled") await reopenPublicationsFromTask(env, user, taskId);
  return json({ ok: true });
}

/**
 * Conclui a tarefa que veio de uma intimação junto com o relatório da providência (o que foi feito, quando, situação, protocolo, retorno).
 * A situação escolhida vale para a intimação: só "Demanda resolvida" a leva para Concluídas.
 */
export async function completeTaskProvidence(request: Request, env: AppEnv, user: SessionUser, taskId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT id, title, status FROM tasks WHERE id = ?1").bind(taskId).first<{ id: string; title: string; status: string }>();
  if (!row) throw new HttpError("Tarefa não encontrada.", 404);
  const links = await env.DB.prepare("SELECT publication_id AS publicationId FROM publication_tasks WHERE task_id = ?1").bind(taskId).all<{ publicationId: string }>();
  if (!links.results.length) throw new HttpError("Esta tarefa não está ligada a uma intimação.", 422);
  const input = await readJson<ProvidenceCompletionInput>(request);
  const statuses: string[] = [];
  for (const { publicationId } of links.results) {
    statuses.push(await applyProvidenceCompletion(env, user, publicationId, input, `Registrado por ${user.name} ao concluir a tarefa "${row.title}".`));
  }
  const stamp = new Date().toISOString();
  await env.DB.prepare("UPDATE tasks SET status = 'done', completed_at = COALESCE(completed_at, ?1), updated_at = ?1 WHERE id = ?2").bind(stamp, taskId).run();
  await audit(env, user, "task.update", "task", taskId, { status: "done", providence: true });
  return json({ ok: true, publicationStatus: statuses[0] ?? null });
}

export async function deleteTask(env: AppEnv, user: SessionUser, taskId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT id FROM tasks WHERE id = ?1").bind(taskId).first();
  if (!row) throw new HttpError("Tarefa não encontrada.", 404);
  // Guarda uma cópia para o histórico do processo: a tarefa sai das listas de Tarefas, mas não some do processo.
  await env.DB.prepare(`INSERT OR REPLACE INTO deleted_tasks (id, process_id, title, description, status, priority, due_at, assignee_name, created_by_name, created_at, completed_at, deleted_at, deleted_by_name)
    SELECT t.id, t.process_id, t.title, t.description, t.status, t.priority, t.due_at, a.name, creator.name, t.created_at, t.completed_at, ?2, ?3
    FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users creator ON creator.id = t.created_by WHERE t.id = ?1 AND t.process_id IS NOT NULL`)
    .bind(taskId, new Date().toISOString(), user.name).run();
  await env.DB.prepare("DELETE FROM tasks WHERE id = ?1").bind(taskId).run();
  await audit(env, user, "task.delete", "task", taskId, {});
  return json({ ok: true });
}

function legalNotificationPhoneCandidates(phone: string): string[] {
  const normalized = normalizeZApiRecipient(phone);
  if (normalized.endsWith("@lid")) return [normalized];
  const candidates = [normalized];
  if (normalized.startsWith("55")) candidates.push(normalized.slice(2));
  else candidates.push(`55${normalized}`);
  return [...new Set(candidates)];
}

async function findOrCreateLegalConversation(env: AppEnv, phone: string, name: string): Promise<{ id: string; phone: string }> {
  const candidates = legalNotificationPhoneCandidates(phone);
  const placeholders = candidates.map((_, index) => `?${index + 1}`).join(", ");
  const contact = await env.DB.prepare(`SELECT id, phone FROM contacts
    WHERE phone IN (${placeholders}) ORDER BY CASE phone WHEN ?${candidates.length + 1} THEN 0 ELSE 1 END LIMIT 1`)
    .bind(...candidates, candidates[0]).first<{ id: string; phone: string }>();
  if (contact) {
    const existing = await env.DB.prepare("SELECT id FROM conversations WHERE contact_id = ?1").bind(contact.id).first<{ id: string }>();
    if (existing) {
      await ensureConversationChannel(env, existing.id, contact.id, "env-default");
      return { id: existing.id, phone: contact.phone };
    }
  }

  const contactId = contact?.id ?? crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const contactPhone = contact?.phone ?? candidates[0];
  const statements = [];
  // Nome informado por quem criou a tarefa: é da equipe, não pode ser trocado pelo nome do WhatsApp.
  if (!contact) statements.push(env.DB.prepare("INSERT INTO contacts (id, phone, name, name_source) VALUES (?1, ?2, ?3, 'team')").bind(contactId, contactPhone, name));
  statements.push(env.DB.prepare("INSERT INTO conversations (id, contact_id) VALUES (?1, ?2)").bind(conversationId, contactId));
  await env.DB.batch(statements);
  await ensureConversationChannel(env, conversationId, contactId, "env-default");
  return { id: conversationId, phone: contactPhone };
}

async function recordLegalNotification(env: AppEnv, conversationId: string, senderId: string, body: string,
  status: "sending" | "sent" | "failed", createdAt: string, providerMessageId: string | null, recipientPhone: string | null,
  errorMessage: string | null): Promise<string> {
  const id = crypto.randomUUID();
  const channel = await resolveConversationChannel(env, conversationId);
  await env.DB.prepare(`INSERT INTO messages
    (id, conversation_id, channel_id, sender_user_id, direction, type, body, status, zapi_message_id, recipient_phone, error_message, zapi_instance_ref, created_at)
    VALUES (?1, ?2, ?3, ?4, 'outbound', 'text', ?5, ?6, ?7, ?8, ?9, ?10, ?11)`)
    .bind(id, channel.conversationId, channel.channelId, senderId, body, status, providerMessageId, recipientPhone, errorMessage, channel.instanceRef, createdAt).run();
  await env.DB.prepare("UPDATE conversation_channels SET last_message_at = ?1, updated_at = ?1 WHERE id = ?2")
    .bind(createdAt, channel.channelId).run();
  return id;
}

async function updateLegalNotification(env: AppEnv, messageId: string, status: "sent" | "failed",
  providerMessageId: string | null, recipientPhone: string | null, errorMessage: string | null): Promise<void> {
  await env.DB.prepare("UPDATE messages SET status = ?1, zapi_message_id = ?2, recipient_phone = ?3, error_message = ?4 WHERE id = ?5")
    .bind(status, providerMessageId, recipientPhone, errorMessage, messageId).run();
}

async function broadcastLegalNotification(env: AppEnv, conversationId: string, messageId: string): Promise<void> {
  const row = await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1`).bind(messageId).first<StoredMessageRow>();
  if (row) await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "message.new", message: presentMessage(row) });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
}

export type ProtocolOwner = { id: string; name: string; viaRotation: boolean; position: number | null };
const ROTATION_BLOCK = 5;

/** Nome curto e legível (o cadastro guarda o nome completo, às vezes em maiúsculas). */
function shortPersonName(name: string): string {
  return name.toLowerCase().includes("karin") ? "Dra. Kariny" : name.trim().split(/\s+/)[0].toLowerCase().replace(/^./, (char) => char.toUpperCase());
}

/**
 * Quem ajuíza o processo (tarefa "Dar entrada no processo"): SEMPRE o rodízio da equipe do protocolo, em blocos de 5 processos por pessoa, na
 * ordem de legal_protocol_team.position (Rodrigo, Andrezza, Cellyne) e depois recomeça o ciclo. A Dra. Kariny não recebe a tarefa: ela é avisada
 * (WhatsApp e chat interno) de quem ficou com o processo. Sem equipe cadastrada, a tarefa fica com a Dra. Kariny.
 */
export async function pickProtocolOwner(env: AppEnv, kariny: { id: string; name: string }): Promise<ProtocolOwner> {
  const fallback: ProtocolOwner = { id: kariny.id, name: kariny.name, viaRotation: false, position: null };
  const team = await env.DB.prepare(`SELECT u.id, u.name FROM legal_protocol_team t JOIN users u ON u.id = t.user_id
    WHERE u.active = 1 AND u.email_verified = 1 AND u.id <> ?1 ORDER BY t.position, u.name COLLATE NOCASE`).bind(kariny.id).all<{ id: string; name: string }>();
  const members = team.results ?? [];
  if (!members.length) return fallback;
  const given = await env.DB.prepare("SELECT COUNT(*) AS total FROM legal_protocol_assignments").first<{ total: number }>();
  const total = Number(given?.total ?? 0);
  const member = members[Math.floor(total / ROTATION_BLOCK) % members.length];
  return { id: member.id, name: member.name, viaRotation: true, position: (total % ROTATION_BLOCK) + 1 };
}

/**
 * Avisa a equipe do protocolo no chat interno (uma vez por tarefa): marca quem protocola, informa a tarefa criada
 * e se a documentação do cliente já está no Drive. Independe do WhatsApp: se ele falhar, a equipe ainda é avisada.
 */
async function announceContractToTeam(env: AppEnv, user: SessionUser, info: { conversationId: string; channelId: string; contactId: string; contactName: string; taskId: string; assignee: { id: string; name: string }; owner: ProtocolOwner; contracts: number }): Promise<void> {
  try {
    const done = await env.DB.prepare(`SELECT id FROM audit_logs WHERE action = 'legal.contract.team_notice' AND entity_type = 'conversation' AND entity_id = ?1 AND metadata_json LIKE ?2 LIMIT 1`)
      .bind(info.conversationId, `%"taskId":"${info.taskId}"%`).first();
    if (done) return;
    const docs = await env.DB.prepare("SELECT COUNT(*) AS total FROM contact_documents WHERE contact_id = ?1").bind(info.contactId).first<{ total: number }>();
    const total = Number(docs?.total ?? 0);
    const shortName = shortPersonName;
    // Mensagem do sistema: uma informação por linha, sem links.
    const lines = [
      "📄 CONTRATO ASSINADO",
      `Cliente: ${info.contactName}`,
      "",
      "⚖️ Tem processo para ajuizar.",
      info.owner.viaRotation ? `👤 Ajuizar: ${shortName(info.owner.name)} (processo ${info.owner.position} de ${ROTATION_BLOCK} dela(e) neste ciclo)` : `👤 Responsável: ${shortName(info.owner.name)}`,
      "✅ Tarefa: Dar entrada no processo",
      "📍 Situação: aguardando protocolo (Jurídico)",
      // Ao marcar "Contrato assinado" a documentação já está na pasta do Drive do cliente (regra da operação): sem alarme falso.
      total > 0 ? `📁 Documentação: já está na pasta do Drive (${total} arquivo${total === 1 ? "" : "s"})` : "📁 Documentação: já está na pasta do Drive do cliente",
      ...(info.contracts > 1 ? [`📑 Contratos assinados: ${info.contracts}`] : []),
    ];
    // Marca quem vai ajuizar e a Dra. Kariny (que recebe a comunicação e o nome de quem ficou com o processo).
    await postSystemNotice(env, lines.join("\n"), [...new Set([info.assignee.id, info.owner.id])]);
    await audit(env, user, "legal.contract.team_notice", "conversation", info.conversationId, { taskId: info.taskId, documents: total });
  } catch (reason) {
    console.error(JSON.stringify({ event: "contract.team_notice.failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
}

export async function forwardContractToLegal(env: AppEnv, user: SessionUser, conversationId: string, note?: string | null): Promise<Response> {
  const phone = cleanText(await getApiHubSecret(env, "KARINY_WHATSAPP_PHONE"), 40);
  if (!phone) throw new HttpError("O WhatsApp da Dra. Kariny ainda não está configurado.", 503);
  const assignee = await env.DB.prepare(`SELECT id, name FROM users
    WHERE active = 1 AND email_verified = 1 AND role = 'admin'
      AND (lower(name) LIKE '%karin%' OR lower(email) LIKE '%karin%')
    ORDER BY name COLLATE NOCASE LIMIT 1`).first<{ id: string; name: string }>();
  if (!assignee) throw new HttpError("A conta institucional da Dra. Kariny não foi encontrada.", 503);
  const conversation = await env.DB.prepare(`SELECT ch.id, ch.conversation_id AS parentId, ch.contact_id AS contactId, ch.instance_ref AS instanceRef, COALESCE(NULLIF(TRIM(ct.name), ''), ct.phone) AS contactName, ct.phone AS contactPhone
    FROM conversation_channels ch JOIN contacts ct ON ct.id = ch.contact_id WHERE ch.id = ?1`).bind(conversationId)
    .first<{ id: string; parentId: string; contactId: string; instanceRef: string; contactName: string; contactPhone: string }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  const storedConversationId = conversation.parentId;

  const soleProcess = await env.DB.prepare(`SELECT MIN(lp.id) AS id, COUNT(DISTINCT lp.id) AS total
    FROM legal_processes lp JOIN process_parties pp ON pp.process_id = lp.id
    WHERE pp.contact_id = ?1 AND pp.role = 'client' AND lp.status = 'active'`).bind(conversation.contactId).first<{ id: string | null; total: number }>();
  const processId = Number(soleProcess?.total ?? 0) === 1 ? soleProcess?.id ?? null : null;

  const attendantNote = cleanText(note, 2000) || null;
  const title = `Dar entrada no processo — ${conversation.contactName}`;
  const description = `Contrato assinado pelo cliente ${conversation.contactName}. Telefone: ${conversation.contactPhone}. Próximo passo: dar entrada no processo e registrar o andamento no Karrer.${attendantNote ? `\n\nObservação do atendente: ${attendantNote}` : ""}`;
  const previousTitle = `Elaborar contrato — ${conversation.contactName}`;
  const signedContracts = (await contractCounts(env, conversation.id)).signed ?? 1;
  const quantityLine = signedContracts > 1 ? `\nContratos assinados: ${signedContracts}` : "";
  const baseMessage = `Olá, Dra. Kariny!\n\nCliente: ${conversation.contactName}\nTelefone: ${conversation.contactPhone}\n\nO contrato foi assinado. Próximo passo: dar entrada no processo. A tarefa já foi encaminhada para você no Karrer.${attendantNote ? `\n\nObservação do atendente:\n${attendantNote}` : ""}`;
  let message = `Olá, Dra. Kariny!\n\nCliente: ${conversation.contactName}\nTelefone: ${conversation.contactPhone}${quantityLine}\n\nO contrato foi assinado. Próximo passo: dar entrada no processo. A tarefa já foi encaminhada para você no Karrer.${attendantNote ? `\n\nObservação do atendente:\n${attendantNote}` : ""}`;
  const legacyMessage = `Olá, Dra. Kariny! O contrato de ${conversation.contactName} foi assinado. Próximo passo: dar entrada no processo. A tarefa já foi encaminhada para você no Karrer.`;
  // A tarefa pode já ter sido redistribuída pela Dra. Kariny: procura por conversa e título, sem exigir o mesmo responsável.
  const existingTask = await env.DB.prepare(`SELECT t.id, t.assignee_id AS assigneeId, u.name AS assigneeName FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
    WHERE t.conversation_id = ?1 AND t.title IN (?2, ?3) AND t.status IN ('todo', 'in_progress')
    ORDER BY t.created_at DESC LIMIT 1`).bind(storedConversationId, title, previousTitle).first<{ id: string; assigneeId: string | null; assigneeName: string | null }>();
  let taskId = existingTask?.id ?? null;
  let owner: ProtocolOwner = existingTask ? { id: existingTask.assigneeId ?? assignee.id, name: existingTask.assigneeName ?? assignee.name, viaRotation: false, position: null } : await pickProtocolOwner(env, assignee);
  // A Dra. Kariny recebe a comunicação e o nome de quem ficou com o processo (a tarefa de ajuizamento vai para a equipe do protocolo).
  const ownerFirst = shortPersonName(owner.name);
  const kariMessage = (position: string) => `Olá, Dra. Kariny!\n\nCliente: ${conversation.contactName}\nTelefone: ${conversation.contactPhone}${quantityLine}\n\nO contrato foi assinado.\n⚖️ Encaminhado para ajuizar: *${ownerFirst}*${position}\nA tarefa de ajuizamento já foi criada no Karrer para ${ownerFirst}.${attendantNote ? `\n\nObservação do atendente:\n${attendantNote}` : ""}`;
  const stableMessage = kariMessage("");
  message = kariMessage(owner.viaRotation && owner.position ? ` (processo ${owner.position} de ${ROTATION_BLOCK} dela(e) neste ciclo)` : "");
  if (taskId) {
    await env.DB.prepare("UPDATE tasks SET title = ?1, description = ?2, process_id = COALESCE(process_id, ?3), updated_at = ?4 WHERE id = ?5")
      .bind(title, description, processId, new Date().toISOString(), taskId).run();
  } else {
    taskId = crypto.randomUUID();
    const now = new Date().toISOString();
    await env.DB.prepare(`INSERT INTO tasks (id, process_id, contact_id, conversation_id, title, description, status, priority, assignee_id, due_at, created_by, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'todo', 'high', ?7, NULL, ?8, ?9, ?9)`)
      .bind(taskId, processId, conversation.contactId, storedConversationId, title, description, owner.id, user.id, now).run();
    if (owner.viaRotation) await env.DB.prepare("INSERT INTO legal_protocol_assignments (id, task_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4)").bind(crypto.randomUUID(), taskId, owner.id, now).run();
    await audit(env, user, "task.create", "task", taskId, { status: "todo", priority: "high", source: "contract_signed", hasContact: true, hasConversation: true, ...(owner.viaRotation ? { rotation: true, assigneeId: owner.id } : {}) });
  }

  const existingReferral = await env.DB.prepare(`SELECT id FROM legal_referrals
    WHERE conversation_id = ?1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1`).bind(storedConversationId).first<{ id: string }>();
  const referralNow = new Date().toISOString();
  if (existingReferral) {
    await env.DB.prepare("UPDATE legal_referrals SET task_id = ?1, message = COALESCE(?2, message), updated_at = ?3 WHERE id = ?4")
      .bind(taskId, attendantNote, referralNow, existingReferral.id).run();
  } else {
    await env.DB.prepare(`INSERT INTO legal_referrals (id, conversation_id, contact_id, task_id, message, status, created_by, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7, ?7)`)
      .bind(crypto.randomUUID(), storedConversationId, conversation.contactId, taskId, attendantNote, user.id, referralNow).run();
  }

  await announceContractToTeam(env, user, { conversationId: storedConversationId, channelId: conversation.id, contactId: conversation.contactId, contactName: conversation.contactName, taskId, assignee, owner, contracts: signedContracts });

  const marker = await env.DB.prepare(`SELECT id FROM audit_logs
    WHERE action = 'legal.contract.forward.message' AND entity_type = 'conversation' AND entity_id = ?1
      AND metadata_json LIKE ?2 LIMIT 1`).bind(storedConversationId, `%"taskId":"${taskId}"%`).first<{ id: string }>();
  if (!marker) {
    const recipientConversation = await findOrCreateLegalConversation(env, phone, assignee.name);
    const createdAt = new Date().toISOString();
    const messageId = await recordLegalNotification(env, recipientConversation.id, user.id, message, "sending", createdAt, null, null, null);
    try {
      const sent = await sendTextDetailed(env, phone, message);
      await updateLegalNotification(env, messageId, "sent", sent.messageId, sent.recipientPhone, null);
      await audit(env, user, "legal.contract.forward.message", "conversation", storedConversationId, { taskId, assigneeId: assignee.id, messageId });
    } catch (reason) {
      const errorMessage = reason instanceof Error ? reason.message : "Falha no envio";
      await updateLegalNotification(env, messageId, "failed", null, null, errorMessage);
      await broadcastLegalNotification(env, recipientConversation.id, messageId);
      throw reason;
    }
    await broadcastLegalNotification(env, recipientConversation.id, messageId);
  } else {
    const recipientConversation = await findOrCreateLegalConversation(env, phone, assignee.name);
    const existingMessage = await env.DB.prepare(`SELECT id FROM messages
      WHERE conversation_id = ?1 AND direction = 'outbound' AND type = 'text' AND body IN (?2, ?3, ?4, ?5)
      ORDER BY created_at DESC LIMIT 1`).bind(recipientConversation.id, message, legacyMessage, baseMessage, stableMessage).first<{ id: string }>();
    if (!existingMessage) {
      const messageId = await recordLegalNotification(env, recipientConversation.id, user.id, legacyMessage, "sent", new Date().toISOString(), null, null, null);
      await broadcastLegalNotification(env, recipientConversation.id, messageId);
    }
  }
  await notifyAlysson(env, user, { conversationId: storedConversationId, taskId, contactName: conversation.contactName, contactPhone: conversation.contactPhone, instanceRef: conversation.instanceRef, contracts: signedContracts });
  return json({ ok: true, taskId, assigneeId: assignee.id, assigneeName: assignee.name, notified: true });
}

/**
 * Cobre contratos de HOJE (Manaus), do tráfego, que foram encaminhados à Dra. Kariny e ainda não geraram o aviso ao Dr. Alysson (por exemplo,
 * assinados antes de o aviso existir ou com o telefone dele ainda não cadastrado). Roda no cron de hora em hora; não repete (marcador por tarefa).
 */
export async function sendMissedAlyssonNotices(env: AppEnv): Promise<number> {
  const since = `${manausDay()}T04:00:00.000Z`;
  const rows = await env.DB.prepare(`SELECT r.conversation_id AS conversationId, r.task_id AS taskId, r.created_by AS createdBy, ch.id AS channelId, ch.instance_ref AS instanceRef,
      COALESCE(NULLIF(TRIM(ct.name), ''), ct.phone) AS contactName, ct.phone AS contactPhone
    FROM legal_referrals r JOIN contacts ct ON ct.id = r.contact_id JOIN conversation_channels ch ON ch.conversation_id = r.conversation_id AND ch.contact_id = r.contact_id
    WHERE r.created_at >= ?1 AND r.task_id IS NOT NULL AND ch.instance_ref = 'env-default'
      AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.action = 'legal.contract.alysson.message' AND a.entity_id = r.conversation_id AND a.metadata_json LIKE '%"taskId":"' || r.task_id || '"%')`)
    .bind(since).all<{ conversationId: string; taskId: string; createdBy: string; channelId: string; instanceRef: string; contactName: string; contactPhone: string }>();
  let sent = 0;
  for (const row of rows.results ?? []) {
    const contracts = (await contractCounts(env, row.channelId)).signed ?? 1;
    await notifyAlysson(env, { id: row.createdBy, name: "Sistema Karrer" } as SessionUser, { conversationId: row.conversationId, taskId: row.taskId, contactName: row.contactName, contactPhone: row.contactPhone, instanceRef: row.instanceRef, contracts });
    const done = await env.DB.prepare("SELECT 1 AS ok FROM audit_logs WHERE action = 'legal.contract.alysson.message' AND entity_id = ?1 AND metadata_json LIKE ?2 LIMIT 1").bind(row.conversationId, `%"taskId":"${row.taskId}"%`).first();
    if (done) sent += 1;
  }
  return sent;
}

/**
 * O Dr. Alysson recebe só o essencial: o cliente DO TRÁFEGO assinou o contrato e já foi encaminhado à Dra. Kariny. Uma vez por tarefa; se falhar,
 * não derruba o aviso da Dra. Kariny (fica no registro e é tentado de novo na próxima vez).
 */
async function notifyAlysson(env: AppEnv, user: SessionUser, info: { conversationId: string; taskId: string; contactName: string; contactPhone: string; instanceRef: string; contracts: number }): Promise<void> {
  if (info.instanceRef !== "env-default") return;
  try {
    const phone = cleanText(await getApiHubSecret(env, "ALYSSON_WHATSAPP_PHONE"), 40);
    if (!phone) { console.error(JSON.stringify({ event: "contract.alysson_notice.skipped", reason: "ALYSSON_WHATSAPP_PHONE ausente" })); return; }
    const done = await env.DB.prepare(`SELECT id FROM audit_logs WHERE action = 'legal.contract.alysson.message' AND entity_type = 'conversation' AND entity_id = ?1 AND metadata_json LIKE ?2 LIMIT 1`)
      .bind(info.conversationId, `%"taskId":"${info.taskId}"%`).first();
    if (done) return;
    const text = `Olá, Dr. Alysson!\n\n📄 Contrato assinado (Tráfego)\nCliente: ${info.contactName}\nTelefone: ${info.contactPhone}${info.contracts > 1 ? `\nContratos assinados: ${info.contracts}` : ""}\n\nJá foi encaminhado para a Dra. Kariny dar entrada no processo.`;
    const recipientConversation = await findOrCreateLegalConversation(env, phone, "Dr. Alysson");
    const messageId = await recordLegalNotification(env, recipientConversation.id, user.id, text, "sending", new Date().toISOString(), null, null, null);
    try {
      const sent = await sendTextDetailed(env, phone, text);
      await updateLegalNotification(env, messageId, "sent", sent.messageId, sent.recipientPhone, null);
      await audit(env, user, "legal.contract.alysson.message", "conversation", info.conversationId, { taskId: info.taskId, messageId });
    } catch (reason) {
      await updateLegalNotification(env, messageId, "failed", null, null, reason instanceof Error ? reason.message : "Falha no envio");
      throw reason;
    } finally { await broadcastLegalNotification(env, recipientConversation.id, messageId); }
  } catch (reason) {
    console.error(JSON.stringify({ event: "contract.alysson_notice.failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
}
