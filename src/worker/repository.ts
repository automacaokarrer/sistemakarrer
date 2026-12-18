import { HttpError, cleanText, json, normalizePhone, parseByteRange, phoneVariants, readJson } from "./http";
import { businessMinutesBetween } from "./business-hours";
import type { AppEnv, SessionUser } from "./types";
import { quoteSnapshot, type QuotedSnapshot } from "./zapi-incoming";
import { fetchContactProfilePicture, sendContactCard, sendLinkPreview, sendLocation, sendMedia, sendTextDetailed, type LinkPreviewMessage } from "./zapi";
import { isZApiLid, normalizeZApiRecipient } from "./recipient-safety";
import { INBOX_ROOM } from "./realtime";
import { scheduleHumanConversationMemory, scheduleHumanConversationMemoryFlush } from "./luna-passive";
import { linkOrphanPartiesToContact, parseProcessTypeDetails, processTypeDetailsJson, processTypeValue } from "./process-type";
import { parseServiceAreaDetails, serviceAreaDetailsJson, serviceAreaValue } from "./service-area";
import { isEnabledZApiChannel } from "./zapi-channels";
import { DEFAULT_CHANNEL_REF, ensureConversationChannel, resolveConversationChannel } from "./conversation-channels";
import { createShareLink, formatBytes, PROVIDER_DOCUMENT_LIMIT_BYTES, sharePreviewImage } from "./share-link";

type Classification = "hot" | "warm" | "cold";
export type ServiceStatus = "new" | "in_progress" | "waiting_customer" | "resolved";
export type LeadStage = "in_analysis" | "awaiting_documents" | "awaiting_payment" | "follow_up" | "documentation_received" | "awaiting_contract" | "awaiting_declaration" | "contract_sent" | "contract_received" | "contract_signed" | "forwarded_legal" | "not_viable";
const leadStageValues = new Set<LeadStage>([
  "in_analysis", "awaiting_documents", "awaiting_payment", "follow_up",
  "documentation_received", "awaiting_contract", "awaiting_declaration",
  "contract_sent", "contract_received", "contract_signed", "forwarded_legal", "not_viable",
]);

interface ConversationRow {
  id: string;
  contactId: string;
  instanceRef: string;
  isGroup: number;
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
  firstInboundAt: string | null;
  firstReplyAt: string | null;
  firstResponseMinutes: number | null;
  firstResponderId: string | null;
  firstResponderName: string | null;
  lunaAutonomousEnabled: number;
  archived: number;
  lostAt: string | null;
  lostReasonCode: string | null;
  lostReasonText: string | null;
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
  senderParticipant?: string | null;
  kind?: string | null;
  payload?: Record<string, unknown> | null;
  reactions?: Array<{ emoji: string; by: string; fromMe: boolean }>;
  taskDoneAt?: string | null;
  taskDoneByName?: string | null;
}

export type StoredMessageRow = Omit<MessageRow, "recipientMismatch" | "canEdit" | "canDelete" | "payload" | "reactions"> & {
  recipientMismatch: number; canEdit: number; canDelete: number; payloadJson?: string | null; reactionsJson?: string | null;
};

function parseJsonColumn<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

export function presentMessage(row: StoredMessageRow): MessageRow {
  const { payloadJson, reactionsJson, ...rest } = row;
  const reactions = parseJsonColumn<Array<{ emoji: string; by: string; fromMe: number | boolean }>>(reactionsJson, []);
  return {
    ...rest,
    recipientMismatch: Boolean(row.recipientMismatch), canEdit: Boolean(row.canEdit), canDelete: Boolean(row.canDelete),
    payload: parseJsonColumn<Record<string, unknown> | null>(payloadJson, null),
    reactions: reactions.map((reaction) => ({ emoji: reaction.emoji, by: reaction.by, fromMe: Boolean(reaction.fromMe) })),
  };
}

const firstResponseJoins = `LEFT JOIN messages firstInbound ON firstInbound.id = (
    SELECT id FROM messages WHERE channel_id = ch.id AND direction = 'inbound' ORDER BY created_at, id LIMIT 1)
  LEFT JOIN messages firstReply ON firstReply.id = (
    SELECT id FROM messages WHERE channel_id = ch.id AND direction = 'outbound'
      AND sender_user_id IS NOT NULL AND status IN ('sent', 'delivered', 'read')
      AND created_at > firstInbound.created_at ORDER BY created_at, id LIMIT 1)`;

function conversationSelect(userId?: string): string {
  const archiveField = userId ? "CASE WHEN EXISTS (SELECT 1 FROM conversation_archives ca WHERE ca.conversation_id = ch.conversation_id AND ca.user_id = ?1) THEN 1 ELSE 0 END AS archived" : "0 AS archived";
  return `SELECT ch.id, ch.contact_id AS contactId, ch.instance_ref AS instanceRef, ct.is_group AS isGroup, ch.created_at AS createdAt, COALESCE(ct.name, ct.phone) AS name,
  ct.phone, ct.bank, ct.client_type AS clientType, ch.stage, ch.classification, ch.score, ch.last_message_at AS lastMessageAt,
  ch.unread_count AS unreadCount, ch.online, ch.last_seen_at AS lastSeenAt, ch.waiting_since AS waitingSince, ch.service_status AS serviceStatus, ch.assignee_id AS assigneeId, u.name AS assigneeName,
  ch.luna_autonomous_enabled AS lunaAutonomousEnabled,
  ch.lost_at AS lostAt, ch.lost_reason_code AS lostReasonCode, ch.lost_reason_text AS lostReasonText,
  firstInbound.created_at AS firstInboundAt, firstReply.created_at AS firstReplyAt,
  firstReply.sender_user_id AS firstResponderId, responder.name AS firstResponderName,
  (SELECT CASE WHEN m.deleted_at IS NOT NULL THEN 'Mensagem apagada' ELSE COALESCE(m.body, CASE WHEN m.type = 'document' AND m.file_name IS NOT NULL AND m.file_name <> '' THEN '📎 ' || m.file_name END) END FROM messages m WHERE m.channel_id = ch.id AND COALESCE(m.kind, '') <> 'notification' ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS lastMessage,
  (SELECT m.type FROM messages m WHERE m.channel_id = ch.id AND COALESCE(m.kind, '') <> 'notification' ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS lastMessageType,
  ${archiveField}
  FROM conversation_channels ch JOIN contacts ct ON ct.id = ch.contact_id LEFT JOIN users u ON u.id = ch.assignee_id
  ${firstResponseJoins} LEFT JOIN users responder ON responder.id = firstReply.sender_user_id`;
}

export const messageSelect = `SELECT messages.id, channel_id AS conversationId, direction, type, body,
  media_key AS mediaKey, file_name AS fileName, duration, status, messages.created_at AS createdAt,
  edited_at AS editedAt, deleted_at AS deletedAt,
  CASE WHEN recipient_mismatch_at IS NOT NULL THEN 1 ELSE 0 END AS recipientMismatch,
  CASE WHEN direction = 'outbound' AND type = 'text' AND messages.kind IS NULL AND deleted_at IS NULL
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
  CASE WHEN sender.avatar_key IS NOT NULL THEN '/api/chat/users/' || sender_user_id || '/avatar' ELSE NULL END AS senderAvatarUrl,
  sender_participant AS senderParticipant,
  messages.kind AS kind, messages.payload_json AS payloadJson,
  messages.task_done_at AS taskDoneAt, doneUser.name AS taskDoneByName,
  (SELECT json_group_array(json_object('emoji', r.emoji, 'by', r.reactor, 'fromMe', r.from_me)) FROM message_reactions r
    WHERE r.channel_id = messages.channel_id AND r.target_zapi_message_id = messages.zapi_message_id) AS reactionsJson
  FROM messages LEFT JOIN users sender ON sender.id = messages.sender_user_id
  LEFT JOIN users doneUser ON doneUser.id = messages.task_done_by`;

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

/** A Z-API nem sempre avisa que o contato saiu; "online" sem sinal recente (5 min) deixa de valer. */
const ONLINE_TTL_MS = 5 * 60 * 1000;
export function effectiveOnline(online: number | boolean, lastSeenAt: string | null): boolean {
  if (!online || !lastSeenAt) return false;
  return Date.now() - new Date(lastSeenAt).getTime() < ONLINE_TTL_MS;
}

