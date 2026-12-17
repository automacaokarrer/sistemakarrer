import { safeEqual } from "./auth";
import { getApiHubSecret } from "./api-hub-secrets";
import { HttpError, json, phoneVariants, readJson } from "./http";
import { audit, messageSelect, presentMessage, type StoredMessageRow } from "./repository";
import type { AppEnv, ZApiPayload } from "./types";
import { fetchZApiContactName, normalizeIncoming, normalizeStatusUpdate, storeRemoteMedia, type NormalizedIncoming } from "./zapi";
import { quoteReferenceOf, quoteSnapshot, type QuotedSnapshot } from "./zapi-incoming";
import { INBOX_ROOM } from "./realtime";
import { scheduleHumanConversationMemory } from "./luna-passive";
import { scheduleAutonomousReply } from "./luna-autonomous";
import { scheduleAutomaticLeadClassification } from "./lead-classification";
import { scheduleWeekendAutoReply } from "./luna-weekend";
import { callbackMatchesRecipient, isZApiGroupId, isZApiLid, normalizeZApiRecipient } from "./recipient-safety";
import { ensureConversationChannel } from "./conversation-channels";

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

async function claimInboundEvent(env: AppEnv, instanceRef: string, messageId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 30_000).toISOString();
  const result = await env.DB.prepare(`INSERT INTO zapi_event_locks (event_key, expires_at)
    VALUES (?1, ?2)
    ON CONFLICT(event_key) DO UPDATE SET expires_at = excluded.expires_at
    WHERE zapi_event_locks.expires_at <= ?3`).bind(`message:${instanceRef}:${messageId}`, expiresAt, now).run();
  return Boolean(result.meta.changes);
}

