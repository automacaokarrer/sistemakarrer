import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { digest } from "./auth";
import { handleMcpRoute } from "./mcp";
import { revokeMcpConnection, setMcpConnectionActions } from "./mcp-oauth";
import { computeDeadlineDates, manausDate } from "./publications";
import type { AppEnv, SessionUser } from "./types";
import { ATA_DE_SESSAO, ATO_ORDINATORIO_TRF1, AVISO_SIGILO, CNJ_ATA, SENTENCA_COM_AUDIENCIA, TEXTO_COM_ENTIDADES } from "./intimacao-fixtures";

vi.mock("./socks-fetch-cf", () => ({ socksFetch: vi.fn(async () => ({ status: 200, body: JSON.stringify({ items: [{ id: 99, siglaTribunal: "TJAM", nomeOrgao: "Vara Única", nomeClasse: "AÇÃO PENAL", tipoComunicacao: "Intimação", dataDisponibilizacao: "2026-11-20", texto: "<p>Intime-se para alegações finais no prazo de 5 dias.</p>" }] }) })) }));

/** Data de Manaus somada de N dias. O sistema conta o prazo pela data de Manaus; entre 00h e 04h UTC a data UTC já virou e a de Manaus não, o que fazia estes testes falharem de madrugada. */
const manausPlus = (days: number): string => {
  const base = new Date(`${manausDate()}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
};

const ORIGIN = "https://crm.test";
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

function environment() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = {
    APP_BASE_URL: ORIGIN, ENVIRONMENT: "production",
    ZAPI_INSTANCE_ID: "instance", ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client", KARINY_WHATSAPP_PHONE: "5592999990001",
    DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => Promise.all(list.map((item) => item.run())) },
  } as unknown as AppEnv;
  const addUser = (id: string, role: string, publications: number) => sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active, can_publications, is_owner) VALUES (?, ?, ?, 'h', 's', ?, 1, 1, ?, CASE WHEN ?4 = 'admin' THEN 1 ELSE 0 END)").run(id, `Usuário ${id}`, `${id}@k.test`, role, publications);
  return { sqlite, env, addUser };
}

async function sessionCookie(sqlite: DatabaseSync, userId: string): Promise<string> {
  const token = `session-${userId}`;
  sqlite.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)").run(`s-${userId}`, userId, await digest(token), new Date(Date.now() + 3_600_000).toISOString());
  return `karrer_session=${token}`;
}

function b64url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)).buffer);
  return { verifier, challenge: b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))) };
}

const route = (env: AppEnv, path: string, init: RequestInit = {}) => handleMcpRoute(new Request(`${ORIGIN}${path}`, init), env);
const json = async (response: Response | null) => (await response!.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function connect(env: AppEnv, sqlite: DatabaseSync, userId: string, redirectUri = CLAUDE_CALLBACK) {
  const registered = await json(await route(env, "/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirectUri] }) }));
  const { verifier, challenge } = await pkce();
  const cookie = await sessionCookie(sqlite, userId).catch(() => `karrer_session=session-${userId}`);
  const approved = await route(env, "/oauth/authorize/approve", { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN, cookie }, body: JSON.stringify({ client_id: registered.client_id, redirect_uri: redirectUri, state: "xyz", code_challenge: challenge }) });
  const redirect = new URL((await json(approved)).redirect);
  expect(redirect.searchParams.get("state")).toBe("xyz");
  const code = redirect.searchParams.get("code")!;
  const exchange = (body: Record<string, string>) => route(env, "/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  const tokens = await json(await exchange({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: registered.client_id, code_verifier: verifier }));
  return { registered, verifier, code, exchange, tokens };
}

const rpc = (env: AppEnv, token: string | null, method: string, params: unknown = {}, id: number | undefined = 1) => route(env, "/mcp", {
  method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", ...(id !== undefined ? { id } : {}), method, params }),
});

afterEach(() => vi.restoreAllMocks());

describe("MCP do CRM: OAuth por usuário", () => {
  it("publica a descoberta e recusa chamada sem token apontando para o servidor de autorização", async () => {
    const { env } = environment();
    expect(await json(await route(env, "/.well-known/oauth-authorization-server"))).toMatchObject({ issuer: ORIGIN, code_challenge_methods_supported: ["S256"], registration_endpoint: `${ORIGIN}/oauth/register` });
    expect(await json(await route(env, "/.well-known/oauth-protected-resource/mcp"))).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
    const denied = (await rpc(env, null, "initialize"))!;
    expect(denied.status).toBe(401);
    expect(denied.headers.get("WWW-Authenticate")).toContain(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
  });

  it("só registra retorno do Claude ou de localhost", async () => {
    const { env } = environment();
    const attempt = (uri: string) => route(env, "/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "X", redirect_uris: [uri] }) });
    expect((await attempt("https://evil.example/cb"))!.status).toBe(400);
    expect((await attempt(CLAUDE_CALLBACK))!.status).toBe(201);
    expect((await attempt("http://127.0.0.1:33117/callback"))!.status).toBe(201);
  });

  it("fluxo completo: autoriza com a conta do CRM, troca o código (PKCE), usa o MCP, renova e revoga", async () => {
    const { sqlite, env, addUser } = environment();
    addUser("ana", "admin", 1);
    const { registered, code, verifier, exchange, tokens } = await connect(env, sqlite, "ana");
    expect(tokens).toMatchObject({ token_type: "Bearer", scope: "mcp" });

    // código de uso único e verificador errado
    expect((await exchange({ grant_type: "authorization_code", code, redirect_uri: CLAUDE_CALLBACK, client_id: registered.client_id, code_verifier: verifier }))!.status).toBe(400);

    const init = await json(await rpc(env, tokens.access_token, "initialize", { protocolVersion: "2025-06-18" }));
    expect(init.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "karrer-atendimento" } });
    expect((await rpc(env, tokens.access_token, "notifications/initialized", {}, undefined))!.status).toBe(202);
    const listed = await json(await rpc(env, tokens.access_token, "tools/list"));
    expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toEqual(["intimacoes_do_dia", "buscar_intimacoes", "ler_intimacao", "ler_intimacoes", "consultar_processo", "calcular_prazo", "consultar_djen_processo", "numeros_comerciais", "tarefas_equipe", "processos_parados", "fases_clientes", "juridico_encaminhamentos", "listar_equipe", "sugerir_prazo", "propor_distribuicao_de_tarefas", "executar_distribuicao_de_tarefas", "enviar_relatorio_whatsapp", "inicial_casos", "inicial_ler_arquivo", "inicial_salvar_dados", "contestacao_casos", "contestacao_ler_arquivo", "contestacao_salvar_dados", "contestacao_teses", "contestacao_salvar_tese", "contestacao_dados_minuta", "contestacao_instrucoes", "contestacao_ler_modelo", "contestacao_salvar_parte", "contestacao_fechar_peca", "assessoria_instrucoes", "assessoria_envios", "assessoria_ler_arquivo", "assessoria_procurar", "assessoria_salvar_dados", "assessoria_registrar_consumo", "registrar_consumo", "contestacao_salvar_peca", "contestacao_salvar_minuta"]);

    // a conexão não vence nem é derrubada por renovação repetida
    expect(tokens.expires_in).toBe(315_360_000);
    const renew = () => exchange({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: registered.client_id });
    const refreshed = await json(await renew());
    expect((await rpc(env, refreshed.access_token, "ping"))!.status).toBe(200);
    sqlite.prepare("UPDATE mcp_tokens SET used_at = ? WHERE used_at IS NOT NULL").run("2026-01-01T00:00:00.000Z");
    expect((await renew())!.status).toBe(200);
    expect((await rpc(env, refreshed.access_token, "ping"))!.status).toBe(200);
    expect(sqlite.prepare("SELECT revoked_at AS revokedAt FROM mcp_grants").get()).toEqual({ revokedAt: null });
    // revogar continua encerrando de verdade
    sqlite.prepare("UPDATE mcp_grants SET revoked_at = ?").run(new Date().toISOString());
    expect((await rpc(env, refreshed.access_token, "ping"))!.status).toBe(401);
    expect((await renew())!.status).toBe(400);
  });

  it("lê as intimações do dia ordenadas por urgência, com prazo e texto, e respeita o escopo do usuário", async () => {
    const { sqlite, env, addUser } = environment();
    addUser("ana", "admin", 1);
    addUser("joao", "attendant", 0);
    const today = manausDate();
    const add = (id: string, cnj: string, text: string, due: string | null, cls: string) => {
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, cnj_number, tribunal, court_body, procedural_class, published_on, available_on, operational_status, original_text) VALUES (?, ?, ?, 'TJAM', 'Vara Única', ?, ?, ?, 'new', ?)").run(id, id, cnj, cls, today, today, text);
      if (due) sqlite.prepare("INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status) VALUES (?, ?, 'critical', ?, 'suggested')").run(`d-${id}`, id, due);
    };
    const dueSoon = manausPlus(1);
    const dueLater = manausPlus(20);
    add("later", "00012345620268040001", "Intime-se para manifestação no prazo de 15 dias úteis.", dueLater, "PROCEDIMENTO COMUM CÍVEL");
    add("soon", "00006392120268043200", "Intime-se. Prazo de 5 dias.", dueSoon, "AÇÃO PENAL");
    const { tokens } = await connect(env, sqlite, "ana");
    const day = await json(await rpc(env, tokens.access_token, "tools/call", { name: "intimacoes_do_dia", arguments: {} }));
    const body = day.result.structuredContent;
    expect(body.totais).toMatchObject({ total: 2, prioritarias: 1, medias: 1, criminais: 1 });
    expect(body.intimacoes.map((item: { id: string }) => item.id)).toEqual(["soon", "later"]);
    expect(body.intimacoes[0]).toMatchObject({ criminal: true, urgencia: "prioritario", prazo: { dias_ate_o_prazo: 1, no_texto: "5 dias úteis" } });
    const full = await json(await rpc(env, tokens.access_token, "tools/call", { name: "ler_intimacao", arguments: { id: "later" } }));
    expect(full.result.structuredContent.texto).toContain("15 dias úteis");

    // usuário sem permissão de intimações não vê as dos outros
    const other = await connect(env, sqlite, "joao");
    const none = await json(await rpc(env, other.tokens.access_token, "tools/call", { name: "intimacoes_do_dia", arguments: {} }));
    expect(none.result.structuredContent.totais.total).toBe(0);
    const denied = await json(await rpc(env, other.tokens.access_token, "tools/call", { name: "enviar_relatorio_whatsapp", arguments: { texto: "Relatório de teste muito curto mas válido." } }));
    expect(denied.result.isError).toBe(true);
  });

  it("envia o relatório só à Dra. Kariny, em partes, sem repetir o mesmo texto e com limite diário", async () => {
    const { sqlite, env, addUser } = environment();
    addUser("ana", "admin", 1);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: `m-${Math.random()}` }), { status: 200 }));
    const { tokens } = await connect(env, sqlite, "ana");
    const longText = Array.from({ length: 40 }, (_, index) => `*${index + 1}. Intimação*\n${"Detalhe do que aconteceu neste processo. ".repeat(8)}`).join("\n\n");
    const sent = await json(await rpc(env, tokens.access_token, "tools/call", { name: "enviar_relatorio_whatsapp", arguments: { texto: longText.slice(0, 11_000) } }));
    expect(sent.result.structuredContent).toMatchObject({ enviado: true, destinatario: "Dra. Kariny" });
    expect(sent.result.structuredContent.partes).toBeGreaterThan(2);
    const bodies = fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]?.body)));
    expect(bodies.every((body) => body.phone === "5592999990001")).toBe(true);
    expect(bodies[0].message).toContain("Parte 1/");
    expect(bodies.at(-1)!.message).toContain("Claude");
    expect(sqlite.prepare("SELECT recipient, parts FROM mcp_report_log").get()).toMatchObject({ recipient: "kariny" });
    const again = await json(await rpc(env, tokens.access_token, "tools/call", { name: "enviar_relatorio_whatsapp", arguments: { texto: longText.slice(0, 11_000) } }));
    expect(again.result.structuredContent.enviado).toBe(false);
    expect(fetchMock.mock.calls.length).toBe(bodies.length);
    for (let index = 0; index < 5; index += 1) await rpc(env, tokens.access_token, "tools/call", { name: "enviar_relatorio_whatsapp", arguments: { texto: `Relatório diferente número ${index} com texto suficiente.` } });
    const blocked = await json(await rpc(env, tokens.access_token, "tools/call", { name: "enviar_relatorio_whatsapp", arguments: { texto: "Mais um relatório diferente para estourar o limite." } }));
    expect(blocked.result.isError).toBe(true);
    expect(blocked.result.content[0].text).toContain("Limite");
  });

  it("tela de autorização: escapa o nome do app, bloqueia retorno diferente do registrado e exige PKCE", async () => {
    const { env } = environment();
    const registered = await json(await route(env, "/oauth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "<img src=x onerror=alert(1)>", redirect_uris: [CLAUDE_CALLBACK] }) }));
    const { challenge } = await pkce();
    const query = (extra: Record<string, string>) => new URLSearchParams({ client_id: registered.client_id, redirect_uri: CLAUDE_CALLBACK, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "s1", ...extra }).toString();
    const page = (await route(env, `/oauth/authorize?${query({})}`))!;
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    const html = await page.text();
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
    if (process.env.CAPTURE_UI) (await import("node:fs")).writeFileSync(join(process.cwd(), "tmp", "authorize.html"), html);
    expect((await route(env, `/oauth/authorize?${query({ redirect_uri: "https://evil.example/cb" })}`))!.status).toBe(400);
    expect((await route(env, `/oauth/authorize?${query({ code_challenge_method: "plain" })}`))!.status).toBe(400);
    expect((await route(env, `/oauth/authorize?${query({ client_id: "mcp_desconhecido" })}`))!.status).toBe(400);
  });

  it("duas chamadas simultâneas do mesmo relatório enviam uma só vez", async () => {
    const { sqlite, env, addUser } = environment();
    addUser("ana", "admin", 1);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "m" }), { status: 200 }));
    const { tokens } = await connect(env, sqlite, "ana");
    const call = () => rpc(env, tokens.access_token, "tools/call", { name: "enviar_relatorio_whatsapp", arguments: { texto: "Relatório simultâneo com texto suficiente para enviar." } });
    const results = await Promise.all([call(), call(), call()]);
    const bodies = await Promise.all(results.map((response) => json(response)));
    expect(bodies.filter((body) => body.result.structuredContent?.enviado === true)).toHaveLength(1);
    expect(fetchMock.mock.calls.length).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM mcp_report_log").get()).toEqual({ n: 1 });
  });

  describe("ações do MCP (prazo e distribuição de tarefas)", () => {
    const callTool = async (env: AppEnv, token: string, name: string, args: Record<string, unknown>) => (await json(await rpc(env, token, "tools/call", { name, arguments: args }))).result;

    function seed(sqlite: DatabaseSync) {
      sqlite.prepare("INSERT INTO legal_processes (id, internal_code, normalized_cnj, cnj_number, title) VALUES ('proc-1', 'KRR-2026-0001', '00012345620268040001', '0001234-56.2026.8.04.0001', 'Salviano x Banco')").run();
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, cnj_number, process_id, tribunal, court_body, procedural_class, published_on, available_on, operational_status, original_text) VALUES ('pub-1', 'h1', '00012345620268040001', 'proc-1', 'TJAM', 'Vara Única', 'AÇÃO PENAL', ?, ?, 'new', 'Intime-se para alegações finais no prazo de 5 dias.')").run("2026-11-18", "2026-11-17");
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, cnj_number, tribunal, published_on, operational_status, original_text) VALUES ('pub-2', 'h2', '00099999920268040001', 'TJAM', '2026-11-18', 'new', 'Sem processo vinculado.')").run();
    }

    it("ações vêm desligadas: só funcionam depois que a pessoa liga 'Permitir ações' na conexão", async () => {
      const { sqlite, env, addUser } = environment();
      addUser("ana", "admin", 1); seed(sqlite);
      const { tokens } = await connect(env, sqlite, "ana");
      for (const [name, args] of [["sugerir_prazo", { id: "pub-1", dias: 5, modalidade: "uteis", justificativa: "Juiz determinou 5 dias." }], ["propor_distribuicao_de_tarefas", { id: "pub-1", tarefas: [{ titulo: "x", responsavel: "ana" }] }], ["executar_distribuicao_de_tarefas", { plano_id: "x", autorizado_pela_dra_kariny: true }]] as const) {
        const result = await callTool(env, tokens.access_token, name, args as Record<string, unknown>);
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("Permitir ações");
      }
      const grant = sqlite.prepare("SELECT id FROM mcp_grants").get() as { id: string };
      await expect(setMcpConnectionActions(env, { id: "outro", role: "attendant" } as SessionUser, grant.id, true)).rejects.toThrow(/próprias/);
      await setMcpConnectionActions(env, { id: "ana", role: "admin" } as SessionUser, grant.id, true);
      expect((await callTool(env, tokens.access_token, "sugerir_prazo", { id: "pub-1", dias: 5, modalidade: "uteis", justificativa: "Juiz determinou 5 dias." })).isError).toBe(false);
    });

    it("calcula o prazo pelas regras do sistema e registra a sugestão para validação (sem mexer em prazo confirmado)", async () => {
      const { sqlite, env, addUser } = environment();
      addUser("ana", "admin", 1); seed(sqlite);
      const { tokens } = await connect(env, sqlite, "ana");
      const expected = computeDeadlineDates("2026-11-18", 5, "business");
      const calc = (await callTool(env, tokens.access_token, "calcular_prazo", { data_publicacao: "2026-11-18", dias: 5, modalidade: "uteis" })).structuredContent;
      expect(calc).toMatchObject({ prazo_legal_sugerido: expected.legal, inicio_da_contagem: expected.start });
      const grant = sqlite.prepare("SELECT id FROM mcp_grants").get() as { id: string };
      await setMcpConnectionActions(env, { id: "ana", role: "admin" } as SessionUser, grant.id, true);
      const done = (await callTool(env, tokens.access_token, "sugerir_prazo", { id: "pub-1", dias: 5, modalidade: "uteis", justificativa: "Juiz abriu prazo para alegações finais.", trecho_do_texto: "prazo de 5 dias" })).structuredContent;
      expect(done).toMatchObject({ prazo_legal_sugerido: expected.legal, status: "sugerido_aguardando_validacao_juridica" });
      expect(sqlite.prepare("SELECT due_on AS dueOn, status, notes FROM publication_deadlines WHERE publication_id = 'pub-1' AND kind = 'legal'").get()).toMatchObject({ dueOn: expected.legal, status: "suggested", notes: expect.stringContaining("Claude") });
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM calendar_event_suggestions WHERE publication_id = 'pub-1'").get()).toMatchObject({ n: 4 });
      sqlite.prepare("UPDATE publication_deadlines SET status = 'confirmed' WHERE publication_id = 'pub-1' AND kind = 'legal'").run();
      const blocked = await callTool(env, tokens.access_token, "sugerir_prazo", { id: "pub-1", dias: 10, modalidade: "uteis", justificativa: "Outra leitura." });
      expect(blocked.isError).toBe(true);
      expect(blocked.content[0].text).toContain("confirmado");
    });

    it("distribuição em 2 passos: prévia, exige autorização, cria tarefas ligadas ao processo, avisa no chat e não duplica", async () => {
      const { sqlite, env, addUser } = environment();
      addUser("ana", "admin", 1); addUser("joao", "attendant", 0); addUser("maria", "attendant", 0); seed(sqlite);
      sqlite.prepare("UPDATE users SET can_tasks = 1 WHERE id = 'ana'").run();
      const { tokens } = await connect(env, sqlite, "ana");
      const grant = sqlite.prepare("SELECT id FROM mcp_grants").get() as { id: string };
      await setMcpConnectionActions(env, { id: "ana", role: "admin" } as SessionUser, grant.id, true);

      expect((await callTool(env, tokens.access_token, "listar_equipe", {})).structuredContent.equipe.map((person: { id: string }) => person.id).sort()).toEqual(["ana", "joao", "maria"]);
      const noProcess = await callTool(env, tokens.access_token, "propor_distribuicao_de_tarefas", { id: "pub-2", tarefas: [{ titulo: "x", responsavel: "joao" }] });
      expect(noProcess.isError).toBe(true);
      expect(noProcess.content[0].text).toContain("vinculada a um processo");
      const unknown = await callTool(env, tokens.access_token, "propor_distribuicao_de_tarefas", { id: "pub-1", tarefas: [{ titulo: "x", responsavel: "fulano" }] });
      expect(unknown.isError).toBe(true);

      const proposal = (await callTool(env, tokens.access_token, "propor_distribuicao_de_tarefas", { id: "pub-1", tarefas: [
        { titulo: "Preparar alegações finais", descricao: "Minuta completa", responsavel: "Usuário joao", prazo: "2026-11-25", prioridade: "alta" },
        { titulo: "Reunir documentos", responsavel: "maria" },
      ] })).structuredContent;
      expect(proposal.plano_id).toBeTruthy();
      expect(proposal.tarefas).toHaveLength(2);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 0 });

      const withoutAuth = await callTool(env, tokens.access_token, "executar_distribuicao_de_tarefas", { plano_id: proposal.plano_id, autorizado_pela_dra_kariny: false });
      expect(withoutAuth.isError).toBe(true);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 0 });

      const [first, second] = await Promise.all([1, 2].map(() => callTool(env, tokens.access_token, "executar_distribuicao_de_tarefas", { plano_id: proposal.plano_id, autorizado_pela_dra_kariny: true })));
      expect([first, second].filter((result) => Array.isArray(result.structuredContent?.criadas) && !result.structuredContent?.ja_executado)).toHaveLength(1);
      expect(sqlite.prepare("SELECT title, process_id AS processId, assignee_id AS assignee, priority FROM tasks ORDER BY title").all()).toEqual([
        { title: "Preparar alegações finais", processId: "proc-1", assignee: "joao", priority: "high" },
        { title: "Reunir documentos", processId: "proc-1", assignee: "maria", priority: "normal" },
      ]);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM publication_tasks WHERE publication_id = 'pub-1'").get()).toEqual({ n: 2 });
      const notices = sqlite.prepare("SELECT id, body FROM team_messages ORDER BY id").all() as Array<{ id: number; body: string }>;
      expect(notices).toHaveLength(2);
      expect(notices[0].body).toContain("KRR-2026-0001");
      expect(sqlite.prepare("SELECT user_id AS userId FROM team_message_mentions ORDER BY user_id").all()).toEqual([{ userId: "joao" }, { userId: "maria" }]);

      const again = (await callTool(env, tokens.access_token, "executar_distribuicao_de_tarefas", { plano_id: proposal.plano_id, autorizado_pela_dra_kariny: true })).structuredContent;
      expect(again.ja_executado).toBe(true);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 2 });
    });

    it("consulta o DJEN ao vivo por CNJ sem gravar nada no CRM", async () => {
      const { sqlite, env, addUser } = environment();
      addUser("ana", "admin", 1);
      const { tokens } = await connect(env, sqlite, "ana");
      const result = (await callTool(env, tokens.access_token, "consultar_djen_processo", { cnj: "0001234-56.2026.8.04.0001" })).structuredContent;
      expect(result.total).toBe(1);
      expect(result.comunicacoes[0]).toMatchObject({ tribunal: "TJAM", classe: "AÇÃO PENAL", disponibilizadaEm: "2026-11-20" });
      expect(result.comunicacoes[0].texto).toContain("alegações finais");
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM judicial_publications").get()).toEqual({ n: 0 });
      expect((await callTool(env, tokens.access_token, "consultar_djen_processo", { cnj: "123" })).isError).toBe(true);
    });
  });

  describe("melhorias das informações de intimação (compatibilidade + campos novos)", () => {
    const callTool = async (env: AppEnv, token: string, name: string, args: Record<string, unknown>) => (await json(await rpc(env, token, "tools/call", { name, arguments: args }))).result;
    const today = manausDate();

    function addPublication(sqlite: DatabaseSync, id: string, cnj: string, text: string, extra: Record<string, unknown> = {}) {
      const row = { process_id: null, published_on: today, available_on: today, parties_json: null, certificate_url: null, court_body: "Vara Única", procedural_class: "PROCEDIMENTO COMUM", ...extra };
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, cnj_number, process_id, tribunal, court_body, procedural_class, published_on, available_on, operational_status, original_text, parties_json, certificate_url) VALUES (?, ?, ?, ?, 'TJAM', ?, ?, ?, ?, 'new', ?, ?, ?)")
        .run(id, id, cnj.replace(/\D/g, ""), row.process_id as string | null, row.court_body as string, row.procedural_class as string, row.published_on as string, row.available_on as string, text, row.parties_json as string | null, row.certificate_url as string | null);
    }

    async function session(withDeadlines = false) {
      const { sqlite, env, addUser } = environment();
      addUser("ana", "admin", 1);
      sqlite.prepare("INSERT INTO legal_processes (id, internal_code, normalized_cnj, cnj_number, title) VALUES ('proc-1', 'KRR-1', '00014219620258042900', '0001421-96.2025.8.04.2900', 'Cliente Teste x Banco Gama')").run();
      sqlite.prepare("INSERT INTO process_parties (id, process_id, name, role) VALUES ('p1', 'proc-1', 'Cliente Teste da Silva', 'client'), ('p2', 'proc-1', 'CLIENTE TESTE DA SILVA', 'active'), ('p3', 'proc-1', 'Banco Gama S.A.', 'passive')").run();
      void withDeadlines;
      const { tokens } = await connect(env, sqlite, "ana");
      return { sqlite, env, token: tokens.access_token as string };
    }

    it("a resposta antiga continua contida na nova: todos os campos e tipos de antes seguem lá", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "a", "0700000-00.2026.8.04.0001", ATO_ORDINATORIO_TRF1);
      const item = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes[0];
      const legacy: Record<string, string> = { id: "string", processo_cnj: "string", tribunal: "string", orgao: "string", classe: "string", tipo_comunicacao: "object", classificacao: "string", disponibilizada_em: "string", publicada_em: "string", lida_no_crm: "boolean", situacao: "string", criminal: "boolean", urgencia: "string", prazo: "object", advogados: "object", partes: "object", resumo: "object", revisao_juridica_necessaria: "boolean", link_oficial: "object", texto: "string", texto_truncado: "boolean" };
      for (const [key, type] of Object.entries(legacy)) expect(typeof item[key], key).toBe(type);
      for (const key of ["ideal", "critico", "legal", "prazo_legal_confirmado", "dias_ate_o_prazo", "vencido", "no_texto", "trecho_do_texto"]) expect(item.prazo, key).toHaveProperty(key);
      for (const key of ["o_que_aconteceu", "determinacao", "providencia_sugerida", "risco"]) expect(item.resumo, key).toHaveProperty(key);
      const totais = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.totais;
      for (const key of ["total", "prioritarias", "urgentes", "medias", "criminais", "nao_lidas", "sem_processo_vinculado", "limite_de_busca_atingido"]) expect(totais, key).toHaveProperty(key);
    });

    it("ata de sessão: trecho do processo, resumo do item, lista compacta e leitura do teor em partes", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "ata-1", CNJ_ATA, ATA_DE_SESSAO, { process_id: "proc-1" });
      const listed = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes[0];
      expect(listed.tipo_do_ato).toBe("ata_de_sessao");
      expect(listed.trecho_do_processo).toMatchObject({ relator: "Juíza Sicrana Modelo", recorrente: "Cliente Teste da Silva", recorrido: "Banco Gama S.A.", votacao: "por maioria" });
      expect(listed.trecho_do_processo.decisao).toContain("Improcedência");
      expect(listed.resumo.o_que_aconteceu).toContain("Improcedência");
      expect(listed.classificacao).toBe("Ata de sessão");
      expect(listed.texto.length).toBeLessThanOrEqual(310);
      expect(listed.texto).toContain(CNJ_ATA);
      const verbose = (await callTool(env, token, "intimacoes_do_dia", { incluir_texto: true })).structuredContent.intimacoes[0];
      expect(verbose.texto.length).toBeGreaterThan(listed.texto.length);

      // teor integral em partes
      let offset = 0; let assembled = ""; let guard = 0;
      for (;;) {
        const part = (await callTool(env, token, "ler_intimacao", { id: "ata-1", offset, limite_de_caracteres: 600 })).structuredContent;
        assembled += part.texto;
        expect(part.texto_tamanho_total).toBe(ATA_DE_SESSAO.length);
        if (part.texto_proximo_offset === null) break;
        offset = part.texto_proximo_offset; guard += 1; expect(guard).toBeLessThan(40);
      }
      expect(assembled).toBe(ATA_DE_SESSAO);
      const whole = (await callTool(env, token, "ler_intimacao", { id: "ata-1" })).structuredContent;
      expect(whole.texto_truncado).toBe(false);
      expect(whole.texto).toBe(ATA_DE_SESSAO);
    });

    it("sentença que cita audiência é Sentença/decisão, com determinação do dispositivo (sem cabeçalho nem assinatura)", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "s-1", "0600109-36.2025.8.04.2900", SENTENCA_COM_AUDIENCIA);
      const item = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes[0];
      expect(item).toMatchObject({ tipo_do_ato: "sentenca", classificacao: "Sentença / decisão" });
      expect(item.resumo.determinacao).toContain("julgo parcialmente procedentes");
      expect(item.resumo.determinacao).not.toContain("assinado");
      expect(item.resumo.providencia_sugerida).not.toContain("audiência");
    });

    it("cliente e polo só quando o cadastro permite; título e código do processo vêm junto; partes do cadastro quando o DJEN não manda", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "v-1", CNJ_ATA, "Intime-se para manifestação em 5 dias.", { process_id: "proc-1" });
      let item = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes[0];
      expect(item).toMatchObject({ processo_codigo: "KRR-1", processo_titulo: "Cliente Teste x Banco Gama", cliente: "Cliente Teste da Silva", cliente_polo: "ativo", partes_origem: "cadastro" });
      expect(item.partes.map((party: { nome: string }) => party.nome)).toContain("Banco Gama S.A.");
      sqlite.prepare("UPDATE process_parties SET name = 'Outra Pessoa Qualquer' WHERE id = 'p2'").run();
      item = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes[0];
      expect(item.cliente).toBe("Cliente Teste da Silva");
      expect(item.cliente_polo).toBeNull();
      addPublication(sqlite, "v-2", "0700000-00.2026.8.04.0001", "Intime-se.", { parties_json: JSON.stringify([{ nome: "Parte Do DJEN", polo: "P" }]) });
      const other = (await callTool(env, token, "buscar_intimacoes", { cnj: "0700000-00.2026.8.04.0001" })).structuredContent.intimacoes[0];
      expect(other).toMatchObject({ partes_origem: "djen", cliente: null, cliente_polo: null });
    });

    it("urgência derivada do prazo e meta ideal nunca anterior à publicação", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "u-1", "0700000-00.2026.8.04.0001", "Intime-se para manifestação.", { published_on: today, available_on: today });
      const soon = manausPlus(3);
      const before = manausPlus(-5);
      sqlite.prepare("INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status) VALUES ('d1', 'u-1', 'critical', ?, 'suggested'), ('d2', 'u-1', 'ideal', ?, 'suggested')").run(soon, before);
      const result = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent;
      const item = result.intimacoes[0];
      expect(item.urgencia).toBe("urgente");
      expect(result.totais.urgentes).toBe(1);
      expect(item.prazo.ideal).toBeNull();
      expect(item.prazo.observacoes.join(" ")).toContain("Meta ideal descartada");
      expect(item.prazo.dias_ate_o_prazo).toBe(3);
    });

    it("duplicadas viram um item com a contagem; entidades HTML, sigilo e link oficial", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "x-1", "1000669-10.2019.4.01.3200", ATO_ORDINATORIO_TRF1, { court_body: "TRF1", certificate_url: "https://comunicaapi.pje.jus.br/api/v1/comunicacao/abc/certidao" });
      addPublication(sqlite, "x-2", "1000669-10.2019.4.01.3200", ATO_ORDINATORIO_TRF1, { court_body: "TRF1" });
      addPublication(sqlite, "y-1", "0800000-00.2026.8.04.0001", TEXTO_COM_ENTIDADES);
      addPublication(sqlite, "z-1", "0900000-00.2026.8.04.0001", AVISO_SIGILO);
      const result = (await callTool(env, token, "intimacoes_do_dia", { limite: 30 })).structuredContent;
      expect(result.totais).toMatchObject({ total: 3, duplicadas_agrupadas: 1 });
      const dup = result.intimacoes.find((entry: { id: string }) => entry.id === "x-1");
      expect(dup).toMatchObject({ ocorrencias: 2, ids_duplicados: ["x-2"], link_oficial: "https://comunicaapi.pje.jus.br/api/v1/comunicacao/abc/certidao" });
      const entities = result.intimacoes.find((entry: { id: string }) => entry.id === "y-1");
      expect(entities.texto).toContain("Água Branca");
      expect(entities.texto).not.toContain("&Aacute;");
      const raw = sqlite.prepare("SELECT original_text AS t FROM judicial_publications WHERE id = 'y-1'").get() as { t: string };
      expect(raw.t).toBe(TEXTO_COM_ENTIDADES);
      expect(result.intimacoes.find((entry: { id: string }) => entry.id === "z-1")).toMatchObject({ sigiloso: true, tipo_do_ato: "sigilo" });
    });

    it("sugestão de vínculo para intimação sem processo; ler_intimacoes em lote", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "n-1", "0555555-55.2026.8.04.0001", "Intime-se.", { parties_json: JSON.stringify([{ nome: "Cliente Teste da Silva" }]) });
      addPublication(sqlite, "n-2", "0666666-66.2026.8.04.0001", "Outra intimação sem processo.");
      const item = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes.find((entry: { id: string }) => entry.id === "n-1");
      expect(item.sugestao_de_vinculo[0]).toMatchObject({ id: "proc-1", motivo: expect.stringContaining("Cliente Teste da Silva") });
      const batch = (await callTool(env, token, "ler_intimacoes", { ids: ["n-1", "n-2", "nao-existe"] })).structuredContent;
      expect(batch.intimacoes.map((entry: { id: string }) => entry.id)).toEqual(["n-1", "n-2"]);
      expect(batch.nao_encontradas).toEqual(["nao-existe"]);
      expect((await callTool(env, token, "ler_intimacoes", { ids: [] })).isError).toBe(true);
    });

    it("classe gravada como 'AçãO' (UPPER do SQL só em ASCII) sai em maiúsculas corretas; texto misto não é alterado", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "c-1", "0001211-81.2026.8.04.3200", "Intime-se.", { procedural_class: "AçãO PENAL DE COMPETêNCIA DO JúRI", court_body: "Vara Única da Comarca de Borba - Criminal" });
      const item = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes[0];
      expect(item.classe).toBe("AÇÃO PENAL DE COMPETÊNCIA DO JÚRI");
      expect(item.orgao).toBe("Vara Única da Comarca de Borba - Criminal");
    });

    it("sugestão por regra de prazo só aparece com regra ATIVA e nunca vem confirmada", async () => {
      const { sqlite, env, token } = await session();
      addPublication(sqlite, "r-1", "0777777-77.2026.8.04.0001", "SENTENÇA Julgo procedente o pedido. Ante o exposto, condeno a ré. Publique-se.", { court_body: "Juizado Especial Cível" });
      expect((await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes[0].prazo.sugestao_por_regra).toBeNull();
      sqlite.prepare("INSERT INTO publication_deadline_rules (id, act_type, court_like, days, method, active, validated, notes) VALUES ('r1', 'sentenca', '%juizado%', 10, 'business', 1, 0, 'exemplo')").run();
      const rule = (await callTool(env, token, "intimacoes_do_dia", {})).structuredContent.intimacoes[0].prazo.sugestao_por_regra;
      expect(rule).toMatchObject({ regra_id: "r1", dias: 10, prazo_legal_confirmado: false });
      expect(rule.prazo_legal_sugerido).toBe(computeDeadlineDates(today, 10, "business").legal);
    });
  });

  it("cada pessoa revoga só a própria conexão; o administrador revoga qualquer uma", async () => {
    const { sqlite, env, addUser } = environment();
    addUser("ana", "admin", 1);
    addUser("joao", "attendant", 1);
    const ana = await connect(env, sqlite, "ana");
    const joao = await connect(env, sqlite, "joao");
    const grants = sqlite.prepare("SELECT id, user_id AS userId FROM mcp_grants ORDER BY user_id").all() as Array<{ id: string; userId: string }>;
    const joaoUser = { id: "joao", role: "attendant" } as SessionUser;
    const anaUser = { id: "ana", role: "admin" } as SessionUser;
    await expect(revokeMcpConnection(env, joaoUser, grants.find((grant) => grant.userId === "ana")!.id)).rejects.toThrow(/próprias/);
    await revokeMcpConnection(env, anaUser, grants.find((grant) => grant.userId === "joao")!.id);
    expect((await rpc(env, joao.tokens.access_token, "ping"))!.status).toBe(401);
    expect((await rpc(env, ana.tokens.access_token, "ping"))!.status).toBe(200);
  });
});
