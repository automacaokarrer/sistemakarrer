import { HttpError, cleanText, json, normalizePhone, phoneIdentity, readJson } from "./http";
import type { AppEnv, SessionUser } from "./types";
import { fetchContactProfilePicture, sendMedia, sendTextDetailed } from "./zapi";
import { isZApiLid } from "./recipient-safety";
import { INBOX_ROOM } from "./realtime";
import { scheduleHumanConversationMemory, scheduleHumanConversationMemoryFlush } from "./luna-passive";
import { linkOrphanPartiesToContact, parseProcessTypeDetails, processTypeDetailsJson, processTypeValue } from "./process-type";
import { parseServiceAreaDetails, serviceAreaDetailsJson, serviceAreaValue } from "./service-area";

type Classification = "hot" | "warm" | "cold";
export type ServiceStatus = "new" | "in_progress" | "waiting_customer" | "resolved";
export type LeadStage = "documentation_received" | "awaiting_contract" | "awaiting_declaration" | "contract_received" | "contract_signed" | "not_viable";
const leadStageValues = new Set<LeadStage>([
  "documentation_received", "awaiting_contract", "awaiting_declaration",
  "contract_received", "contract_signed", "not_viable",
]);

interface ConversationRow {
  id: string;
  contactId: string;
  createdAt: string;
  name: string | null;
  phone: string;
  bank: string | null;
  stage: string;
  classification: Classification;
  score: number;
  lastMessage: string | null;
  lastMessageType: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  online: number;
  lastSeenAt: string | null;
  assigneeName: string | null;
  assigneeId: string | null;
  avatarUrl: string;
  waitingSince: string | null;
  serviceStatus: ServiceStatus;
  firstResponseMinutes: number | null;
  firstResponderId: string | null;
  firstResponderName: string | null;
  lunaAutonomousEnabled: number;
  archived: number;
}

export interface MessageRow {
  id: string;
  conversationId: string;
  direction: "inbound" | "outbound";
  type: "text" | "image" | "audio" | "video" | "document";
  body: string | null;
  mediaKey: string | null;
  fileName: string | null;
  duration: number | null;
  status: "sending" | "sent" | "delivered" | "read" | "received" | "failed";
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  recipientMismatch: boolean;
  canEdit: boolean;
  canDelete: boolean;
  senderUserId: string | null;
  senderName: string | null;
  senderAvatarUrl?: string | null;
}

export type StoredMessageRow = Omit<MessageRow, "recipientMismatch" | "canEdit" | "canDelete"> & { recipientMismatch: number; canEdit: number; canDelete: number };

export function presentMessage(row: StoredMessageRow): MessageRow {
  return { ...row, recipientMismatch: Boolean(row.recipientMismatch), canEdit: Boolean(row.canEdit), canDelete: Boolean(row.canDelete) };
}

const firstResponseJoins = `LEFT JOIN messages firstInbound ON firstInbound.id = (
    SELECT id FROM messages WHERE conversation_id = c.id AND direction = 'inbound' ORDER BY created_at, id LIMIT 1)
  LEFT JOIN messages firstReply ON firstReply.id = (
    SELECT id FROM messages WHERE conversation_id = c.id AND direction = 'outbound'
      AND sender_user_id IS NOT NULL AND status IN ('sent', 'delivered', 'read')
      AND created_at > firstInbound.created_at ORDER BY created_at, id LIMIT 1)`;

function conversationSelect(userId?: string): string {
  const archiveField = userId ? "CASE WHEN EXISTS (SELECT 1 FROM conversation_archives ca WHERE ca.conversation_id = c.id AND ca.user_id = ?1) THEN 1 ELSE 0 END AS archived" : "0 AS archived";
  return `SELECT c.id, c.contact_id AS contactId, c.created_at AS createdAt, COALESCE(ct.name, ct.phone) AS name,
  ct.phone, ct.bank, c.stage, c.classification, c.score, c.last_message_at AS lastMessageAt,
  c.unread_count AS unreadCount, c.online, c.last_seen_at AS lastSeenAt, c.waiting_since AS waitingSince, c.service_status AS serviceStatus, c.assignee_id AS assigneeId, u.name AS assigneeName,
  c.luna_autonomous_enabled AS lunaAutonomousEnabled,
  ROUND((julianday(firstReply.created_at) - julianday(firstInbound.created_at)) * 1440, 2) AS firstResponseMinutes,
  firstReply.sender_user_id AS firstResponderId, responder.name AS firstResponderName,
  (SELECT CASE WHEN m.deleted_at IS NOT NULL THEN 'Mensagem apagada' ELSE m.body END FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS lastMessage,
  (SELECT m.type FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS lastMessageType,
  ${archiveField}
  FROM conversations c JOIN contacts ct ON ct.id = c.contact_id LEFT JOIN users u ON u.id = c.assignee_id
  ${firstResponseJoins} LEFT JOIN users responder ON responder.id = firstReply.sender_user_id`;
}

export const messageSelect = `SELECT messages.id, conversation_id AS conversationId, direction, type, body,
  media_key AS mediaKey, file_name AS fileName, duration, status, messages.created_at AS createdAt,
  edited_at AS editedAt, deleted_at AS deletedAt,
  CASE WHEN recipient_mismatch_at IS NOT NULL THEN 1 ELSE 0 END AS recipientMismatch,
  CASE WHEN direction = 'outbound' AND type = 'text' AND deleted_at IS NULL
    AND recipient_mismatch_at IS NULL AND zapi_message_id IS NOT NULL AND recipient_phone IS NOT NULL AND recipient_phone NOT LIKE '%@lid'
    AND status IN ('sent', 'delivered', 'read')
    AND julianday('now') - julianday(messages.created_at) BETWEEN 0 AND 15.0 / 1440
    THEN 1 ELSE 0 END AS canEdit,
  CASE WHEN direction = 'outbound' AND deleted_at IS NULL
    AND recipient_mismatch_at IS NULL AND zapi_message_id IS NOT NULL AND recipient_phone IS NOT NULL AND recipient_phone NOT LIKE '%@lid'
    AND status IN ('sent', 'delivered', 'read')
    AND julianday('now') - julianday(messages.created_at) BETWEEN 0 AND 2
    THEN 1 ELSE 0 END AS canDelete,
  sender_user_id AS senderUserId, sender.name AS senderName,
  CASE WHEN sender.avatar_key IS NOT NULL THEN '/api/chat/users/' || sender_user_id || '/avatar' ELSE NULL END AS senderAvatarUrl
  FROM messages LEFT JOIN users sender ON sender.id = messages.sender_user_id`;

