import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { deleteIntegration, getIntegration, listIntegrations, saveIntegration, slugify, testIntegrationById, validateBaseUrl } from "./api-hub-integrations";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { API_HUB_ENCRYPTION_KEY: "chave-de-teste-com-tamanho-suficiente-123", DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  return { sqlite, env, user: { id: "u", role: "admin", permissions: {} } as unknown as SessionUser };
}
const body = (value: unknown) => new Request("https://crm.test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });

describe("integrações do API Hub", () => {
  it("só aceita https público e gera o apelido da integração", () => {
    expect(validateBaseUrl("https://api.exemplo.com.br/v2/")).toBe("https://api.exemplo.com.br/v2");
    for (const bad of ["http://api.exemplo.com", "https://localhost/x", "https://10.0.0.5/x", "https://user:pass@api.exemplo.com", "https://api.exemplo.com:8443", "ftp://x.com", "texto"]) expect(() => validateBaseUrl(bad)).toThrow();
    expect(slugify("Infinite Pay (Maquininha)")).toBe("infinite_pay_maquininha");
  });

  it("salva, testa com a autenticação certa, cifra o token e entrega pronta para o código", async () => {
    const { sqlite, env, user } = setup();
    const calls: Array<{ url: string; auth: string | null; key: string | null }> = [];
    const send = (async (url: string, init: RequestInit) => { const headers = new Headers(init.headers); calls.push({ url, auth: headers.get("authorization"), key: headers.get("x-api-key") }); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    const saved = await (await saveIntegration(body({ name: "Infinite Pay", baseUrl: "https://api.infinitepay.io", authType: "bearer", token: "segredo-segredo-123", testPath: "/v1/me", extras: [{ key: "client id", value: "abc" }] }), env, user, null, send)).json() as { integration: { slug: string; tokenConfigured: boolean; extras: string[]; lastTest: { status: string } }; test: { status: string } };
    expect(saved.test.status).toBe("ok");
    expect(saved.integration).toMatchObject({ slug: "infinite_pay", tokenConfigured: true, extras: ["CLIENT_ID"] });
    expect(calls[0]).toEqual({ url: "https://api.infinitepay.io/v1/me", auth: "Bearer segredo-segredo-123", key: null });
    expect(JSON.stringify(sqlite.prepare("SELECT * FROM api_hub_secrets").all())).not.toContain("segredo-segredo");
    expect(JSON.stringify(await (await listIntegrations(env)).json())).not.toContain("segredo-segredo");
    const client = await getIntegration(env, "Infinite Pay", send);
    expect(client.token).toBe("segredo-segredo-123");
    expect(client.extras).toEqual({ client_id: "abc" });
    await client.request("/v1/saldo");
    expect(calls.at(-1)?.url).toBe("https://api.infinitepay.io/v1/saldo");
    expect(() => client.request("https://outro.com/x")).toThrow(/relativo/);
    await deleteIntegration(env, user, (sqlite.prepare("SELECT id FROM api_hub_integrations").get() as { id: string }).id);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM api_hub_secrets").get()).toEqual({ n: 0 });
    await expect(getIntegration(env, "infinite_pay", send)).rejects.toThrow(/não cadastrada/);
  });

  it("diferencia credencial recusada, caminho errado e falha de conexão; chave em cabeçalho próprio", async () => {
    const { sqlite, env, user } = setup();
    const answer = (status: number) => (async () => new Response("", { status })) as unknown as typeof fetch;
    const first = await (await saveIntegration(body({ name: "Servico X", baseUrl: "https://x.exemplo.com", authType: "header", authName: "X-API-Key", token: "chave-chave-chave" }), env, user, null, answer(401))).json() as { test: { status: string } };
    expect(first.test.status).toBe("auth");
    const id = (sqlite.prepare("SELECT id FROM api_hub_integrations").get() as { id: string }).id;
    expect(((await (await testIntegrationById(env, user, id, answer(404))).json()) as { test: { status: string } }).test.status).toBe("warn");
    expect(((await (await testIntegrationById(env, user, id, (async () => { throw new Error("rede"); }) as unknown as typeof fetch)).json()) as { test: { status: string } }).test.status).toBe("fail");
    await expect(saveIntegration(body({ name: "Servico X", baseUrl: "https://x.exemplo.com", token: "t" }), env, user, null, answer(200))).rejects.toThrow(/já existe/i);
    await expect(saveIntegration(body({ name: "Sem token", baseUrl: "https://y.exemplo.com", authType: "bearer" }), env, user, null, answer(200))).rejects.toThrow(/token/i);
  });
});
