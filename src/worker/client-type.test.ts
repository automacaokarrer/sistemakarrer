import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createContact, leadSummary, listContacts, updateContact } from "./repository";
import type { AppEnv, SessionUser } from "./types";

function environment() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES ('u1', 'Ana', 'a@example.test', 'h', 's', 'admin')").run();
  const prepare = (sql: string) => ({
    bind: (...values: unknown[]) => ({
      sql, values,
      first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
    }),
    all: async () => ({ results: sqlite.prepare(sql).all() }),
    first: async () => sqlite.prepare(sql).get() ?? null,
  });
  const env = {
    ENVIRONMENT: "development",
    DB: { prepare, batch: async (statements: Array<{ sql: string; values: unknown[] }>) => { for (const s of statements) sqlite.prepare(s.sql).run(...s.values as []); } },
    CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) },
  } as unknown as AppEnv;
  const user = { id: "u1", name: "Ana", email: "a@example.test", role: "admin" } as unknown as SessionUser;
  const req = (body: Record<string, unknown>) => new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { sqlite, env, user, req };
}

const base = { name: "Maria", phone: "(92) 99999-1111", cpf: "529.982.247-25" };

describe("tipo de cadastro do cliente (novo x antigo da Karrer)", () => {
  it("grava o tipo ao cadastrar, mantém ao editar sem informar e recusa valor inválido", async () => {
    const { sqlite, env, user, req } = environment();
    try {
      const created = await (await createContact(req({ ...base, clientType: "existing" }), env, user)).json() as { id: string };
      expect(sqlite.prepare("SELECT client_type AS t FROM contacts WHERE id = ?").get(created.id)).toEqual({ t: "existing" });
      await updateContact(req({ ...base, clientType: "" }), env, user, created.id);
      expect(sqlite.prepare("SELECT client_type AS t FROM contacts WHERE id = ?").get(created.id)).toEqual({ t: "existing" });
      await updateContact(req({ ...base, clientType: "new" }), env, user, created.id);
      expect(sqlite.prepare("SELECT client_type AS t FROM contacts WHERE id = ?").get(created.id)).toEqual({ t: "new" });
      await expect(createContact(req({ ...base, phone: "(92) 98888-2222", cpf: "111.444.777-35", clientType: "vip" }), env, user)).rejects.toMatchObject({ status: 422 });
    } finally { sqlite.close(); }
  });

  it("cliente antigo fica fora das métricas do funil; cliente novo continua contando", async () => {
    const { sqlite, env, user, req } = environment();
    try {
      await createContact(req({ ...base, clientType: "existing" }), env, user);
      await createContact(req({ name: "João", phone: "(92) 98888-2222", cpf: "111.444.777-35", clientType: "new" }), env, user);
      const summary = await (await leadSummary(env)).json() as { total: number };
      expect(summary.total).toBe(1);
    } finally { sqlite.close(); }
  });

  it("quem só tem a permissão de leads recebe a lista sem dados pessoais sensíveis", async () => {
    const { sqlite, env, user, req } = environment();
    try {
      await createContact(req({ ...base, clientType: "new", email: "maria@example.test" }), env, user);
      const full = (await (await listContacts(env, true)).json() as { contacts: Array<Record<string, unknown>> }).contacts[0];
      const limited = (await (await listContacts(env, false)).json() as { contacts: Array<Record<string, unknown>> }).contacts[0];
      expect(full).toMatchObject({ cpf: "52998224725", email: "maria@example.test", clientType: "new" });
      expect(limited).toMatchObject({ name: "Maria", clientType: "new", cpf: null, email: null });
    } finally { sqlite.close(); }
  });
});