export function classification(value: unknown): Classification {
  if (value === "hot" || value === "warm" || value === "cold") return value;
  throw new HttpError("Classificação inválida.", 422);
}

export function leadStage(value: unknown): LeadStage {
  if (typeof value === "string" && leadStageValues.has(value as LeadStage)) return value as LeadStage;
  throw new HttpError("Etapa do lead inválida.", 422);
}

export function conversationStatus(value: unknown): ServiceStatus {
  if (value === "new" || value === "in_progress" || value === "waiting_customer" || value === "resolved") return value;
  throw new HttpError("Status de atendimento inválido.", 422);
}

export async function audit(env: AppEnv, user: SessionUser | null, action: string, entityType: string, entityId: string | null, metadata?: unknown): Promise<void> {
  await env.DB.prepare("INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, metadata_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(crypto.randomUUID(), user?.id ?? null, action, entityType, entityId, metadata ? JSON.stringify(metadata) : null).run();
}

export async function listConversations(env: AppEnv, url: URL, user?: SessionUser): Promise<Response> {
  const search = (url.searchParams.get("search") ?? "").trim();
  const kind = url.searchParams.get("classification");
  const requestedLimit = Number(url.searchParams.get("limit") ?? 100);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100) : 100;
  const before = url.searchParams.get("before");
  const bindings: Array<string | number> = user ? [user.id] : [];
  let selected = "SELECT c.id FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE 1 = 1";
  if (search) {
    selected += " AND (ct.name LIKE ? OR ct.phone LIKE ?)";
    const first = bindings.length + 1;
    selected = selected.replace("? OR ct.phone LIKE ?", `?${first} OR ct.phone LIKE ?${first + 1}`);
    bindings.push(`%${search}%`, `%${search}%`);
  }
  if (kind) {
    const parameter = bindings.length + 1;
    selected += ` AND c.classification = ?${parameter}`;
    bindings.push(classification(kind));
  }
  if (url.searchParams.get("unread") === "true") selected += " AND c.unread_count > 0";
  if (before) {
    const separator = before.lastIndexOf("|");
    if (separator < 1 || separator === before.length - 1) throw new HttpError("Cursor invÃ¡lido.", 422);
    const beforeAt = before.slice(0, separator);
    const beforeId = before.slice(separator + 1);
    const atParameter = bindings.length + 1;
    const idParameter = bindings.length + 2;
    selected += ` AND (COALESCE(c.last_message_at, c.created_at) < ?${atParameter}
      OR (COALESCE(c.last_message_at, c.created_at) = ?${atParameter} AND c.id < ?${idParameter}))`;
    bindings.push(beforeAt, beforeId);
  }
  selected += ` ORDER BY COALESCE(c.last_message_at, c.created_at) DESC, c.id DESC LIMIT ${limit + 1}`;
  const query = `${conversationSelect(user?.id)} WHERE c.id IN (${selected}) ORDER BY COALESCE(c.last_message_at, c.created_at) DESC, c.id DESC`;
  const prepared = env.DB.prepare(query);
  const result = await (bindings.length ? prepared.bind(...bindings) : prepared).all<ConversationRow>();
  const rows = result.results.slice(0, limit);
  const last = rows.at(-1);
  const hasMore = result.results.length > limit;
  const nextCursor = hasMore && last ? `${last.lastMessageAt ?? last.createdAt}|${last.id}` : null;
  return json({
    conversations: rows.map((row) => ({ ...row, name: row.name ?? row.phone, online: Boolean(row.online), lunaAutonomousEnabled: Boolean(row.lunaAutonomousEnabled), archived: Boolean(row.archived), avatarUrl: `/api/contacts/${row.contactId}/avatar` })),
    hasMore,
    nextCursor,
  });
}

export async function updateConversationArchive(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ archived?: unknown }>(request);
  if (typeof input.archived !== "boolean") throw new HttpError("Informe se a conversa deve ser arquivada.", 422);
  const conversation = await env.DB.prepare("SELECT id FROM conversations WHERE id = ?1").bind(conversationId).first<{ id: string }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  if (input.archived) {
    await env.DB.prepare(`INSERT INTO conversation_archives (conversation_id, user_id, archived_at)
      VALUES (?1, ?2, ?3)
      ON CONFLICT(conversation_id, user_id) DO UPDATE SET archived_at = excluded.archived_at`)
      .bind(conversationId, user.id, new Date().toISOString()).run();
  } else {
    await env.DB.prepare("DELETE FROM conversation_archives WHERE conversation_id = ?1 AND user_id = ?2").bind(conversationId, user.id).run();
  }
  await audit(env, user, input.archived ? "conversation.archive" : "conversation.unarchive", "conversation", conversationId);
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, archived: input.archived });
}

export async function getContactAvatar(env: AppEnv, contactId: string): Promise<Response> {
  const contact = await env.DB.prepare("SELECT phone, avatar_key AS avatarKey, avatar_checked_at AS avatarCheckedAt FROM contacts WHERE id = ?1")
    .bind(contactId).first<{ phone: string; avatarKey: string | null; avatarCheckedAt: string | null }>();
  if (!contact) throw new HttpError("Contato não encontrado.", 404);
  const cacheFresh = contact.avatarCheckedAt && Date.now() - new Date(contact.avatarCheckedAt).getTime() < 7 * 24 * 60 * 60 * 1000;
  let avatarKey = contact.avatarKey;
  if (!cacheFresh) {
    const checkedAt = new Date().toISOString();
    try {
      const picture = await fetchContactProfilePicture(env, contact.phone);
      if (picture) {
        avatarKey = `contact-avatars/${contactId}`;
        await env.MEDIA.put(avatarKey, picture.body, { httpMetadata: { contentType: picture.mime } });
        await env.DB.prepare("UPDATE contacts SET avatar_key = ?1, avatar_checked_at = ?2 WHERE id = ?3").bind(avatarKey, checkedAt, contactId).run();
      } else {
        await env.DB.prepare("UPDATE contacts SET avatar_checked_at = ?1 WHERE id = ?2").bind(checkedAt, contactId).run();
      }
    } catch {
      await env.DB.prepare("UPDATE contacts SET avatar_checked_at = ?1 WHERE id = ?2").bind(checkedAt, contactId).run();
    }
  }
  if (!avatarKey) throw new HttpError("Foto do contato indisponível.", 404);
  const object = await env.MEDIA.get(avatarKey);
  if (!object) throw new HttpError("Foto do contato indisponível.", 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "private, max-age=3600");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(object.body, { headers });
}