export async function listConversations(env: AppEnv, url: URL, user?: SessionUser): Promise<Response> {
  const search = (url.searchParams.get("search") ?? "").trim();
  const kind = url.searchParams.get("classification");
  const requestedLimit = Number(url.searchParams.get("limit") ?? 100);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100) : 100;
  const before = url.searchParams.get("before");
  const bindings: Array<string | number> = user ? [user.id] : [];
  let selected = "SELECT ch.id FROM conversation_channels ch JOIN contacts ct ON ct.id = ch.contact_id WHERE 1 = 1";
  if (search) {
    // Busca ampla: nome, e-mail, telefones, CPF (só dígitos) e texto das mensagens da conversa.
    const escaped = search.slice(0, 80).replace(/[\\%_]/g, (char) => `\\${char}`);
    const digits = search.replace(/\D+/g, "");
    const text = bindings.length + 1;
    const clauses = [`ct.name LIKE ?${text} ESCAPE '\\'`, `ct.email LIKE ?${text} ESCAPE '\\'`, `ct.phone LIKE ?${text} ESCAPE '\\'`];
    bindings.push(`%${escaped}%`);
    if (digits.length >= 3) {
      const digitsParameter = bindings.length + 1;
      clauses.push(`ct.phone LIKE ?${digitsParameter}`, `ct.phone2 LIKE ?${digitsParameter}`, `ct.cpf LIKE ?${digitsParameter}`);
      bindings.push(`%${digits}%`);
    }
    if (search.length >= 3) {
      clauses.push(`EXISTS (SELECT 1 FROM messages sm WHERE sm.channel_id = ch.id AND sm.deleted_at IS NULL AND sm.body LIKE ?${text} ESCAPE '\\')`);
    }
    selected += ` AND (${clauses.join(" OR ")})`;
  }
  if (kind) {
    const parameter = bindings.length + 1;
    selected += ` AND ch.classification = ?${parameter}`;
    bindings.push(classification(kind));
  }
  if (url.searchParams.get("unread") === "true") selected += " AND ch.unread_count > 0";
  if (before) {
    const separator = before.lastIndexOf("|");
    if (separator < 1 || separator === before.length - 1) throw new HttpError("Cursor invÃ¡lido.", 422);
    const beforeAt = before.slice(0, separator);
    const beforeId = before.slice(separator + 1);
    const atParameter = bindings.length + 1;
    const idParameter = bindings.length + 2;
    selected += ` AND (COALESCE(ch.last_message_at, ch.created_at) < ?${atParameter}
      OR (COALESCE(ch.last_message_at, ch.created_at) = ?${atParameter} AND ch.id < ?${idParameter}))`;
    bindings.push(beforeAt, beforeId);
  }
  selected += ` ORDER BY COALESCE(ch.last_message_at, ch.created_at) DESC, ch.id DESC LIMIT ${limit + 1}`;
  const query = `${conversationSelect(user?.id)} WHERE ch.id IN (${selected}) ORDER BY COALESCE(ch.last_message_at, ch.created_at) DESC, ch.id DESC`;
  const prepared = env.DB.prepare(query);
  const result = await (bindings.length ? prepared.bind(...bindings) : prepared).all<ConversationRow>();
  const rows = result.results.slice(0, limit);
  const last = rows.at(-1);
  const hasMore = result.results.length > limit;
  const nextCursor = hasMore && last ? `${last.lastMessageAt ?? last.createdAt}|${last.id}` : null;
  return json({
    // O tempo de primeira resposta é contado só no expediente (9h-17h, seg-sex): ver business-hours.ts.
    conversations: rows.map((row) => ({ ...row, name: row.name ?? row.phone, online: effectiveOnline(row.online, row.lastSeenAt), isGroup: Boolean(row.isGroup), lunaAutonomousEnabled: Boolean(row.lunaAutonomousEnabled), archived: Boolean(row.archived), avatarUrl: `/api/contacts/${row.contactId}/avatar`, firstResponseMinutes: businessMinutesBetween(row.firstInboundAt, row.firstReplyAt) })),
    hasMore,
    nextCursor,
  });
}

export async function updateConversationArchive(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ archived?: unknown }>(request);
  if (typeof input.archived !== "boolean") throw new HttpError("Informe se a conversa deve ser arquivada.", 422);
  const channel = await resolveConversationChannel(env, conversationId);
  if (input.archived) {
    await env.DB.prepare(`INSERT INTO conversation_archives (conversation_id, user_id, archived_at)
      VALUES (?1, ?2, ?3)
      ON CONFLICT(conversation_id, user_id) DO UPDATE SET archived_at = excluded.archived_at`)
      .bind(channel.conversationId, user.id, new Date().toISOString()).run();
  } else {
    await env.DB.prepare("DELETE FROM conversation_archives WHERE conversation_id = ?1 AND user_id = ?2").bind(channel.conversationId, user.id).run();
  }
  await audit(env, user, input.archived ? "conversation.archive" : "conversation.unarchive", "conversation", conversationId);
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, archived: input.archived });
}

export async function updateConversationInstance(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ instanceRef?: unknown }>(request);
  const instanceRef = cleanText(input.instanceRef, 160, true);
  if (!instanceRef) throw new HttpError("Selecione a instância de destino.", 422);
  if (!await isEnabledZApiChannel(env, instanceRef)) throw new HttpError("A instância selecionada não está disponível.", 409);
  const current = await resolveConversationChannel(env, conversationId);
  if (current.instanceRef === instanceRef) return json({ ok: true, instanceRef });
  const conflict = await env.DB.prepare(`SELECT id FROM conversation_channels
    WHERE contact_id = ?1 AND instance_ref = ?2 AND id <> ?3 LIMIT 1`)
    .bind(current.contactId, instanceRef, conversationId).first<{ id: string }>();
  if (conflict) throw new HttpError("Já existe uma conversa deste cliente na instância de destino. O histórico não será misturado.", 409);
  await env.DB.prepare("UPDATE conversation_channels SET instance_ref = ?1, updated_at = ?2 WHERE id = ?3")
    .bind(instanceRef, new Date().toISOString(), conversationId).run();
  await audit(env, user, "conversation.instance.transfer", "conversation", conversationId, { fromInstance: current.instanceRef, toInstance: instanceRef });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, instanceRef });
}

export async function getContactAvatar(env: AppEnv, contactId: string): Promise<Response> {
  const contact = await env.DB.prepare("SELECT phone, avatar_key AS avatarKey, avatar_checked_at AS avatarCheckedAt FROM contacts WHERE id = ?1")
    .bind(contactId).first<{ phone: string; avatarKey: string | null; avatarCheckedAt: string | null }>();
  if (!contact) throw new HttpError("Contato não encontrado.", 404);
  // Com foto: renova em 7 dias. Sem foto/erro: tenta de novo em 24h (privacidade muda e a Z-API oscila).
  const ttl = contact.avatarKey ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  // Buscas "sem foto" anteriores a esta data usaram só o endpoint antigo; refazem uma vez com os 3 endpoints.
  const LOOKUP_V3_AT = "2026-11-17T18:30:00.000Z";
  const cacheFresh = contact.avatarCheckedAt && Date.now() - new Date(contact.avatarCheckedAt).getTime() < ttl && (contact.avatarKey || contact.avatarCheckedAt >= LOOKUP_V3_AT);
  let avatarKey = contact.avatarKey;
  if (!cacheFresh) {
    const checkedAt = new Date().toISOString();
    try {
      // A foto deve ser buscada na instância em que o contato conversa (Karrer ou Tráfego), não só na padrão.
      const channels = await env.DB.prepare("SELECT DISTINCT instance_ref AS instanceRef FROM conversation_channels WHERE contact_id = ?1")
        .bind(contactId).all<{ instanceRef: string }>();
      const refs = [...new Set([...(channels.results ?? []).map((row) => row.instanceRef), "env-default"])];
      let picture: { body: ArrayBuffer; mime: string } | null = null;
      for (const ref of refs) {
        picture = await fetchContactProfilePicture(env, contact.phone, ref).catch(() => null);
        if (picture) break;
      }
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
  const unavailable = () => new Response(JSON.stringify({ message: "Foto do contato indisponível." }), { status: 404, headers: { "Content-Type": "application/json", "Cache-Control": "private, max-age=600" } });
  if (!avatarKey) return unavailable();
  const object = await env.MEDIA.get(avatarKey);
  if (!object) return unavailable();
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "private, max-age=3600");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(object.body, { headers });
}

export async function listMessages(env: AppEnv, conversationId: string, url: URL): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const requested = Number(url.searchParams.get("limit") ?? 40);
  const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 100) : 40;
  const before = url.searchParams.get("before");
  // history=all: a rolagem do chat segue pelo histórico dos outros números do mesmo cliente.
  const refs = new Map<string, string>();
  if (url.searchParams.get("history") === "all") {
    const siblings = await env.DB.prepare("SELECT id, instance_ref AS instanceRef FROM conversation_channels WHERE conversation_id = ?1")
      .bind(channel.conversationId).all<{ id: string; instanceRef: string }>();
    for (const sibling of siblings.results) refs.set(sibling.id, sibling.instanceRef);
  }
  const ids = [channel.channelId, ...[...refs.keys()].filter((id) => id !== channel.channelId)];
  const where = `channel_id IN (${ids.map(() => "?").join(", ")}) AND NOT (COALESCE(messages.kind, '') = 'notification' AND messages.body LIKE '%REVOKE%')`;
  const values: Array<string | number> = [...ids];
  let cursor = "";
  if (before) {
    const separator = before.lastIndexOf("|");
    if (separator < 1) throw new HttpError("Cursor inválido.", 422);
    const createdAt = before.slice(0, separator);
    cursor = " AND (messages.created_at < ? OR (messages.created_at = ? AND messages.id < ?))";
    values.push(createdAt, createdAt, before.slice(separator + 1));
  }
  const result = await env.DB.prepare(`${messageSelect} WHERE ${where}${cursor} ORDER BY messages.created_at DESC, messages.id DESC LIMIT ?`)
    .bind(...values, limit + 1).all<StoredMessageRow>();
  const hasMore = result.results.length > limit;
  const messages = result.results.slice(0, limit).reverse();
  const oldest = messages[0];
  return json({
    // Mensagem de outro número é só leitura: não se edita nem apaga a partir daqui.
    messages: messages.map(presentMessage).map((message) => message.conversationId === channel.channelId ? message
      : { ...message, otherChannelRef: refs.get(message.conversationId), canEdit: false, canDelete: false }),
    hasMore, nextCursor: hasMore && oldest ? `${oldest.createdAt}|${oldest.id}` : null,
  });
}

export async function listConversationNotes(env: AppEnv, conversationId: string): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const result = await env.DB.prepare(`SELECT n.id, n.conversation_id AS conversationId, n.body, n.created_at AS createdAt,
      n.updated_at AS updatedAt, COALESCE(u.name, 'Sistema') AS authorName
    FROM notes n LEFT JOIN users u ON u.id = n.author_id
    WHERE n.conversation_id = ?1 ORDER BY n.created_at DESC LIMIT 200`).bind(channel.conversationId).all();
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
  const channel = await resolveConversationChannel(env, conversationId);
  const result = await env.DB.prepare(`SELECT a.id, a.action, a.entity_type AS entityType, a.entity_id AS entityId,
      a.metadata_json AS metadataJson, a.created_at AS createdAt, COALESCE(u.name, 'Sistema') AS actorName
    FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
    WHERE (a.entity_type = 'conversation' AND a.entity_id = ?1)
      OR (a.entity_type = 'message' AND a.entity_id IN (SELECT id FROM messages WHERE channel_id = ?2))
    ORDER BY a.created_at DESC LIMIT 300`).bind(channel.conversationId, channel.channelId).all<ConversationTimelineRow>();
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
  const channel = await resolveConversationChannel(env, conversationId);
  const event: AssignmentEventRow = { id: crypto.randomUUID(), conversationId, fromUserId: from?.id ?? null, fromUserName: from?.name ?? null,
    toUserId: to.id, toUserName: to.name, createdAt: new Date().toISOString() };
  await env.DB.prepare(`INSERT INTO conversation_assignment_events (id, conversation_id, from_user_id, from_user_name, to_user_id, to_user_name, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`).bind(event.id, channel.conversationId, event.fromUserId, event.fromUserName, event.toUserId, event.toUserName, event.createdAt).run();
  await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "conversation.assignment", event });
}

