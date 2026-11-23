import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { changePassword, login, passwordRecord } from "./auth";
import { consumeHit } from "./rate-limit";
import type { AppEnv, SessionUser } from "./types";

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
    DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => Promise.all(list.map((item) => item.run())) },
  } as unknown as AppEnv;
  return { sqlite, env };
}

const loginRequest = (email: string, password: string, ip = "203.0.113.7") => new Request("https://crm.test/api/auth/login", {
  method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify({ email, password }),
});

async function addUser(sqlite: DatabaseSync, id: string, email: string, password: string) {
  const record = await passwordRecord(password);
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, password_iterations, role, email_verified, active) VALUES (?, ?, ?, ?, ?, ?, 'attendant', 1, 1)")
    .run(id, `Usuário ${id}`, email, record.hash, record.salt, record.iterations);
}

describe("proteção do login", () => {
  it("bloqueia depois de 5 erros de senha, mesmo que a sexta tentativa esteja certa, e libera após acerto limpar o contador", async () => {
    const { sqlite, env } = environment();
    await addUser(sqlite, "ana", "ana@k.test", "senha-correta-123");
    for (let attempt = 0; attempt < 5; attempt += 1) await expect(login(loginRequest("ana@k.test", "errada"), env)).rejects.toMatchObject({ status: 401 });
    await expect(login(loginRequest("ana@k.test", "senha-correta-123"), env)).rejects.toMatchObject({ status: 429 });
    sqlite.prepare("DELETE FROM rate_limits").run();
    await expect(login(loginRequest("ana@k.test", "errada"), env)).rejects.toMatchObject({ status: 401 });
    expect((await login(loginRequest("ana@k.test", "senha-correta-123"), env)).user.email).toBe("ana@k.test");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE key = 'login:ana@k.test'").get()).toEqual({ n: 0 });
  });

  it("e-mail inexistente também conta falha (e responde igual) e o bloqueio por IP vale para vários e-mails", async () => {
    const { sqlite, env } = environment();
    for (let attempt = 0; attempt < 40; attempt += 1) await expect(login(loginRequest(`x${attempt}@k.test`, "qualquer", "198.51.100.9"), env)).rejects.toMatchObject({ status: 401, message: "E-mail ou senha inválidos." });
    await expect(login(loginRequest("novo@k.test", "qualquer", "198.51.100.9"), env)).rejects.toMatchObject({ status: 429 });
    await expect(login(loginRequest("novo@k.test", "qualquer", "198.51.100.10"), env)).rejects.toMatchObject({ status: 401 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM rate_limits").get()).toMatchObject({ n: 43 });
  }, 60_000);

  it("limita ações públicas por IP e janela (cadastro)", async () => {
    const { env } = environment();
    for (let index = 0; index < 5; index += 1) await consumeHit(env, "register:1.2.3.4", 5, 3_600_000);
    await expect(consumeHit(env, "register:1.2.3.4", 5, 3_600_000)).rejects.toMatchObject({ status: 429 });
    await consumeHit(env, "register:5.6.7.8", 5, 3_600_000);
  });

  it("trocar a senha derruba também as conexões do Claude/Codex (MCP)", async () => {
    const { sqlite, env } = environment();
    await addUser(sqlite, "ana", "ana@k.test", "senha-correta-123");
    sqlite.prepare("INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris_json) VALUES ('c1', 'Claude', '[]')").run();
    sqlite.prepare("INSERT INTO mcp_grants (id, user_id, client_id, client_name) VALUES ('g1', 'ana', 'c1', 'Claude')").run();
    const request = new Request("https://crm.test/api/settings/change-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword: "senha-correta-123", newPassword: "outra-senha-forte-456" }) });
    await changePassword(request, env, { id: "ana", role: "attendant" } as SessionUser);
    expect(sqlite.prepare("SELECT revoked_at AS r FROM mcp_grants WHERE id = 'g1'").get()).toMatchObject({ r: expect.any(String) });
  });
});