export async function listMessages(env: AppEnv, conversationId: string, url: URL): Promise<Response> {
  const requested = Number(url.searchParams.get("limit") ?? 40);
  const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 100) : 40;
  const before = url.searchParams.get("before");
  let statement: D1PreparedStatement;
  if (before) {
    const separator = before.lastIndexOf("|");
    if (separator < 1) throw new HttpError("Cursor inválido.", 422);
    const createdAt = before.slice(0, separator);
    const id = before.slice(separator + 1);
    statement = env.DB.prepare(`${messageSelect} WHERE conversation_id = ?1 AND (messages.created_at < ?2 OR (messages.created_at = ?2 AND messages.id < ?3)) ORDER BY messages.created_at DESC, messages.id DESC LIMIT ?4`)
      .bind(conversationId, createdAt, id, limit + 1);
  } else {
    statement = env.DB.prepare(`${messageSelect} WHERE conversation_id = ?1 ORDER BY messages.created_at DESC, messages.id DESC LIMIT ?2`).bind(conversationId, limit + 1);
  }
  const result = await statement.all<StoredMessageRow>();
  const hasMore = result.results.length > limit;
  const messages = result.results.slice(0, limit).reverse();
  const oldest = messages[0];
  return json({ messages: messages.map(presentMessage), hasMore, nextCursor: hasMore && oldest ? `${oldest.createdAt}|${oldest.id}` : null });
}

export async function listConversationNotes(env: AppEnv, conversationId: string): Promise<Response> {
  const result = await env.DB.prepare(`SELECT n.id, n.conversation_id AS conversationId, n.body, n.created_at AS createdAt,
      n.updated_at AS updatedAt, COALESCE(u.name, 'Sistema') AS authorName
    FROM notes n LEFT JOIN users u ON u.id = n.author_id
    WHERE n.conversation_id = ?1 ORDER BY n.created_at DESC LIMIT 200`).bind(conversationId).all();
  return json({ notes: result.results });
}

export interface ConversationTimelineRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadataJson: string | null;
  createdAt: string;
  actorName: string;
}

export async function conversationTimelineRows(env: AppEnv, conversationId: string): Promise<ConversationTimelineRow[]> {
  const result = await env.DB.prepare(`SELECT a.id, a.action, a.entity_type AS entityType, a.entity_id AS entityId,
      a.metadata_json AS metadataJson, a.created_at AS createdAt, COALESCE(u.name, 'Sistema') AS actorName
    FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
    WHERE (a.entity_type = 'conversation' AND a.entity_id = ?1)
      OR (a.entity_type = 'message' AND a.entity_id IN (SELECT id FROM messages WHERE conversation_id = ?1))
    ORDER BY a.created_at DESC LIMIT 300`).bind(conversationId).all<ConversationTimelineRow>();
  return result.results;
}

export async function listConversationTimeline(env: AppEnv, conversationId: string): Promise<Response> {
  return json({ timeline: await conversationTimelineRows(env, conversationId) });
}

interface AssignmentEventRow {
  id: string;
  conversationId: string;
  fromUserId: string | null;
  fromUserName: string | null;
  toUserId: string;
  toUserName: string;
  createdAt: string;
}

async function recordAssignmentEvent(env: AppEnv, conversationId: string, from: { id: string; name: string } | null, to: { id: string; name: string }): Promise<void> {
  const event: AssignmentEventRow = { id: crypto.randomUUID(), conversationId, fromUserId: from?.id ?? null, fromUserName: from?.name ?? null,
    toUserId: to.id, toUserName: to.name, createdAt: new Date().toISOString() };
  await env.DB.prepare(`INSERT INTO conversation_assignment_events (id, conversation_id, from_user_id, from_user_name, to_user_id, to_user_name, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`).bind(event.id, event.conversationId, event.fromUserId, event.fromUserName, event.toUserId, event.toUserName, event.createdAt).run();
  await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "conversation.assignment", event });
}

export async function listConversationAssignmentEvents(env: AppEnv, conversationId: string): Promise<Response> {
  const result = await env.DB.prepare(`SELECT id, conversation_id AS conversationId, from_user_id AS fromUserId, from_user_name AS fromUserName,
    to_user_id AS toUserId, to_user_name AS toUserName, created_at AS createdAt
    FROM conversation_assignment_events WHERE conversation_id = ?1 ORDER BY created_at ASC`).bind(conversationId).all<AssignmentEventRow>();
  return json({ events: result.results });
}

interface ConversationEntryEventRow {
  id: string;
  conversationId: string;
  userId: string;
  userName: string;
  createdAt: string;
}

export async function recordConversationEntry(env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const conversation = await env.DB.prepare("SELECT id FROM conversations WHERE id = ?1").bind(conversationId).first<{ id: string }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  const event: ConversationEntryEventRow = { id: crypto.randomUUID(), conversationId, userId: user.id, userName: user.name, createdAt: new Date().toISOString() };
  await env.DB.prepare(`INSERT INTO conversation_entry_events (id, conversation_id, user_id, user_name, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5)`).bind(event.id, event.conversationId, event.userId, event.userName, event.createdAt).run();
  await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "conversation.entry", event });
  return json({ ok: true, event });
}

export async function listConversationEntryEvents(env: AppEnv, conversationId: string): Promise<Response> {
  const result = await env.DB.prepare(`SELECT id, conversation_id AS conversationId, user_id AS userId, user_name AS userName, created_at AS createdAt
    FROM conversation_entry_events WHERE conversation_id = ?1 ORDER BY created_at ASC`).bind(conversationId).all<ConversationEntryEventRow>();
  return json({ events: result.results });
}

