import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { requireInitialAccess } from "./initial-agent";
import { listUsers, resendInvite, updateUserAccess } from "./settings";
import type { AppEnv, SessionUser } from "./types";

const migrations = readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort();

function setup(stopBefore?: string) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of migrations) { if (stopBefore && file >= stopBefore) break; sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8")); }
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ sql, values, first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const batch = async (statements: Array<{ sql: string; values: unknown[] }>) => { for (const statement of statements) sqlite.prepare(statement.sql).run(...statement.values as []); return []; };
  return { sqlite, env: { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch } } as unknown as AppEnv };
}
const owner = { id: "owner", name: "Principal", role: "admin", isOwner: true } as unknown as SessionUser;
const patch = (body: unknown) => new Request("https://crm.test/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
type Listed = { id: string; permissions: Record<string, boolean> };

describe("um interruptor por página", () => {
  it("a migration 0107 preserva o acesso de hoje: Contratos = Leads, Controladoria = Intimações, Agentes para todos", () => {
    const { sqlite } = setup("0107");
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, can_leads, can_publications) VALUES ('a', 'Ana', 'a@t', 'h', 's', 'attendant', 1, 0), ('b', 'Bia', 'b@t', 'h', 's', 'attendant', 0, 1)").run();
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0107_page_permissions.sql"), "utf8"));
    expect(sqlite.prepare("SELECT id, can_contracts AS c, can_controladoria AS k, can_agents AS g FROM users ORDER BY id").all()).toEqual([{ id: "a", c: 1, k: 0, g: 1 }, { id: "b", c: 0, k: 1, g: 1 }]);
  });

  it("grava e devolve Contratos, Controladoria e Agentes separados; o Master segue com tudo", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, can_leads, can_publications, can_agents, email_verified, is_owner) VALUES ('ana', 'Ana', 'a@t', 'h', 's', 'attendant', 1, 1, 1, 1, 0), ('owner', 'Principal', 'o@t', 'h', 's', 'admin', 0, 0, 0, 1, 1)").run();
    await updateUserAccess(patch({ active: true, role: "attendant", permissions: { leads: true, publications: true, contracts: false, controladoria: true, agents: false } }), env, owner, "ana");
    expect(sqlite.prepare("SELECT can_leads AS l, can_publications AS p, can_contracts AS c, can_controladoria AS k, can_agents AS g FROM users WHERE id = 'ana'").get()).toEqual({ l: 1, p: 1, c: 0, k: 1, g: 0 });
    const users = (await (await listUsers(env)).json() as { users: Listed[] }).users;
    expect(users.find((user) => user.id === "ana")!.permissions).toMatchObject({ leads: true, publications: true, contracts: false, controladoria: true, agents: false });
    expect(users.find((user) => user.id === "owner")!.permissions).toMatchObject({ contracts: true, controladoria: true, agents: true });
    // Só Agentes ligado também conta como acesso válido.
    await updateUserAccess(patch({ active: true, role: "attendant", permissions: { agents: true } }), env, owner, "ana");
    expect(sqlite.prepare("SELECT can_agents AS g, can_leads AS l FROM users WHERE id = 'ana'").get()).toEqual({ g: 1, l: 0 });
  });

  it("Agentes desligado bloqueia no servidor; ligado libera", () => {
    expect(() => requireInitialAccess({ id: "x", role: "attendant", permissions: { agents: false } } as unknown as SessionUser)).toThrow(/Agentes/);
    expect(() => requireInitialAccess({ id: "x", role: "attendant", permissions: { agents: true } } as unknown as SessionUser)).not.toThrow();
  });

  it("reenviar convite recusa quem já confirmou o e-mail", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified) VALUES ('ok', 'Confirmada', 'c@t', 'h', 's', 'attendant', 1)").run();
    await expect(resendInvite(new Request("https://crm.test/x", { method: "POST" }), env, owner, "ok")).rejects.toThrow(/já confirmou/);
    await expect(resendInvite(new Request("https://crm.test/x", { method: "POST" }), env, owner, "nao-existe")).rejects.toThrow(/não encontrado/);
  });
});

