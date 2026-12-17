import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { encryptApiHubValue } from "./api-hub-secrets";
import { getInitialCaseData, mcpReadInitialFile } from "./initial-agent";
import { cancelGeneration, generateInitial, getMyTrigger, saveMyTrigger } from "./initial-generate";
import { CONTESTATION_TOOLS, INITIAL_TOOLS, handleMcpRoute } from "./mcp";
import { mcpTools } from "./mcp-tools";
import type { AppEnv, SessionUser } from "./types";

const URL_OK = "https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire";

async function setup(own: { url: string; token: string } | null) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { API_HUB_ENCRYPTION_KEY: "chave-de-teste-com-tamanho-suficiente-123", APP_BASE_URL: "https://crm.test", DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO initial_cases (id, title, created_by) VALUES ('c1', 'Caso', 'u')").run();
  sqlite.prepare("INSERT INTO initial_case_files (id, case_id, file_name, mime, size, r2_key, pages) VALUES ('f1', 'c1', 'a.pdf', 'application/pdf', 1, 'k', 30)").run();
  for (let page = 1; page <= 30; page += 1) sqlite.prepare("INSERT INTO initial_case_pages (file_id, page_number, text) VALUES ('f1', ?, 'x')").run(page);
  if (own) sqlite.prepare("INSERT INTO user_initial_triggers (user_id, url_ciphertext, token_ciphertext, updated_at) VALUES ('u', ?, ?, 'x')").run(await encryptApiHubValue(env, own.url), await encryptApiHubValue(env, own.token));
  return { sqlite, env, user: { id: "u", role: "admin", permissions: {} } as unknown as SessionUser };
}

describe("botão Gerar da inicial (agente independente)", () => {
  it("dispara a tarefa PRÓPRIA da inicial, só com o id do caso, e não repete em seguida", async () => {
    const { sqlite, env, user } = await setup({ url: URL_OK, token: "t" });
    const calls: Array<{ url: string; body: string }> = [];
    const send = (async (url: string, init: RequestInit) => { calls.push({ url, body: String(init.body) }); return Response.json({ claude_code_session_url: "https://claude.ai/code/session_1" }); }) as unknown as typeof fetch;
    expect((await generateInitial(env, user, "c1", send)).status).toBe(202);
    expect(calls).toEqual([{ url: URL_OK, body: JSON.stringify({ text: "caso: c1" }) }]);
    expect(sqlite.prepare("SELECT status, generation_url AS url FROM initial_cases").get()).toEqual({ status: "awaiting_read", url: "https://claude.ai/code/session_1" });
    await expect(generateInitial(env, user, "c1", send)).rejects.toThrow(/há pouco/);
    await cancelGeneration(env, user, "c1");
    expect(sqlite.prepare("SELECT generation_requested_at AS at, status FROM initial_cases").get()).toEqual({ at: null, status: "draft" });
  });

  it("a tarefa da contestação NÃO serve para a inicial (tabelas separadas) e o cadastro não devolve o token", async () => {
    const { sqlite, env, user } = await setup(null);
    sqlite.prepare("INSERT INTO user_claude_triggers (user_id, url_ciphertext, token_ciphertext, updated_at) VALUES ('u', 'a', 'b', 'x')").run();
    await expect(generateInitial(env, user, "c1", (async () => new Response()) as unknown as typeof fetch)).rejects.toThrow(/tarefa do Claude do escritório ainda não foi cadastrada/);
    const request = new Request("https://crm.test", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: URL_OK, token: "segredo-segredo-segredo-123" }) });
    expect(await (await saveMyTrigger(request, env, user)).text()).not.toContain("segredo");
    expect((await (await getMyTrigger(env, user)).json() as { configured: boolean }).configured).toBe(true);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM user_claude_triggers").get()).toEqual({ n: 1 }); // a da contestação segue intacta
  });

  it("registra o andamento da leitura (texto sem imagem em lote grande) e reconhece quando acaba", async () => {
    const { env, user } = await setup({ url: URL_OK, token: "t" });
    await generateInitial(env, user, "c1", (async () => Response.json({})) as unknown as typeof fetch);
    const read = await mcpReadInitialFile(env, { caso_id: "c1", arquivo_id: "f1", pagina_inicial: 1, quantidade: 20, incluir_imagem: false });
    expect(read.summary.paginas_entregues).toHaveLength(20);
    const state = (await getInitialCaseData(env, "c1")).generation;
    expect(state).toMatchObject({ stage: "reading", pagesRead: 20, pagesTotal: 30 });
  });

  it("o conector /mcp/inicial é separado: só as ferramentas da inicial e metadados próprios", async () => {
    expect(INITIAL_TOOLS.every((name) => mcpTools.some((tool) => tool.name === name))).toBe(true);
    // A única ferramenta em comum é o medidor de consumo, que serve aos dois agentes; nada da contestação vaza para cá.
    expect(INITIAL_TOOLS.filter((name) => CONTESTATION_TOOLS.includes(name))).toEqual(["registrar_consumo"]);
    const { env } = await setup(null);
    const denied = await handleMcpRoute(new Request("https://crm.test/mcp/inicial", { method: "POST", body: "{}" }), env);
    expect(denied?.status).toBe(401);
    expect(denied?.headers.get("WWW-Authenticate")).toContain("oauth-protected-resource/mcp/inicial");
    const metadata = await handleMcpRoute(new Request("https://crm.test/.well-known/oauth-protected-resource/mcp/inicial"), env);
    expect(((await metadata!.json()) as { resource: string }).resource).toBe("https://crm.test/mcp/inicial");
  });

  it("conta compartilhada: a tarefa é a do principal, mas a inicial mostra quem clicou e quando", async () => {
    const { sqlite, env } = await setup({ url: URL_OK, token: "t" }); // tarefa gravada no usuário 'u'
    sqlite.prepare("INSERT OR IGNORE INTO users (id, name, email, password_hash, password_salt, role) VALUES ('u', 'Principal', 'p@k.test', 'h', 's', 'admin')").run();
    sqlite.prepare("UPDATE users SET is_owner = 1 WHERE id = 'u'").run();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES ('colega', 'Andrezza Bezerra', 'a@k.test', 'h', 's', 'attendant')").run();
    const colleague = { id: "colega", name: "Andrezza Bezerra", role: "attendant", permissions: {} } as unknown as SessionUser;
    expect((await generateInitial(env, colleague, "c1", (async () => Response.json({})) as unknown as typeof fetch)).status).toBe(202);
    const data = await getInitialCaseData(env, "c1");
    expect(data.generationByName).toBe("Andrezza Bezerra");
    expect(data.generationAt).toBeTruthy();
  });
});
