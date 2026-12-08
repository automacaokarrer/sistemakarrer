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

  it("grava e devolve Contratos, Controladoria e Agentes separados; o administrador mestre segue com tudo", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, can_leads, can_publications, can_agents, email_verified) VALUES ('ana', 'Ana', 'a@t', 'h', 's', 'attendant', 1, 1, 1, 1), ('owner', 'Principal', 'o@t', 'h', 's', 'admin', 0, 0, 0, 1)").run();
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