describe("ver todas as intimações (cobertura) e API Hub por módulo", () => {
  it("a 0108 nasce com cobertura desligada e dá Conexões a quem já via o cartão de reconectar", () => {
    const { sqlite } = setup("0108");
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, can_chat, can_leads) VALUES ('a', 'Ana', 'a@t', 'h', 's', 'attendant', 1, 0), ('b', 'Bia', 'b@t', 'h', 's', 'attendant', 0, 0), ('m', 'Mel', 'm@t', 'h', 's', 'manager', 0, 0)").run();
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0108_publications_scope_api_hub_modules.sql"), "utf8"));
    expect(sqlite.prepare("SELECT id, can_publications_all AS c, api_hub_modules AS m FROM users ORDER BY id").all()).toEqual([{ id: "a", c: 0, m: '["conexoes"]' }, { id: "b", c: 0, m: "[]" }, { id: "m", c: 0, m: '["conexoes"]' }]);
  });

  it("desligado: só as intimações com tarefa para a pessoa; ligado: todas; abrir pelo link segue a mesma regra", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, can_publications) VALUES ('rod', 'Rodrigo', 'r@t', 'h', 's', 'attendant', 1)").run();
    for (const id of ["com-tarefa", "sem-tarefa", "tarefa-cancelada"]) sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, original_text, processing_status, published_on) VALUES (?, ?, 'Texto.', 'classified', '2026-12-08')").run(id, `h-${id}`);
    sqlite.prepare("INSERT INTO tasks (id, title, status, priority, assignee_id, created_by) VALUES ('t1', 'Petição', 'todo', 'high', 'rod', 'rod'), ('t2', 'Cancelada', 'cancelled', 'high', 'rod', 'rod')").run();
    sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES ('com-tarefa', 't1'), ('tarefa-cancelada', 't2')").run();
    const { listPublications, getPublication } = await import("./publications");
    const rodrigo = (all: boolean) => ({ id: "rod", name: "Rodrigo", role: "attendant", isOwner: false, publicationsAll: all, permissions: { publications: true } }) as unknown as SessionUser;
    const ids = async (all: boolean) => ((await (await listPublications(env, rodrigo(all), new URL("https://crm.test/api/publications"))).json()) as { publications: Array<{ id: string }> }).publications.map((item) => item.id).sort();
    expect(await ids(false)).toEqual(["com-tarefa"]);
    expect(await ids(true)).toEqual(["com-tarefa", "sem-tarefa", "tarefa-cancelada"]);
    await expect(getPublication(env, rodrigo(false), "sem-tarefa")).rejects.toThrow(/não tem acesso/);
    await expect(getPublication(env, rodrigo(false), "com-tarefa")).resolves.toBeTruthy();
    await expect(getPublication(env, rodrigo(true), "sem-tarefa")).resolves.toBeTruthy();
  });

  it("a central grava cobertura e módulos (descarta módulo inventado) sem mexer quando a tela antiga não manda", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, can_publications, email_verified) VALUES ('ana', 'Ana', 'a@t', 'h', 's', 'attendant', 1, 1)").run();
    await updateUserAccess(patch({ active: true, role: "attendant", permissions: { publications: true }, publicationsAll: true, apiHubModules: ["conexoes", "monitor", "inventado"] }), env, owner, "ana");
    expect(sqlite.prepare("SELECT can_publications_all AS c, api_hub_modules AS m FROM users WHERE id = 'ana'").get()).toEqual({ c: 1, m: '["conexoes","monitor"]' });
    await updateUserAccess(patch({ active: true, role: "attendant", permissions: { publications: true } }), env, owner, "ana");
    expect(sqlite.prepare("SELECT can_publications_all AS c, api_hub_modules AS m FROM users WHERE id = 'ana'").get()).toEqual({ c: 1, m: '["conexoes","monitor"]' });
    const listed = (await (await listUsers(env)).json() as { users: Array<{ id: string; publicationsAll: boolean; apiHubModules: string[] }> }).users.find((user) => user.id === "ana")!;
    expect(listed).toMatchObject({ publicationsAll: true, apiHubModules: ["conexoes", "monitor"] });
  });

  it("API Hub: o principal passa sempre; os demais só nos módulos liberados", async () => {
    const { requireApiHubModule } = await import("./auth");
    const person = (modules: string[]) => ({ id: "x", role: "attendant", isOwner: false, apiHubModules: modules, permissions: {} }) as unknown as SessionUser;
    expect(() => requireApiHubModule(owner, "secrets")).not.toThrow();
    expect(() => requireApiHubModule(person(["conexoes"]), "conexoes", "instancias")).not.toThrow();
    expect(() => requireApiHubModule(person(["conexoes"]), "secrets")).toThrow(/API Hub/);
    expect(() => requireApiHubModule(person([]), "monitor")).toThrow(/API Hub/);
  });
});

