import { digest, safeEqual } from "./auth";
import { HttpError, cleanText, json, phoneVariants, readJson } from "./http";
import { handleZApiWebhook } from "./webhook";
import { deleteApiHubSecret, getApiHubSecret, importApiHubEnvSecrets, listApiHubSecretStatuses, revealApiHubSecret, saveApiHubSecret } from "./api-hub-secrets";
import type { AppEnv, SessionUser } from "./types";
import { fetchZApiContactName } from "./zapi";
import type { ZApiCredentials } from "./zapi";

type ApiHubInstanceRow = {
  id: string;
  name: string;
  instanceId: string;
  tokenCiphertext: string;
  webhookKeyHash: string;
  webhookKeyCiphertext: string;
  enabled: number;
  isDefault: number;
  connected: number;
  smartphoneConnected: number;
  phone: string | null;
  lastStatusCode: number | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

type ApiHubCredentials = ZApiCredentials & {
  instanceRef: string;
  name: string;
  webhookKey?: string;
  managed: boolean;
};

type ApiHubEventRow = {
  id: string;
  source: string;
  eventType: string;
  instanceRef: string | null;
  status: "success" | "error" | "info";
  detail: string | null;
  createdAt: string;
};

type ApiHubLegacyStatusRow = {
  instanceRef: string;
  phone: string | null;
  connected: number;
  smartphoneConnected: number;
  lastStatusCode: number | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  updatedAt: string;
};

function encodeBase64(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function encodeBase64Url(value: Uint8Array): string {
  return encodeBase64(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function normalizeConnectedPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const phone = value.replace(/\D/g, "");
  return phone.length >= 10 && phone.length <= 15 ? phone : null;
}

function sanitizeZApiMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let message = value.replace(/\s+/g, " ").trim();
  if (!message) return null;
  message = message
    .replace(/(https?:\/\/[^\s/]+\/instances\/[^\s/]+\/token\/)[^\s/]+/gi, "$1[redacted]")
    .replace(/\b(client[- ]?token|instance[- ]?token|token|secret|password)\s*[:=]\s*[^,;\s]+/gi, "$1=[redacted]");
  return message.slice(0, 240);
}

function providerMessage(payload: unknown): string | null {
  if (typeof payload === "string") return sanitizeZApiMessage(payload);
  if (!payload || typeof payload !== "object") return null;
  for (const key of ["error", "message", "detail", "description"]) {
    const value = (payload as Record<string, unknown>)[key];
    const message = sanitizeZApiMessage(value);
    if (message) return message;
  }
  return null;
}

type ZApiQrResult = { qrCode?: string; challengeRequired?: boolean; error?: string };

async function readZApiQrResponse(response: Response): Promise<ZApiQrResult> {
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "";
  if (contentType.startsWith("image/")) {
    return { qrCode: `data:${contentType};base64,${encodeBase64(new Uint8Array(await response.arrayBuffer()))}` };
  }
  const body = (await response.text()).trim();
  let payload: unknown = null;
  try { payload = body ? JSON.parse(body) : null; } catch { /* Some Z-API responses are raw base64. */ }
  if (!response.ok) return { error: providerMessage(payload) ?? sanitizeZApiMessage(body) ?? `HTTP_${response.status}` };
  if (payload && typeof payload === "object" && "challenge" in payload) {
    return { challengeRequired: true, error: "A Z-API solicitou uma chave de acesso para concluir a conexão." };
  }
  const candidates = ["qrCode", "qrcode", "image", "value", "data"];
  const value = payload && typeof payload === "object"
    ? candidates.map((key) => (payload as Record<string, unknown>)[key]).find((item): item is string => typeof item === "string" && item.trim().length > 20)
    : typeof payload === "string" ? payload : body;
  if (!value) return { error: providerMessage(payload) ?? "A Z-API não retornou um QR Code válido." };
  const trimmed = value.trim();
  return { qrCode: trimmed.startsWith("data:image/") ? trimmed : `data:image/png;base64,${trimmed}` };
}

async function encryptionKey(env: AppEnv): Promise<CryptoKey> {
  if (!env.API_HUB_ENCRYPTION_KEY) throw new HttpError("Configure o secret API_HUB_ENCRYPTION_KEY antes de cadastrar uma instância.", 503);
  const digestValue = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.API_HUB_ENCRYPTION_KEY));
  return crypto.subtle.importKey("raw", digestValue, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptValue(env: AppEnv, value: string): Promise<string> {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return `v1.${encodeBase64Url(iv)}.${encodeBase64Url(new Uint8Array(encrypted))}`;
}

async function decryptValue(env: AppEnv, value: string): Promise<string> {
  const [version, ivValue, encryptedValue] = value.split(".");
  if (version !== "v1" || !ivValue || !encryptedValue) throw new HttpError("Credencial criptografada inválida.", 500);
  const key = await encryptionKey(env);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decodeBase64Url(ivValue) }, key, decodeBase64Url(encryptedValue));
  return new TextDecoder().decode(decrypted);
}

