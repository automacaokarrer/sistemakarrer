import { HttpError, cleanText, json, normalizePhone } from "./http";
import { getApiHubSecret } from "./api-hub-secrets";
import { assertSameWhatsAppRecipient, isZApiGroupId, isZApiLid, normalizeZApiRecipient } from "./recipient-safety";
import type { AppEnv, ZApiPayload } from "./types";
import { resolveZApiCredentials } from "./zapi-credentials";
import { classifyIncomingContent, formatPhoneForDisplay, type IncomingContent } from "./zapi-incoming";

export type ZApiMessageStatus = "sent" | "delivered" | "read" | "failed";

export interface ZApiCredentials {
  instanceId: string;
  instanceToken: string;
  clientToken: string;
}

async function zApiCredentials(env: AppEnv, instanceRef = "env-default"): Promise<ZApiCredentials | null> {
  if (instanceRef !== "env-default") {
    const resolved = await resolveZApiCredentials(env, instanceRef);
    return { instanceId: resolved.instanceId, instanceToken: resolved.instanceToken, clientToken: resolved.clientToken };
  }
  const [instanceId, instanceToken, clientToken] = await Promise.all([
    getApiHubSecret(env, "ZAPI_INSTANCE_ID"),
    getApiHubSecret(env, "ZAPI_INSTANCE_TOKEN"),
    getApiHubSecret(env, "ZAPI_CLIENT_TOKEN"),
  ]);
  return instanceId && instanceToken && clientToken ? { instanceId, instanceToken, clientToken } : null;
}

interface ZApiPhoneLookup {
  exists?: boolean;
  phone?: string;
}

const ZAPI_REQUEST_TIMEOUT_MS = 15_000;
/**
 * Envio de arquivo tem prazo próprio: a Z-API baixa o arquivo da URL que mandamos antes de responder,
 * e baixar centenas de MB não cabe em 15 s. Com o prazo curto, arquivo grande virava "não respondeu
 * dentro do prazo" mesmo quando o envio tinha dado certo do outro lado.
 */
const ZAPI_MEDIA_TIMEOUT_MS = 180_000;

type ZApiLogOutcome = "accepted" | "provider_rejected" | "timeout" | "network_error";

