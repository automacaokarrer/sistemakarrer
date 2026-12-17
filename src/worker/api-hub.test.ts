import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it, afterEach, vi } from "vitest";
import { createApiHubInstance, deleteApiHubSecret, getApiHubInstanceStatus, getApiHubQrCode, getApiHubSummary, handleApiHubWebhook, importApiHubEnvSecrets, listApiHubInstances, saveApiHubSecret } from "./api-hub";
import { handleZApiWebhook } from "./webhook";
import type { AppEnv, SessionUser } from "./types";

function createTestEnv(options: { withEncryptionKey?: boolean } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, role TEXT, active INTEGER);
    INSERT INTO users VALUES ('admin-1', 'Administrador', 'admin', 1);
    CREATE TABLE api_hub_zapi_instances (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      instance_id TEXT NOT NULL UNIQUE,
      token_ciphertext TEXT NOT NULL,
      webhook_key_hash TEXT NOT NULL UNIQUE,
      webhook_key_ciphertext TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      connected INTEGER NOT NULL DEFAULT 0,
      smartphone_connected INTEGER NOT NULL DEFAULT 0,
      phone TEXT,
      last_status_code INTEGER,
      last_checked_at TEXT,
      last_error TEXT,
      created_by TEXT REFERENCES users(id),
      updated_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE api_hub_events (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      event_type TEXT NOT NULL,
      instance_ref TEXT,
      status TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE api_hub_legacy_status (
      instance_ref TEXT PRIMARY KEY,
      phone TEXT,
      connected INTEGER NOT NULL DEFAULT 0,
      smartphone_connected INTEGER NOT NULL DEFAULT 0,
      last_status_code INTEGER,
      last_checked_at TEXT,
      last_error TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE api_hub_secrets (
      name TEXT PRIMARY KEY,
      integration TEXT NOT NULL DEFAULT 'Outra',
      label TEXT NOT NULL,
      description TEXT,
      value_ciphertext TEXT NOT NULL,
      created_by TEXT,
      updated_by TEXT,
      verified_at TEXT,
      verified_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const DB = {
    prepare(sql: string) {
      const execute = (values: SQLInputValue[]) => {
        const statement = db.prepare(sql);
        return {
          async first<T>() { return (statement.get(...values) ?? null) as T | null; },
          async all<T>() { return { results: statement.all(...values) as T[] }; },
          async run() { return { meta: { changes: Number(statement.run(...values).changes) } }; },
        };
      };
      return {
        bind(...values: SQLInputValue[]) {
          return execute(values);
        },
        first: <T>() => execute([]).first<T>(),
        all: <T>() => execute([]).all<T>(),
        run: () => execute([]).run(),
      };
    },
  };
  const env = {
    DB,
    API_HUB_ENCRYPTION_KEY: options.withEncryptionKey === false ? undefined : "test-only-encryption-key",
    ZAPI_CLIENT_TOKEN: "test-client-token",
    ZAPI_INSTANCE_ID: "legacy-instance",
    ZAPI_INSTANCE_TOKEN: "legacy-token",
    ZAPI_WEBHOOK_TOKEN: "legacy-webhook-token",
    APP_BASE_URL: "https://crm.test",
  } as unknown as AppEnv;
  return { db, env };
}

const admin = { id: "admin-1", name: "Administrador", email: "admin@karrer.test", role: "admin", active: true, permissions: { chat: true, leads: true, clients: true, publications: true, settings: true } } as unknown as SessionUser;

async function register(env: AppEnv) {
  const response = await createApiHubInstance(new Request("https://crm.test/api/api-hub/zapi/instances", {
    method: "POST",
    body: JSON.stringify({ name: "Atendimento", instanceId: "instance-123", instanceToken: "token-never-logged" }),
    headers: { "content-type": "application/json" },
  }), env, admin);
  expect(response.status).toBe(201);
  return await response.json() as { instance: { id: string; webhookUrl: string } };
}

afterEach(() => vi.restoreAllMocks());

describe("API Hub Z-API", () => {
  it("cifra o token, não o devolve na listagem e gera webhook individual", async () => {
    const { db, env } = createTestEnv();
    const created = await register(env);
    const row = db.prepare("SELECT token_ciphertext, webhook_key_ciphertext FROM api_hub_zapi_instances WHERE id = ?1").get(created.instance.id) as { token_ciphertext: string; webhook_key_ciphertext: string };
    expect(row.token_ciphertext).not.toContain("token-never-logged");
    expect(row.webhook_key_ciphertext).not.toContain("token-never-logged");
    expect(created.instance.webhookUrl).toContain(`/api/webhooks/zapi-hub/${created.instance.id}/`);
    const listed = await listApiHubInstances(env);
    const payload = await listed.json() as { instances: Array<{ id: string; webhookUrl: string | null; instanceToken?: string }> };
    const instance = payload.instances.find((item) => item.id === created.instance.id)!;
    expect(instance.webhookUrl).toBe(created.instance.webhookUrl);
    expect(instance.instanceToken).toBeUndefined();
  });

  it("consulta status sem expor credenciais e atualiza o estado persistido", async () => {
    const { db, env } = createTestEnv();
    const created = await register(env);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ connected: true, smartphoneConnected: true, phone: "5592999990000" }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await getApiHubInstanceStatus(env, created.instance.id);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, connected: true, smartphoneConnected: true, phone: "5592999990000" });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/instances/instance-123/token/"), expect.objectContaining({ headers: expect.objectContaining({ "Client-Token": "test-client-token" }) }));
    const row = db.prepare("SELECT connected, smartphone_connected, phone, last_status_code FROM api_hub_zapi_instances WHERE id = ?1").get(created.instance.id) as { connected: number; smartphone_connected: number; phone: string; last_status_code: number };
    expect(row).toMatchObject({ connected: 1, smartphone_connected: 1, phone: "5592999990000", last_status_code: 200 });
  });

  it("preserva o telefone salvo quando o status da Z-API não o repete", async () => {
    const { db, env } = createTestEnv();
    const created = await register(env);
    db.prepare("UPDATE api_hub_zapi_instances SET phone = ?1 WHERE id = ?2").run("5592999990000", created.instance.id);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ connected: true, smartphoneConnected: true }), { status: 200, headers: { "content-type": "application/json" } })));
    const response = await getApiHubInstanceStatus(env, created.instance.id);
    expect(await response.json()).toMatchObject({ connected: true, smartphoneConnected: true, phone: "5592999990000", error: null });
  });

  it("não guarda como erro o aviso de status que a Z-API manda junto com a conexão", async () => {
    const { db, env } = createTestEnv();
    const created = await register(env);
    db.prepare("UPDATE api_hub_zapi_instances SET last_error = ?1 WHERE id = ?2").run("You are already connected", created.instance.id);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ connected: true, smartphoneConnected: true, phone: "5592999990000", error: "You are already connected" }), { status: 200, headers: { "content-type": "application/json" } })));
    const response = await getApiHubInstanceStatus(env, created.instance.id);
    expect(await response.json()).toMatchObject({ ok: true, connected: true, smartphoneConnected: true, error: null });
    const row = db.prepare("SELECT connected, last_error FROM api_hub_zapi_instances WHERE id = ?1").get(created.instance.id) as { connected: number; last_error: string | null };
    expect(row).toEqual({ connected: 1, last_error: null });
  });

  it("preserva o motivo de desconexão informado pela Z-API", async () => {
    const { db, env } = createTestEnv();
    const created = await register(env);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ connected: false, smartphoneConnected: false, error: "You are not connected." }), { status: 200, headers: { "content-type": "application/json" } })));
    const response = await getApiHubInstanceStatus(env, created.instance.id);
    expect(await response.json()).toMatchObject({ ok: true, connected: false, smartphoneConnected: false, error: "You are not connected." });
    const row = db.prepare("SELECT last_error FROM api_hub_zapi_instances WHERE id = ?1").get(created.instance.id) as { last_error: string | null };
    expect(row.last_error).toBe("You are not connected.");
  });

  it("converte a resposta binária do QR Code para data URI padrão", async () => {
    const { env } = createTestEnv();
    const created = await register(env);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { "content-type": "image/png" } })));
    const response = await getApiHubQrCode(env, created.instance.id);
    const payload = await response.json() as { ok: boolean; qrCode: string };
    expect(payload.ok).toBe(true);
    expect(payload.qrCode).toBe("data:image/png;base64,iVBORw==");
  });

  it("recusa webhook de instância com chave incorreta", async () => {
    const { env } = createTestEnv();
    const created = await register(env);
    await expect(handleApiHubWebhook(new Request("https://crm.test/api/webhooks/zapi-hub", { method: "POST", body: "{}" }), env, created.instance.id, "wrong-key")).rejects.toThrow("não autorizado");
  });

  it("bloqueia cadastro se a chave de cifragem não estiver configurada", async () => {
    const { env } = createTestEnv({ withEncryptionKey: false });
    await expect(register(env)).rejects.toThrow("API_HUB_ENCRYPTION_KEY");
  });

  it("salva o número recebido no callback de conexão da instância legada", async () => {
    const { db, env } = createTestEnv();
    const response = await handleZApiWebhook(new Request("https://crm.test/api/webhooks/zapi/legacy-webhook-token", {
      method: "POST",
      body: JSON.stringify({ type: "ConnectedCallback", instanceId: "legacy-instance", connected: true, phone: "5592999990000" }),
      headers: { "content-type": "application/json" },
    }), env, "legacy-webhook-token");
    expect(response.status).toBe(200);
    const row = db.prepare("SELECT phone, connected, smartphone_connected, last_error FROM api_hub_legacy_status WHERE instance_ref = 'env-default'").get() as { phone: string; connected: number; smartphone_connected: number; last_error: string | null };
    expect(row).toEqual({ phone: "5592999990000", connected: 1, smartphone_connected: 1, last_error: null });
  });

  it("salva o Webhook Secret cifrado e, ao remover, volta ao fallback do Worker", async () => {
    const { db, env } = createTestEnv();
    const saved = await saveApiHubSecret(new Request("https://crm.test/api/api-hub/secrets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "ZAPI_WEBHOOK_TOKEN", value: "webhook-secret-value" }),
    }), env, admin);
    expect(saved.status).toBe(201);
    const row = db.prepare("SELECT value_ciphertext FROM api_hub_secrets WHERE name = 'ZAPI_WEBHOOK_TOKEN'").get() as { value_ciphertext: string };
    expect(row.value_ciphertext).not.toContain("webhook-secret-value");
    const summary = await getApiHubSummary(env);
    const secret = ((await summary.json()) as { secrets: Array<{ name: string; source: string; maskedValue: string | null }> }).secrets.find((item) => item.name === "ZAPI_WEBHOOK_TOKEN");
    expect(secret).toMatchObject({ source: "database", maskedValue: expect.stringContaining("alue") });
    const removed = await deleteApiHubSecret(env, "ZAPI_WEBHOOK_TOKEN");
    expect(removed.status).toBe(200);
    const after = await getApiHubSummary(env);
    const removedSecret = ((await after.json()) as { secrets: Array<{ name: string; source: string; configured: boolean }> }).secrets.find((item) => item.name === "ZAPI_WEBHOOK_TOKEN");
    expect(removedSecret).toMatchObject({ source: "env", configured: true });
  });

  it("cadastra um secret arbitrÃ¡rio, associa a integraÃ§Ã£o e valida a leitura cifrada no banco", async () => {
    const { db, env } = createTestEnv();
    const response = await saveApiHubSecret(new Request("https://crm.test/api/api-hub/secrets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "STRIPE_WEBHOOK_SECRET", integration: "Stripe", label: "Webhook", description: "Assinatura do webhook", value: "stripe-secret-never-logged" }),
    }), env, admin);
    expect(response.status).toBe(201);
    const payload = await response.json() as { databaseVerified: boolean; status: { integration: string; databaseVerified: boolean; source: string } };
    expect(payload).toMatchObject({ databaseVerified: true, status: { integration: "Stripe", databaseVerified: true, source: "database" } });
    const row = db.prepare("SELECT value_ciphertext, integration, verified_at FROM api_hub_secrets WHERE name = 'STRIPE_WEBHOOK_SECRET'").get() as { value_ciphertext: string; integration: string; verified_at: string | null };
    expect(row.value_ciphertext).not.toContain("stripe-secret-never-logged");
    expect(row.integration).toBe("Stripe");
    expect(row.verified_at).toBeTruthy();
  });

  it("importa bindings conhecidos para o banco sem devolver os valores", async () => {
    const { db, env } = createTestEnv();
    (env as unknown as Record<string, unknown>).RESEND_API_KEY = "resend-secret-never-logged";
    const response = await importApiHubEnvSecrets(env, admin);
    expect(response.status).toBe(200);
    const payload = await response.json() as { imported: number; statuses: Array<{ name: string; source: string; databaseVerified: boolean; maskedValue: string | null }> };
    expect(payload.imported).toBeGreaterThanOrEqual(1);
    expect(payload.statuses.find((secret) => secret.name === "RESEND_API_KEY")).toMatchObject({ source: "database", databaseVerified: true });
    expect(JSON.stringify(payload)).not.toContain("resend-secret-never-logged");
    const row = db.prepare("SELECT value_ciphertext FROM api_hub_secrets WHERE name = 'RESEND_API_KEY'").get() as { value_ciphertext: string };
    expect(row.value_ciphertext).not.toContain("resend-secret-never-logged");
  });
});
