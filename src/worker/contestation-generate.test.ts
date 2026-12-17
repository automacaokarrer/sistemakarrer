import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { encryptApiHubValue } from "./api-hub-secrets";
import { cancelGeneration, generateContestation, getMyTrigger, saveMyTrigger } from "./contestation-generate";
import { CONTESTATION_TOOLS, handleMcpRoute } from "./mcp";
import { mcpTools } from "./mcp-tools";
import type { AppEnv, SessionUser } from "./types";

const URL_OK = "https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire";

async function setup(own: { url: string; token: string } | null) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { API_HUB_ENCRYPTION_KEY: "chave-de-teste-com-tamanho-suficiente-123", APP_BASE_URL: "https://crm.test", DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO contest_cases (id, title, created_by) VALUES ('c1', 'Caso', 'u')").run();
  sqlite.prepare("INSERT INTO contest_case_files (id, case_id, file_name, mime, size, r2_key, pages) VALUES ('f1', 'c1', 'a.pdf', 'application/pdf', 1, 'k', 1)").run();
  sqlite.prepare("INSERT INTO contest_case_pages (file_id, page_number, text) VALUES ('f1', 1, 'x')").run();
  if (own) sqlite.prepare("INSERT INTO user_claude_triggers (user_id, url_ciphertext, token_ciphertext, updated_at) VALUES ('u', ?, ?, 'x')").run(await encryptApiHubValue(env, own.url), await encryptApiHubValue(env, own.token));
  sqlite.prepare("INSERT INTO contest_models (id, name, text) VALUES ('m', 'Modelo', 'texto')").run();
  return { sqlite, env, user: { id: "u", role: "admin", permissions: {} } as unknown as SessionUser };
}

