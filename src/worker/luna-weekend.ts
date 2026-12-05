import { audit, type MessageRow } from "./repository";
import { INBOX_ROOM } from "./realtime";
import type { AppEnv } from "./types";
import { sendTextDetailed } from "./zapi";
import { resolveConversationChannel } from "./conversation-channels";
import { holidaysFromDate } from "./holidays";
import { autonomousRepliesEnabled } from "./luna-autonomous";

export const OFF_HOURS_REPLY_TEXT = "Olá! Aqui é a Luna, assistente virtual da Karrer. Recebemos sua mensagem. Nosso atendimento funciona de segunda a sexta, das 09h às 17h30. Deixe sua dúvida por aqui e responderemos dentro do horário de funcionamento do escritório.";

const OPENS = 9 * 60;
const CLOSES = 17 * 60 + 30;
/** Mensagem entregue com atraso pelo provedor não gera aviso: o horário dela já passou. */
const MAX_AGE_MS = 15 * 60_000;
/** Se alguém da equipe escreveu há pouco, a conversa está sendo atendida mesmo fora do horário. */
const TEAM_ACTIVE_MS = 30 * 60_000;

/**
 * null dentro do expediente (segunda a sexta, 09h às 17h30 de Manaus, fora feriados).
 * Fora dele, devolve a data da próxima abertura: um aviso por conversa a cada período fechado.
 */