export async function listConversationAssignmentEvents(env: AppEnv, conversationId: string): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const result = await env.DB.prepare(`SELECT id, conversation_id AS conversationId, from_user_id AS fromUserId, from_user_name AS fromUserName,
    to_user_id AS toUserId, to_user_name AS toUserName, created_at AS createdAt
    FROM conversation_assignment_events WHERE conversation_id = ?1 ORDER BY created_at ASC`).bind(channel.conversationId).all<AssignmentEventRow>();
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
  const channel = await resolveConversationChannel(env, conversationId);
  const event: ConversationEntryEventRow = { id: crypto.randomUUID(), conversationId, userId: user.id, userName: user.name, createdAt: new Date().toISOString() };
  await env.DB.prepare(`INSERT INTO conversation_entry_events (id, conversation_id, user_id, user_name, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5)`).bind(event.id, channel.conversationId, event.userId, event.userName, event.createdAt).run();
  await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "conversation.entry", event });
  return json({ ok: true, event });
}

export async function listConversationEntryEvents(env: AppEnv, conversationId: string): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const result = await env.DB.prepare(`SELECT id, conversation_id AS conversationId, user_id AS userId, user_name AS userName, created_at AS createdAt
    FROM conversation_entry_events WHERE conversation_id = ?1 ORDER BY created_at ASC`).bind(channel.conversationId).all<ConversationEntryEventRow>();
  return json({ events: result.results });
}

export async function markConversationRead(env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const updatedAt = new Date().toISOString();
  const readResult = await env.DB.prepare("UPDATE conversation_channels SET unread_count = 0, waiting_since = NULL, service_status = CASE WHEN service_status = 'new' THEN 'in_progress' ELSE service_status END, updated_at = ?1 WHERE id = ?2")
    .bind(updatedAt, channel.channelId).run();
  if (!readResult.meta.changes) throw new HttpError("Conversa não encontrada.", 404);
  const assignmentResult = await env.DB.prepare("UPDATE conversation_channels SET assignee_id = ?1, luna_autonomous_enabled = 0, luna_enabled_by = NULL, luna_enabled_at = NULL, updated_at = ?2 WHERE id = ?3 AND assignee_id IS NULL")
    .bind(user.id, updatedAt, channel.channelId).run();
  const assignment = await env.DB.prepare("SELECT ch.assignee_id AS assigneeId, ch.service_status AS serviceStatus, u.name AS assigneeName FROM conversation_channels ch LEFT JOIN users u ON u.id = ch.assignee_id WHERE ch.id = ?1")
    .bind(channel.channelId).first<{ assigneeId: string; assigneeName: string | null; serviceStatus: ServiceStatus }>();
  if (assignmentResult.meta.changes) {
    await audit(env, user, "conversation.assign", "conversation", conversationId, { assigneeId: user.id });
    await recordAssignmentEvent(env, conversationId, null, { id: user.id, name: user.name });
  }
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, unreadCount: 0, assigneeId: assignment?.assigneeId ?? user.id, assigneeName: assignment?.assigneeName ?? user.name, serviceStatus: assignment?.serviceStatus ?? "in_progress" });
}

export async function updateConversationAssignee(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const input = await readJson<{ userId?: unknown }>(request);
  const assigneeId = input.userId === null || input.userId === "" ? null : cleanText(input.userId, 100, true);
  let assigneeName: string | null = null;
  if (assigneeId) {
    const assignee = await env.DB.prepare("SELECT name FROM users WHERE id = ?1 AND active = 1 AND (role = 'admin' OR can_chat = 1)")
      .bind(assigneeId).first<{ name: string }>();
    if (!assignee) throw new HttpError("Selecione um atendente ativo com acesso ao chat.", 422);
    assigneeName = assignee.name;
  }
  const previous = await env.DB.prepare("SELECT ch.assignee_id AS assigneeId, u.name AS assigneeName FROM conversation_channels ch LEFT JOIN users u ON u.id = ch.assignee_id WHERE ch.id = ?1")
    .bind(channel.channelId).first<{ assigneeId: string | null; assigneeName: string | null }>();
  const result = await env.DB.prepare(`UPDATE conversation_channels SET assignee_id = ?1,
    luna_autonomous_enabled = CASE WHEN ?1 IS NOT NULL THEN 0 ELSE luna_autonomous_enabled END,
    luna_enabled_by = CASE WHEN ?1 IS NOT NULL THEN NULL ELSE luna_enabled_by END,
    luna_enabled_at = CASE WHEN ?1 IS NOT NULL THEN NULL ELSE luna_enabled_at END,
    updated_at = ?2 WHERE id = ?3`)
    .bind(assigneeId, new Date().toISOString(), channel.channelId).run();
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
  const channel = await resolveConversationChannel(env, conversationId);
  const input = await readJson<{ enabled?: unknown }>(request);
  if (typeof input.enabled !== "boolean") throw new HttpError("Informe se a Luna deve atender esta conversa.", 422);
  const conversation = await env.DB.prepare("SELECT service_status AS serviceStatus FROM conversation_channels WHERE id = ?1")
    .bind(channel.channelId).first<{ serviceStatus: ServiceStatus }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  if (input.enabled && conversation.serviceStatus === "resolved") throw new HttpError("Reabra a conversa antes de ativar a Luna.", 409);
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(`UPDATE conversation_channels SET luna_autonomous_enabled = ?1,
    luna_enabled_by = ?2, luna_enabled_at = ?3,
    assignee_id = CASE WHEN ?1 = 1 THEN NULL ELSE assignee_id END,
    updated_at = ?4 WHERE id = ?5`)
    .bind(input.enabled ? 1 : 0, input.enabled ? user.id : null, input.enabled ? updatedAt : null, updatedAt, channel.channelId).run();
  await audit(env, user, input.enabled ? "conversation.luna.enable" : "conversation.luna.disable", "conversation", conversationId);
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, lunaAutonomousEnabled: input.enabled, assigneeId: input.enabled ? null : undefined, assigneeName: input.enabled ? null : undefined });
}

export async function updateConversationStatus(request: Request, env: AppEnv, user: SessionUser, conversationId: string,
  ctx?: ExecutionContext): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const input = await readJson<{ status?: unknown; stage?: unknown; legalNote?: unknown; contractCount?: unknown }>(request);
  const status = conversationStatus(input.status);
  const stage = typeof input.stage === "string" && input.stage.trim() ? leadStage(input.stage) : undefined;
  const updatedAt = new Date().toISOString();
  const result = stage
    ? await env.DB.prepare("UPDATE conversation_channels SET service_status = ?1, stage = ?2, updated_at = ?3 WHERE id = ?4")
      .bind(status, stage, updatedAt, channel.channelId).run()
    : await env.DB.prepare("UPDATE conversation_channels SET service_status = ?1, updated_at = ?2 WHERE id = ?3")
      .bind(status, updatedAt, channel.channelId).run();
  if (!result.meta.changes) throw new HttpError("Conversa não encontrada.", 404);
  await audit(env, user, stage ? "conversation.flow.update" : "conversation.status.update", "conversation", conversationId, stage ? { status, stage } : { status });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  if (status === "waiting_customer" || status === "resolved") scheduleHumanConversationMemoryFlush(env, ctx, conversationId);
  // Contrato enviado/assinado: entra na página Contratos, com a quantidade informada (antes do aviso ao Jurídico, que a usa).
  const contract = await import("./contracts");
  const contractKind = contract.contractKindForStage(stage);
  if (contractKind) await contract.recordContractEvent(env, user, channel, contractKind, contract.contractQuantity(input.contractCount), { keepExisting: stage === "forwarded_legal" });
  // Contrato assinado: a Dra. Kariny é avisada automaticamente (idempotente: reenviar não duplica a mensagem nem a tarefa).
  let legalForwardError: string | null = null;
  if (stage === "contract_signed" || stage === "forwarded_legal") {
    try {
      const { forwardContractToLegal } = await import("./tasks");
      await forwardContractToLegal(env, user, conversationId, typeof input.legalNote === "string" ? input.legalNote : null);
    } catch (reason) {
      legalForwardError = reason instanceof Error ? reason.message : "Não foi possível avisar a Dra. Kariny.";
    }
  }
  return json({ ok: true, status, ...(stage ? { stage } : {}), ...(legalForwardError ? { legalForwardError } : {}) });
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

function sendTextForInstance(env: AppEnv, phone: string, body: string, instanceRef: string, replyToMessageId: string | null = null) {
  if (replyToMessageId) return sendTextDetailed(env, phone, body, instanceRef, replyToMessageId);
  return instanceRef === "env-default" ? sendTextDetailed(env, phone, body) : sendTextDetailed(env, phone, body, instanceRef);
}

function sendMediaForInstance(env: AppEnv, phone: string, kind: "image" | "audio" | "document" | "video", dataUrl: string,
  fileName: string | null, caption: string | null, instanceRef: string) {
  return instanceRef === "env-default" ? sendMedia(env, phone, kind, dataUrl, fileName, caption) : sendMedia(env, phone, kind, dataUrl, fileName, caption, instanceRef);
}