async function envCredentials(env: AppEnv): Promise<ApiHubCredentials | null> {
  const [instanceId, instanceToken, clientToken] = await Promise.all([
    getApiHubSecret(env, "ZAPI_INSTANCE_ID"),
    getApiHubSecret(env, "ZAPI_INSTANCE_TOKEN"),
    getApiHubSecret(env, "ZAPI_CLIENT_TOKEN"),
  ]);
  if (!instanceId || !instanceToken || !clientToken) return null;
  return {
    instanceRef: "env-default",
    name: "Instância principal",
    instanceId,
    instanceToken,
    clientToken,
    managed: false,
  };
}

function instanceUrl(credentials: ZApiCredentials, path: string): string {
  return `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}/${path.replace(/^\//, "")}`;
}

async function zapiFetch(credentials: ZApiCredentials, path: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    return await fetch(instanceUrl(credentials, path), {
      ...init,
      signal: controller.signal,
      headers: { "Client-Token": credentials.clientToken, ...(init.headers ?? {}) },
    });
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "AbortError") throw new HttpError("A Z-API não respondeu dentro do prazo.", 504);
    throw new HttpError("Não foi possível alcançar a Z-API.", 502);
  } finally {
    clearTimeout(timeout);
  }
}

async function recordApiHubEvent(env: AppEnv, source: string, eventType: string, instanceRef: string | null,
  status: ApiHubEventRow["status"], detail: string | null): Promise<void> {
  try {
    await env.DB.prepare(`INSERT INTO api_hub_events (id, source, event_type, instance_ref, status, detail)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
      .bind(crypto.randomUUID(), source, eventType, instanceRef, status, detail).run();
  } catch {
    // The monitor must never break the underlying integration operation.
  }
}

async function loadManagedRow(env: AppEnv, instanceRef: string): Promise<ApiHubInstanceRow> {
  const row = await env.DB.prepare(`SELECT id, name, instance_id AS instanceId, token_ciphertext AS tokenCiphertext,
    webhook_key_hash AS webhookKeyHash, webhook_key_ciphertext AS webhookKeyCiphertext, enabled, is_default AS isDefault,
    connected, smartphone_connected AS smartphoneConnected, phone, last_status_code AS lastStatusCode,
    last_checked_at AS lastCheckedAt, last_error AS lastError, created_by AS createdBy, updated_by AS updatedBy,
    created_at AS createdAt, updated_at AS updatedAt
    FROM api_hub_zapi_instances WHERE id = ?1 AND enabled = 1`).bind(instanceRef).first<ApiHubInstanceRow>();
  if (!row) throw new HttpError("Instância Z-API não encontrada ou desativada.", 404);
  return row;
}

async function loadLegacyStatus(env: AppEnv): Promise<ApiHubLegacyStatusRow | null> {
  return env.DB.prepare(`SELECT instance_ref AS instanceRef, phone, connected,
    smartphone_connected AS smartphoneConnected, last_status_code AS lastStatusCode,
    last_checked_at AS lastCheckedAt, last_error AS lastError, updated_at AS updatedAt
    FROM api_hub_legacy_status WHERE instance_ref = 'env-default'`).first<ApiHubLegacyStatusRow>();
}

async function resolveCredentials(env: AppEnv, instanceRef: string): Promise<ApiHubCredentials> {
  if (instanceRef === "env-default") {
    const credentials = await envCredentials(env);
    if (!credentials) throw new HttpError("A instância principal ainda não foi configurada.", 503);
    return credentials;
  }
  const row = await loadManagedRow(env, instanceRef);
  const [instanceToken, webhookKey] = await Promise.all([
    decryptValue(env, row.tokenCiphertext),
    decryptValue(env, row.webhookKeyCiphertext),
  ]);
  const clientToken = await getApiHubSecret(env, "ZAPI_CLIENT_TOKEN");
  if (!clientToken) throw new HttpError("Configure o secret ZAPI_CLIENT_TOKEN antes de consultar a Z-API.", 503);
  return {
    instanceRef: row.id,
    name: row.name,
    instanceId: row.instanceId,
    instanceToken,
    clientToken,
    webhookKey,
    managed: true,
  };
}

async function publicInstance(env: AppEnv, row: ApiHubInstanceRow) {
  let webhookUrl: string | null = null;
  if (env.APP_BASE_URL) {
    try {
      const webhookKey = await decryptValue(env, row.webhookKeyCiphertext);
      webhookUrl = `${env.APP_BASE_URL}/api/webhooks/zapi-hub/${encodeURIComponent(row.id)}/${encodeURIComponent(webhookKey)}`;
    } catch {
      // The status screen remains useful while the encryption secret is being provisioned.
    }
  }
  return {
    id: row.id,
    name: row.name,
    instanceId: row.instanceId,
    enabled: Boolean(row.enabled),
    isDefault: Boolean(row.isDefault),
    connected: Boolean(row.connected),
    smartphoneConnected: Boolean(row.smartphoneConnected),
    phone: row.phone,
    lastStatusCode: row.lastStatusCode,
    lastCheckedAt: row.lastCheckedAt,
    lastError: row.lastError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    webhookUrl,
    managed: true,
  };
}

async function listInstances(env: AppEnv): Promise<Array<Record<string, unknown>>> {
  const result = await env.DB.prepare(`SELECT id, name, instance_id AS instanceId, token_ciphertext AS tokenCiphertext,
    webhook_key_hash AS webhookKeyHash, webhook_key_ciphertext AS webhookKeyCiphertext, enabled, is_default AS isDefault,
    connected, smartphone_connected AS smartphoneConnected, phone, last_status_code AS lastStatusCode,
    last_checked_at AS lastCheckedAt, last_error AS lastError, created_by AS createdBy, updated_by AS updatedBy,
    created_at AS createdAt, updated_at AS updatedAt
    FROM api_hub_zapi_instances ORDER BY is_default DESC, name COLLATE NOCASE`).all<ApiHubInstanceRow>();
  const instances: Array<Record<string, unknown>> = await Promise.all(result.results.map((row) => publicInstance(env, row)));
  const legacy = await envCredentials(env);
  const legacyStatus = legacy ? await loadLegacyStatus(env) : null;
  if (!instances.some((instance) => instance.id === "env-default") && legacy) {
    instances.unshift({
      id: "env-default", name: "Instância principal", instanceId: legacy.instanceId,
      enabled: true, isDefault: true, connected: Boolean(legacyStatus?.connected), smartphoneConnected: Boolean(legacyStatus?.smartphoneConnected),
      phone: legacyStatus?.phone ?? null, lastStatusCode: legacyStatus?.lastStatusCode ?? null,
      lastCheckedAt: legacyStatus?.lastCheckedAt ?? null, lastError: legacyStatus?.lastError ?? null,
      createdAt: null, updatedAt: null, webhookUrl: null, managed: false,
    });
  }
  return instances;
}

// Atenção: o campo "error" da Z-API é "detalhe do status", não falha — quando a instância está
// conectada ela devolve {connected: true, error: "You are already connected"}. Gravar esse texto
// fazia o card do API Hub mostrar tarja vermelha de erro com o número funcionando normalmente.
// Só vale o motivo calculado por quem chama (errorMessage), que já é nulo quando está tudo certo.
async function updateManagedStatus(env: AppEnv, row: ApiHubInstanceRow, payload: { connected?: unknown; smartphoneConnected?: unknown; phone?: unknown; error?: unknown }, statusCode: number, errorMessage: string | null): Promise<void> {
  await env.DB.prepare(`UPDATE api_hub_zapi_instances SET connected = ?1, smartphone_connected = ?2, phone = ?3,
    last_status_code = ?4, last_checked_at = ?5, last_error = ?6, updated_at = ?5 WHERE id = ?7`)
    .bind(payload.connected === true ? 1 : 0, payload.smartphoneConnected === true ? 1 : 0,
      normalizeConnectedPhone(payload.phone) ?? row.phone, statusCode, new Date().toISOString(), errorMessage, row.id).run();
}

async function updateLegacyStatus(env: AppEnv, payload: { connected?: unknown; smartphoneConnected?: unknown; phone?: unknown }, statusCode: number, errorMessage: string | null): Promise<void> {
  const now = new Date().toISOString();
  const phone = normalizeConnectedPhone(payload.phone);
  await env.DB.prepare(`INSERT INTO api_hub_legacy_status
    (instance_ref, phone, connected, smartphone_connected, last_status_code, last_checked_at, last_error, updated_at)
    VALUES ('env-default', ?1, ?2, ?3, ?4, ?5, ?6, ?5)
    ON CONFLICT(instance_ref) DO UPDATE SET
      phone = COALESCE(excluded.phone, api_hub_legacy_status.phone),
      connected = excluded.connected,
      smartphone_connected = excluded.smartphone_connected,
      last_status_code = excluded.last_status_code,
      last_checked_at = excluded.last_checked_at,
      last_error = excluded.last_error,
      updated_at = excluded.updated_at`)
    .bind(phone, payload.connected === true ? 1 : 0, payload.smartphoneConnected === true ? 1 : 0, statusCode, now, errorMessage).run();
}

export async function listApiHubInstances(env: AppEnv): Promise<Response> {
  return json({ instances: await listInstances(env) });
}

export async function createApiHubInstance(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ name?: unknown; instanceId?: unknown; instanceToken?: unknown }>(request);
  const name = cleanText(input.name, 120, true)!;
  const instanceId = cleanText(input.instanceId, 160, true)!;
  const instanceToken = cleanText(input.instanceToken, 240, true)!;
  if (!/^[A-Za-z0-9_-]+$/.test(instanceId)) throw new HttpError("ID da instância Z-API inválido.", 422);
  if (!await getApiHubSecret(env, "ZAPI_CLIENT_TOKEN")) throw new HttpError("Configure o secret ZAPI_CLIENT_TOKEN antes de cadastrar uma instância.", 503);
  const id = crypto.randomUUID();
  const webhookKey = encodeBase64Url(crypto.getRandomValues(new Uint8Array(24)));
  const now = new Date().toISOString();
  const [tokenCiphertext, webhookKeyCiphertext, webhookKeyHash] = await Promise.all([
    encryptValue(env, instanceToken),
    encryptValue(env, webhookKey),
    digest(webhookKey),
  ]);
  await env.DB.prepare(`INSERT INTO api_hub_zapi_instances
    (id, name, instance_id, token_ciphertext, webhook_key_hash, webhook_key_ciphertext, is_default, created_by, updated_by, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?9)`)
    .bind(id, name, instanceId, tokenCiphertext, webhookKeyHash, webhookKeyCiphertext, 0, user.id, now).run();
  await recordApiHubEvent(env, "api-hub", "zapi.instance.created", id, "success", "Instância cadastrada sem registrar a credencial no monitor.");
  return json({ instance: { id, name, instanceId, managed: true, webhookUrl: env.APP_BASE_URL ? `${env.APP_BASE_URL}/api/webhooks/zapi-hub/${encodeURIComponent(id)}/${encodeURIComponent(webhookKey)}` : null } }, { status: 201 });
}

export async function updateApiHubInstance(request: Request, env: AppEnv, user: SessionUser, instanceRef: string): Promise<Response> {
  const row = await loadManagedRow(env, instanceRef);
  const input = await readJson<{ name?: unknown; instanceId?: unknown; instanceToken?: unknown }>(request);
  const name = cleanText(input.name, 120);
  const instanceId = cleanText(input.instanceId, 160);
  const instanceToken = cleanText(input.instanceToken, 240);
  if (instanceId && !/^[A-Za-z0-9_-]+$/.test(instanceId)) throw new HttpError("ID da instância Z-API inválido.", 422);
  if (!name && !instanceId && !instanceToken) throw new HttpError("Informe ao menos um dado para atualizar.", 422);
  const tokenCiphertext = instanceToken ? await encryptValue(env, instanceToken) : row.tokenCiphertext;
  const now = new Date().toISOString();
  await env.DB.prepare(`UPDATE api_hub_zapi_instances SET name = COALESCE(?1, name), instance_id = COALESCE(?2, instance_id),
    token_ciphertext = ?3, updated_by = ?4, updated_at = ?5 WHERE id = ?6`).bind(name, instanceId, tokenCiphertext, user.id, now, instanceRef).run();
  await recordApiHubEvent(env, "api-hub", "zapi.instance.updated", instanceRef, "success", "Credenciais da instância atualizadas pelo administrador.");
  const updated = await loadManagedRow(env, instanceRef);
  return json({ ok: true, instance: { id: updated.id, name: updated.name, instanceId: updated.instanceId, managed: true } });
}

export async function getApiHubInstanceStatus(env: AppEnv, instanceRef: string): Promise<Response> {
  const credentials = await resolveCredentials(env, instanceRef);
  try {
    const response = await zapiFetch(credentials, "status");
    const payload = await response.json().catch(() => ({})) as { connected?: unknown; smartphoneConnected?: unknown; phone?: unknown; error?: unknown };
    const row = credentials.managed ? await loadManagedRow(env, instanceRef) : null;
    const cachedPhone = row?.phone ?? (await loadLegacyStatus(env))?.phone ?? null;
    const phone = normalizeConnectedPhone(payload.phone) ?? cachedPhone;
    const payloadError = sanitizeZApiMessage(payload.error);
    const statusError = payload.connected === true ? null : payloadError ?? (response.ok ? "A Z-API não confirmou a conexão." : `HTTP_${response.status}`);
    if (credentials.managed) {
      await updateManagedStatus(env, row!, { ...payload, phone }, response.status, statusError);
    } else {
      await updateLegacyStatus(env, { ...payload, phone }, response.status, statusError);
    }
    await recordApiHubEvent(env, "zapi", "instance.status", instanceRef, response.ok ? "success" : "error", response.ok ? null : `HTTP_${response.status}`);
    return json({ ok: response.ok, statusCode: response.status, connected: payload.connected === true, smartphoneConnected: payload.smartphoneConnected === true, phone, error: statusError });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Não foi possível consultar a instância.";
    if (credentials.managed) {
      const row = await loadManagedRow(env, instanceRef);
      await updateManagedStatus(env, row, {}, 0, message);
    } else {
      await updateLegacyStatus(env, {}, 0, message);
    }
    await recordApiHubEvent(env, "zapi", "instance.status", instanceRef, "error", message);
    return json({ ok: false, statusCode: null, connected: false, smartphoneConnected: false, phone: null, error: message });
  }
}

interface ZApiChatSummary {
  phone?: string;
  name?: string;
  isGroup?: boolean;
  lastMessageTime?: number;
  archived?: boolean;
}

interface ZApiHistoryMessage {
  messageId?: string;
  phone?: string;
  participantPhone?: string;
  participantLid?: string;
  fromMe?: boolean;
  isGroup?: boolean;
  senderName?: string;
  chatName?: string;
  momment?: number;
  text?: { message?: string };
  image?: { imageUrl?: string; caption?: string; mimeType?: string };
  audio?: { audioUrl?: string; seconds?: number; mimeType?: string };
  video?: { videoUrl?: string; caption?: string; mimeType?: string };
  document?: { documentUrl?: string; fileName?: string; mimeType?: string };
}

async function fetchZApiChats(credentials: ApiHubCredentials): Promise<ZApiChatSummary[]> {
  const collected: ZApiChatSummary[] = [];
  for (let page = 1; page <= 10; page++) {
    const response = await zapiFetch(credentials, `chats?page=${page}&pageSize=100`);
    if (!response.ok) break;
    const rows = await response.json().catch(() => []) as unknown;
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) collected.push(row as ZApiChatSummary);
    if (rows.length < 100) break;
  }
  return collected;
}

async function fetchZApiChatMessages(credentials: ApiHubCredentials, phone: string, maxMessages: number): Promise<ZApiHistoryMessage[]> {
  const collected: ZApiHistoryMessage[] = [];
  const pageSize = 50;
  for (let page = 1; page <= 20 && collected.length < maxMessages; page++) {
    const response = await zapiFetch(credentials, `chat-messages/${encodeURIComponent(phone)}?page=${page}&pageSize=${pageSize}`);
    if (!response.ok) break;
    const rows = await response.json().catch(() => []) as unknown;
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) collected.push(row as ZApiHistoryMessage);
    if (rows.length < pageSize) break;
  }
  return collected.slice(0, maxMessages);
}

async function importChat(env: AppEnv, credentials: ApiHubCredentials, chat: ZApiChatSummary, maxMessages: number): Promise<{ imported: number; skipped: number }> {
  if (!chat.phone) return { imported: 0, skipped: 0 };
  const chatId = chat.phone.trim();
  const isGroup = Boolean(chat.isGroup);
  const now = new Date().toISOString();
  const importVariants = isGroup || chatId.includes("@") || chatId.includes("-") ? [chatId] : phoneVariants(chatId).slice(0, 8);
  const existing = await env.DB.prepare(`SELECT id, name, is_group AS isGroup, name_source AS nameSource FROM contacts WHERE phone IN (${importVariants.map((_, index) => `?${index + 1}`).join(", ")}) ORDER BY (phone = ?1) DESC LIMIT 1`)
    .bind(...importVariants).first<{ id: string; name: string | null; isGroup: number; nameSource: string | null }>();
  let contactId: string;
  if (existing) {
    contactId = existing.id;
    const needsFlagFix = isGroup && existing.isGroup !== 1;
    // Nome conferido pela equipe é intocável: antes, uma importação de conversas apagava a correção
    // feita na ficha e devolvia o nome que vem do WhatsApp.
    const nameIsTheirs = existing.nameSource === "team";
    const needsNameUpdate = !nameIsTheirs && chat.name && existing.name !== chat.name;
    if (needsFlagFix || needsNameUpdate) {
      await env.DB.prepare("UPDATE contacts SET is_group = COALESCE(?1, is_group), name = COALESCE(?2, name), updated_at = ?3 WHERE id = ?4")
        .bind(isGroup ? 1 : null, chat.name ?? null, now, contactId).run();
    }
  } else {
    contactId = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO contacts (id, phone, name, is_group, name_source) VALUES (?1, ?2, ?3, ?4, 'whatsapp')")
      .bind(contactId, chatId, chat.name ?? chatId, isGroup ? 1 : 0).run();
  }
  let parent = await env.DB.prepare("SELECT id FROM conversations WHERE contact_id = ?1 ORDER BY created_at, id LIMIT 1")
    .bind(contactId).first<{ id: string }>();
  if (!parent) {
    parent = { id: crypto.randomUUID() };
    await env.DB.prepare("INSERT INTO conversations (id, contact_id) VALUES (?1, ?2)").bind(parent.id, contactId).run();
  }
  const channelId = (await env.DB.prepare("SELECT id FROM conversation_channels WHERE contact_id = ?1 AND instance_ref = ?2")
    .bind(contactId, credentials.instanceRef).first<{ id: string }>())?.id
    ?? (async () => {
      const newId = crypto.randomUUID();
      await env.DB.prepare(`INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref)
        VALUES (?1, ?2, ?3, ?4)`).bind(newId, parent!.id, contactId, credentials.instanceRef).run();
      return newId;
    })();
  const resolvedChannelId = typeof channelId === "string" ? channelId : await channelId;
  const history = await fetchZApiChatMessages(credentials, chatId, maxMessages);
  let imported = 0;
  let skipped = 0;
  for (const raw of history) {
    if (!raw.messageId) { skipped++; continue; }
    const dup = await env.DB.prepare("SELECT 1 FROM messages WHERE zapi_message_id = ?1 AND zapi_instance_ref = ?2")
      .bind(raw.messageId, credentials.instanceRef).first();
    if (dup) { skipped++; continue; }
    const messageId = crypto.randomUUID();
    const createdAt = new Date(raw.momment && raw.momment > 0 ? raw.momment : Date.now()).toISOString();
    const direction = raw.fromMe ? "outbound" : "inbound";
    let type: "text" | "image" | "audio" | "video" | "document" = "text";
    let body: string | null = null;
    let fileName: string | null = null;
    let mime: string | null = null;
    let duration: number | null = null;
    if (raw.text?.message) { type = "text"; body = raw.text.message.slice(0, 10_000); }
    else if (raw.image?.imageUrl) { type = "image"; body = raw.image.caption?.slice(0, 2_000) ?? null; mime = raw.image.mimeType ?? "image/jpeg"; }
    else if (raw.audio?.audioUrl) { type = "audio"; mime = raw.audio.mimeType ?? "audio/ogg"; duration = raw.audio.seconds ?? null; }
    else if (raw.video?.videoUrl) { type = "video"; body = raw.video.caption?.slice(0, 2_000) ?? null; mime = raw.video.mimeType ?? "video/mp4"; }
    else if (raw.document?.documentUrl) { type = "document"; fileName = raw.document.fileName?.slice(0, 240) ?? "documento"; mime = raw.document.mimeType ?? "application/octet-stream"; }
    else { skipped++; continue; }
    const participant = raw.participantPhone ?? null; // nunca grava o LID cru como remetente
    await env.DB.prepare(`INSERT INTO messages
      (id, conversation_id, channel_id, direction, type, body, file_name, mime, duration, status, zapi_message_id, zapi_instance_ref, sender_participant, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`)
      .bind(messageId, parent.id, resolvedChannelId, direction, type, body, fileName, mime, duration,
        direction === "inbound" ? "received" : "sent", raw.messageId, credentials.instanceRef, participant, createdAt).run();
    imported++;
  }
  if (imported > 0) {
    // Pega o mais recente do histórico (a ordem da API não é garantida) e nunca recua um horário já gravado por mensagem ao vivo.
    const newest = Math.max(0, ...history.map((item) => (item.momment && item.momment > 0 ? item.momment : 0)));
    const lastAt = newest > 0 ? new Date(newest).toISOString() : now;
    await env.DB.prepare("UPDATE conversation_channels SET last_message_at = CASE WHEN last_message_at IS NULL OR last_message_at < ?1 THEN ?1 ELSE last_message_at END, updated_at = ?2 WHERE id = ?3")
      .bind(lastAt, now, resolvedChannelId).run();
  }
  return { imported, skipped };
}

export async function backfillApiHubContactNames(env: AppEnv, instanceRef: string, ctx?: ExecutionContext): Promise<Response> {
  if (instanceRef === "env-default") throw new HttpError("O backfill de nomes está disponível apenas para instâncias gerenciadas.", 409);
  await resolveCredentials(env, instanceRef); // valida que a instância existe antes de aceitar o job
  await recordApiHubEvent(env, "api-hub", "zapi.names.started", instanceRef, "info", "Backfill de nomes iniciado.");
  const run = async () => {
    try {
      const pending = await env.DB.prepare(`SELECT DISTINCT ct.id, ct.phone, ct.chat_lid AS chatLid
        FROM contacts ct JOIN conversation_channels ch ON ch.contact_id = ct.id
        WHERE ch.instance_ref = ?1 AND ct.name_source <> 'team' AND (ct.name IS NULL OR ct.name = ct.phone OR ct.name LIKE '%@lid')`)
        .bind(instanceRef).all<{ id: string; phone: string; chatLid: string | null }>();
      const rows = pending.results;
      let updated = 0;
      for (const row of rows) {
        const target = row.phone || row.chatLid;
        if (!target) continue;
        try {
          const resolved = await fetchZApiContactName(env, target, instanceRef);
          if (resolved) {
            await env.DB.prepare("UPDATE contacts SET name = ?1, updated_at = ?2 WHERE id = ?3 AND name_source <> 'team'")
              .bind(resolved, new Date().toISOString(), row.id).run();
            updated++;
          }
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : "Falha no lookup.";
          await recordApiHubEvent(env, "api-hub", "zapi.names.lookup", instanceRef, "error", `${target}: ${message}`);
        }
      }
      await recordApiHubEvent(env, "api-hub", "zapi.names.finished", instanceRef, "success",
        `Backfill concluído: ${updated} nome(s) atualizado(s) de ${rows.length} contato(s) sem nome.`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Falha no backfill.";
      await recordApiHubEvent(env, "api-hub", "zapi.names.finished", instanceRef, "error", message);
    }
  };
  if (ctx) ctx.waitUntil(run()); else await run();
  return json({ ok: true, accepted: true, message: "Backfill em andamento — acompanhe no Monitor." }, { status: 202 });
}

export async function importApiHubChats(env: AppEnv, instanceRef: string, ctx?: ExecutionContext): Promise<Response> {
  if (instanceRef === "env-default") throw new HttpError("A importação de histórico está disponível apenas para instâncias gerenciadas.", 409);
  const credentials = await resolveCredentials(env, instanceRef);
  await recordApiHubEvent(env, "api-hub", "zapi.import.started", instanceRef, "info", "Importação de chats e histórico iniciada.");
  const run = async () => {
    try {
      const chats = await fetchZApiChats(credentials);
      const valid = chats.filter((chat) => chat.phone);
      const groups = valid.filter((chat) => chat.isGroup);
      const directs = valid.filter((chat) => !chat.isGroup);
      await recordApiHubEvent(env, "api-hub", "zapi.import.scanned", instanceRef, "info",
        `${valid.length} chat(s) localizado(s): ${groups.length} grupo(s) e ${directs.length} conversa(s) 1:1.`);
      let totalImported = 0;
      let totalSkipped = 0;
      for (const chat of valid) {
        const label = chat.name ?? chat.phone;
        const kind = chat.isGroup ? "group" : "direct";
        try {
          const result = await importChat(env, credentials, chat, 100);
          totalImported += result.imported;
          totalSkipped += result.skipped;
          if (result.imported > 0) {
            await recordApiHubEvent(env, "api-hub", `zapi.import.${kind}`, instanceRef, "success",
              `${label}: ${result.imported} mensagem(ns) importada(s).`);
          }
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : "Falha ao importar chat.";
          await recordApiHubEvent(env, "api-hub", `zapi.import.${kind}`, instanceRef, "error",
            `${label}: ${message}`);
        }
      }
      await recordApiHubEvent(env, "api-hub", "zapi.import.finished", instanceRef, "success",
        `Importação concluída: ${totalImported} mensagem(ns) nova(s), ${totalSkipped} ignorada(s), ${groups.length} grupo(s) e ${directs.length} conversa(s) 1:1.`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Falha na importação.";
      await recordApiHubEvent(env, "api-hub", "zapi.import.finished", instanceRef, "error", message);
    }
  };
  if (ctx) ctx.waitUntil(run()); else await run();
  return json({ ok: true, accepted: true, message: "Importação em andamento — acompanhe no Monitor." }, { status: 202 });
}

export async function disconnectApiHubInstance(env: AppEnv, instanceRef: string): Promise<Response> {
  const credentials = await resolveCredentials(env, instanceRef);
  try {
    const response = await zapiFetch(credentials, "disconnect");
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: unknown };
      const errorMessage = sanitizeZApiMessage(payload.error) ?? `HTTP_${response.status}`;
      await recordApiHubEvent(env, "zapi", "instance.disconnect", instanceRef, "error", errorMessage);
      return json({ ok: false, statusCode: response.status, error: errorMessage }, { status: 502 });
    }
    if (credentials.managed) {
      const row = await loadManagedRow(env, instanceRef);
      await updateManagedStatus(env, row, { connected: false, smartphoneConnected: false, phone: row.phone }, response.status, "Desconectado pelo administrador.");
    } else {
      await updateLegacyStatus(env, { connected: false, smartphoneConnected: false, phone: null }, response.status, "Desconectado pelo administrador.");
    }
    await recordApiHubEvent(env, "zapi", "instance.disconnect", instanceRef, "success", "Instância desconectada pelo administrador.");
    return json({ ok: true, statusCode: response.status });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Não foi possível desconectar a instância.";
    await recordApiHubEvent(env, "zapi", "instance.disconnect", instanceRef, "error", message);
    return json({ ok: false, statusCode: null, error: message }, { status: 502 });
  }
}

export async function getApiHubQrCode(env: AppEnv, instanceRef: string): Promise<Response> {
  const credentials = await resolveCredentials(env, instanceRef);
  try {
    let lastStatusCode: number | null = null;
    let lastError = "A Z-API não retornou um QR Code para esta instância.";
    for (const path of ["qr-code/image", "qr-code"]) {
      const response = await zapiFetch(credentials, path);
      const result = await readZApiQrResponse(response);
      lastStatusCode = response.status;
      if (result.qrCode) {
        await recordApiHubEvent(env, "zapi", "instance.qr", instanceRef, "success", `QR Code solicitado pelo administrador via ${path}.`);
        return json({ ok: true, statusCode: response.status, qrCode: result.qrCode, expiresInSeconds: 20 });
      }
      if (result.challengeRequired) {
        await recordApiHubEvent(env, "zapi", "instance.qr", instanceRef, "error", "A Z-API solicitou challenge para a conexão.");
        return json({ ok: false, statusCode: response.status, challengeRequired: true, error: result.error }, { status: 409 });
      }
      lastError = result.error ?? lastError;
    }
    await recordApiHubEvent(env, "zapi", "instance.qr", instanceRef, "error", lastError);
    return json({ ok: false, statusCode: lastStatusCode, error: lastError }, { status: 502 });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Não foi possível consultar o QR Code.";
    await recordApiHubEvent(env, "zapi", "instance.qr", instanceRef, "error", message);
    return json({ ok: false, statusCode: null, error: message }, { status: 502 });
  }
}

export async function getApiHubEvents(env: AppEnv, url: URL): Promise<Response> {
  const pageSize = Math.max(1, Math.min(Number(url.searchParams.get("pageSize") ?? url.searchParams.get("limit") ?? 8) || 8, 20));
  const requestedPage = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);
  const source = cleanText(url.searchParams.get("source"), 40);
  const conditions = ["created_at >= datetime('now', '-24 hours')"];
  const values: Array<string | number> = [];
  if (source) { conditions.push(`source = ?${values.length + 1}`); values.push(source); }
  const where = conditions.join(" AND ");
  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM api_hub_events WHERE ${where}`).bind(...values).first<{ total: number }>();
  const total = Number(totalRow?.total ?? 0);
  const totalPages = total ? Math.ceil(total / pageSize) : 0;
  const page = totalPages ? Math.min(requestedPage, totalPages) : 1;
  const offset = (page - 1) * pageSize;
  const result = await env.DB.prepare(`SELECT id, source, event_type AS eventType, instance_ref AS instanceRef, status, detail, created_at AS createdAt
    FROM api_hub_events WHERE ${where} ORDER BY created_at DESC LIMIT ?${values.length + 1} OFFSET ?${values.length + 2}`).bind(...values, pageSize, offset).all<ApiHubEventRow>();
  return json({ events: result.results, page, pageSize, total, totalPages });
}

export async function getApiHubSummary(env: AppEnv, full = true): Promise<Response> {
  const instances = await listInstances(env);
  // Sem ser o administrador principal: só o necessário para reconectar (sem ID da instância, sem URL de webhook, sem eventos nem secrets).
  if (!full) return json({ instances: instances.map((instance) => ({ ...instance, instanceId: "", webhookUrl: null })), metrics: { total: 0, success: 0, errors: 0 }, events: [], secrets: [] });
  const metrics = await env.DB.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success,
    SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors
    FROM api_hub_events WHERE created_at >= datetime('now', '-24 hours')`).first<{ total: number; success: number; errors: number }>();
  const events = await env.DB.prepare(`SELECT id, source, event_type AS eventType, instance_ref AS instanceRef, status, detail, created_at AS createdAt
    FROM api_hub_events ORDER BY created_at DESC LIMIT 8`).all<ApiHubEventRow>();
  return json({
    instances,
    metrics: { total: Number(metrics?.total ?? 0), success: Number(metrics?.success ?? 0), errors: Number(metrics?.errors ?? 0) },
    events: events.results,
    secrets: await listApiHubSecretStatuses(env),
  });
}

export { deleteApiHubSecret, importApiHubEnvSecrets, revealApiHubSecret, saveApiHubSecret };

export async function handleApiHubWebhook(request: Request, env: AppEnv, instanceRef: string, webhookRef: string, ctx?: ExecutionContext): Promise<Response> {
  const match = await env.DB.prepare(`SELECT id, webhook_key_ciphertext AS webhookKeyCiphertext
    FROM api_hub_zapi_instances WHERE id = ?1 AND enabled = 1`).bind(instanceRef).first<Pick<ApiHubInstanceRow, "id" | "webhookKeyCiphertext">>();
  if (!match) throw new HttpError("Webhook Z-API não autorizado.", 401);
  const expectedToken = await decryptValue(env, match.webhookKeyCiphertext);
  if (!(await safeEqual(webhookRef, expectedToken))) throw new HttpError("Webhook Z-API não autorizado.", 401);
  let response: Response;
  try {
    response = await handleZApiWebhook(request, env, webhookRef, ctx, expectedToken, match.id);
  } catch (reason) {
    // Sem este registro, payloads rejeitados (ex.: formato inesperado) somem sem deixar rastro no monitor.
    const ignored = reason instanceof HttpError && reason.status < 300;
    await recordApiHubEvent(env, "zapi", "webhook.received", match.id, ignored ? "info" : "error",
      (reason instanceof Error ? reason.message : "Falha ao processar webhook.").slice(0, 300));
    throw reason;
  }
  await recordApiHubEvent(env, "zapi", "webhook.received", match.id, response.ok ? "success" : "error", null);
  return response;
}