export function offHoursKey(value: Date): string | null {
  if (Number.isNaN(value.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Manaus", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(value).map((part) => [part.type, part.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  const holidays = holidaysFromDate(today);
  const date = new Date(`${today}T12:00:00Z`);
  const works = () => date.getUTCDay() >= 1 && date.getUTCDay() <= 5 && !holidays.has(date.toISOString().slice(0, 10));
  if (works() && minutes >= OPENS && minutes < CLOSES) return null;
  if (!(works() && minutes < OPENS)) do date.setUTCDate(date.getUTCDate() + 1); while (!works());
  return date.toISOString().slice(0, 10);
}

export function isWeekendInManaus(value: Date): boolean {
  return !Number.isNaN(value.getTime()) && ["Sat", "Sun"].includes(new Intl.DateTimeFormat("en-US", { timeZone: "America/Manaus", weekday: "short" }).format(value));
}

type WeekendConversation = { phone: string; contactId: string; instanceRef: string; isGroup: number; lunaAnswers: number };

async function markWeekendReply(env: AppEnv, conversationId: string, weekendKey: string, status: "sent" | "failed", values: { outboundMessageId?: string | null; errorCode?: string | null }): Promise<void> {
  await env.DB.prepare(`UPDATE weekend_auto_replies SET status = ?1, outbound_message_id = COALESCE(?2, outbound_message_id), error_code = ?3,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE conversation_id = ?4 AND weekend_key = ?5`)
    .bind(status, values.outboundMessageId ?? null, values.errorCode ?? null, conversationId, weekendKey).run();
}

export async function processWeekendAutoReply(env: AppEnv, message: Pick<MessageRow, "id" | "conversationId" | "direction" | "createdAt">, now = new Date()): Promise<void> {
  if (message.direction !== "inbound") return;
  const weekendKey = offHoursKey(new Date(message.createdAt));
  if (!weekendKey || now.getTime() - Date.parse(message.createdAt) > MAX_AGE_MS) return;
  const channel = await resolveConversationChannel(env, message.conversationId);
  const conversation = await env.DB.prepare(`SELECT ct.phone, ct.id AS contactId, ch.instance_ref AS instanceRef, ct.is_group AS isGroup,
    (ch.luna_autonomous_enabled = 1 AND ch.assignee_id IS NULL AND ch.service_status <> 'resolved') AS lunaAnswers
    FROM conversation_channels ch JOIN contacts ct ON ct.id = ch.contact_id WHERE ch.id = ?1`).bind(channel.channelId).first<WeekendConversation>();
  if (!conversation || conversation.isGroup) return;
  // Durante a semana a Luna autônoma, quando ligada na conversa, já responde: não manda os dois.
  if (conversation.lunaAnswers && autonomousRepliesEnabled(env) && !isWeekendInManaus(new Date(message.createdAt))) return;
  const team = await env.DB.prepare(`SELECT 1 AS active FROM messages WHERE conversation_id = ?1 AND direction = 'outbound' AND created_at >= ?2
      AND (sender_user_id IS NOT NULL OR payload_json LIKE '%"origin":"phone"%') LIMIT 1`)
    .bind(channel.conversationId, new Date(now.getTime() - TEAM_ACTIVE_MS).toISOString()).first();
  if (team) return;
  const claim = await env.DB.prepare(`INSERT INTO weekend_auto_replies
    (id, conversation_id, weekend_key, inbound_message_id, status)
    VALUES (?1, ?2, ?3, ?4, 'processing')
    ON CONFLICT(conversation_id, weekend_key) DO UPDATE SET
      inbound_message_id = excluded.inbound_message_id,
      status = 'processing', error_code = NULL,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE weekend_auto_replies.status = 'failed'`)
    .bind(crypto.randomUUID(), channel.conversationId, weekendKey, message.id).run();
  if (!claim.meta.changes) return;
  try {
    const instanceRef = conversation.instanceRef ?? "env-default";
    const sent = instanceRef === "env-default"
      ? await sendTextDetailed(env, conversation.phone, OFF_HOURS_REPLY_TEXT)
      : await sendTextDetailed(env, conversation.phone, OFF_HOURS_REPLY_TEXT, instanceRef);
    const outboundId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO messages
        (id, conversation_id, channel_id, sender_user_id, direction, type, body, status, zapi_message_id, recipient_phone, zapi_instance_ref, created_at)
        VALUES (?1, ?2, ?3, NULL, 'outbound', 'text', ?4, 'sent', ?5, ?6, ?7, ?8)`)
        .bind(outboundId, channel.conversationId, channel.channelId, OFF_HOURS_REPLY_TEXT, sent.messageId, sent.recipientPhone, instanceRef, createdAt),
      env.DB.prepare("UPDATE conversation_channels SET last_message_at = ?1, updated_at = ?1 WHERE id = ?2")
        .bind(createdAt, channel.channelId),
    ]);
    await markWeekendReply(env, channel.conversationId, weekendKey, "sent", { outboundMessageId: outboundId });
    const outbound: MessageRow = { id: outboundId, conversationId: message.conversationId, direction: "outbound", type: "text", body: OFF_HOURS_REPLY_TEXT,
      mediaKey: null, fileName: null, duration: null, status: "sent", createdAt, editedAt: null, deletedAt: null,
      recipientMismatch: false, senderUserId: null, senderName: null, canEdit: false, canDelete: false };
    await env.CHAT_ROOMS.getByName(message.conversationId).broadcast({ type: "message.new", message: outbound });
    await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId: message.conversationId });
    await audit(env, null, "luna.weekend_auto_reply", "conversation", message.conversationId, { weekendKey, inboundMessageId: message.id });
  } catch (reason) {
    const errorCode = reason instanceof Error ? reason.name || "WEEKEND_AUTO_REPLY_FAILED" : "WEEKEND_AUTO_REPLY_FAILED";
    await markWeekendReply(env, channel.conversationId, weekendKey, "failed", { errorCode }).catch(() => undefined);
    console.error(JSON.stringify({ event: "luna.weekend_auto_reply.failed", conversationId: message.conversationId, weekendKey, code: errorCode }));
  }
}

export function scheduleWeekendAutoReply(env: AppEnv, ctx: ExecutionContext | undefined, message: Pick<MessageRow, "id" | "conversationId" | "direction" | "createdAt">): void {
  if (!ctx || message.direction !== "inbound") return;
  ctx.waitUntil(processWeekendAutoReply(env, message));
}