function sendLinkForInstance(env: AppEnv, phone: string, link: LinkPreviewMessage, instanceRef: string) {
  return instanceRef === "env-default" ? sendLinkPreview(env, phone, link) : sendLinkPreview(env, phone, link, instanceRef);
}

export async function sendMessage(request: Request, env: AppEnv, user: SessionUser, conversationId: string,
  ctx?: ExecutionContext): Promise<Response> {
  const input = await readJson<{ body?: unknown; dedupeKey?: unknown; replyToMessageId?: unknown }>(request);
  const body = cleanText(input.body, 10_000, true)!;
  const key = dedupeKey(input.dedupeKey);
  const replyToId = typeof input.replyToMessageId === "string" && input.replyToMessageId.trim() ? input.replyToMessageId.trim().slice(0, 100) : null;
  const hash = await requestHash([conversationId, "text", body, replyToId ?? ""]);
  const channel = await resolveConversationChannel(env, conversationId);
  let replyTo: { zapiMessageId: string; snapshot: QuotedSnapshot } | null = null;
  if (replyToId) {
    const original = await env.DB.prepare("SELECT zapi_message_id AS zapiMessageId, direction, type, body, file_name AS fileName, kind, deleted_at AS deletedAt FROM messages WHERE id = ?1 AND channel_id = ?2")
      .bind(replyToId, channel.channelId).first<{ zapiMessageId: string | null; direction: string; type: string; body: string | null; fileName: string | null; kind: string | null; deletedAt: string | null }>();
    if (!original) throw new HttpError("A mensagem que você quer responder não foi encontrada nesta conversa.", 404);
    if (original.deletedAt) throw new HttpError("Essa mensagem foi apagada e não pode ser respondida.", 409);
    if (!original.zapiMessageId) throw new HttpError("Essa mensagem ainda não tem identificador no WhatsApp. Aguarde o envio terminar e tente de novo.", 409);
    replyTo = { zapiMessageId: original.zapiMessageId, snapshot: quoteSnapshot(original.zapiMessageId, original) };
  }
  const conversation = await env.DB.prepare("SELECT phone FROM contacts WHERE id = ?1")
    .bind(channel.contactId).first<{ phone: string }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  normalizeZApiRecipient(conversation.phone); // grupos: 422 antes de gravar qualquer linha
  const reservation = await reserveSend(env, key, hash);
  if (reservation.replay) return json({ message: reservation.replay });
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO messages (id, conversation_id, channel_id, sender_user_id, direction, type, body, status, zapi_instance_ref, payload_json, created_at) VALUES (?1, ?2, ?3, ?4, 'outbound', 'text', ?5, 'sending', ?6, ?8, ?7)").bind(id, channel.conversationId, channel.channelId, user.id, body, channel.instanceRef, createdAt, replyTo ? JSON.stringify({ quoted: replyTo.snapshot }) : null),
    env.DB.prepare("UPDATE conversation_channels SET last_message_at = ?1, service_status = CASE WHEN service_status IN ('new', 'resolved') THEN 'in_progress' ELSE service_status END, updated_at = ?1 WHERE id = ?2").bind(createdAt, channel.channelId),
  ]);
  await updateSendDedupe(env, key, { status: "pending", messageId: id });
  let status: MessageRow["status"] = "sent";
  let providerId: string | null = null;
  let recipientPhone: string | null = null;
  let failure: string | null = null;
  try {
    const sent = await sendTextForInstance(env, conversation.phone, body, channel.instanceRef, replyTo?.zapiMessageId ?? null);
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
    editedAt: null, deletedAt: null, recipientMismatch: false, senderUserId: user.id, senderName: user.name, payload: replyTo ? { quoted: replyTo.snapshot } : null,
    canEdit: status === "sent" && Boolean(providerId && recipientPhone) && !isZApiLid(recipientPhone),
    canDelete: status === "sent" && Boolean(providerId && recipientPhone) && !isZApiLid(recipientPhone) };
  await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "message.new", message });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  await audit(env, user, "message.send", "conversation", conversationId, { messageId: id, status });
  if (status !== "failed") scheduleHumanConversationMemory(env, ctx, { id, conversationId, direction: "outbound", type: "text",
    body, mediaKey: null, fileName: null, mime: null, createdAt });
  return json(status === "failed" ? { message, error: failure ?? "Falha no envio." } : { message }, { status: status === "failed" ? 502 : 201 });
}

function base64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 32_768, bytes.length)));
  }
  return btoa(binary);
}

export type MediaKind = "image" | "audio" | "document" | "video";

/**
 * Tetos por tipo. Imagem, áudio e vídeo seguem o que o WhatsApp aceita como mídia.
 * Documento segue o teto do aplicativo do WhatsApp (2 GB) e NÃO o antigo teto de 95 MB:
 * acima de ~80 MB o arquivo sobe em partes (`large-upload.ts`), porque a Cloudflare corta
 * requisição acima de 100 MB e o Worker só tem 128 MB de RAM. Quem recusa acima de 100 MB,
 * se recusar, é a Z-API — e aí o erro dela chega ao usuário com o texto original.
 */
export const MEDIA_LIMITS = {
  image: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 2 * 1024 * 1024 * 1024,
  video: 64 * 1024 * 1024,
} as const;

/** Acima disso o envio TEM de ser em partes: um POST único não cabe no limite de corpo da Cloudflare. */
export const SINGLE_REQUEST_MEDIA_BYTES = 80 * 1024 * 1024;

export function mediaKindLabel(kind: MediaKind): string {
  return kind === "document" ? "documentos" : kind === "video" ? "vídeos" : kind === "image" ? "imagens" : "áudios";
}

export function assertMediaKind(value: unknown): MediaKind {
  if (value !== "image" && value !== "audio" && value !== "document" && value !== "video") throw new HttpError("Tipo de arquivo inválido.", 422);
  return value;
}

export function assertMediaSize(kind: MediaKind, size: number): void {
  if (!Number.isFinite(size) || size <= 0) throw new HttpError("Selecione um arquivo válido.", 422);
  const limitBytes = MEDIA_LIMITS[kind];
  if (size > limitBytes) {
    throw new HttpError(`O arquivo tem ${(size / 1024 / 1024).toFixed(1)} MB. O limite para ${mediaKindLabel(kind)} é ${Math.round(limitBytes / 1024 / 1024)} MB.`, 413);
  }
}