export async function markConversationRead(env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const updatedAt = new Date().toISOString();
  const readResult = await env.DB.prepare("UPDATE conversations SET unread_count = 0, waiting_since = NULL, service_status = CASE WHEN service_status = 'new' THEN 'in_progress' ELSE service_status END, updated_at = ?1 WHERE id = ?2")
    .bind(updatedAt, conversationId).run();
  if (!readResult.meta.changes) throw new HttpError("Conversa não encontrada.", 404);
  const assignmentResult = await env.DB.prepare("UPDATE conversations SET assignee_id = ?1, luna_autonomous_enabled = 0, luna_enabled_by = NULL, luna_enabled_at = NULL, updated_at = ?2 WHERE id = ?3 AND assignee_id IS NULL")
    .bind(user.id, updatedAt, conversationId).run();
  const assignment = await env.DB.prepare("SELECT c.assignee_id AS assigneeId, c.service_status AS serviceStatus, u.name AS assigneeName FROM conversations c LEFT JOIN users u ON u.id = c.assignee_id WHERE c.id = ?1")
    .bind(conversationId).first<{ assigneeId: string; assigneeName: string | null; serviceStatus: ServiceStatus }>();
  if (assignmentResult.meta.changes) {
    await audit(env, user, "conversation.assign", "conversation", conversationId, { assigneeId: user.id });
    await recordAssignmentEvent(env, conversationId, null, { id: user.id, name: user.name });
  }
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, unreadCount: 0, assigneeId: assignment?.assigneeId ?? user.id, assigneeName: assignment?.assigneeName ?? user.name, serviceStatus: assignment?.serviceStatus ?? "in_progress" });
}

export async function updateConversationAssignee(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ userId?: unknown }>(request);
  const assigneeId = input.userId === null || input.userId === "" ? null : cleanText(input.userId, 100, true);
  let assigneeName: string | null = null;
  if (assigneeId) {
    const assignee = await env.DB.prepare("SELECT name FROM users WHERE id = ?1 AND active = 1 AND (role = 'admin' OR can_chat = 1)")
      .bind(assigneeId).first<{ name: string }>();
    if (!assignee) throw new HttpError("Selecione um atendente ativo com acesso ao chat.", 422);
    assigneeName = assignee.name;
  }
  const previous = await env.DB.prepare("SELECT c.assignee_id AS assigneeId, u.name AS assigneeName FROM conversations c LEFT JOIN users u ON u.id = c.assignee_id WHERE c.id = ?1")
    .bind(conversationId).first<{ assigneeId: string | null; assigneeName: string | null }>();
  const result = await env.DB.prepare(`UPDATE conversations SET assignee_id = ?1,
    luna_autonomous_enabled = CASE WHEN ?1 IS NOT NULL THEN 0 ELSE luna_autonomous_enabled END,
    luna_enabled_by = CASE WHEN ?1 IS NOT NULL THEN NULL ELSE luna_enabled_by END,
    luna_enabled_at = CASE WHEN ?1 IS NOT NULL THEN NULL ELSE luna_enabled_at END,
    updated_at = ?2 WHERE id = ?3`)
    .bind(assigneeId, new Date().toISOString(), conversationId).run();
  if (!result.meta.changes) throw new HttpError("Conversa não encontrada.", 404);
  await audit(env, user, "conversation.assign", "conversation", conversationId, { assigneeId });
  if (assigneeId && assigneeId !== previous?.assigneeId) {
    const from = previous?.assigneeId && previous.assigneeName ? { id: previous.assigneeId, name: previous.assigneeName } : null;
    await recordAssignmentEvent(env, conversationId, from, { id: assigneeId, name: assigneeName! });
  }
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, assigneeName });
}

export async function updateConversationLuna(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ enabled?: unknown }>(request);
  if (typeof input.enabled !== "boolean") throw new HttpError("Informe se a Luna deve atender esta conversa.", 422);
  const conversation = await env.DB.prepare("SELECT service_status AS serviceStatus FROM conversations WHERE id = ?1")
    .bind(conversationId).first<{ serviceStatus: ServiceStatus }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  if (input.enabled && conversation.serviceStatus === "resolved") throw new HttpError("Reabra a conversa antes de ativar a Luna.", 409);
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(`UPDATE conversations SET luna_autonomous_enabled = ?1,
    luna_enabled_by = ?2, luna_enabled_at = ?3,
    assignee_id = CASE WHEN ?1 = 1 THEN NULL ELSE assignee_id END,
    updated_at = ?4 WHERE id = ?5`)
    .bind(input.enabled ? 1 : 0, input.enabled ? user.id : null, input.enabled ? updatedAt : null, updatedAt, conversationId).run();
  await audit(env, user, input.enabled ? "conversation.luna.enable" : "conversation.luna.disable", "conversation", conversationId);
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, lunaAutonomousEnabled: input.enabled, assigneeId: input.enabled ? null : undefined, assigneeName: input.enabled ? null : undefined });
}

export async function updateConversationStatus(request: Request, env: AppEnv, user: SessionUser, conversationId: string,
  ctx?: ExecutionContext): Promise<Response> {
  const input = await readJson<{ status?: unknown; stage?: unknown }>(request);
  const status = conversationStatus(input.status);
  const stage = typeof input.stage === "string" && input.stage.trim() ? leadStage(input.stage) : undefined;
  const updatedAt = new Date().toISOString();
  const result = stage
    ? await env.DB.prepare("UPDATE conversations SET service_status = ?1, stage = ?2, updated_at = ?3 WHERE id = ?4")
      .bind(status, stage, updatedAt, conversationId).run()
    : await env.DB.prepare("UPDATE conversations SET service_status = ?1, updated_at = ?2 WHERE id = ?3")
      .bind(status, updatedAt, conversationId).run();
  if (!result.meta.changes) throw new HttpError("Conversa não encontrada.", 404);
  await audit(env, user, stage ? "conversation.flow.update" : "conversation.status.update", "conversation", conversationId, stage ? { status, stage } : { status });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  if (status === "waiting_customer" || status === "resolved") scheduleHumanConversationMemoryFlush(env, ctx, conversationId);
  return json({ ok: true, status, ...(stage ? { stage } : {}) });
}

