import { safeEqual } from "./auth";
import { getApiHubSecret } from "./api-hub-secrets";
import { HttpError, json, readJson } from "./http";
import { audit, messageSelect, presentMessage, type StoredMessageRow } from "./repository";
import type { AppEnv, ZApiPayload } from "./types";
import { normalizeIncoming, normalizeStatusUpdate, storeRemoteMedia } from "./zapi";
import { INBOX_ROOM } from "./realtime";
import { scheduleHumanConversationMemory } from "./luna-passive";
import { scheduleAutonomousReply } from "./luna-autonomous";
import { scheduleAutomaticLeadClassification } from "./lead-classification";
import { scheduleWeekendAutoReply } from "./luna-weekend";
import { callbackMatchesRecipient, isZApiLid, normalizeZApiRecipient } from "./recipient-safety";

function normalizeApiHubPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const phone = value.replace(/\D/g, "");
  return phone.length >= 10 && phone.length <= 15 ? phone : null;
}

async function persistApiHubWebhookStatus(env: AppEnv, instanceRef: string | null, payload: ZApiPayload): Promise<boolean> {
  const type = payload.type?.toLowerCase() ?? "";
  const connectedCallback = type === "connectedcallback";
  const disconnectedCallback = type === "disconnectedcallback";
  const callbackPhone = connectedCallback ? normalizeApiHubPhone(payload.phone) : normalizeApiHubPhone(payload.connectedPhone);
  const legacyInstanceId = await getApiHubSecret(env, "ZAPI_INSTANCE_ID");
  const target = instanceRef ?? (payload.instanceId && payload.instanceId === legacyInstanceId ? "env-default" : null);
  if (!target || (!connectedCallback && !disconnectedCallback && !callbackPhone)) return false;

  const now = new Date().toISOString();
  const connected = connectedCallback ? (payload.connected === false ? 0 : 1) : disconnectedCallback ? 0 : null;
  const smartphoneConnected = connectedCallback ? 1 : disconnectedCallback ? 0 : null;
  const errorMessage = disconnectedCallback && typeof payload.error === "string" ? payload.error.trim().slice(0, 240) || "Instância desconectada." : null;
  if (target === "env-default") {
    if (connectedCallback || disconnectedCallback) {
      await env.DB.prepare(`INSERT INTO api_hub_legacy_status
        (instance_ref, phone, connected, smartphone_connected, last_status_code, last_checked_at, last_error, updated_at)
        VALUES ('env-default', ?1, ?2, ?3, NULL, ?4, ?5, ?4)
        ON CONFLICT(instance_ref) DO UPDATE SET
          phone = COALESCE(excluded.phone, api_hub_legacy_status.phone),
          connected = excluded.connected,
          smartphone_connected = excluded.smartphone_connected,
          last_checked_at = excluded.last_checked_at,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at`)
        .bind(callbackPhone, connected, smartphoneConnected, now, errorMessage).run();
    } else {
      await env.DB.prepare(`INSERT INTO api_hub_legacy_status (instance_ref, phone, updated_at)
        VALUES ('env-default', ?1, ?2)
        ON CONFLICT(instance_ref) DO UPDATE SET phone = COALESCE(excluded.phone, api_hub_legacy_status.phone), updated_at = excluded.updated_at`)
        .bind(callbackPhone, now).run();
    }
    return true;
  }

  await env.DB.prepare(`UPDATE api_hub_zapi_instances SET
    phone = COALESCE(?1, phone),
    connected = COALESCE(?2, connected),
    smartphone_connected = COALESCE(?3, smartphone_connected),
    last_checked_at = COALESCE(?4, last_checked_at),
    last_error = CASE WHEN ?4 IS NULL THEN last_error ELSE ?5 END,
    updated_at = ?6
    WHERE id = ?7 AND enabled = 1`)
    .bind(callbackPhone, connected, smartphoneConnected, connectedCallback || disconnectedCallback ? now : null, errorMessage, now, target).run();
  return true;
}