export function assertMediaType(kind: MediaKind, mime: string): void {
  if (kind === "image" && !["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new HttpError("Use uma imagem JPG, PNG ou WebP.", 422);
  if (kind === "audio" && !mime.startsWith("audio/")) throw new HttpError("Formato de áudio inválido.", 422);
  if (kind === "video" && !["video/mp4", "video/quicktime", "video/3gpp"].includes(mime)) throw new HttpError("Use um vídeo MP4, MOV ou 3GP.", 422);
}

export function safeMediaName(name: unknown, kind: MediaKind): string {
  const raw = typeof name === "string" && name.trim() ? name.trim() : `${kind}.bin`;
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 200) || `${kind}.bin`;
}

export interface StoredMediaDelivery {
  kind: MediaKind;
  /** Objeto já gravado no R2 (upload único ou upload em partes). */
  mediaKey: string;
  fileName: string;
  mime: string;
  size: number;
  caption: string | null;
  duration: number | null;
  dedupeKey: string;
  /** Identidade do conteúdo para a trava anti-duplicidade. */
  contentHash: string;
  /** Só o fluxo pequeno manda o conteúdo embutido; o grande sempre vai por URL assinada. */
  inlineDataUrl?: string | null;
}

/**
 * Grava a mensagem e entrega o arquivo à Z-API. Vale para os dois caminhos de upload,
 * para que envio pequeno e envio em partes não divirjam em status, dedupe, auditoria ou memória.
 */
export async function deliverStoredMedia(env: AppEnv, user: SessionUser, conversationId: string,
  input: StoredMediaDelivery, ctx?: ExecutionContext): Promise<Response> {
  const { kind, mediaKey, fileName, mime, size, caption, duration } = input;
  const channel = await resolveConversationChannel(env, conversationId);
  const conversation = await env.DB.prepare("SELECT phone FROM contacts WHERE id = ?1")
    .bind(channel.contactId).first<{ phone: string }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  normalizeZApiRecipient(conversation.phone); // grupos: 422 antes de gravar qualquer linha

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const key = input.dedupeKey;
  const hash = await requestHash([conversationId, kind, fileName, caption ?? "", String(size), mime, input.contentHash]);
  const reservation = await reserveSend(env, key, hash);
  if (reservation.replay) return json({ message: reservation.replay });
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO messages (id, conversation_id, channel_id, sender_user_id, direction, type, body, media_key, file_name, mime, size, duration, status, zapi_instance_ref, created_at)
      VALUES (?1, ?2, ?3, ?4, 'outbound', ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'sending', ?12, ?13)`)
      .bind(id, channel.conversationId, channel.channelId, user.id, kind, caption, mediaKey, fileName, mime, size, duration, channel.instanceRef, createdAt),
    env.DB.prepare("UPDATE conversation_channels SET last_message_at = ?1, service_status = CASE WHEN service_status IN ('new', 'resolved') THEN 'in_progress' ELSE service_status END, updated_at = ?1 WHERE id = ?2").bind(createdAt, channel.channelId),
  ]);
  await updateSendDedupe(env, key, { status: "pending", messageId: id });
  let status: MessageRow["status"] = "sent";
  let providerId: string | null = null;
  let recipientPhone: string | null = null;
  let failure: string | null = null;
  // Acima do teto de documento do WhatsApp o anexo é recusado pela Z-API ("Size limit 100mb").
  // Nesse caso o arquivo vai como LINK COM PRÉ-VISUALIZAÇÃO: o cliente toca no cartão e baixa inteiro.
  const asLink = kind === "document" && size > PROVIDER_DOCUMENT_LIMIT_BYTES;
  let share: { url: string; expiresAt: string } | null = null;
  try {
    if (asLink) {
      const link = await createShareLink(env, { mediaKey, fileName, mime, size, conversationId, messageId: id, createdBy: user.id });
      const url = link.url;
      share = { url, expiresAt: link.expiresAt };
      const readableSize = formatBytes(size);
      // A doc da Z-API exige o mesmo endereço repetido NO FINAL do texto, senão a prévia não é garantida.
      // Texto mantido exatamente como o responsável aprovou em 14/12: muda só o tamanho do endereço.
      const text = `${caption ? `${caption}\n\n` : ""}📎 ${fileName} (${readableSize})\nO arquivo é grande demais para o WhatsApp, então segue para download:\n${url}`;
      providerId = await sendLinkForInstance(env, conversation.phone, {
        message: text,
        image: sharePreviewImage(env),
        linkUrl: url,
        title: fileName,
        linkDescription: `Documento · ${readableSize} · toque para baixar`,
        linkType: "LARGE",
      }, channel.instanceRef);
    } else {
      // Arquivo pequeno segue embutido em base64 (fluxo original). Acima disso a Z-API recebe uma URL
      // assinada do nosso R2 e baixa o arquivo sozinha — é o que permite arquivo grande sem estourar a RAM.
      // 6 h de validade porque baixar centenas de MB pode demorar e o link não pode morrer no meio.
      const mediaPayload = input.inlineDataUrl ?? await signMediaUrl(env, mediaKey, 21_600);
      providerId = await sendMediaForInstance(env, conversation.phone, kind, mediaPayload, fileName, caption, channel.instanceRef);
    }
    recipientPhone = normalizeZApiRecipient(conversation.phone);
  } catch (reason) {
    status = "failed";
    failure = reason instanceof Error ? reason.message : "Falha no envio";
  }
  // Envio grande que falhou deixaria centenas de MB guardados sem servir para nada: o chat não oferece
  // reenvio, quem tentar de novo anexa o arquivo outra vez. Então o objeto sai junto com a falha.
  if (status === "failed" && size > SINGLE_REQUEST_MEDIA_BYTES) {
    await env.MEDIA.delete(mediaKey).catch(() => undefined);
  }
  await env.DB.prepare("UPDATE messages SET status = ?1, zapi_message_id = ?2, recipient_phone = ?3, error_message = ?4, payload_json = ?5 WHERE id = ?6")
    .bind(status, providerId, recipientPhone, failure, share && status !== "failed" ? JSON.stringify({ share }) : null, id).run();
  await updateSendDedupe(env, key, { status: failure && failure.includes("prazo") ? "uncertain" : status === "failed" ? "failed" : "done",
    messageId: id, providerMessageId: providerId, recipientPhone,
    errorCode: failure ? sendFailureCode(new HttpError(failure, failure.includes("prazo") ? 504 : 502)) : null });
  const message: MessageRow = { id, conversationId, direction: "outbound", type: kind, body: caption, mediaKey, fileName, duration, status, createdAt,
    editedAt: null, deletedAt: null, recipientMismatch: false, senderUserId: user.id, senderName: user.name,
    payload: share && status !== "failed" ? { share } : null,
    canEdit: false, canDelete: status === "sent" && Boolean(providerId && recipientPhone) && !isZApiLid(recipientPhone) };
  await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "message.new", message });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  await audit(env, user, "message.send", "conversation", conversationId, { messageId: id, type: kind, status, size });
  if (status !== "failed") scheduleHumanConversationMemory(env, ctx, { id, conversationId, direction: "outbound", type: kind,
    body: caption, mediaKey, fileName, mime, createdAt });
  return json(status === "failed" ? { message, error: failure ?? "Falha no envio." } : { message }, { status: status === "failed" ? 502 : 201 });
}

export async function sendMediaMessage(request: Request, env: AppEnv, user: SessionUser, conversationId: string,
  ctx?: ExecutionContext): Promise<Response> {
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new HttpError("Selecione um arquivo válido.", 422);
  const kind = assertMediaKind(form.get("kind"));
  // Este caminho é o POST único: além do teto do tipo, o arquivo precisa caber numa requisição só.
  assertMediaSize(kind, file.size);
  if (file.size > SINGLE_REQUEST_MEDIA_BYTES) {
    throw new HttpError("Arquivo grande demais para envio em uma requisição. Use o envio em partes.", 413);
  }
  assertMediaType(kind, file.type);
  const safeName = safeMediaName(file.name, kind);
  const caption = cleanText(form.get("caption"), 2_000);
  const durationValue = Number(form.get("duration") ?? 0);
  const duration = kind === "audio" && Number.isFinite(durationValue) ? Math.max(0, Math.min(Math.round(durationValue), 3_600)) : null;
  const key = dedupeKey(form.get("dedupeKey"));
  const mime = file.type || "application/octet-stream";
  const buffer = await file.arrayBuffer();
  const mediaKey = `uploads/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${safeName}`;
  await env.MEDIA.put(mediaKey, buffer, { httpMetadata: { contentType: mime }, customMetadata: { uploadedBy: user.id } });
  return deliverStoredMedia(env, user, conversationId, {
    kind, mediaKey, fileName: safeName, mime, size: file.size, caption, duration, dedupeKey: key,
    contentHash: await bufferHash(buffer),
    inlineDataUrl: file.size > 5 * 1024 * 1024 ? null : `data:${mime};base64,${base64(buffer)}`,
  }, ctx);
}

function brazilianDigits(value: unknown): string {
  const digits = typeof value === "string" ? value.replace(/\D/g, "") : "";
  return digits.length === 10 || digits.length === 11 ? "55" + digits : digits;
}

type StructuredInput = { type: "location"; latitude: unknown; longitude: unknown; title: unknown; address: unknown; dedupeKey?: unknown }
  | { type: "contact"; name: unknown; phone: unknown; dedupeKey?: unknown };

/** Envia localização ou cartão de contato (kind + payload_json; messages.type continua 'text'). */
export async function sendSharedItem(request: Request, env: AppEnv, user: SessionUser, conversationId: string,
  type: "location" | "contact", ctx?: ExecutionContext): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request) as StructuredInput;
  let body: string;
  let payload: Record<string, unknown>;
  let send: (phone: string, instanceRef: string) => Promise<string | null>;
  if (type === "location") {
    const latitude = Number((input as { latitude: unknown }).latitude);
    const longitude = Number((input as { longitude: unknown }).longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw new HttpError("Informe latitude e longitude válidas.", 422);
    }
    const title = cleanText((input as { title: unknown }).title, 100) ?? "Localização";
    const address = cleanText((input as { address: unknown }).address, 300) ?? latitude.toFixed(6) + ", " + longitude.toFixed(6);
    const url = "https://www.google.com/maps?q=" + latitude + "," + longitude;
    body = ["📍 " + title, address, url].join("\n");
    payload = { latitude, longitude, address, name: title };
    send = (phone, instanceRef) => sendLocation(env, phone, { title, address, latitude, longitude }, instanceRef);
  } else {
    const name = cleanText((input as { name: unknown }).name, 120);
    const digits = brazilianDigits((input as { phone: unknown }).phone);
    if (!name) throw new HttpError("Informe o nome do contato.", 422);
    if (digits.length < 12 || digits.length > 15) throw new HttpError("Informe um telefone válido com DDD.", 422);
    body = ["📇 Contato compartilhado", "Nome: " + name, "Telefone: +" + digits].join("\n");
    payload = { name, phones: ["+" + digits] };
    send = (phone, instanceRef) => sendContactCard(env, phone, { name, phone: digits }, instanceRef);
  }
  const key = dedupeKey(input.dedupeKey);
  const hash = await requestHash([conversationId, type, body]);
  const channel = await resolveConversationChannel(env, conversationId);
  const conversation = await env.DB.prepare("SELECT phone FROM contacts WHERE id = ?1").bind(channel.contactId).first<{ phone: string }>();
  if (!conversation) throw new HttpError("Conversa não encontrada.", 404);
  normalizeZApiRecipient(conversation.phone); // grupos: 422 antes de gravar
  const reservation = await reserveSend(env, key, hash);
  if (reservation.replay) return json({ message: reservation.replay });
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO messages (id, conversation_id, channel_id, sender_user_id, direction, type, body, status, zapi_instance_ref, kind, payload_json, created_at) VALUES (?1, ?2, ?3, ?4, 'outbound', 'text', ?5, 'sending', ?6, ?7, ?8, ?9)")
      .bind(id, channel.conversationId, channel.channelId, user.id, body, channel.instanceRef, type, JSON.stringify(payload), createdAt),
    env.DB.prepare("UPDATE conversation_channels SET last_message_at = ?1, service_status = CASE WHEN service_status IN ('new', 'resolved') THEN 'in_progress' ELSE service_status END, updated_at = ?1 WHERE id = ?2").bind(createdAt, channel.channelId),
  ]);
  await updateSendDedupe(env, key, { status: "pending", messageId: id });
  let status: MessageRow["status"] = "sent";
  let providerId: string | null = null;
  let recipientPhone: string | null = null;
  let failure: string | null = null;
  try {
    providerId = await send(conversation.phone, channel.instanceRef);
    recipientPhone = normalizeZApiRecipient(conversation.phone);
  } catch (reason) {
    status = "failed";
    failure = reason instanceof Error ? reason.message : "Falha no envio";
  }
  await env.DB.prepare("UPDATE messages SET status = ?1, zapi_message_id = ?2, recipient_phone = ?3, error_message = ?4 WHERE id = ?5").bind(status, providerId, recipientPhone, failure, id).run();
  await updateSendDedupe(env, key, { status: failure && failure.includes("prazo") ? "uncertain" : status === "failed" ? "failed" : "done",
    messageId: id, providerMessageId: providerId, recipientPhone,
    errorCode: failure ? sendFailureCode(new HttpError(failure, failure.includes("prazo") ? 504 : 502)) : null });
  const row = await env.DB.prepare(messageSelect + " WHERE messages.id = ?1").bind(id).first<StoredMessageRow>();
  const message = row ? presentMessage(row) : null;
  if (message) await env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "message.new", message });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  await audit(env, user, "message.send", "conversation", conversationId, { messageId: id, type, status });
  void ctx;
  return json(status === "failed" ? { message, error: failure ?? "Falha no envio." } : { message }, { status: status === "failed" ? 502 : 201 });
}

/**
 * Cartão de contato recebido/enviado no chat: "Iniciar conversa" ou "Salvar". Reaproveita o contato se o telefone já existir
 * (com/sem 9º dígito) ou cria só nome + telefone. A conversa nasce vazia na instância da conversa de origem e só aparece
 * no chat quando houver mensagem (ou ao ser aberta).
 */
export async function quickStartContact(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ name?: unknown; phone?: unknown; sourceConversationId?: unknown }>(request);
  const digits = brazilianDigits(input.phone);
  if (digits.length < 12 || digits.length > 15) throw new HttpError("Telefone inválido para iniciar a conversa.", 422);
  const name = cleanText(input.name, 120) ?? null;
  let instanceRef = DEFAULT_CHANNEL_REF;
  if (typeof input.sourceConversationId === "string" && input.sourceConversationId) {
    instanceRef = (await resolveConversationChannel(env, input.sourceConversationId)).instanceRef;
  }
  const variants = phoneVariants(digits).slice(0, 8);
  const placeholders = variants.map((_, index) => "?" + (index + 1)).join(", ");
  const existing = await env.DB.prepare("SELECT id FROM contacts WHERE phone IN (" + placeholders + ") ORDER BY (phone = ?1) DESC LIMIT 1")
    .bind(...variants).first<{ id: string }>();
  let contactId = existing?.id ?? "";
  const created = !existing;
  if (!existing) {
    contactId = crypto.randomUUID();
    // Nome digitado por alguém da equipe ao iniciar a conversa: vale mais que o nome do WhatsApp.
    await env.DB.prepare("INSERT INTO contacts (id, phone, name, name_source) VALUES (?1, ?2, ?3, 'team')").bind(contactId, digits, name).run();
  }
  let parent = await env.DB.prepare("SELECT id FROM conversations WHERE contact_id = ?1 ORDER BY created_at, id LIMIT 1").bind(contactId).first<{ id: string }>();
  if (!parent) {
    parent = { id: crypto.randomUUID() };
    await env.DB.prepare("INSERT INTO conversations (id, contact_id) VALUES (?1, ?2)").bind(parent.id, contactId).run();
  }
  const channel = await ensureConversationChannel(env, parent.id, contactId, instanceRef);
  await audit(env, user, "contact.quick_start", "contact", contactId, { created, instanceRef });
  return json({ contactId, conversationId: channel.channelId, created }, { status: created ? 201 : 200 });
}

/** Aviso dentro da conversa (não é enviado ao cliente): fica na linha do tempo com o motivo da perda/reabertura. */
async function recordLeadNotice(env: AppEnv, channel: { channelId: string; conversationId: string; instanceRef: string }, kind: "lead_lost" | "lead_reopened",
  body: string, payload: Record<string, unknown>, createdAt: string): Promise<void> {
  const id = crypto.randomUUID();
  // sender_user_id nulo de propósito: não entra no tempo de primeira resposta nem conta como atendimento humano.
  await env.DB.prepare(`INSERT INTO messages (id, conversation_id, channel_id, sender_user_id, direction, type, body, status, zapi_instance_ref, kind, payload_json, created_at)
    VALUES (?1, ?2, ?3, NULL, 'outbound', 'text', ?4, 'sent', ?5, ?6, ?7, ?8)`)
    .bind(id, channel.conversationId, channel.channelId, body, channel.instanceRef, kind, JSON.stringify(payload), createdAt).run();
  const row = await env.DB.prepare(messageSelect + " WHERE messages.id = ?1").bind(id).first<StoredMessageRow>();
  if (row) await env.CHAT_ROOMS.getByName(channel.channelId).broadcast({ type: "message.new", message: presentMessage(row) });
}

export const LEAD_LOSS_REASONS: Record<string, string> = {
  no_reply: "Não respondeu mais",
  no_eligible_case: "Não tem caso elegível",
  prescribed: "Fora do prazo (prescrição)",
  chose_competitor: "Escolheu outro escritório",
  gave_up: "Desistiu do processo",
  not_worth: "Valor não compensa",
  duplicate_spam: "Duplicado / spam",
};

/** Marca o lead como perdido (motivo obrigatório) e registra o evento; a integração com a Meta Ads lê meta_status='pending'. */
export async function markLeadLost(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ reasonCode?: unknown; reasonText?: unknown }>(request);
  const reasonCode = typeof input.reasonCode === "string" && input.reasonCode in LEAD_LOSS_REASONS ? input.reasonCode : null;
  if (!reasonCode) throw new HttpError("Escolha o motivo da perda.", 422);
  const reasonText = cleanText(input.reasonText, 500);
  if (!reasonText) throw new HttpError("Descreva o motivo da perda.", 422);
  const channel = await resolveConversationChannel(env, conversationId);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE conversation_channels SET lost_at = ?1, lost_reason_code = ?2, lost_reason_text = ?3, lost_by = ?4, updated_at = ?1 WHERE id = ?5")
      .bind(now, reasonCode, reasonText, user.id, channel.channelId),
    env.DB.prepare("INSERT INTO lead_loss_events (id, channel_id, conversation_id, contact_id, event, reason_code, reason_text, user_id, created_at) VALUES (?1, ?2, ?3, ?4, 'lost', ?5, ?6, ?7, ?8)")
      .bind(crypto.randomUUID(), channel.channelId, channel.conversationId, channel.contactId, reasonCode, reasonText, user.id, now),
  ]);
  const reasonLabel = LEAD_LOSS_REASONS[reasonCode];
  await recordLeadNotice(env, channel, "lead_lost",
    ["🚫 Lead perdido — atendimento encerrado", "Motivo: " + reasonLabel, reasonText, "Registrado por " + user.name].join("\n"),
    { reasonCode, reasonLabel, reasonText, byName: user.name, byId: user.id }, now);
  await audit(env, user, "lead.lost", "conversation", conversationId, { reasonCode });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, lostAt: now, reasonCode, reasonLabel: LEAD_LOSS_REASONS[reasonCode] });
}

/** Desfaz "lead perdido" (reabre o lead) mantendo o histórico. */
export async function reopenLead(env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const channel = await resolveConversationChannel(env, conversationId);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE conversation_channels SET lost_at = NULL, lost_reason_code = NULL, lost_reason_text = NULL, lost_by = NULL, updated_at = ?1 WHERE id = ?2").bind(now, channel.channelId),
    env.DB.prepare("INSERT INTO lead_loss_events (id, channel_id, conversation_id, contact_id, event, user_id, meta_status, created_at) VALUES (?1, ?2, ?3, ?4, 'reopened', ?5, 'skipped', ?6)")
      .bind(crypto.randomUUID(), channel.channelId, channel.conversationId, channel.contactId, user.id, now),
  ]);
  await recordLeadNotice(env, channel, "lead_reopened", "↩️ Lead reaberto por " + user.name, { byName: user.name, byId: user.id }, now);
  await audit(env, user, "lead.reopened", "conversation", conversationId);
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true });
}

export async function leadSummary(env: AppEnv): Promise<Response> {
  const counts = await env.DB.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN classification = 'hot' THEN 1 ELSE 0 END) AS hot,
    SUM(CASE WHEN classification = 'warm' THEN 1 ELSE 0 END) AS warm,
    SUM(CASE WHEN classification = 'cold' THEN 1 ELSE 0 END) AS cold FROM conversation_channels
    WHERE contact_id NOT IN (SELECT id FROM contacts WHERE client_type = 'existing')`)
    .first<{ total: number; hot: number; warm: number; cold: number }>();
  const daily = await env.DB.prepare("SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS total FROM conversation_channels WHERE created_at >= datetime('now', '-30 days') AND contact_id NOT IN (SELECT id FROM contacts WHERE client_type = 'existing') GROUP BY day ORDER BY day")
    .all<{ day: string; total: number }>();
  const responseTime = await env.DB.prepare(`SELECT ROUND(AVG((julianday(firstReply.created_at) - julianday(firstInbound.created_at)) * 1440), 1) AS averageFirstResponseMinutes
    FROM conversation_channels ch ${firstResponseJoins} WHERE firstReply.id IS NOT NULL
    AND ch.contact_id NOT IN (SELECT id FROM contacts WHERE client_type = 'existing')`).first<{ averageFirstResponseMinutes: number | null }>();
  return json({ total: Number(counts?.total ?? 0), hot: Number(counts?.hot ?? 0), warm: Number(counts?.warm ?? 0), cold: Number(counts?.cold ?? 0), averageFirstResponseMinutes: responseTime?.averageFirstResponseMinutes ?? null, daily: daily.results });
}