type SendDedupeReservation = { key: string; retry: boolean; replay: MessageRow | null };

function dedupeKey(value: unknown): string {
  const key = cleanText(value, 160) ?? crypto.randomUUID();
  if (!/^[a-zA-Z0-9:_-]+$/.test(key)) throw new HttpError("Identificador de envio invalido.", 422);
  return key;
}

async function requestHash(parts: string[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("\u001f")));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function bufferHash(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function reserveSend(env: AppEnv, key: string, hash: string): Promise<SendDedupeReservation> {
  const inserted = await env.DB.prepare(`INSERT INTO zapi_send_dedupe (dedupe_key, request_hash, status)
    VALUES (?1, ?2, 'pending') ON CONFLICT(dedupe_key) DO NOTHING`).bind(key, hash).run();
  if (inserted.meta.changes) return { key, retry: false, replay: null };

  const existing = await env.DB.prepare(`SELECT request_hash AS requestHash, status, message_id AS messageId
    FROM zapi_send_dedupe WHERE dedupe_key = ?1`).bind(key).first<{ requestHash: string; status: string; messageId: string | null }>();
  if (!existing) throw new HttpError("Nao foi possivel reservar o envio.", 503);
  if (existing.requestHash !== hash) throw new HttpError("A chave de envio ja foi usada para outro conteudo.", 409);
  if (existing.status === "done") {
    const replay = existing.messageId
      ? await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1`).bind(existing.messageId).first<StoredMessageRow>()
      : null;
    if (replay) return { key, retry: false, replay: presentMessage(replay) };
    throw new HttpError("O envio ja foi concluido, mas seu registro nao esta disponivel.", 409);
  }
  if (existing.status === "pending") throw new HttpError("Este envio ja esta em processamento.", 409);
  if (existing.status === "uncertain") throw new HttpError("O resultado deste envio e incerto. Confira o WhatsApp antes de tentar novamente.", 409);
  await env.DB.prepare(`UPDATE zapi_send_dedupe SET status = 'pending', error_code = NULL,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE dedupe_key = ?1`).bind(key).run();
  return { key, retry: true, replay: null };
}

async function updateSendDedupe(env: AppEnv, key: string, values: { status: "pending" | "done" | "failed" | "uncertain"; messageId?: string | null; providerMessageId?: string | null; recipientPhone?: string | null; errorCode?: string | null }): Promise<void> {
  await env.DB.prepare(`UPDATE zapi_send_dedupe SET status = ?1, message_id = COALESCE(?2, message_id),
    provider_message_id = ?3, recipient_phone = ?4, error_code = ?5,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE dedupe_key = ?6`)
    .bind(values.status, values.messageId ?? null, values.providerMessageId ?? null, values.recipientPhone ?? null, values.errorCode ?? null, key).run();
}

function sendFailureCode(reason: unknown): string {
  return reason instanceof HttpError ? `HTTP_${reason.status}` : "UNKNOWN_ERROR";
}

export async function sendMessage(request: Request, env: AppEnv, user: SessionUser, conversationId: string,
  ctx?: ExecutionContext): Promise<Response> {
  const input = await readJson<{ body?: unknown; dedupeKey?: unknown }>(request);
  const body = cleanText(input.body, 10_000, true)!;
  const key = dedupeKey(input.dedupeKey);
  const hash = await requestHash([conversationId, "text", body]);
  const conversation = await env.DB.prepare("SELECT ct.phone FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE c.id = ?1")
    .bind(conversationId).first<{ phone: string }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  const reservation = await reserveSend(env, key, hash);
  if (reservation.replay) return json({ message: reservation.replay });
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO messages (id, conversation_id, sender_user_id, direction, type, body, status, created_at) VALUES (?1, ?2, ?3, 'outbound', 'text', ?4, 'sending', ?5)").bind(id, conversationId, user.id, body, createdAt),
    env.DB.prepare("UPDATE conversations SET last_message_at = ?1, service_status = CASE WHEN service_status IN ('new', 'resolved') THEN 'in_progress' ELSE service_status END, updated_at = ?1 WHERE id = ?2").bind(createdAt, conversationId),
  ]);
  await updateSendDedupe(env, key, { status: "pending", messageId: id });
  let status: MessageRow["status"] = "sent";
  let providerId: string | null = null;
  let recipientPhone: string | null = null;
  let failure: string | null = null;
  try {
    const sent = await sendTextDetailed(env, conversation.phone, body);
    providerId = sent.messageId;
    recipientPhone = sent.recipientPhone;
  } catch (reason) {
    status = "failed";
    failure = reason instanceof Error ? reason.message : "Falha no envio";
  }
  await env.DB.prepare("UPDATE messages SET status = ?1, zapi_message_id = ?2, recipient_phone = ?3, error_message = ?4 WHERE id = ?5").bind(status, providerId, recipientPhone, failure, id).run();
  await updateSendDedupe(env, key, { status: failure && failure.includes("prazo") ? "uncertain" : status === "failed" ? "failed" : "done",
    messageId: id, providerMessageId: providerId, recipientPhone,
    errorCode: failure ? sendFailureCode(new HttpError(failure, failure.includes("prazo") ? 504 : 502)) : null });
  const message: MessageRow = { id, conversationId, direction: "outbound", type: "text", body, mediaKey: null, fileName: null, duration: null, status, createdAt,
    editedAt: null, deletedAt: null, recipientMismatch: false, senderUserId: user.id, senderName: user.name,
    canEdit: status === "sent" && Boolean(providerId && recipientPhone) && !isZApiLid(recipientPhone),
    canDelete: status === "sent" && Boolean(providerId && recipientPhone) && !isZApiLid(recipientPhone) };
  await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "message.new", message });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  await audit(env, user, "message.send", "conversation", conversationId, { messageId: id, status });
  if (status !== "failed") scheduleHumanConversationMemory(env, ctx, { id, conversationId, direction: "outbound", type: "text",
    body, mediaKey: null, fileName: null, mime: null, createdAt });
  return json({ message }, { status: status === "failed" ? 502 : 201 });
}

function base64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 32_768, bytes.length)));
  }
  return btoa(binary);
}

export async function sendMediaMessage(request: Request, env: AppEnv, user: SessionUser, conversationId: string,
  ctx?: ExecutionContext): Promise<Response> {
  const form = await request.formData();
  const file = form.get("file");
  const kind = form.get("kind");
  if (!(file instanceof File) || !file.size) throw new HttpError("Selecione um arquivo válido.", 422);
  if (kind !== "image" && kind !== "audio" && kind !== "document") throw new HttpError("Tipo de arquivo inválido.", 422);
  if (file.size > 10 * 1024 * 1024) throw new HttpError("O arquivo deve ter no máximo 10 MB.", 413);
  if (kind === "image" && !["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new HttpError("Use uma imagem JPG, PNG ou WebP.", 422);
  if (kind === "audio" && !file.type.startsWith("audio/")) throw new HttpError("Formato de áudio inválido.", 422);
  const safeName = (file.name || `${kind}.bin`).replace(/[^a-zA-Z0-9._-]/g, "_");
  const caption = cleanText(form.get("caption"), 2_000);
  const durationValue = Number(form.get("duration") ?? 0);
  const duration = kind === "audio" && Number.isFinite(durationValue) ? Math.max(0, Math.min(Math.round(durationValue), 3_600)) : null;
  const conversation = await env.DB.prepare("SELECT ct.phone FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE c.id = ?1")
    .bind(conversationId).first<{ phone: string }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const key = dedupeKey(form.get("dedupeKey"));
  const buffer = await file.arrayBuffer();
  const hash = await requestHash([conversationId, String(kind), safeName, caption ?? "", String(file.size), file.type, await bufferHash(buffer)]);
  const reservation = await reserveSend(env, key, hash);
  if (reservation.replay) return json({ message: reservation.replay });
  const mediaKey = `uploads/${createdAt.slice(0, 10)}/${id}-${safeName}`;
  await env.MEDIA.put(mediaKey, buffer, { httpMetadata: { contentType: file.type || "application/octet-stream" }, customMetadata: { uploadedBy: user.id } });
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO messages (id, conversation_id, sender_user_id, direction, type, body, media_key, file_name, mime, size, duration, status, created_at)
      VALUES (?1, ?2, ?3, 'outbound', ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'sending', ?11)`)
      .bind(id, conversationId, user.id, kind, caption, mediaKey, safeName, file.type || "application/octet-stream", file.size, duration, createdAt),
    env.DB.prepare("UPDATE conversations SET last_message_at = ?1, service_status = CASE WHEN service_status IN ('new', 'resolved') THEN 'in_progress' ELSE service_status END, updated_at = ?1 WHERE id = ?2").bind(createdAt, conversationId),
  ]);
  await updateSendDedupe(env, key, { status: "pending", messageId: id });
  let status: MessageRow["status"] = "sent";
  let providerId: string | null = null;
  let recipientPhone: string | null = null;
  let failure: string | null = null;
  try {
    providerId = await sendMedia(env, conversation.phone, kind, `data:${file.type || "application/octet-stream"};base64,${base64(buffer)}`, safeName, caption);
    recipientPhone = normalizePhone(conversation.phone);
  } catch (reason) {
    status = "failed";
    failure = reason instanceof Error ? reason.message : "Falha no envio";
  }
  await env.DB.prepare("UPDATE messages SET status = ?1, zapi_message_id = ?2, recipient_phone = ?3, error_message = ?4 WHERE id = ?5").bind(status, providerId, recipientPhone, failure, id).run();
  await updateSendDedupe(env, key, { status: failure && failure.includes("prazo") ? "uncertain" : status === "failed" ? "failed" : "done",
    messageId: id, providerMessageId: providerId, recipientPhone,
    errorCode: failure ? sendFailureCode(new HttpError(failure, failure.includes("prazo") ? 504 : 502)) : null });
  const message: MessageRow = { id, conversationId, direction: "outbound", type: kind, body: caption, mediaKey, fileName: safeName, duration, status, createdAt,
    editedAt: null, deletedAt: null, recipientMismatch: false, senderUserId: user.id, senderName: user.name,
    canEdit: false, canDelete: status === "sent" && Boolean(providerId && recipientPhone) };
  await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "message.new", message });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  await audit(env, user, "message.send", "conversation", conversationId, { messageId: id, type: kind, status });
  if (status !== "failed") scheduleHumanConversationMemory(env, ctx, { id, conversationId, direction: "outbound", type: kind,
    body: caption, mediaKey, fileName: safeName, mime: file.type || "application/octet-stream", createdAt });
  return json({ message }, { status: status === "failed" ? 502 : 201 });
}