async function recordZApiDelivery(env: AppEnv, operation: string, httpStatus: number | null, outcome: ZApiLogOutcome,
  errorCode: string | null, latencyMs: number): Promise<void> {
  try {
    await env.DB?.prepare(`INSERT INTO zapi_delivery_logs
      (id, operation, http_status, outcome, error_code, latency_ms)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
      .bind(crypto.randomUUID(), operation, httpStatus, outcome, errorCode, Math.max(0, Math.round(latencyMs))).run();
  } catch {
    // Delivery logging must never turn a successful provider call into a failed send.
  }
}

async function fetchZApi(env: AppEnv, operation: string, input: RequestInfo | URL, init?: RequestInit,
  timeoutMs = ZAPI_REQUEST_TIMEOUT_MS): Promise<Response> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    await recordZApiDelivery(env, operation, response.status, response.ok ? "accepted" : "provider_rejected",
      response.ok ? null : `HTTP_${response.status}`, Date.now() - startedAt);
    return response;
  } catch (reason) {
    const timedOut = reason instanceof DOMException && reason.name === "AbortError";
    await recordZApiDelivery(env, operation, null, timedOut ? "timeout" : "network_error",
      timedOut ? "TIMEOUT" : "NETWORK_ERROR", Date.now() - startedAt);
    if (timedOut) throw new HttpError("A Z-API nÃ£o respondeu dentro do prazo de seguranÃ§a.", 504);
    throw new HttpError("NÃ£o foi possÃ­vel alcanÃ§ar a Z-API.", 502);
  } finally {
    clearTimeout(timeout);
  }
}

/** Texto curto do erro devolvido pela Z-API, sem derrubar o envio se o corpo vier vazio ou não for JSON. */
async function providerRejection(response: Response): Promise<string | null> {
  const text = await response.text().catch(() => "");
  if (!text.trim()) return `HTTP ${response.status}`;
  try {
    const payload: unknown = JSON.parse(text);
    if (payload && typeof payload === "object") {
      const record = payload as Record<string, unknown>;
      for (const field of ["error", "message", "value", "description"]) {
        const value = record[field];
        if (typeof value === "string" && value.trim()) return `${value.trim().slice(0, 240)} (HTTP ${response.status})`;
      }
    }
  } catch {
    // corpo não-JSON: usa o texto cru abaixo
  }
  return `${text.trim().slice(0, 240)} (HTTP ${response.status})`;
}

function providerMessageId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const result = value as Record<string, unknown>;
  for (const key of ["messageId", "id", "zaapId"]) {
    const id = result[key];
    if (typeof id === "string" && id.trim()) return id;
  }
  return null;
}

function postText(env: AppEnv, endpoint: string, clientToken: string, phone: string, message: string, replyToMessageId?: string | null): Promise<Response> {
  return fetchZApi(env, "send_text", endpoint, {
    method: "POST",
    headers: { "Client-Token": clientToken, "Content-Type": "application/json" },
    // `messageId` faz a Z-API enviar como resposta citando aquela mensagem (doc: Reply message).
    body: JSON.stringify(replyToMessageId ? { phone, message, messageId: replyToMessageId } : { phone, message }),
  });
}

export function normalizeStatusUpdate(payload: ZApiPayload): Array<{ messageId: string; status: ZApiMessageStatus }> | null {
  const type = payload.type?.toLowerCase();
  if (type === "deliverycallback" && payload.messageId) {
    return [{ messageId: payload.messageId, status: payload.error ? "failed" : "sent" }];
  }
  if (type !== "messagestatuscallback" || !payload.ids?.length) return null;

  const providerStatus = payload.status?.toUpperCase();
  const status: ZApiMessageStatus | null = providerStatus === "SENT"
    ? "sent"
    : providerStatus === "RECEIVED"
      ? "delivered"
      : providerStatus === "READ" || providerStatus === "READ_BY_ME" || providerStatus === "PLAYED"
        ? "read"
        : null;
  if (!status) return [];
  return payload.ids.filter(Boolean).map((messageId) => ({ messageId, status }));
}

/**
 * Consulta metadados de um contato/chat na Z-API. Tenta primeiro `/chats/{phone}` e cai para
 * `/contacts/{phone}`. Retorna somente um nome útil (ignora identificadores LID/telefone brutos).
 * Nunca lança: falhas retornam null para não interromper o webhook.
 */
export async function fetchZApiContactName(env: AppEnv, phone: string, instanceRef = "env-default"): Promise<string | null> {
  try {
    const credentials = await zApiCredentials(env, instanceRef);
    if (!credentials) return null;
    const baseUrl = `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}`;
    const target = encodeURIComponent(phone);
    for (const path of [`chats/${target}`, `contacts/${target}`]) {
      const response = await fetchZApi(env, "contact_lookup", `${baseUrl}/${path}`, {
        headers: { "Client-Token": credentials.clientToken },
      }).catch(() => null);
      if (!response || !response.ok) continue;
      const payload = await response.json().catch(() => null) as { name?: unknown; pushname?: unknown; shortName?: unknown } | null;
      for (const candidate of [payload?.name, payload?.pushname, payload?.shortName]) {
        if (typeof candidate !== "string") continue;
        const trimmed = candidate.trim();
        if (!trimmed || isZApiLid(trimmed) || trimmed === phone) continue;
        if (/^[0-9+()\s-]+$/.test(trimmed)) continue;
        return trimmed.slice(0, 120);
      }
    }
  } catch {
    // Lookup é best-effort; o webhook não pode falhar por causa disso.
  }
  return null;
}

export async function sendTextDetailed(env: AppEnv, phone: string, message: string, instanceRef = "env-default", replyToMessageId: string | null = null): Promise<{ messageId: string | null; recipientPhone: string }> {
  const normalizedPhone = normalizeZApiRecipient(phone);
  const credentials = await zApiCredentials(env, instanceRef);
  if (!credentials) {
    if (env.ENVIRONMENT === "development") return { messageId: `local-${crypto.randomUUID()}`, recipientPhone: normalizedPhone };
    throw new HttpError("Integração Z-API ainda não configurada.", 503);
  }
  const baseUrl = `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}`;
  let recipientPhone = normalizedPhone;
  let response = await postText(env, `${baseUrl}/send-text`, credentials.clientToken, normalizedPhone, message, replyToMessageId);
  if (response.status === 400 && !isZApiLid(normalizedPhone) && !isZApiGroupId(normalizedPhone)) {
    const lookupResponse = await fetchZApi(env, "phone_exists", `${baseUrl}/phone-exists/${encodeURIComponent(normalizedPhone)}`, {
      headers: { "Client-Token": credentials.clientToken },
    });
    if (lookupResponse.ok) {
      const lookupResult = await lookupResponse.json<ZApiPhoneLookup | ZApiPhoneLookup[]>();
      const lookup = Array.isArray(lookupResult) ? lookupResult[0] : lookupResult;
      const canonicalPhone = lookup?.exists && lookup.phone ? assertSameWhatsAppRecipient(normalizedPhone, lookup.phone) : normalizedPhone;
      if (canonicalPhone !== normalizedPhone) {
        response = await postText(env, `${baseUrl}/send-text`, credentials.clientToken, canonicalPhone, message, replyToMessageId);
        recipientPhone = canonicalPhone;
      }
    }
  }
  if (!response.ok) throw new HttpError("A Z-API recusou o envio da mensagem.", 502);
  const result: unknown = await response.json().catch(() => null);
  return { messageId: providerMessageId(result), recipientPhone };
}

export async function sendText(env: AppEnv, phone: string, message: string): Promise<string> {
  const sent = await sendTextDetailed(env, phone, message);
  if (!sent.messageId) throw new HttpError("A Z-API aceitou o envio sem identificador. Confira o WhatsApp antes de tentar novamente.", 502);
  return sent.messageId;
}

export async function sendMedia(env: AppEnv, phone: string, kind: "image" | "audio" | "document" | "video", dataUrl: string, fileName: string | null, caption: string | null, instanceRef = "env-default"): Promise<string | null> {
  const credentials = await zApiCredentials(env, instanceRef);
  if (!credentials) {
    if (env.ENVIRONMENT === "development") return `local-${crypto.randomUUID()}`;
    throw new HttpError("Integração Z-API ainda não configurada.", 503);
  }
  const baseUrl = `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}`;
  const normalizedPhone = normalizeZApiRecipient(phone);
  const extension = (fileName?.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  const endpoint = kind === "document" ? `${baseUrl}/send-document/${encodeURIComponent(extension)}` : `${baseUrl}/send-${kind}`;
  const payload = kind === "image"
    ? { phone: normalizedPhone, image: dataUrl, ...(caption ? { caption } : {}) }
    : kind === "video"
      ? { phone: normalizedPhone, video: dataUrl, ...(caption ? { caption } : {}) }
    : kind === "audio"
      ? { phone: normalizedPhone, audio: dataUrl, waveform: true }
      : { phone: normalizedPhone, document: dataUrl, ...(fileName ? { fileName } : {}), ...(caption ? { caption } : {}) };
  const response = await fetchZApi(env, "send_media", endpoint, {
    method: "POST",
    headers: { "Client-Token": credentials.clientToken, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }, ZAPI_MEDIA_TIMEOUT_MS);
  if (!response.ok) {
    // O motivo da recusa vem junto: sem ele, "a Z-API recusou" não distingue arquivo grande demais
    // de link inacessível, de número bloqueado ou de instância desconectada.
    const reason = await providerRejection(response);
    throw new HttpError(`A Z-API recusou o envio do arquivo.${reason ? ` Motivo: ${reason}` : ""}`, 502);
  }
  const result: unknown = await response.json().catch(() => null);
  return providerMessageId(result);
}

export interface LinkPreviewMessage {
  /** Texto da mensagem. A doc da Z-API exige que ele TERMINE com o mesmo endereço de `linkUrl`. */
  message: string;
  /** Endereço público da imagem do cartão: a doc do send-link só admite link, não base64. */
  image: string;
  linkUrl: string;
  title: string;
  linkDescription: string;
  /** Tamanho do cartão: SMALL (padrão da Z-API), MEDIUM ou LARGE. */
  linkType?: "SMALL" | "MEDIUM" | "LARGE";
}

/**
 * Envia um link com pré-visualização (cartão com título, descrição e imagem).
 * Usado quando o arquivo passa do teto de documento do WhatsApp: em vez do anexo recusado,
 * o destinatário recebe o cartão e baixa o arquivo inteiro pela página do escritório.
 */
export async function sendLinkPreview(env: AppEnv, phone: string, link: LinkPreviewMessage, instanceRef = "env-default"): Promise<string | null> {
  const credentials = await zApiCredentials(env, instanceRef);
  if (!credentials) {
    if (env.ENVIRONMENT === "development") return `local-${crypto.randomUUID()}`;
    throw new HttpError("Integração Z-API ainda não configurada.", 503);
  }
  const baseUrl = `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}`;
  const response = await fetchZApi(env, "send_link", `${baseUrl}/send-link`, {
    method: "POST",
    headers: { "Client-Token": credentials.clientToken, "Content-Type": "application/json" },
    body: JSON.stringify({
      phone: normalizeZApiRecipient(phone),
      message: link.message,
      image: link.image,
      linkUrl: link.linkUrl,
      title: link.title,
      linkDescription: link.linkDescription,
      ...(link.linkType ? { linkType: link.linkType } : {}),
    }),
  });
  if (!response.ok) {
    const reason = await providerRejection(response);
    throw new HttpError(`A Z-API recusou o envio do link.${reason ? ` Motivo: ${reason}` : ""}`, 502);
  }
  const result: unknown = await response.json().catch(() => null);
  return providerMessageId(result);
}

export interface SharedLocation { title: string; address: string; latitude: number; longitude: number }
export interface SharedContactCard { name: string; phone: string }

async function postStructured(env: AppEnv, operation: string, path: string, phone: string, body: Record<string, unknown>, instanceRef: string): Promise<string | null> {
  const credentials = await zApiCredentials(env, instanceRef);
  if (!credentials) {
    if (env.ENVIRONMENT === "development") return "local-" + crypto.randomUUID();
    throw new HttpError("Integração Z-API ainda não configurada.", 503);
  }
  const baseUrl = "https://api.z-api.io/instances/" + encodeURIComponent(credentials.instanceId) + "/token/" + encodeURIComponent(credentials.instanceToken);
  const response = await fetchZApi(env, operation, baseUrl + "/" + path, {
    method: "POST",
    headers: { "Client-Token": credentials.clientToken, "Content-Type": "application/json" },
    body: JSON.stringify({ phone: normalizeZApiRecipient(phone), ...body }),
  });
  if (!response.ok) throw new HttpError("A Z-API recusou o envio.", 502);
  return providerMessageId(await response.json().catch(() => null));
}

/** Campos conforme a doc da Z-API (send-location): phone, title, address, latitude, longitude (strings). */
export function sendLocation(env: AppEnv, phone: string, location: SharedLocation, instanceRef = "env-default"): Promise<string | null> {
  return postStructured(env, "send_location", "send-location", phone,
    { title: location.title, address: location.address, latitude: String(location.latitude), longitude: String(location.longitude) }, instanceRef);
}

/** Campos conforme a doc da Z-API (send-contact): phone, contactName, contactPhone. */
export function sendContactCard(env: AppEnv, phone: string, contact: SharedContactCard, instanceRef = "env-default"): Promise<string | null> {
  return postStructured(env, "send_contact", "send-contact", phone, { contactName: contact.name, contactPhone: contact.phone }, instanceRef);
}

function messageMutationPhone(phone: string): string {
  const recipient = normalizeZApiRecipient(phone);
  if (isZApiLid(recipient)) throw new HttpError("A Z-API ainda não confirma edição ou exclusão para identificadores privados.", 422);
  return recipient;
}

export async function editTextMessage(env: AppEnv, phone: string, messageId: string, message: string, instanceRef = "env-default"): Promise<void> {
  const credentials = await zApiCredentials(env, instanceRef);
  if (!credentials) {
    if (env.ENVIRONMENT === "development") return;
    throw new HttpError("Integração Z-API ainda não configurada.", 503);
  }
  const recipient = messageMutationPhone(phone);
  const endpoint = `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}/send-text`;
  const response = await fetchZApi(env, "edit_text", endpoint, {
    method: "POST",
    headers: { "Client-Token": credentials.clientToken, "Content-Type": "application/json" },
    body: JSON.stringify({ phone: recipient, message, editMessageId: messageId }),
  });
  if (!response.ok) throw new HttpError("A Z-API recusou a edição da mensagem.", 502);
}

export async function deleteMessageForEveryone(env: AppEnv, phone: string, messageId: string, instanceRef = "env-default"): Promise<void> {
  const credentials = await zApiCredentials(env, instanceRef);
  if (!credentials) {
    if (env.ENVIRONMENT === "development") return;
    throw new HttpError("Integração Z-API ainda não configurada.", 503);
  }
  const recipient = messageMutationPhone(phone);
  const endpoint = new URL(`https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}/messages`);
  endpoint.searchParams.set("messageId", messageId);
  endpoint.searchParams.set("phone", recipient);
  endpoint.searchParams.set("owner", "true");
  const response = await fetchZApi(env, "delete_message", endpoint, { method: "DELETE", headers: { "Client-Token": credentials.clientToken } });
  if (!response.ok) throw new HttpError("A Z-API recusou apagar a mensagem para todos.", 502);
  if (response.status === 204) return;
  const result: unknown = await response.json().catch(() => null);
  if (response.status !== 200 || !result || typeof result !== "object" || (result as { value?: unknown }).value !== true) {
    throw new HttpError("A Z-API não confirmou a exclusão para todos.", 502);
  }
}

export async function getZApiHealth(env: AppEnv): Promise<Response> {
  const credentials = await zApiCredentials(env);
  if (!credentials) {
    throw new HttpError("Integração Z-API ainda não configurada.", 503);
  }
  const baseUrl = `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}`;
  const checkedAt = new Date().toISOString();
  let statusCode: number | null = null;
  let connected = false;
  let smartphoneConnected = false;
  let errorCode: string | null = null;
  try {
    const response = await fetchZApi(env, "status", `${baseUrl}/status`, { headers: { "Client-Token": credentials.clientToken } });
    statusCode = response.status;
    const payload = await response.json().catch(() => null) as { connected?: unknown; smartphoneConnected?: unknown } | null;
    connected = payload?.connected === true;
    smartphoneConnected = payload?.smartphoneConnected === true;
    if (!response.ok) errorCode = `HTTP_${response.status}`;
  } catch (reason) {
    errorCode = reason instanceof HttpError && reason.status === 504 ? "TIMEOUT" : "NETWORK_ERROR";
  }
  const metrics = await env.DB.prepare(`SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN outcome = 'accepted' THEN 1 ELSE 0 END) AS accepted,
      SUM(CASE WHEN outcome IN ('provider_rejected', 'timeout', 'network_error') THEN 1 ELSE 0 END) AS failures,
      SUM(CASE WHEN outcome = 'timeout' THEN 1 ELSE 0 END) AS timeouts
    FROM zapi_delivery_logs WHERE created_at >= datetime('now', '-24 hours')`)
    .first<{ total: number; accepted: number; failures: number; timeouts: number }>();
  const operationMetrics = await env.DB.prepare(`SELECT operation,
      COUNT(*) AS total,
      SUM(CASE WHEN outcome = 'accepted' THEN 1 ELSE 0 END) AS accepted,
      SUM(CASE WHEN outcome IN ('provider_rejected', 'timeout', 'network_error') THEN 1 ELSE 0 END) AS failures,
      SUM(CASE WHEN outcome = 'timeout' THEN 1 ELSE 0 END) AS timeouts,
      AVG(latency_ms) AS avgLatency
    FROM zapi_delivery_logs
    WHERE created_at >= datetime('now', '-24 hours')
    GROUP BY operation
    ORDER BY operation`)
    .all<{ operation: string; total: number; accepted: number; failures: number; timeouts: number; avgLatency: number | null }>();
  // Últimas chamadas de cada operação (até 8 por operação) para a tela mostrar o que foi cada uma.
  const recentRows = await env.DB.prepare(`SELECT operation, created_at AS at, outcome, http_status AS httpStatus, error_code AS errorCode, latency_ms AS latencyMs
    FROM zapi_delivery_logs WHERE created_at >= datetime('now', '-24 hours') ORDER BY created_at DESC LIMIT 600`)
    .all<{ operation: string; at: string; outcome: string; httpStatus: number | null; errorCode: string | null; latencyMs: number }>();
  const recent: Record<string, Array<{ at: string; outcome: string; httpStatus: number | null; errorCode: string | null; latencyMs: number }>> = {};
  for (const row of recentRows.results ?? []) {
    const list = recent[row.operation] ?? (recent[row.operation] = []);
    if (list.length < 8) list.push({ at: row.at, outcome: row.outcome, httpStatus: row.httpStatus, errorCode: row.errorCode, latencyMs: Number(row.latencyMs ?? 0) });
  }
  const byOperation = Object.fromEntries((operationMetrics.results ?? []).map((row) => [row.operation, {
    requests: Number(row.total ?? 0),
    accepted: Number(row.accepted ?? 0),
    failures: Number(row.failures ?? 0),
    timeouts: Number(row.timeouts ?? 0),
    avgLatencyMs: row.avgLatency === null || row.avgLatency === undefined ? null : Math.round(Number(row.avgLatency)),
    recent: recent[row.operation] ?? [],
  }]));
  return json({
    ok: connected && smartphoneConnected,
    checkedAt,
    connected,
    smartphoneConnected,
    statusCode,
    errorCode,
    last24h: {
      requests: Number(metrics?.total ?? 0),
      accepted: Number(metrics?.accepted ?? 0),
      failures: Number(metrics?.failures ?? 0),
      timeouts: Number(metrics?.timeouts ?? 0),
    },
    byOperation,
  }, { status: connected && smartphoneConnected ? 200 : 503 });
}

async function downloadProfileImage(env: AppEnv, link: unknown): Promise<{ body: ArrayBuffer; mime: string } | null> {
  if (typeof link !== "string" || !link) return null;
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  if (url.protocol !== "https:") return null;
  const image = await fetchZApi(env, "profile_picture_media", url, { redirect: "follow" });
  if (!image.ok) return null;
  const mime = image.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime)) return null; // nunca SVG (XSS armazenado)
  const declaredSize = Number(image.headers.get("content-length") ?? 0);
  if (declaredSize > 5 * 1024 * 1024) return null;
  const body = await image.arrayBuffer();
  if (!body.byteLength || body.byteLength > 5 * 1024 * 1024) return null;
  return { body, mime };
}

/**
 * Foto do contato/grupo. A Z-API devolve o link em pontos diferentes e nem todos preenchem:
 * 1) /profile-picture (contato), 2) /chats/{id} → profileThumbnail (contato e grupo), 3) /contacts/{id} → imgUrl.
 * Links do WhatsApp expiram em ~48h, por isso a imagem é copiada para o R2 pelo chamador.
 */
export async function fetchContactProfilePicture(env: AppEnv, phone: string, instanceRef = "env-default"): Promise<{ body: ArrayBuffer; mime: string } | null> {
  if (isZApiLid(phone)) return null;
  const credentials = await zApiCredentials(env, instanceRef);
  if (!credentials) return null;
  const baseUrl = `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}`;
  const headers = { "Client-Token": credentials.clientToken };
  const group = isZApiGroupId(phone);
  const target = group ? phone : normalizePhone(phone);
  const attempts: Array<{ operation: string; url: string; field: string }> = [
    ...(group ? [] : [{ operation: "profile_picture", url: `${baseUrl}/profile-picture?phone=${encodeURIComponent(target)}`, field: "link" }]),
    { operation: "profile_picture_chat", url: `${baseUrl}/chats/${encodeURIComponent(target)}`, field: "profileThumbnail" },
    ...(group ? [] : [{ operation: "profile_picture_contact", url: `${baseUrl}/contacts/${encodeURIComponent(target)}`, field: "imgUrl" }]),
  ];
  for (const attempt of attempts) {
    const response = await fetchZApi(env, attempt.operation, attempt.url, { headers }).catch(() => null);
    if (!response?.ok) continue;
    const data = await response.json().catch(() => null) as Record<string, unknown> | null;
    const picture = await downloadProfileImage(env, data?.[attempt.field]).catch(() => null);
    if (picture) return picture;
  }
  return null;
}

export interface NormalizedIncoming extends IncomingContent {
  phone: string;
  chatLid: string | null;
  name: string | null;
  isGroup: boolean;
  senderParticipant: string | null;
  zapiMessageId: string;
  createdAt: string;
  direction: "inbound" | "outbound";
  isEdit: boolean;
}

export function normalizeIncoming(payload: ZApiPayload): NormalizedIncoming {
  if (payload.isNewsletter) throw new HttpError("Canais do WhatsApp não são processados.", 202);
  const isGroup = Boolean(payload.isGroup);
  const phone = isGroup && isZApiGroupId(payload.phone) ? payload.phone.trim() : normalizeZApiRecipient(payload.phone);
  const chatLid = payload.chatLid === undefined || payload.chatLid === null
    ? (isZApiLid(phone) ? phone : null)
    : isZApiLid(payload.chatLid) ? payload.chatLid.trim() : null;
  if (payload.chatLid && !chatLid) throw new HttpError("LID Z-API inválido.", 422);
  if (isZApiLid(phone) && chatLid && phone !== chatLid) throw new HttpError("Identificadores Z-API divergentes.", 422);
  // Em outbound (fromMe=true), senderName é o nome do próprio perfil Business — o nome útil
  // do interlocutor vive em chatName. Em inbound, senderName é o nome público do remetente.
  // Em grupo, `senderName` é o participante que escreveu; o contato do CRM é o grupo, então o nome vem de chatName.
  const suppliedName = cleanText(isGroup ? payload.chatName : payload.fromMe ? (payload.chatName ?? payload.senderName) : (payload.senderName ?? payload.chatName), 120);
  const name = suppliedName && !isZApiLid(suppliedName) && suppliedName !== phone && suppliedName !== chatLid ? suppliedName : null;
  // Em grupo, mostramos quem escreveu: nome do participante e, quando público, o telefone (LID nunca é exibido).
  const participantRaw = cleanText(payload.participantPhone ?? payload.participantLid, 200);
  const participantName = isGroup && !payload.fromMe ? cleanText(payload.senderName, 120) : null;
  const participantPhone = participantRaw && !isZApiLid(participantRaw) ? formatPhoneForDisplay(participantRaw) : null;
  const senderParticipant = isGroup && (participantName || participantPhone || participantRaw)
    ? [participantName, participantPhone].filter(Boolean).join(" · ") || "Participante"
    : null;
  const content = classifyIncomingContent(payload);
  if (!content) throw new HttpError("Tipo de mensagem Z-API não suportado.", 202);
  return {
    ...content,
    phone,
    chatLid,
    name,
    isGroup,
    senderParticipant,
    zapiMessageId: cleanText(payload.messageId, 200, true)!,
    createdAt: new Date(payload.momment && payload.momment > 0 ? payload.momment : Date.now()).toISOString(),
    direction: payload.fromMe ? "outbound" : "inbound",
    isEdit: Boolean(payload.isEdit),
  };
}

export async function storeRemoteMedia(env: AppEnv, mediaUrl: string, key: string, mime: string | null): Promise<void> {
  const url = new URL(mediaUrl);
  if (url.protocol !== "https:") throw new HttpError("URL de mídia insegura.", 422);
  const response = await fetchZApi(env, "receive_media", url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new HttpError("Não foi possível copiar a mídia recebida.", 502);
  await env.MEDIA.put(key, response.body, { httpMetadata: { contentType: mime ?? response.headers.get("content-type") ?? "application/octet-stream" } });
}