export async function updateClassification(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ classification?: unknown }>(request);
  const value = classification(input.classification);
  const score = value === "hot" ? 75 : value === "warm" ? 50 : 25;
  const result = await env.DB.prepare("UPDATE conversation_channels SET classification = ?1, classification_source = 'manual', score = ?2, updated_at = ?3 WHERE id = ?4")
    .bind(value, score, new Date().toISOString(), conversationId).run();
  if (!result.meta.changes) throw new HttpError("Lead não encontrado.", 404);
  await audit(env, user, "lead.classification.update", "conversation", conversationId, { classification: value });
  return json({ ok: true });
}

export async function updateLeadStage(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ stage?: unknown; contractCount?: unknown }>(request);
  const value = leadStage(input.stage);
  const updatedAt = new Date().toISOString();
  const result = await env.DB.prepare("UPDATE conversation_channels SET stage = ?1, updated_at = ?2 WHERE id = ?3")
    .bind(value, updatedAt, conversationId).run();
  if (!result.meta.changes) throw new HttpError("Lead não encontrado.", 404);
  await audit(env, user, "lead.stage.update", "conversation", conversationId, { stage: value });
  const contract = await import("./contracts");
  const contractKind = contract.contractKindForStage(value);
  if (contractKind) await contract.recordContractEvent(env, user, await resolveConversationChannel(env, conversationId), contractKind, contract.contractQuantity(input.contractCount), { keepExisting: value === "forwarded_legal" });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId });
  return json({ ok: true, stage: value });
}