export async function leadSummary(env: AppEnv): Promise<Response> {
  const counts = await env.DB.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN classification = 'hot' THEN 1 ELSE 0 END) AS hot,
    SUM(CASE WHEN classification = 'warm' THEN 1 ELSE 0 END) AS warm,
    SUM(CASE WHEN classification = 'cold' THEN 1 ELSE 0 END) AS cold FROM conversations`)
    .first<{ total: number; hot: number; warm: number; cold: number }>();
  const daily = await env.DB.prepare("SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS total FROM conversations WHERE created_at >= datetime('now', '-30 days') GROUP BY day ORDER BY day")
    .all<{ day: string; total: number }>();
  const responseTime = await env.DB.prepare(`SELECT ROUND(AVG((julianday(firstReply.created_at) - julianday(firstInbound.created_at)) * 1440), 1) AS averageFirstResponseMinutes
    FROM conversations c ${firstResponseJoins} WHERE firstReply.id IS NOT NULL`).first<{ averageFirstResponseMinutes: number | null }>();
  return json({ total: Number(counts?.total ?? 0), hot: Number(counts?.hot ?? 0), warm: Number(counts?.warm ?? 0), cold: Number(counts?.cold ?? 0), averageFirstResponseMinutes: responseTime?.averageFirstResponseMinutes ?? null, daily: daily.results });
}

export async function updateClassification(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ classification?: unknown }>(request);
  const value = classification(input.classification);
  const score = value === "hot" ? 75 : value === "warm" ? 50 : 25;
  const result = await env.DB.prepare("UPDATE conversations SET classification = ?1, classification_source = 'manual', score = ?2, updated_at = ?3 WHERE id = ?4")
    .bind(value, score, new Date().toISOString(), conversationId).run();
  if (!result.meta.changes) throw new HttpError("Lead não encontrado.", 404);
  await audit(env, user, "lead.classification.update", "conversation", conversationId, { classification: value });
  return json({ ok: true });
}

export async function updateLeadStage(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ stage?: unknown }>(request);
  const value = leadStage(input.stage);
  const updatedAt = new Date().toISOString();
  const result = await env.DB.prepare("UPDATE conversations SET stage = ?1, updated_at = ?2 WHERE id = ?3")
    .bind(value, updatedAt, conversationId).run();
  if (!result.meta.changes) throw new HttpError("Lead não encontrado.", 404);
  await audit(env, user, "lead.stage.update", "conversation", conversationId, { stage: value });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, stage: value });
}

export async function listContacts(env: AppEnv): Promise<Response> {
  const result = await env.DB.prepare(`SELECT id, phone, phone2, name, cpf, rg, rg_issuer AS rgIssuer, birth_date AS birthDate, email, email2,
    origin, referrer_name AS referrerName, address_line AS addressLine, city, state, postal_code AS postalCode, bank, ccb,
    service_area AS serviceArea, service_area_details_json AS serviceAreaDetailsJson, profile_complete AS profileComplete,
    process_type AS processType, process_type_details_json AS processTypeDetailsJson,
    created_at AS createdAt, (SELECT classification FROM conversations WHERE contact_id = contacts.id) AS classification,
    (SELECT stage FROM conversations WHERE contact_id = contacts.id) AS leadStage
    FROM contacts ORDER BY created_at DESC LIMIT 300`).all<Record<string, unknown>>();
  return json({
    contacts: result.results.map(({ processTypeDetailsJson: detailsJson, serviceAreaDetailsJson: serviceAreaJson, ...row }) => ({
      ...row,
      profileComplete: Boolean(row.profileComplete),
      processTypeDetails: parseProcessTypeDetails(detailsJson),
      serviceAreaDetails: parseServiceAreaDetails(serviceAreaJson),
    })),
  });
}

function validCpf(raw: string): boolean {
  const cpf = raw.replace(/\D/g, "");
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false;
  for (let digit = 9; digit < 11; digit++) {
    let sum = 0;
    for (let index = 0; index < digit; index++) sum += Number(cpf[index]) * (digit + 1 - index);
    if (((sum * 10) % 11) % 10 !== Number(cpf[digit])) return false;
  }
  return true;
}

export function contactInput(input: Record<string, unknown>, editing = false, currentPhone?: string) {
  const name = cleanText(input.name, 120, !editing);
  const phone = editing && currentPhone && isZApiLid(currentPhone) && input.phone === currentPhone
    ? currentPhone : normalizePhone(input.phone);
  const phone2Raw = typeof input.phone2 === "string" ? input.phone2.trim() : "";
  const phone2 = phone2Raw ? normalizePhone(phone2Raw) : null;
  const cpf = String(input.cpf ?? "").replace(/\D/g, "");
  if ((!editing || cpf) && !validCpf(cpf)) throw new HttpError("CPF inválido.", 422);
  const email = cleanText(input.email, 180);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError("E-mail inválido.", 422);
  const email2 = cleanText(input.email2, 180);
  if (email2 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email2)) throw new HttpError("Segundo e-mail inválido.", 422);
  const birthDate = cleanText(input.birthDate, 20);
  if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(Date.parse(birthDate)))) throw new HttpError("Data de nascimento inválida.", 422);
  const state = cleanText(input.state, 2);
  if (state && !/^[a-zA-Z]{2}$/.test(state)) throw new HttpError("UF inválida.", 422);
  const selectedLeadStage = input.leadStage ? leadStage(input.leadStage) : null;
  const origin = input.origin === "instagram" || input.origin === "traffic" || input.origin === "referral" ? input.origin : null;
  const referrerName = origin === "referral" ? cleanText(input.referrerName, 120) : null;
  if (origin === "referral" && !referrerName) throw new HttpError("Informe quem indicou o cliente.", 422);
  const serviceArea = serviceAreaValue(input.serviceArea);
  return {
    name, phone, phone2, origin, referrerName, cpf: cpf || null, rg: cleanText(input.rg, 40), rgIssuer: cleanText(input.rgIssuer, 40), birthDate, email, email2,
    addressLine: cleanText(input.addressLine, 240), city: cleanText(input.city, 100), state: state?.toUpperCase() ?? null,
    postalCode: cleanText(input.postalCode, 12), bank: cleanText(input.bank, 120), ccb: cleanText(input.ccb, 80),
    serviceArea, serviceAreaDetailsJson: serviceAreaDetailsJson(input.serviceAreaDetails),
    processType: processTypeValue(input.processType), processTypeDetailsJson: processTypeDetailsJson(input.processTypeDetails),
    classification: classification(input.classification ?? "warm"), leadStage: selectedLeadStage, profileComplete: Boolean(name && cpf),
  };
}

export async function createContact(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request);
  const data = contactInput(input);
  const id = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const duplicate = await env.DB.prepare(`SELECT id FROM contacts WHERE phone = ?1 OR cpf = ?2
    OR CASE WHEN substr(phone, 1, 2) = '55' AND length(phone) IN (12, 13) THEN substr(phone, 3) ELSE phone END = ?3 LIMIT 1`)
    .bind(data.phone, data.cpf, phoneIdentity(data.phone)).first();
  if (duplicate) throw new HttpError("WhatsApp ou CPF já cadastrado.", 409);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO contacts (id, phone, phone2, name, origin, referrer_name, cpf, rg, rg_issuer, birth_date, email, email2, address_line, city, state, postal_code, bank, ccb, service_area, service_area_details_json, process_type, process_type_details_json, profile_complete)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, 1)`)
      .bind(id, data.phone, data.phone2, data.name, data.origin, data.referrerName, data.cpf, data.rg, data.rgIssuer, data.birthDate, data.email, data.email2, data.addressLine, data.city, data.state, data.postalCode, data.bank, data.ccb, data.serviceArea, data.serviceAreaDetailsJson, data.processType, data.processTypeDetailsJson),
    env.DB.prepare("INSERT INTO conversations (id, contact_id, assignee_id, stage, classification, classification_source, score) VALUES (?1, ?2, ?3, COALESCE(?4, 'Primeiro contato'), ?5, 'manual', ?6)")
      .bind(conversationId, id, user.id, data.leadStage, data.classification, data.classification === "hot" ? 75 : data.classification === "warm" ? 50 : 25),
  ]);
  const linkedProcesses = await linkOrphanPartiesToContact(env, id, data.cpf);
  await audit(env, user, "contact.create", "contact", id, { linkedProcesses });
  return json({ id, conversationId, linkedProcesses }, { status: 201 });
}

