import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { digest, requireUser } from "./auth";
import { getMaintenanceState, updateMaintenanceSettings } from "./maintenance";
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
  return { DB: { prepare, batch: async () => undefined } } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  for (const migration of ["0001_initial.sql", "0002_user_access.sql", "0003_email_confirmation.sql", "0004_user_profiles.sql", "0038_publications_permission.sql", "0067_permissions_granular.sql", "0105_user_owner.sql", "0107_page_permissions.sql", "0108_publications_scope_api_hub_modules.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0060_maintenance_mode.sql"), "utf8"));
}

const admin: SessionUser = {
  id: "admin-1",
  name: "Administrador",
  email: "admin@example.test",
  role: "admin",
  avatarUrl: null,
  professionalRole: "Administrador",
  isOwner: false,
  permissions: { chat: true, leads: true, clients: true, publications: true, settings: true, agenda: true, tasks: true, processes: true, legal: true, accessory: true, drive: true, contracts: true, controladoria: true, agents: true },
};

describe("modo de manutenção", () => {
  it("persiste a ativação, identifica o administrador e registra auditoria", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, 'admin')")
        .run(admin.id, admin.name, admin.email, "hash", "salt");
      const env = buildEnv(sqlite);

      expect((await getMaintenanceState(env)).active).toBe(false);
      const response = await updateMaintenanceSettings(new Request("https://example.test/api/settings/maintenance", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ active: true }),
      }), env, admin);

      expect(response.status).toBe(200);
      expect((await getMaintenanceState(env))).toMatchObject({ active: true, updatedBy: admin.id });
      expect(sqlite.prepare("SELECT action, entity_type, entity_id, metadata_json FROM audit_logs").get()).toMatchObject({
        action: "maintenance.update",
        entity_type: "system",
        entity_id: "default",
      });
    } finally { sqlite.close(); }
  });

  it("bloqueia sessão comum durante a manutenção, mas mantém o administrador mestre", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, ?)")
        .run(admin.id, admin.name, admin.email, "hash", "salt", "admin");
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, ?)")
        .run("staff-1", "Equipe", "staff@example.test", "hash", "salt", "attendant");
      sqlite.prepare("UPDATE users SET email_verified = 1 WHERE id IN (?, ?)").run(admin.id, "staff-1");
      sqlite.prepare("UPDATE maintenance_settings SET active = 1 WHERE id = 'default'").run();
      const staffToken = "staff-session-token";
      const adminToken = "admin-session-token";
      const expiresAt = new Date(Date.now() + 60_000).toISOString();
      sqlite.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
        .run("session-staff", "staff-1", await digest(staffToken), expiresAt, new Date().toISOString());
      sqlite.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
        .run("session-admin", admin.id, await digest(adminToken), expiresAt, new Date().toISOString());
      const env = buildEnv(sqlite);

      await expect(requireUser(new Request("https://example.test/api/contacts", { headers: { cookie: `karrer_session=${staffToken}` } }), env))
        .rejects.toMatchObject({ status: 503 });
      await expect(requireUser(new Request("https://example.test/api/settings/maintenance", { headers: { cookie: `karrer_session=${adminToken}` } }), env))
        .resolves.toMatchObject({ id: admin.id, role: "admin" });
    } finally { sqlite.close(); }
  });

  it("rejeita payload sem booleano", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      await expect(updateMaintenanceSettings(new Request("https://example.test/api/settings/maintenance", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ active: "true" }),
      }), env, admin)).rejects.toThrow("modo de manutenção");
    } finally { sqlite.close(); }
  });
});