// Quem só tem a permissão de leads vê nome/telefone/tipo, mas não os dados pessoais sensíveis do cadastro.
const SENSITIVE_CONTACT_FIELDS = ["cpf", "rg", "rgIssuer", "birthDate", "email", "email2", "instagram", "addressLine", "city", "state", "postalCode", "bank", "ccb", "referrerName"] as const;

/**
 * Instagram do cliente: aceita o que a pessoa tiver à mão — `@fulano`, `fulano`, o endereço completo
 * do perfil com ou sem `www`, e com parâmetros colados no fim (o que o aplicativo copia). Guarda
 * sempre no mesmo formato `@perfil`, para a ficha não virar uma mistura de formatos.
 * Campo opcional: vazio é vazio, não é erro.
 */
export function contactInstagram(value: unknown): string | null {
  const raw = cleanText(value, 200);
  if (!raw) return null;
  const profile = raw
    .replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/^instagram\.com\//i, "")
    .replace(/^@/, "").split(/[/?#]/)[0].trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(profile)) throw new HttpError("Informe um perfil válido do Instagram (ex.: @karrersilva).", 422);
  return `@${profile}`;
}

/** Etapa do lead exibida no cartão do cliente: a do canal de atendimento (a que o chat e as etiquetas alteram), preferindo a mais avançada/recente; cai na ficha antiga. */
const CONTACT_LEAD_STAGE_SQL = `COALESCE((SELECT cc.stage FROM conversation_channels cc WHERE cc.contact_id = contacts.id ORDER BY (cc.stage <> 'Primeiro contato') DESC, cc.updated_at DESC LIMIT 1), (SELECT stage FROM conversations WHERE contact_id = contacts.id))`;

export async function listContacts(env: AppEnv, includeSensitive = true): Promise<Response> {
  const result = await env.DB.prepare(`SELECT id, phone, phone2, name, cpf, rg, rg_issuer AS rgIssuer, birth_date AS birthDate, email, email2, instagram,
    origin, referrer_name AS referrerName, address_line AS addressLine, city, state, postal_code AS postalCode, bank, ccb,
    service_area AS serviceArea, service_area_details_json AS serviceAreaDetailsJson, profile_complete AS profileComplete,
    process_type AS processType, process_type_details_json AS processTypeDetailsJson, is_group AS isGroup, client_type AS clientType,
    created_at AS createdAt, (SELECT classification FROM conversations WHERE contact_id = contacts.id) AS classification,
    ${CONTACT_LEAD_STAGE_SQL} AS leadStage,
    (SELECT SUM(quantity) FROM contract_events WHERE contract_events.contact_id = contacts.id AND contract_events.kind = 'signed') AS signedContracts
    FROM contacts ORDER BY created_at DESC LIMIT 2000`).all<Record<string, unknown>>();
  return json({
    contacts: result.results.map(({ processTypeDetailsJson: detailsJson, serviceAreaDetailsJson: serviceAreaJson, ...rawRow }) => {
      const row: Record<string, unknown> = { ...rawRow };
      if (!includeSensitive) for (const field of SENSITIVE_CONTACT_FIELDS) row[field] = null;
      return {
      ...row,
      profileComplete: Boolean(row.profileComplete),
      isGroup: Boolean(row.isGroup),
      processTypeDetails: parseProcessTypeDetails(detailsJson),
      serviceAreaDetails: parseServiceAreaDetails(serviceAreaJson),
      };
    }),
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
  const instagram = contactInstagram(input.instagram);
  const birthDate = cleanText(input.birthDate, 20);
  if (birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(Date.parse(birthDate)))) throw new HttpError("Data de nascimento inválida.", 422);
  // Data no futuro ou idade impossível quase sempre é erro de digitação (ano trocado).
  if (birthDate) {
    const nascimento = Date.parse(`${birthDate}T12:00:00Z`);
    if (nascimento > Date.now()) throw new HttpError("Data de nascimento no futuro.", 422);
    if (nascimento < Date.parse("1900-01-01T12:00:00Z")) throw new HttpError("Data de nascimento muito antiga. Confira o ano.", 422);
  }
  const state = cleanText(input.state, 2);
  if (state && !/^[a-zA-Z]{2}$/.test(state)) throw new HttpError("UF inválida.", 422);
  const postalCode = cleanText(input.postalCode, 12);
  if (postalCode && postalCode.replace(/\D/g, "").length !== 8) throw new HttpError("CEP inválido. Use 8 dígitos.", 422);
  const rg = cleanText(input.rg, 40);
  // RG não tem formato nacional único: aceitamos números e letras com separadores, mas barramos texto solto.
  if (rg && !/^[0-9A-Za-z][0-9A-Za-z.\-/ ]{2,}$/.test(rg)) throw new HttpError("RG inválido. Use números e letras, com ponto, barra ou hífen.", 422);
  if (name && name.replace(/[^\p{L}]/gu, "").length < 2) throw new HttpError("Informe o nome do cliente.", 422);
  const selectedLeadStage = input.leadStage ? leadStage(input.leadStage) : null;
  const origin = input.origin === "instagram" || input.origin === "traffic" || input.origin === "referral" ? input.origin : null;
  const referrerName = origin === "referral" ? cleanText(input.referrerName, 120) : null;
  if (origin === "referral" && !referrerName) throw new HttpError("Informe quem indicou o cliente.", 422);
  const serviceArea = serviceAreaValue(input.serviceArea);
  const rawClientType = input.clientType;
  if (rawClientType !== undefined && rawClientType !== null && rawClientType !== "" && rawClientType !== "new" && rawClientType !== "existing") throw new HttpError("Tipo de cliente inválido.", 422);
  const clientType: "new" | "existing" | null = rawClientType === "new" || rawClientType === "existing" ? rawClientType : null;
  return {
    clientType, name, phone, phone2, origin, referrerName, cpf: cpf || null, rg, rgIssuer: cleanText(input.rgIssuer, 40), birthDate, email, email2, instagram,
    addressLine: cleanText(input.addressLine, 240), city: cleanText(input.city, 100), state: state?.toUpperCase() ?? null,
    postalCode, bank: cleanText(input.bank, 120), ccb: cleanText(input.ccb, 80),
    serviceArea, serviceAreaDetailsJson: serviceAreaDetailsJson(input.serviceAreaDetails),
    processType: processTypeValue(input.processType), processTypeDetailsJson: processTypeDetailsJson(input.processTypeDetails),
    classification: classification(input.classification ?? "warm"), leadStage: selectedLeadStage, profileComplete: Boolean(name && cpf),
  };
}

export async function getContact(env: AppEnv, contactId: string): Promise<Response> {
  const row = await env.DB.prepare(`SELECT id, phone, phone2, name, cpf, rg, rg_issuer AS rgIssuer, birth_date AS birthDate, email, email2, instagram,
    origin, referrer_name AS referrerName, address_line AS addressLine, city, state, postal_code AS postalCode, bank, ccb,
    service_area AS serviceArea, service_area_details_json AS serviceAreaDetailsJson, profile_complete AS profileComplete,
    process_type AS processType, process_type_details_json AS processTypeDetailsJson, is_group AS isGroup, client_type AS clientType, created_at AS createdAt,
    (SELECT classification FROM conversations WHERE contact_id = contacts.id) AS classification,
    ${CONTACT_LEAD_STAGE_SQL} AS leadStage,
    (SELECT SUM(quantity) FROM contract_events WHERE contract_events.contact_id = contacts.id AND contract_events.kind = 'signed') AS signedContracts
    FROM contacts WHERE id = ?1`).bind(contactId).first<Record<string, unknown>>();
  if (!row) throw new HttpError("Cliente não encontrado.", 404);
  const { processTypeDetailsJson: detailsJson, serviceAreaDetailsJson: serviceAreaJson, ...rest } = row;
  return json({ contact: { ...rest, profileComplete: Boolean(row.profileComplete), isGroup: Boolean(row.isGroup), processTypeDetails: parseProcessTypeDetails(detailsJson), serviceAreaDetails: parseServiceAreaDetails(serviceAreaJson) } });
}

export async function createContact(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request);
  const data = contactInput(input);
  const id = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const variants = phoneVariants(data.phone);
  const placeholders = variants.map((_, i) => `?${i + 2}`).join(",");
  const duplicate = await env.DB.prepare(`SELECT id FROM contacts WHERE cpf = ?1 OR phone IN (${placeholders}) LIMIT 1`).bind(data.cpf, ...variants).first();
  if (duplicate) throw new HttpError("WhatsApp ou CPF já cadastrado.", 409);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO contacts (id, phone, phone2, name, origin, referrer_name, cpf, rg, rg_issuer, birth_date, email, email2, instagram, address_line, city, state, postal_code, bank, ccb, service_area, service_area_details_json, process_type, process_type_details_json, profile_complete, client_type, name_source)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, 1, ?24, 'team')`)
      .bind(id, data.phone, data.phone2, data.name, data.origin, data.referrerName, data.cpf, data.rg, data.rgIssuer, data.birthDate, data.email, data.email2, data.instagram, data.addressLine, data.city, data.state, data.postalCode, data.bank, data.ccb, data.serviceArea, data.serviceAreaDetailsJson, data.processType, data.processTypeDetailsJson, data.clientType),
    env.DB.prepare("INSERT INTO conversations (id, contact_id, assignee_id, stage, classification, classification_source, score) VALUES (?1, ?2, ?3, COALESCE(?4, 'Primeiro contato'), ?5, 'manual', ?6)")
      .bind(conversationId, id, user.id, data.leadStage, data.classification, data.classification === "hot" ? 75 : data.classification === "warm" ? 50 : 25),
  ]);
  await ensureConversationChannel(env, conversationId, id, DEFAULT_CHANNEL_REF);
  const linkedProcesses = await linkOrphanPartiesToContact(env, id, data.cpf);
  await audit(env, user, "contact.create", "contact", id, { linkedProcesses });
  return json({ id, conversationId, linkedProcesses }, { status: 201 });
}

export async function updateContact(request: Request, env: AppEnv, user: SessionUser, contactId: string): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request);
  const existing = await env.DB.prepare("SELECT id, phone FROM contacts WHERE id = ?1").bind(contactId).first<{ id: string; phone: string }>();
  if (!existing) throw new HttpError("Cliente não encontrado.", 404);
  const data = contactInput(input, true, existing.phone);
  const variants = phoneVariants(data.phone);
  const placeholders = variants.map((_, i) => `?${i + 3}`).join(",");
  const duplicate = await env.DB.prepare(`SELECT id FROM contacts WHERE id <> ?1 AND (cpf = ?2 OR phone IN (${placeholders})) LIMIT 1`).bind(contactId, data.cpf, ...variants).first();
  if (duplicate) throw new HttpError("WhatsApp ou CPF já cadastrado em outro cliente.", 409);
  const updatedAt = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`UPDATE contacts SET phone = ?1, phone2 = ?2, name = ?3, origin = ?4, referrer_name = ?5, cpf = ?6, rg = ?7, rg_issuer = ?8, birth_date = ?9, email = ?10, email2 = ?11,
      address_line = ?12, city = ?13, state = ?14, postal_code = ?15, bank = ?16, ccb = ?17, service_area = ?18, service_area_details_json = ?19, process_type = ?20, process_type_details_json = ?21, profile_complete = ?22, updated_at = ?23, client_type = COALESCE(?25, client_type), instagram = ?26, name_source = 'team',
      avatar_key = CASE WHEN phone <> ?1 THEN NULL ELSE avatar_key END,
      avatar_checked_at = CASE WHEN phone <> ?1 THEN NULL ELSE avatar_checked_at END WHERE id = ?24`)
      .bind(data.phone, data.phone2, data.name, data.origin, data.referrerName, data.cpf, data.rg, data.rgIssuer, data.birthDate, data.email, data.email2, data.addressLine,
        data.city, data.state, data.postalCode, data.bank, data.ccb, data.serviceArea, data.serviceAreaDetailsJson, data.processType, data.processTypeDetailsJson, data.profileComplete ? 1 : 0, updatedAt, contactId, data.clientType, data.instagram),
    env.DB.prepare(`UPDATE conversations SET stage = COALESCE(?1, stage), classification = ?2, classification_source = 'manual', score = ?3, updated_at = ?4 WHERE contact_id = ?5`)
      .bind(data.leadStage, data.classification, data.classification === "hot" ? 75 : data.classification === "warm" ? 50 : 25, updatedAt, contactId),
    env.DB.prepare(`UPDATE conversation_channels SET stage = COALESCE(?1, stage), classification = ?2, classification_source = 'manual', score = ?3, updated_at = ?4 WHERE contact_id = ?5`)
      .bind(data.leadStage, data.classification, data.classification === "hot" ? 75 : data.classification === "warm" ? 50 : 25, updatedAt, contactId),
  ]);
  if (data.leadStage) await (await import("./contracts")).recordContractsForContact(env, user, contactId, data.leadStage);
  const linkedProcesses = await linkOrphanPartiesToContact(env, contactId, data.cpf);
  await audit(env, user, "contact.update", "contact", contactId, { profileComplete: data.profileComplete, linkedProcesses });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated" });
  return json({ ok: true, id: contactId, profileComplete: data.profileComplete, linkedProcesses });
}

export async function addNote(request: Request, env: AppEnv, user: SessionUser, conversationId: string): Promise<Response> {
  const input = await readJson<{ body?: unknown }>(request);
  const body = cleanText(input.body, 5_000, true)!;
  const channel = await resolveConversationChannel(env, conversationId);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO notes (id, conversation_id, author_id, body) VALUES (?1, ?2, ?3, ?4)").bind(id, channel.conversationId, user.id, body).run();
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

/** Nome do arquivo como o cliente o chamou (acentos e espaços preservados), seguro para cabeçalho HTTP; null se vazio. */
export function originalFileName(requested: string | null): string | null {
  const cleaned = (requested ?? "").replace(/[\u0000-\u001f\u007f"\\/]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  return cleaned || null;
}

function dispositionWithName(type: "inline" | "attachment", fallback: string, requested: string | null): string {
  // Nome já seguro (sem acento/espaço) vai como está; senão acrescenta o nome original em UTF-8 (RFC 5987), com a extensão certa.
  const extension = /\.[a-zA-Z0-9]{1,8}$/.exec(fallback)?.[0] ?? "";
  const original = requested && !/^[a-zA-Z0-9._-]+$/.test(requested) ? (/\.[a-zA-Z0-9]{1,8}$/.test(requested) ? requested : `${requested}${extension}`) : null;
  return original ? `${type}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(original).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}` : `${type}; filename="${fallback}"`;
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
  // O leitor de PDF embutido do navegador é desativado pela diretiva `sandbox`, então só o PDF fica sem ela
  // (e só pode ser incorporado pelo próprio CRM). Os demais tipos continuam isolados; `nosniff` impede que
  // um arquivo rotulado como PDF seja interpretado como página.
  const contentType = (headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
  headers.set("Content-Security-Policy", contentType === "application/pdf" ? "frame-ancestors 'self'" : "default-src 'none'; sandbox");
  headers.set("X-Content-Type-Options", "nosniff");
  if (url?.searchParams.get("download") === "1") {
    headers.set("Content-Disposition", dispositionWithName("attachment", mediaDownloadName(url.searchParams.get("filename"), headers.get("content-type")), originalFileName(url.searchParams.get("filename"))));
  } else if (url?.searchParams.has("filename")) {
    // Visualização: a aba do PDF e o "salvar como" passam a usar o nome que o cliente deu ao arquivo.
    headers.set("Content-Disposition", dispositionWithName("inline", mediaDownloadName(url.searchParams.get("filename"), headers.get("content-type")), originalFileName(url.searchParams.get("filename"))));
  }
  return new Response(object.body, { headers });
}

// -------- URL assinada para mídia pública (usada pelo Z-API baixar documentos grandes) --------
// A Z-API precisa baixar o arquivo do nosso R2 para encaminhar ao WhatsApp. Ela não envia cookies,
// então o endpoint autenticado não serve. Geramos URL com HMAC + prazo curto.

async function mediaHmacKey(env: AppEnv): Promise<CryptoKey> {
  const raw = env.API_HUB_ENCRYPTION_KEY?.trim();
  if (!raw) throw new HttpError("API_HUB_ENCRYPTION_KEY não configurada.", 503);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`media-url:${raw}`));
  return crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function hexEncode(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let index = 0; index < bytes.length; index++) out += bytes[index].toString(16).padStart(2, "0");
  return out;
}

function hexDecode(value: string): Uint8Array {
  if (value.length % 2) throw new Error("Hex inválido.");
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(value.substr(index * 2, 2), 16);
  return bytes;
}

export async function signMediaUrl(env: AppEnv, key: string, ttlSeconds = 3600): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(ttlSeconds, 86400));
  const hmacKey = await mediaHmacKey(env);
  const payload = `${key}|${exp}`;
  const signature = await crypto.subtle.sign("HMAC", hmacKey, new TextEncoder().encode(payload));
  const base = env.APP_BASE_URL?.replace(/\/$/, "") ?? "";
  if (!base) throw new HttpError("APP_BASE_URL não configurado para URL pública.", 503);
  return `${base}/api/media/signed/${encodeURIComponent(key)}?exp=${exp}&sig=${hexEncode(signature)}`;
}

export async function getSignedMedia(env: AppEnv, key: string, url: URL, request?: Request): Promise<Response> {
  const exp = Number(url.searchParams.get("exp"));
  const sig = url.searchParams.get("sig");
  if (!Number.isFinite(exp) || !sig || !/^[0-9a-f]+$/.test(sig)) throw new HttpError("Assinatura inválida.", 401);
  if (exp < Math.floor(Date.now() / 1000)) throw new HttpError("URL expirada.", 410);
  const hmacKey = await mediaHmacKey(env);
  const payload = `${key}|${exp}`;
  const valid = await crypto.subtle.verify("HMAC", hmacKey, hexDecode(sig), new TextEncoder().encode(payload));
  if (!valid) throw new HttpError("Assinatura inválida.", 401);
  const head = await env.MEDIA.head(key);
  if (!head) throw new HttpError("Arquivo não encontrado.", 404);
  if (request?.method === "HEAD") {
    // Alguns baixadores conferem tamanho e suporte a faixa antes de puxar o arquivo.
    const probe = new Headers();
    head.writeHttpMetadata(probe);
    probe.set("ETag", head.httpEtag);
    probe.set("Accept-Ranges", "bytes");
    probe.set("Content-Length", String(head.size));
    probe.set("X-Content-Type-Options", "nosniff");
    return new Response(null, { headers: probe });
  }
  const range = parseByteRange(request?.headers.get("range") ?? null, head.size);
  const object = await env.MEDIA.get(key, range ? { range } : undefined);
  if (!object) throw new HttpError("Arquivo não encontrado.", 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Cache-Control", "public, max-age=300, immutable");
  headers.set("X-Content-Type-Options", "nosniff");
  // Sem isto o baixador não sabe que pode pedir por faixa, e arquivo grande vira um download só, sem retomada.
  headers.set("Accept-Ranges", "bytes");
  if (range) {
    headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`);
    headers.set("Content-Length", String(range.length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(head.size));
  return new Response(object.body, { headers });
}