export async function updateContact(request: Request, env: AppEnv, user: SessionUser, contactId: string): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request);
  const existing = await env.DB.prepare("SELECT id, phone FROM contacts WHERE id = ?1").bind(contactId).first<{ id: string; phone: string }>();
  if (!existing) throw new HttpError("Cliente não encontrado.", 404);
  const data = contactInput(input, true, existing.phone);
  const duplicate = await env.DB.prepare(`SELECT id FROM contacts WHERE id <> ?1 AND (phone = ?2 OR cpf = ?3
    OR CASE WHEN substr(phone, 1, 2) = '55' AND length(phone) IN (12, 13) THEN substr(phone, 3) ELSE phone END = ?4) LIMIT 1`)
    .bind(contactId, data.phone, data.cpf, phoneIdentity(data.phone)).first();
  if (duplicate) throw new HttpError("WhatsApp ou CPF já cadastrado em outro cliente.", 409);
  const updatedAt = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`UPDATE contacts SET phone = ?1, phone2 = ?2, name = ?3, origin = ?4, referrer_name = ?5, cpf = ?6, rg = ?7, rg_issuer = ?8, birth_date = ?9, email = ?10, email2 = ?11,
      address_line = ?12, city = ?13, state = ?14, postal_code = ?15, bank = ?16, ccb = ?17, service_area = ?18, service_area_details_json = ?19, process_type = ?20, process_type_details_json = ?21, profile_complete = ?22, updated_at = ?23,
      avatar_key = CASE WHEN phone <> ?1 THEN NULL ELSE avatar_key END,
      avatar_checked_at = CASE WHEN phone <> ?1 THEN NULL ELSE avatar_checked_at END WHERE id = ?24`)
      .bind(data.phone, data.phone2, data.name, data.origin, data.referrerName, data.cpf, data.rg, data.rgIssuer, data.birthDate, data.email, data.email2, data.addressLine,
        data.city, data.state, data.postalCode, data.bank, data.ccb, data.serviceArea, data.serviceAreaDetailsJson, data.processType, data.processTypeDetailsJson, data.profileComplete ? 1 : 0, updatedAt, contactId),
    env.DB.prepare(`UPDATE conversations SET stage = COALESCE(?1, stage), classification = ?2, classification_source = 'manual', score = ?3, updated_at = ?4 WHERE contact_id = ?5`)
      .bind(data.leadStage, data.classification, data.classification === "hot" ? 75 : data.classification === "warm" ? 50 : 25, updatedAt, contactId),
  ]);
  const linkedProcesses = await linkOrphanPartiesToContact(env, contactId, data.cpf);
  await audit(env, user, "contact.update", "contact", contactId, { profileComplete: data.profileComplete, linkedProcesses });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated" });
  return json({ ok: true, id: contactId, profileComplete: data.profileComplete, linkedProcesses });
}