export function presencePhoneCandidates(phone: string): string[] {
  if (isZApiLid(phone)) return [phone];
  if (!phone.startsWith("55")) return [phone];
  const local = phone.slice(4);
  if (phone.length === 12 && /^[6-9]/.test(local)) return [phone, `${phone.slice(0, 4)}9${local}`];
  if (phone.length === 13 && local.startsWith("9")) return [phone, `${phone.slice(0, 4)}${local.slice(1)}`];
  return [phone];
}

async function claimInboundEvent(env: AppEnv, messageId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 30_000).toISOString();
  const result = await env.DB.prepare(`INSERT INTO zapi_event_locks (event_key, expires_at)
    VALUES (?1, ?2)
    ON CONFLICT(event_key) DO UPDATE SET expires_at = excluded.expires_at
    WHERE zapi_event_locks.expires_at <= ?3`).bind(`message:${messageId}`, expiresAt, now).run();
  return Boolean(result.meta.changes);
}

export async function handleZApiWebhook(request: Request, env: AppEnv, suppliedToken: string,
  ctx?: ExecutionContext, expectedToken?: string, instanceRef: string | null = null): Promise<Response> {
  expectedToken = expectedToken ?? await getApiHubSecret(env, "ZAPI_WEBHOOK_TOKEN");
  if (!expectedToken) throw new HttpError("Webhook Z-API ainda não configurado.", 503);
  if (!(await safeEqual(suppliedToken, expectedToken))) throw new HttpError("Webhook não autorizado.", 401);

  const payload = await readJson<ZApiPayload>(request, 2_000_000);
  const connectionCallback = payload.type?.toLowerCase() === "connectedcallback" || payload.type?.toLowerCase() === "disconnectedcallback";
  await persistApiHubWebhookStatus(env, instanceRef, payload);
  if (connectionCallback) return json({ ok: true });
  if (payload.type?.toLowerCase() === "presencechatcallback") {
    const phone = normalizeZApiRecipient(payload.phone);
    const chatLid = payload.chatLid && isZApiLid(payload.chatLid) ? payload.chatLid.trim() : isZApiLid(phone) ? phone : "";
    const presence = payload.status?.toUpperCase();
    if (presence === "PAUSED") return json({ ok: true });
    if (!presence || !["AVAILABLE", "UNAVAILABLE", "COMPOSING", "RECORDING"].includes(presence)) return json({ ok: true });
    const online = presence === "AVAILABLE" || presence === "COMPOSING" || presence === "RECORDING";
    const lastSeenValue = payload.lastSeen && payload.lastSeen > 0 ? payload.lastSeen : Date.now();
    const lastSeenAt = new Date(lastSeenValue < 1_000_000_000_000 ? lastSeenValue * 1_000 : lastSeenValue).toISOString();
    const [primary, alternate] = presencePhoneCandidates(phone);
    const conversation = await env.DB.prepare("SELECT c.id FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE ct.phone = ?1 OR ct.phone = ?2 OR ct.chat_lid = ?3 ORDER BY CASE WHEN ct.phone = ?1 THEN 0 WHEN ct.chat_lid = ?3 THEN 1 ELSE 2 END LIMIT 1")
      .bind(primary, alternate ?? primary, chatLid).first<{ id: string }>();
    if (conversation) {
      await env.DB.prepare("UPDATE conversations SET online = ?1, last_seen_at = ?2, updated_at = ?3 WHERE id = ?4")
        .bind(online ? 1 : 0, lastSeenAt, new Date().toISOString(), conversation.id).run();
      await env.CHAT_ROOMS.getByName(conversation.id).broadcast({ type: "conversation.presence", online, lastSeenAt });
      await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId: conversation.id });
    }
    return json({ ok: true });
  }
  const statusUpdates = normalizeStatusUpdate(payload);
  if (statusUpdates) {
    if (statusUpdates.length) {
      type CallbackMessage = { id: string; conversationId: string; recipientPhone: string | null;
        contactPhone: string; chatLid: string | null; recipientMismatchAt: string | null };
      const affected = await Promise.all(statusUpdates.map(async ({ messageId, status }) => {
        const message = await env.DB.prepare(`SELECT m.id, m.conversation_id AS conversationId,
          m.recipient_phone AS recipientPhone, m.recipient_mismatch_at AS recipientMismatchAt,
          ct.phone AS contactPhone, ct.chat_lid AS chatLid
          FROM messages m JOIN conversations c ON c.id = m.conversation_id
          JOIN contacts ct ON ct.id = c.contact_id WHERE m.zapi_message_id = ?1`)
          .bind(messageId).first<CallbackMessage>();
        const mismatch = Boolean(message?.recipientPhone && payload.phone
          && !callbackMatchesRecipient(message.recipientPhone, payload.phone, message.contactPhone, message.chatLid));
        return { message, status, mismatch };
      }));
      const known = affected.filter((item): item is typeof item & { message: CallbackMessage } => Boolean(item.message));
      if (known.length) await env.DB.batch(known.map(({ message, status, mismatch }) =>
        env.DB.prepare(`UPDATE messages SET status = ?1,
          recipient_mismatch_at = CASE WHEN ?2 = 1 THEN COALESCE(recipient_mismatch_at, ?3) ELSE recipient_mismatch_at END
          WHERE id = ?4`).bind(status, mismatch ? 1 : 0, new Date().toISOString(), message.id),
      ));
      await Promise.all(known.map(async ({ message, status, mismatch }) => {
        if (mismatch && !message.recipientMismatchAt) {
          await audit(env, null, "message.recipient_mismatch", "message", message.id, { conversationId: message.conversationId,
            recordedRecipient: message.recipientPhone, reportedByZApi: payload.phone, contactPhone: message.contactPhone, contactLid: message.chatLid });
          const row = await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1`).bind(message.id).first<StoredMessageRow>();
          if (row) await env.CHAT_ROOMS.getByName(message.conversationId).broadcast({ type: "message.updated", message: presentMessage(row) });
        }
        await env.CHAT_ROOMS.getByName(message.conversationId).broadcast({ type: "message.status", messageId: message.id, status });
        await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId: message.conversationId });
      }));
    }
    return json({ ok: true, updated: statusUpdates.length });
  }

  const incoming = normalizeIncoming(payload);
  const existing = await env.DB.prepare("SELECT id FROM messages WHERE zapi_message_id = ?1")
    .bind(incoming.zapiMessageId).first<{ id: string }>();
  if (existing) return json({ ok: true, duplicate: true });
  if (!(await claimInboundEvent(env, incoming.zapiMessageId))) return json({ ok: true, duplicate: true, processing: true });

  type ContactIdentity = { id: string; phone: string; chatLid: string | null; name: string | null };
  const matches = await env.DB.prepare("SELECT id, phone, chat_lid AS chatLid, name FROM contacts WHERE phone = ?1 OR phone = ?2 OR chat_lid = ?2")
    .bind(incoming.phone, incoming.chatLid ?? "").all<ContactIdentity>();
  if (matches.results.length > 1) throw new HttpError("Telefone e LID pertencem a contatos diferentes. Recebimento interrompido.", 409);
  let contact = matches.results[0] ?? null;
  if (contact?.chatLid && incoming.chatLid && contact.chatLid !== incoming.chatLid) {
    throw new HttpError("LID divergente para o contato. Recebimento interrompido.", 409);
  }
  if (!contact) {
    contact = { id: crypto.randomUUID(), phone: incoming.phone, chatLid: incoming.chatLid, name: null };
    await env.DB.prepare("INSERT INTO contacts (id, phone, chat_lid, name) VALUES (?1, ?2, ?3, ?4)")
      .bind(contact.id, incoming.phone, incoming.chatLid, incoming.name).run();
  } else {
    const realPhone = isZApiLid(incoming.phone) ? contact.phone : incoming.phone;
    const placeholderName = !contact.name || contact.name === contact.phone || contact.name === contact.chatLid || isZApiLid(contact.name);
    const nextName = incoming.name && placeholderName ? incoming.name : contact.name;
    await env.DB.prepare("UPDATE contacts SET phone = ?1, chat_lid = COALESCE(chat_lid, ?2), name = ?3, updated_at = ?4 WHERE id = ?5")
      .bind(realPhone, incoming.chatLid, nextName, new Date().toISOString(), contact.id).run();
  }

  let conversation = await env.DB.prepare("SELECT id FROM conversations WHERE contact_id = ?1")
    .bind(contact.id).first<{ id: string }>();
  if (!conversation) {
    conversation = { id: crypto.randomUUID() };
    await env.DB.prepare("INSERT INTO conversations (id, contact_id) VALUES (?1, ?2)")
      .bind(conversation.id, contact.id).run();
  }

  const messageId = crypto.randomUUID();
  let mediaKey: string | null = null;
  if (incoming.mediaUrl) {
    mediaKey = `zapi/${conversation.id}/${messageId}`;
    await storeRemoteMedia(env, incoming.mediaUrl, mediaKey, incoming.mime);
  }

  await env.DB.batch([
    env.DB.prepare(`INSERT INTO messages
      (id, conversation_id, direction, type, body, media_key, file_name, mime, duration, status, zapi_message_id, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`)
      .bind(messageId, conversation.id, incoming.direction, incoming.type, incoming.body, mediaKey, incoming.fileName, incoming.mime, incoming.duration,
        incoming.direction === "inbound" ? "received" : "sent", incoming.zapiMessageId, incoming.createdAt),
    env.DB.prepare(`UPDATE conversations SET last_message_at = ?1,
      unread_count = unread_count + CASE WHEN ?2 = 'inbound' THEN 1 ELSE 0 END,
      waiting_since = CASE WHEN ?2 = 'inbound' AND unread_count = 0 THEN ?1 ELSE waiting_since END,
      service_status = CASE WHEN ?2 = 'inbound' AND service_status IN ('waiting_customer', 'resolved') THEN 'new' ELSE service_status END,
      last_seen_at = CASE WHEN ?2 = 'inbound' THEN ?1 ELSE last_seen_at END,
      updated_at = ?1 WHERE id = ?3`)
      .bind(incoming.createdAt, incoming.direction, conversation.id),
  ]);

  const message = await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1`).bind(messageId).first<StoredMessageRow>();
  if (message) await env.CHAT_ROOMS.getByName(conversation.id).broadcast({ type: "message.new", message: presentMessage(message) });
  if (incoming.direction === "inbound") await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "message.incoming", conversationId: conversation.id });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId: conversation.id });
  if (incoming.direction === "inbound") scheduleWeekendAutoReply(env, ctx, { id: messageId, conversationId: conversation.id, direction: incoming.direction, createdAt: incoming.createdAt });
  scheduleHumanConversationMemory(env, ctx, { id: messageId, conversationId: conversation.id, direction: incoming.direction,
    type: incoming.type, body: incoming.body, mediaKey, fileName: incoming.fileName, mime: incoming.mime, createdAt: incoming.createdAt });
  scheduleAutonomousReply(env, ctx, { id: messageId, conversationId: conversation.id, direction: incoming.direction,
    type: incoming.type, body: incoming.body, mediaKey, fileName: incoming.fileName, mime: incoming.mime, createdAt: incoming.createdAt });
  if (incoming.direction === "inbound") scheduleAutomaticLeadClassification(env, ctx, conversation.id);
  return json({ ok: true }, { status: 201 });
}