export async function handleZApiWebhook(request: Request, env: AppEnv, suppliedToken: string,
  ctx?: ExecutionContext, expectedToken?: string, instanceRef: string | null = null): Promise<Response> {
  expectedToken = expectedToken ?? await getApiHubSecret(env, "ZAPI_WEBHOOK_TOKEN");
  if (!expectedToken) throw new HttpError("Webhook Z-API ainda não configurado.", 503);
  if (!(await safeEqual(suppliedToken, expectedToken))) throw new HttpError("Webhook não autorizado.", 401);

  const payload = await readJson<ZApiPayload>(request, 2_000_000);
  const channelRef = instanceRef ?? "env-default";
  const connectionCallback = payload.type?.toLowerCase() === "connectedcallback" || payload.type?.toLowerCase() === "disconnectedcallback";
  await persistApiHubWebhookStatus(env, instanceRef, payload);
  if (connectionCallback) return json({ ok: true });
  if (payload.type?.toLowerCase() === "presencechatcallback") {
    const phone = normalizeZApiRecipient(payload.phone);
    const chatLid = payload.chatLid && isZApiLid(payload.chatLid) ? payload.chatLid.trim() : isZApiLid(phone) ? phone : "";
    const presence = payload.status?.toUpperCase();
    if (!presence || !["AVAILABLE", "UNAVAILABLE", "COMPOSING", "RECORDING", "PAUSED"].includes(presence)) return json({ ok: true });
    const online = presence === "AVAILABLE" || presence === "COMPOSING" || presence === "RECORDING";
    const transient = presence === "COMPOSING" || presence === "RECORDING" || presence === "PAUSED";
    // Online = agora (a Z-API nem sempre manda o horário); offline usa o "visto por último" informado pelo contato.
    const lastSeenValue = payload.lastSeen && payload.lastSeen > 0 ? payload.lastSeen : Date.now();
    const lastSeenAt = online ? new Date().toISOString() : new Date(lastSeenValue < 1_000_000_000_000 ? lastSeenValue * 1_000 : lastSeenValue).toISOString();
    const [primary, alternate] = presencePhoneCandidates(phone);
    const conversation = await env.DB.prepare("SELECT ch.id FROM conversation_channels ch JOIN contacts ct ON ct.id = ch.contact_id WHERE (ct.phone = ?1 OR ct.phone = ?2 OR ct.chat_lid = ?3) AND ch.instance_ref = ?4 ORDER BY ch.last_message_at DESC LIMIT 1")
      .bind(primary, alternate ?? primary, chatLid, channelRef).first<{ id: string }>();
    if (conversation) {
      // Digitando/gravando/pausou são efêmeros: só transmitem, sem gravar no banco (evita escrita a cada tecla).
      if (!transient) {
        await env.DB.prepare("UPDATE conversation_channels SET online = ?1, last_seen_at = ?2, updated_at = ?3 WHERE id = ?4")
          .bind(online ? 1 : 0, lastSeenAt, new Date().toISOString(), conversation.id).run();
      }
      const event = { type: "conversation.presence", conversationId: conversation.id, status: presence.toLowerCase(), online: presence === "PAUSED" ? undefined : online, lastSeenAt: presence === "PAUSED" ? undefined : lastSeenAt };
      await Promise.all([
        env.CHAT_ROOMS.getByName(conversation.id).broadcast(event),
        env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast(event),
      ]);
    }
    return json({ ok: true });
  }
  const statusUpdates = normalizeStatusUpdate(payload);
  if (statusUpdates) {
    if (statusUpdates.length) {
      type CallbackMessage = { id: string; conversationId: string; recipientPhone: string | null;
        contactPhone: string; chatLid: string | null; recipientMismatchAt: string | null };
      const affected = await Promise.all(statusUpdates.map(async ({ messageId, status }) => {
        const message = await env.DB.prepare(`SELECT m.id, m.channel_id AS conversationId,
          m.recipient_phone AS recipientPhone, m.recipient_mismatch_at AS recipientMismatchAt,
          ct.phone AS contactPhone, ct.chat_lid AS chatLid
          FROM messages m JOIN conversations c ON c.id = m.conversation_id
          JOIN contacts ct ON ct.id = c.contact_id WHERE m.zapi_message_id = ?1 AND m.zapi_instance_ref = ?2`)
          .bind(messageId, channelRef).first<CallbackMessage>();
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

  // REVOKE = alguém apagou uma mensagem no WhatsApp. Não é conteúdo: marca a original como apagada (se vier o ID) e não cria balão.
  if (typeof payload.notification === "string" && payload.notification.toUpperCase() === "REVOKE") {
    const ref = (payload as Record<string, unknown>).referencedMessage as { messageId?: unknown } | undefined;
    const params = (payload as Record<string, unknown>).notificationParameters;
    const candidates = [ref?.messageId, ...(Array.isArray(params) ? params : [])].filter((value): value is string => typeof value === "string" && value.length > 2);
    for (const messageId of candidates) {
      const target = await env.DB.prepare("SELECT id, channel_id AS channelId FROM messages WHERE zapi_message_id = ?1 AND zapi_instance_ref = ?2")
        .bind(messageId, channelRef).first<{ id: string; channelId: string }>();
      if (!target) continue;
      // O CRM guarda tudo: a mensagem apagada no celular continua legível e só ganha a marca "apagada no WhatsApp".
      await env.DB.prepare("UPDATE messages SET payload_json = json_set(COALESCE(payload_json, '{}'), '$.revokedAt', ?1) WHERE id = ?2").bind(new Date().toISOString(), target.id).run();
      const updated = await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1`).bind(target.id).first<StoredMessageRow>();
      if (updated) await env.CHAT_ROOMS.getByName(target.channelId).broadcast({ type: "message.updated", message: presentMessage(updated) });
      return json({ ok: true, revoked: true });
    }
    await audit(env, null, "message.revoke_unmatched", "message", crypto.randomUUID(), { instance: channelRef, keys: Object.keys(payload).slice(0, 40), hasReference: Boolean(ref) }).catch(() => undefined);
    return json({ ok: true, ignored: "revoke" }, { status: 202 });
  }
  const incoming = normalizeIncoming(payload);
  if (incoming.reaction) {
    const reaction = incoming.reaction;
    const target = await env.DB.prepare("SELECT id, channel_id AS channelId FROM messages WHERE zapi_message_id = ?1 AND zapi_instance_ref = ?2")
      .bind(reaction.targetMessageId, channelRef).first<{ id: string; channelId: string }>();
    if (!target) throw new HttpError("Reação a uma mensagem que não está no CRM.", 202);
    if (reaction.emoji) {
      await env.DB.prepare(`INSERT INTO message_reactions (channel_id, target_zapi_message_id, reactor, emoji, from_me, reacted_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6)
        ON CONFLICT(channel_id, target_zapi_message_id, reactor) DO UPDATE SET emoji = excluded.emoji, from_me = excluded.from_me, reacted_at = excluded.reacted_at`)
        .bind(target.channelId, reaction.targetMessageId, reaction.reactor, reaction.emoji, incoming.direction === "outbound" ? 1 : 0, incoming.createdAt).run();
    } else {
      await env.DB.prepare("DELETE FROM message_reactions WHERE channel_id = ?1 AND target_zapi_message_id = ?2 AND reactor = ?3")
        .bind(target.channelId, reaction.targetMessageId, reaction.reactor).run();
    }
    const updated = await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1`).bind(target.id).first<StoredMessageRow>();
    if (updated) await env.CHAT_ROOMS.getByName(target.channelId).broadcast({ type: "message.updated", message: presentMessage(updated) });
    return json({ ok: true, reaction: true }, { status: 201 });
  }
  // Z-API ocasionalmente devolve o nome do próprio perfil da instância em `senderName`/`chatName`
  // (sobretudo em outbound/`fromMe=true` onde o remetente é o próprio perfil Business, e também em
  // inbound quando o contato usa privacidade LID). Descartamos esse nome para não contaminar o contato.
  if (incoming.name && channelRef !== "env-default") {
    const self = await env.DB.prepare("SELECT name FROM api_hub_zapi_instances WHERE id = ?1")
      .bind(channelRef).first<{ name: string }>();
    if (self?.name && self.name.trim().toLowerCase() === incoming.name.trim().toLowerCase()) {
      (incoming as { name: string | null }).name = null;
    }
  }
  // Se o nome ficou vazio e não conseguimos extrair do payload, tentamos descobrir pelo chat/contato
  // registrado na Z-API. É best-effort — se não vier, segue com nome nulo (UI já mostra o número).
  if (!incoming.name && channelRef !== "env-default") {
    const lookupTarget = incoming.phone || incoming.chatLid;
    if (lookupTarget) {
      const resolved = await fetchZApiContactName(env, lookupTarget, channelRef);
      if (resolved) (incoming as { name: string | null }).name = resolved;
    }
  }
  const existing = await env.DB.prepare("SELECT id, channel_id AS channelId FROM messages WHERE zapi_message_id = ?1 AND zapi_instance_ref = ?2")
    .bind(incoming.zapiMessageId, channelRef).first<{ id: string; channelId: string }>();
  if (existing) {
    // A doc da Z-API não exemplifica edição recebida; quando o callback reaproveita o ID, atualizamos a mensagem original.
    if (incoming.isEdit && incoming.type === "text" && incoming.body && !incoming.kind) {
      await env.DB.prepare("UPDATE messages SET body = ?1, edited_at = ?2 WHERE id = ?3").bind(incoming.body, new Date().toISOString(), existing.id).run();
      const edited = await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1`).bind(existing.id).first<StoredMessageRow>();
      if (edited) await env.CHAT_ROOMS.getByName(existing.channelId).broadcast({ type: "message.updated", message: presentMessage(edited) });
      return json({ ok: true, edited: true });
    }
    return json({ ok: true, duplicate: true });
  }
  if (incoming.isEdit && incoming.type === "text" && incoming.body && !incoming.kind) incoming.body = `✏️ Mensagem editada: ${incoming.body}`;
  if (!(await claimInboundEvent(env, channelRef, incoming.zapiMessageId))) return json({ ok: true, duplicate: true, processing: true });
  try {
    return await processIncomingMessage(env, ctx, payload, incoming, channelRef);
  } catch (reason) {
    // Falhou depois do claim: libera o lock para o retry da Z-API reprocessar em vez de cair em "processing" e perder a mensagem.
    await env.DB.prepare("DELETE FROM zapi_event_locks WHERE event_key = ?1").bind(`message:${channelRef}:${incoming.zapiMessageId}`).run().catch(() => undefined);
    throw reason;
  }
}

async function processIncomingMessage(env: AppEnv, ctx: ExecutionContext | undefined, payload: ZApiPayload,
  incoming: NormalizedIncoming, channelRef: string): Promise<Response> {

  type ContactIdentity = { id: string; phone: string; chatLid: string | null; name: string | null; isGroup: number; nameSource: string | null };
  // Variantes com/sem o 9º dígito evitam criar um segundo contato para o mesmo celular (cadastro manual x WhatsApp).
  const lookupPhones = incoming.isGroup || isZApiLid(incoming.phone) || isZApiGroupId(incoming.phone) ? [incoming.phone] : phoneVariants(incoming.phone).slice(0, 8);
  const phonePlaceholders = lookupPhones.map((_, index) => `?${index + 2}`).join(", ");
  const matches = await env.DB.prepare(`SELECT id, phone, chat_lid AS chatLid, name, is_group AS isGroup, name_source AS nameSource FROM contacts WHERE phone IN (${phonePlaceholders}) OR phone = ?1 OR chat_lid = ?1`)
    .bind(incoming.chatLid ?? "", ...lookupPhones).all<ContactIdentity>();
  // Só colapsa quando TODOS são o mesmo celular em variantes (9º dígito); LID em outro contato continua sendo conflito.
  if (matches.results.length > 1 && matches.results.every((row) => lookupPhones.includes(row.phone))) {
    matches.results = [matches.results.find((row) => row.phone === incoming.phone) ?? matches.results[0]];
  }
  if (matches.results.length > 1) throw new HttpError("Telefone e LID pertencem a contatos diferentes. Recebimento interrompido.", 409);
  let contact = matches.results[0] ?? null;
  if (contact?.chatLid && incoming.chatLid && contact.chatLid !== incoming.chatLid) {
    throw new HttpError("LID divergente para o contato. Recebimento interrompido.", 409);
  }
  if (!contact) {
    contact = { id: crypto.randomUUID(), phone: incoming.phone, chatLid: incoming.chatLid, name: null, isGroup: incoming.isGroup ? 1 : 0, nameSource: "whatsapp" };
    await env.DB.prepare("INSERT INTO contacts (id, phone, chat_lid, name, is_group) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(contact.id, incoming.phone, incoming.chatLid, incoming.name, incoming.isGroup ? 1 : 0).run();
  } else {
    // Casou por variante (com/sem 9º dígito)? Mantém o telefone já cadastrado em vez de sobrescrever.
    const realPhone = isZApiLid(incoming.phone) || lookupPhones.includes(contact.phone) ? contact.phone : incoming.phone;
    // Nome salvo pela equipe na ficha vale para tudo: mensagem recebida nunca o substitui.
    // Fora isso, só preenchemos quando o cadastro ainda está sem nome de verdade.
    const placeholderName = !contact.name || contact.name === contact.phone || contact.name === contact.chatLid || isZApiLid(contact.name);
    const nextName = incoming.name && placeholderName && contact.nameSource !== "team" ? incoming.name : contact.name;
    await env.DB.prepare("UPDATE contacts SET phone = ?1, chat_lid = COALESCE(chat_lid, ?2), name = ?3, updated_at = ?4 WHERE id = ?5")
      .bind(realPhone, incoming.chatLid, nextName, new Date().toISOString(), contact.id).run();
  }
  const contactIsGroup = contact.isGroup === 1 || incoming.isGroup;

  let parent = await env.DB.prepare("SELECT id FROM conversations WHERE contact_id = ?1 ORDER BY created_at, id LIMIT 1")
    .bind(contact.id).first<{ id: string }>();
  if (!parent) {
    parent = { id: crypto.randomUUID() };
    await env.DB.prepare("INSERT INTO conversations (id, contact_id) VALUES (?1, ?2)")
      .bind(parent.id, contact.id).run();
  }
  const conversation = await ensureConversationChannel(env, parent.id, contact.id, channelRef);

  // Eco de envio pelo próprio CRM/Luna (fromApi) que chegou antes de gravarmos o ID: vincula à linha 'sending' em vez de duplicar.
  if (incoming.direction === "outbound" && (payload as Record<string, unknown>).fromApi !== false && incoming.type === "text" && incoming.body && !incoming.kind) {
    const pending = await env.DB.prepare(`SELECT id FROM messages WHERE channel_id = ?1 AND direction = 'outbound' AND status = 'sending'
      AND zapi_message_id IS NULL AND body = ?2 AND created_at >= ?3 ORDER BY created_at DESC LIMIT 1`)
      .bind(conversation.channelId, incoming.body, new Date(Date.now() - 120_000).toISOString()).first<{ id: string }>();
    if (pending) {
      await env.DB.prepare("UPDATE messages SET zapi_message_id = ?1, zapi_instance_ref = ?2 WHERE id = ?3 AND zapi_message_id IS NULL")
        .bind(incoming.zapiMessageId, channelRef, pending.id).run();
      return json({ ok: true, linked: true });
    }
  }

  const messageId = crypto.randomUUID();
  let mediaKey: string | null = null;
  if (incoming.mediaUrl) {
    mediaKey = `zapi/${conversation.channelId}/${messageId}`;
    await storeRemoteMedia(env, incoming.mediaUrl, mediaKey, incoming.mime);
  }

  // Avisos do sistema/placeholder (notification, unsupported, media_unavailable) não são fala do cliente: não contam como não lida nem acionam a Luna.
  const systemNotice = incoming.kind === "notification" || incoming.kind === "unsupported" || incoming.kind === "media_unavailable";
  const countsAsCustomerMessage = incoming.direction === "inbound" && !systemNotice;
  // fromApi=false numa mensagem enviada por nós = digitada no celular/WhatsApp Web, fora do CRM.
  const sentFromPhone = incoming.direction === "outbound" && (payload as Record<string, unknown>).fromApi === false;
  const { referenceId, forwarded } = quoteReferenceOf(payload);
  let quoted: QuotedSnapshot | null = null;
  if (referenceId && !incoming.reaction) {
    const original = await env.DB.prepare("SELECT direction, type, body, file_name AS fileName, kind FROM messages WHERE zapi_message_id = ?1 AND zapi_instance_ref = ?2 LIMIT 1")
      .bind(referenceId, channelRef).first<{ direction: string; type: string; body: string | null; fileName: string | null; kind: string | null }>().catch(() => null);
    quoted = quoteSnapshot(referenceId, original);
  }
  const basePayload = { ...(incoming.payload ?? {}), ...(quoted ? { quoted } : {}), ...(forwarded ? { forwarded: true } : {}) };
  const storedPayload = sentFromPhone ? { ...basePayload, origin: "phone" } : Object.keys(basePayload).length ? basePayload : null;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO messages
      (id, conversation_id, channel_id, direction, type, body, media_key, file_name, mime, duration, status, zapi_message_id, zapi_instance_ref, sender_participant, kind, payload_json, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`)
      .bind(messageId, conversation.conversationId, conversation.channelId, incoming.direction, incoming.type, incoming.body, mediaKey, incoming.fileName, incoming.mime, incoming.duration,
        incoming.direction === "inbound" ? "received" : "sent", incoming.zapiMessageId, channelRef, incoming.senderParticipant,
        incoming.kind, storedPayload ? JSON.stringify(storedPayload) : null, incoming.createdAt),
    env.DB.prepare(`UPDATE conversation_channels SET last_message_at = ?1,
      unread_count = unread_count + CASE WHEN ?2 = 'inbound' THEN 1 ELSE 0 END,
      waiting_since = CASE WHEN ?2 = 'inbound' AND unread_count = 0 THEN ?1 ELSE waiting_since END,
      service_status = CASE WHEN ?2 = 'inbound' AND service_status IN ('waiting_customer', 'resolved') THEN 'new' ELSE service_status END,
      last_seen_at = CASE WHEN ?2 = 'inbound' THEN ?1 ELSE last_seen_at END,
      updated_at = ?1 WHERE id = ?3`)
      .bind(incoming.createdAt, systemNotice ? "notice" : incoming.direction, conversation.channelId),
  ]);

  const message = await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1`).bind(messageId).first<StoredMessageRow>();
  if (message) await env.CHAT_ROOMS.getByName(conversation.channelId).broadcast({ type: "message.new", message: presentMessage(message) });
  if (countsAsCustomerMessage) await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "message.incoming", conversationId: conversation.channelId });
  await env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId: conversation.channelId });
  if (!contactIsGroup && !systemNotice) {
    if (incoming.direction === "inbound") scheduleWeekendAutoReply(env, ctx, { id: messageId, conversationId: conversation.channelId, direction: incoming.direction, createdAt: incoming.createdAt });
    scheduleHumanConversationMemory(env, ctx, { id: messageId, conversationId: conversation.channelId, direction: incoming.direction,
      type: incoming.type, body: incoming.body, mediaKey, fileName: incoming.fileName, mime: incoming.mime, createdAt: incoming.createdAt });
    scheduleAutonomousReply(env, ctx, { id: messageId, conversationId: conversation.channelId, direction: incoming.direction,
      type: incoming.type, body: incoming.body, mediaKey, fileName: incoming.fileName, mime: incoming.mime, createdAt: incoming.createdAt });
    if (incoming.direction === "inbound") scheduleAutomaticLeadClassification(env, ctx, conversation.channelId);
  }
  return json({ ok: true }, { status: 201 });
}