export async function addNote(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ body?: unknown }>(request);
  const body = cleanText(input.body, 5_000, true)!;
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO notes (id, conversation_id, author_id, body) VALUES (?1, ?2, ?3, ?4)").bind(id, conversationId, user.id, body).run();
  await audit(env, user, "note.create", "conversation", conversationId, { noteId: id });
  return json({ id }, { status: 201 });
}

export async function uploadMedia(request: Request, env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!request.body || length <= 0) throw new HttpError("Arquivo não enviado.", 422);
  if (length > 20 * 1024 * 1024) throw new HttpError("O arquivo deve ter no máximo 20 MB.", 413);
  const original = cleanText(url.searchParams.get("filename"), 240, true)!;
  const safeName = original.replace(/[^a-zA-Z0-9._-]/g, "_");
  const key = `uploads/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${safeName}`;
  const mime = request.headers.get("content-type") ?? "application/octet-stream";
  await env.MEDIA.put(key, request.body, { httpMetadata: { contentType: mime }, customMetadata: { uploadedBy: user.id } });
  await audit(env, user, "media.upload", "r2_object", key, { mime, size: length });
  return json({ key, fileName: original, mime, size: length }, { status: 201 });
}

export function mediaDownloadName(requested: string | null, mime: string | null): string {
  const sanitized = (requested ?? "imagem").trim().slice(0, 180).replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^[._-]+|[._-]+$/g, "");
  const base = sanitized || "imagem";
  if (/\.[a-zA-Z0-9]{1,8}$/.test(base)) return base;
  const contentType = mime?.split(";", 1)[0]?.trim().toLowerCase();
  const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : contentType === "image/gif" ? "gif" : contentType === "image/jpeg" ? "jpg" : contentType === "application/pdf" ? "pdf" : contentType === "application/json" ? "json" : contentType === "text/plain" ? "txt" : contentType === "text/csv" ? "csv" : contentType === "application/msword" ? "doc" : contentType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ? "docx" : contentType === "application/vnd.ms-excel" ? "xls" : contentType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ? "xlsx" : "bin";
  return `${base}.${extension}`;
}

export async function getMedia(env: AppEnv, key: string, url?: URL): Promise<Response> {
  const object = await env.MEDIA.get(key);
  if (!object) throw new HttpError("Arquivo não encontrado.", 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Cache-Control", "private, max-age=300");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("X-Content-Type-Options", "nosniff");
  if (url?.searchParams.get("download") === "1") {
    headers.set("Content-Disposition", `attachment; filename="${mediaDownloadName(url.searchParams.get("filename"), headers.get("content-type"))}"`);
  }
  return new Response(object.body, { headers });
}