describe("Master acima do Mestre", () => {
  it("o Mestre segue os interruptores; o Master liga e desliga os dele; ninguém altera o Master; a 0110 preserva o acesso do Mestre", { timeout: 30_000 }, async () => {
    const { sqlite: before } = setup("0110");
    before.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, is_owner) VALUES ('kar', 'Kariny', 'k@t', 'h', 's', 'admin', 0), ('own', 'Master', 'o@t', 'h', 's', 'admin', 1)").run();
    before.exec(readFileSync(join(process.cwd(), "migrations", "0110_master_controls_mestre.sql"), "utf8"));
    expect(before.prepare("SELECT can_leads AS l, can_publications AS p, can_agents AS g, can_publications_all AS a FROM users WHERE id = 'kar'").get()).toEqual({ l: 1, p: 1, g: 1, a: 1 });

    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, is_owner, email_verified, can_publications, can_leads, can_publications_all) VALUES ('kar', 'Kariny', 'k@t', 'h', 's', 'admin', 0, 1, 1, 1, 1), ('own', 'Master', 'o@t', 'h', 's', 'admin', 1, 1, 0, 0, 0)").run();
    const { loadSessionUserById } = await import("./auth");
    // Master desliga Intimações e "Ver todas" da Mestre; ela continua Mestre (role admin).
    await updateUserAccess(patch({ active: true, role: "attendant", permissions: { leads: true, publications: false }, publicationsAll: false }), env, owner, "kar");
    expect(sqlite.prepare("SELECT role, can_publications AS p, can_leads AS l, can_publications_all AS a FROM users WHERE id = 'kar'").get()).toEqual({ role: "admin", p: 0, l: 1, a: 0 });
    const kariny = await loadSessionUserById(env, "kar");
    expect(kariny?.permissions).toMatchObject({ publications: false, leads: true, settings: false });
    expect(kariny?.publicationsAll).toBe(false);
    const master = await loadSessionUserById(env, "own");
    expect(master?.permissions).toMatchObject({ publications: true, leads: true, settings: true, agents: true });
    expect(master?.publicationsAll).toBe(true);
    // Ninguém altera o Master.
    await expect(updateUserAccess(patch({ active: false, permissions: {} }), env, owner, "own")).rejects.toThrow(/Master/);
    const listed = (await (await listUsers(env)).json() as { users: Array<{ id: string; isOwner: boolean; permissions: Record<string, boolean> }> }).users;
    expect(listed.find((user) => user.id === "own")).toMatchObject({ isOwner: true });
    expect(listed.find((user) => user.id === "kar")).toMatchObject({ isOwner: false, permissions: { publications: false } });
  });
});

// Regressão de 11/12/2026: o authStatus buscava as colunas novas no D1 e as DESCARTAVA ao montar o
// usuário à mão, escondendo API Hub, Contratos, Controladoria e Agentes de todo não-Master. Os testes
// antigos não pegaram porque montavam o SessionUser direto, sem passar pelo /api/auth/status — que é
// a ÚNICA fonte das permissões da tela. Este teste chama a rota de verdade.
describe("/api/auth/status entrega as permissões completas à tela", () => {
  it("devolve apiHubModules, Contratos, Controladoria, Agentes e cobertura de quem não é o Master", async () => {
    const { sqlite, env } = setup();
    const { authStatus, digest } = await import("./auth");
    sqlite.prepare(`INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active, is_owner,
      can_chat, can_leads, can_publications, can_contracts, can_controladoria, can_agents, can_publications_all, api_hub_modules)
      VALUES ('rod', 'Rodrigo', 'r@t', 'h', 's', 'attendant', 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, '["conexoes","instancias"]')`).run();
    const token = "token-do-rodrigo";
    sqlite.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, 'rod', ?2)")
      .run(await digest(token), new Date(Date.now() + 86_400_000).toISOString());

    const status = await authStatus(new Request("https://crm.test/api/auth/status", { headers: { cookie: `karrer_session=${token}` } }), env);

    expect(status.user).not.toBeNull();
    // O que estava quebrado: estes cinco campos vinham vazios/falsos para qualquer não-Master.
    expect(status.user!.apiHubModules).toEqual(["conexoes", "instancias"]);
    expect(status.user!.permissions).toMatchObject({ contracts: true, controladoria: true, agents: true });
    expect(status.user!.publicationsAll).toBe(true);
    expect(status.user!.isOwner).toBe(false);
  });

  it("não inventa acesso: desligado no banco continua desligado, e sem módulo o API Hub fica sem nada", async () => {
    const { sqlite, env } = setup();
    const { authStatus, digest } = await import("./auth");
    sqlite.prepare(`INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active, is_owner,
      can_leads, can_contracts, can_controladoria, can_agents, can_publications_all, api_hub_modules)
      VALUES ('ana', 'Ana', 'a@t', 'h', 's', 'attendant', 1, 1, 0, 1, 0, 0, 0, 0, '[]')`).run();
    const token = "token-da-ana";
    sqlite.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, 'ana', ?2)")
      .run(await digest(token), new Date(Date.now() + 86_400_000).toISOString());

    const status = await authStatus(new Request("https://crm.test/api/auth/status", { headers: { cookie: `karrer_session=${token}` } }), env);

    expect(status.user!.apiHubModules).toEqual([]);
    expect(status.user!.permissions).toMatchObject({ leads: true, contracts: false, controladoria: false, agents: false });
    expect(status.user!.publicationsAll).toBe(false);
  });

  it("sem sessão válida não devolve usuário", async () => {
    const { env } = setup();
    const { authStatus } = await import("./auth");
    expect((await authStatus(new Request("https://crm.test/api/auth/status"), env)).user).toBeNull();
  });
});