describe("botão Gerar da contestação", () => {
  it("dispara só o endereço oficial, manda apenas o id do caso e não repete em seguida", async () => {
    const { sqlite, env, user } = await setup({ url: URL_OK, token: "t" });
    const calls: Array<{ url: string; body: string }> = [];
    const send = (async (url: string, init: RequestInit) => { calls.push({ url, body: String(init.body) }); return Response.json({ claude_code_session_url: "https://claude.ai/code/session_1" }); }) as unknown as typeof fetch;
    expect((await generateContestation(env, user, "c1", send)).status).toBe(202);
    expect(calls).toEqual([{ url: URL_OK, body: JSON.stringify({ text: "caso: c1" }) }]);
    expect(sqlite.prepare("SELECT status, generation_url AS url FROM contest_cases").get()).toEqual({ status: "awaiting_read", url: "https://claude.ai/code/session_1" });
    await expect(generateContestation(env, user, "c1", send)).rejects.toThrow(/há pouco/);
  });

  it("não envia o token para outro endereço e libera nova tentativa quando o disparo falha", async () => {
    const other = await setup({ url: "https://exemplo.test/fire", token: "t" });
    let sent = 0;
    await expect(generateContestation(other.env, other.user, "c1", (async () => { sent += 1; return new Response(); }) as unknown as typeof fetch)).rejects.toThrow(/não é um endereço de disparo/);
    expect(sent).toBe(0);
    const bad = await setup({ url: URL_OK, token: "t" });
    await expect(generateContestation(bad.env, bad.user, "c1", (async () => new Response("", { status: 401 })) as unknown as typeof fetch)).rejects.toThrow(/recusou o token/);
    expect(bad.sqlite.prepare("SELECT generation_requested_at AS at FROM contest_cases").get()).toEqual({ at: null });
  });

  it("limite atingido diz quando libera; cancelar a espera libera o botão", async () => {
    const { sqlite, env, user } = await setup({ url: URL_OK, token: "t" });
    await expect(generateContestation(env, user, "c1", (async () => new Response("", { status: 429, headers: { "retry-after": "3600" } })) as unknown as typeof fetch)).rejects.toThrow(/LIMITE ATINGIDO.*Libera de novo/);
    sqlite.prepare("DELETE FROM contest_models").run(); // os modelos agora vivem na skill
    expect((await generateContestation(env, user, "c1", (async () => Response.json({})) as unknown as typeof fetch)).status).toBe(202);
    await cancelGeneration(env, user, "c1");
    expect(sqlite.prepare("SELECT generation_requested_at AS at, status FROM contest_cases").get()).toEqual({ at: null, status: "draft" });
  });

  it("sem tarefa do escritório nem própria, quem não cadastrou é orientado a avisar o principal; o cadastro não devolve o token", async () => {
    const { sqlite, env, user } = await setup({ url: URL_OK, token: "t" });
    const other = { id: "outra", role: "admin", permissions: {} } as unknown as SessionUser;
    await expect(generateContestation(env, other, "c1", (async () => new Response()) as unknown as typeof fetch)).rejects.toThrow(/tarefa do Claude do escritório ainda não foi cadastrada/);
    const request = (body: unknown) => new Request("https://crm.test", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    await expect(saveMyTrigger(request({ url: "https://exemplo.test", token: "x".repeat(30) }), env, other)).rejects.toThrow(/endereço de disparo/);
    const saved = await (await saveMyTrigger(request({ url: URL_OK, token: "segredo-segredo-segredo-123" }), env, other)).text();
    expect(saved).not.toContain("segredo");
    expect((await (await getMyTrigger(env, user)).json() as { configured: boolean }).configured).toBe(true);
    expect(JSON.stringify(sqlite.prepare("SELECT * FROM user_claude_triggers").all())).not.toContain("segredo");
  });

  it("o conector restrito só tem as ferramentas de contestação e pede login para o próprio endereço", async () => {
    expect(CONTESTATION_TOOLS.every((name) => mcpTools.some((tool) => tool.name === name))).toBe(true);
    const { env } = await setup(null);
    const denied = await handleMcpRoute(new Request("https://crm.test/mcp/contestacao", { method: "POST", body: "{}" }), env);
    expect(denied?.status).toBe(401);
    expect(denied?.headers.get("WWW-Authenticate")).toContain("oauth-protected-resource/mcp/contestacao");
    const metadata = await handleMcpRoute(new Request("https://crm.test/.well-known/oauth-protected-resource/mcp/contestacao"), env);
    expect(((await metadata!.json()) as { resource: string }).resource).toBe("https://crm.test/mcp/contestacao");
  });

  it("conta do escritório: qualquer pessoa dispara a tarefa do administrador principal", async () => {
    const { sqlite, env } = await setup({ url: URL_OK, token: "t" }); // tarefa gravada no usuário 'u'
    sqlite.prepare("INSERT OR IGNORE INTO users (id, name, email, password_hash, password_salt, role) VALUES ('u', 'Principal', 'p@k.test', 'h', 's', 'admin')").run();
    sqlite.prepare("UPDATE users SET is_owner = 1 WHERE id = 'u'").run();
    const colleague = { id: "colega", role: "attendant", permissions: {} } as unknown as SessionUser;
    const calls: string[] = [];
    const send = (async (url: string) => { calls.push(url); return Response.json({}); }) as unknown as typeof fetch;
    expect((await generateContestation(env, colleague, "c1", send)).status).toBe(202);
    expect(calls).toEqual([URL_OK]);
    expect((await (await getMyTrigger(env, colleague)).json() as { configured: boolean }).configured).toBe(true);
  });
});

describe("partes de uma tentativa anterior", () => {
  it("são apagadas ao disparar de novo, para não entrarem na peça nova", async () => {
    const { sqlite, env, user } = await setup({ url: URL_OK, token: "t" });
    sqlite.prepare("INSERT INTO contest_piece_parts (case_id, part_key, position, sections_json) VALUES ('c1', 'abertura', 1, '[]')").run();
    const send = (async () => Response.json({})) as unknown as typeof fetch;
    expect((await generateContestation(env, user, "c1", send)).status).toBe(202);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM contest_piece_parts").get()).toEqual({ n: 0 });
  });
});
