import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { listUsers, updateUserAccess } from "./settings";
import type { AppEnv, SessionUser } from "./types";

function buildEnv(sqlite: DatabaseSync): AppEnv {
  const prepare = (query: string) => ({
    all: async () => ({ results: sqlite.prepare(query).all() }),
    bind: (...values: unknown[]) => ({
      query, values,
      first: async () => sqlite.prepare(query).get(...values as []),
      all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
    }),
  });
  return {
    DB: {
      prepare,
      batch: async (statements: Array<{ query: string; values: unknown[] }>) => {
        sqlite.exec("BEGIN");
        try {
          for (const statement of statements) sqlite.prepare(statement.query).run(...statement.values as []);
          sqlite.exec("COMMIT");
        } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
      },
    },
  } as unknown as AppEnv;
}

describe("permissão granular de leitura das intimações (como no ASTREA)", () => {
  it("concede e revoga o acesso a Intimações por usuário, de forma independente de Leads", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      for (const migration of ["0001_initial.sql", "0002_user_access.sql", "0003_email_confirmation.sql", "0004_user_profiles.sql", "0038_publications_permission.sql", "0067_permissions_granular.sql", "0105_user_owner.sql", "0107_page_permissions.sql", "0108_publications_scope_api_hub_modules.sql", "0110_master_controls_mestre.sql"]) {
        sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
      }
      sqlite.prepare(`INSERT INTO users (id, name, email, password_hash, password_salt, role, can_chat, can_leads, can_clients, can_settings)
        VALUES (?, ?, ?, 'hash', 'salt', 'admin', 1, 1, 1, 1)`).run("admin-1", "Admin", "admin@karrer.test");
      sqlite.prepare(`INSERT INTO users (id, name, email, password_hash, password_salt, role, can_chat, can_leads, can_clients, can_settings)
        VALUES (?, ?, ?, 'hash', 'salt', 'attendant', 1, 0, 0, 0)`).run("kat-1", "Kat", "kat@karrer.test");

      const env = buildEnv(sqlite);
      const actor = { id: "admin-1", role: "admin" } as SessionUser;

      const grantRequest = new Request("https://example.test/api/settings/users/kat-1/access", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ active: true, role: "attendant", permissions: { chat: true, leads: false, clients: false, publications: true } }),
      });
      await updateUserAccess(grantRequest, env, actor, "kat-1");

      const afterGrant = await (await listUsers(env)).json() as { users: Array<{ id: string; permissions: Record<string, boolean> }> };
      const katAfterGrant = afterGrant.users.find((item) => item.id === "kat-1")!;
      expect(katAfterGrant.permissions).toMatchObject({ chat: true, leads: false, clients: false, publications: true, settings: false });

      const revokeRequest = new Request("https://example.test/api/settings/users/kat-1/access", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ active: true, role: "attendant", permissions: { chat: true, leads: false, clients: false, publications: false } }),
      });
      await updateUserAccess(revokeRequest, env, actor, "kat-1");

      const afterRevoke = await (await listUsers(env)).json() as { users: Array<{ id: string; permissions: Record<string, boolean> }> };
      const katAfterRevoke = afterRevoke.users.find((item) => item.id === "kat-1")!;
      expect(katAfterRevoke.permissions.publications).toBe(false);
    } finally { sqlite.close(); }
  });

  it("recusa desativar todos os acessos, inclusive quando só restaria Intimações desmarcada", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      for (const migration of ["0001_initial.sql", "0002_user_access.sql", "0003_email_confirmation.sql", "0004_user_profiles.sql", "0038_publications_permission.sql", "0067_permissions_granular.sql", "0105_user_owner.sql", "0107_page_permissions.sql", "0108_publications_scope_api_hub_modules.sql", "0110_master_controls_mestre.sql"]) {
        sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
      }
      sqlite.prepare(`INSERT INTO users (id, name, email, password_hash, password_salt, role, can_chat, can_leads, can_clients, can_settings)
        VALUES (?, ?, ?, 'hash', 'salt', 'admin', 1, 1, 1, 1)`).run("admin-1", "Admin", "admin@karrer.test");
      sqlite.prepare(`INSERT INTO users (id, name, email, password_hash, password_salt, role, can_chat, can_leads, can_clients, can_settings)
        VALUES (?, ?, ?, 'hash', 'salt', 'attendant', 0, 0, 0, 0)`).run("cellyne-1", "Cellyne", "cellyne@karrer.test");

      const env = buildEnv(sqlite);
      const actor = { id: "admin-1", role: "admin" } as SessionUser;
      const request = new Request("https://example.test/api/settings/users/cellyne-1/access", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ active: true, role: "attendant", permissions: { chat: false, leads: false, clients: false, publications: false } }),
      });
      await expect(updateUserAccess(request, env, actor, "cellyne-1")).rejects.toThrow("Selecione pelo menos um acesso.");
    } finally { sqlite.close(); }
  });
});
