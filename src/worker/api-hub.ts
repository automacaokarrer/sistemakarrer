import { digest, safeEqual } from "./auth";
import { HttpError, cleanText, json, readJson } from "./http";
import { handleZApiWebhook } from "./webhook";
import { deleteApiHubSecret, getApiHubSecret, importApiHubEnvSecrets, listApiHubSecretStatuses, saveApiHubSecret } from "./api-hub-secrets";
import type { AppEnv, SessionUser } from "./types";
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

async function updateManagedStatus(env: AppEnv, row: ApiHubInstanceRow, payload: { connected?: unknown; smartphoneConnected?: unknown; phone?: unknown; error?: unknown }, statusCode: number, errorMessage: string | null): Promise<void> {
  const payloadError = typeof payload.error === "string" && payload.error.trim() ? payload.error.trim().slice(0, 240) : null;
  await env.DB.prepare(`UPDATE api_hub_zapi_instances SET connected = ?1, smartphone_connected = ?2, phone = ?3,
    last_status_code = ?4, last_checked_at = ?5, last_error = ?6, updated_at = ?5 WHERE id = ?7`)
    .bind(payload.connected === true ? 1 : 0, payload.smartphoneConnected === true ? 1 : 0,
      normalizeConnectedPhone(payload.phone) ?? row.phone, statusCode, new Date().toISOString(), errorMessage ?? payloadError, row.id).run();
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

export async function getApiHubInstanceStatus(env: AppEnv, instanceRef: string): Promise<Response> {
  const credentials = await resolveCredentials(env, instanceRef);
  try {
    const response = await zapiFetch(credentials, "status");
    const payload = await response.json().catch(() => ({})) as { connected?: unknown; smartphoneConnected?: unknown; phone?: unknown; error?: unknown };
    const row = credentials.managed ? await loadManagedRow(env, instanceRef) : null;
    const cachedPhone = row?.phone ?? (await loadLegacyStatus(env))?.phone ?? null;
    const phone = normalizeConnectedPhone(payload.phone) ?? cachedPhone;
    const payloadError = typeof payload.error === "string" && payload.error.trim() ? payload.error.trim().slice(0, 240) : null;
    const statusError = response.ok && payload.connected === true ? null : response.ok ? payloadError : `HTTP_${response.status}`;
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

export async function getApiHubQrCode(env: AppEnv, instanceRef: string): Promise<Response> {
  const credentials = await resolveCredentials(env, instanceRef);
  try {
    const response = await zapiFetch(credentials, "qr-code/image");
    if (!response.ok) {
      await recordApiHubEvent(env, "zapi", "instance.qr", instanceRef, "error", `HTTP_${response.status}`);
      return json({ ok: false, statusCode: response.status, error: "A Z-API não retornou um QR Code para esta instância." }, { status: 502 });
    }
    const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "";
    let qrCode: string;
    if (contentType.startsWith("image/")) {
      qrCode = `data:${contentType};base64,${encodeBase64(new Uint8Array(await response.arrayBuffer()))}`;
    } else {
      const text = (await response.text()).trim();
      try {
        const payload = JSON.parse(text) as { qrCode?: unknown; image?: unknown; value?: unknown };
        const value = [payload.qrCode, payload.image, payload.value].find((candidate): candidate is string => typeof candidate === "string" && candidate.length > 20);
        qrCode = value ?? text;
      } catch { qrCode = text; }
      if (!qrCode.startsWith("data:image/") && qrCode) qrCode = `data:image/png;base64,${qrCode}`;
    }
    await recordApiHubEvent(env, "zapi", "instance.qr", instanceRef, "success", "QR Code solicitado pelo administrador.");
    return json({ ok: true, statusCode: response.status, qrCode, expiresInSeconds: 20 });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Não foi possível consultar o QR Code.";
    await recordApiHubEvent(env, "zapi", "instance.qr", instanceRef, "error", message);
    return json({ ok: false, statusCode: null, error: message }, { status: 502 });
  }
}

export async function getApiHubEvents(env: AppEnv, url: URL): Promise<Response> {
  const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 200) || 200, 200));
  const source = cleanText(url.searchParams.get("source"), 40);
  const conditions = ["created_at >= datetime('now', '-24 hours')"];
  const values: Array<string | number> = [];
  if (source) { conditions.push(`source = ?${values.length + 1}`); values.push(source); }
  const result = await env.DB.prepare(`SELECT id, source, event_type AS eventType, instance_ref AS instanceRef, status, detail, created_at AS createdAt
    FROM api_hub_events WHERE ${conditions.join(" AND ")} ORDER BY created_at DESC LIMIT ?${values.length + 1}`).bind(...values, limit).all<ApiHubEventRow>();
  return json({ events: result.results });
}

export async function getApiHubSummary(env: AppEnv): Promise<Response> {
  const instances = await listInstances(env);
  const metrics = await env.DB.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success,
    SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors
    FROM api_hub_events WHERE created_at >= datetime('now', '-24 hours')`).first<{ total: number; success: number; errors: number }>();
  const events = await env.DB.prepare(`SELECT id, source, event_type AS eventType, instance_ref AS instanceRef, status, detail, created_at AS createdAt
    FROM api_hub_events ORDER BY created_at DESC LIMIT 200`).all<ApiHubEventRow>();
  return json({
    instances,
    metrics: { total: Number(metrics?.total ?? 0), success: Number(metrics?.success ?? 0), errors: Number(metrics?.errors ?? 0) },
    events: events.results,
    secrets: await listApiHubSecretStatuses(env),
  });
}

export { deleteApiHubSecret, importApiHubEnvSecrets, saveApiHubSecret };

export async function handleApiHubWebhook(request: Request, env: AppEnv, instanceRef: string, webhookRef: string, ctx?: ExecutionContext): Promise<Response> {
  const match = await env.DB.prepare(`SELECT id, webhook_key_ciphertext AS webhookKeyCiphertext
    FROM api_hub_zapi_instances WHERE id = ?1 AND enabled = 1`).bind(instanceRef).first<Pick<ApiHubInstanceRow, "id" | "webhookKeyCiphertext">>();
  if (!match) throw new HttpError("Webhook Z-API não autorizado.", 401);
  const expectedToken = await decryptValue(env, match.webhookKeyCiphertext);
  if (!(await safeEqual(webhookRef, expectedToken))) throw new HttpError("Webhook Z-API não autorizado.", 401);
  const response = await handleZApiWebhook(request, env, webhookRef, ctx, expectedToken, match.id);
  await recordApiHubEvent(env, "zapi", "webhook.received", match.id, response.ok ? "success" : "error", null);
  return response;
}
