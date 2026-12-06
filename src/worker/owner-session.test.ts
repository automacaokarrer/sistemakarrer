import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { authStatus, currentUser, digest, loadSessionUserById } from "./auth";
import type { AppEnv } from "./types";

async function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { API_HUB_ENCRYPTION_KEY: "chave-de-teste-com-tamanho-suficiente-123", DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  // O principal é o PRIMEIRO administrador criado; a migração 0105 já rodou com a tabela vazia, então marcamos como ela faria.
  const insert = sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, created_at) VALUES (?, ?, ?, 'h', 's', 'admin', 1, ?)");
  insert.run("owner", "Principal", "p@k.test", "2026-09-06T00:00:00Z");
  insert.run("other", "Outra administradora", "o@k.test", "2026-09-09T00:00:00Z");
  sqlite.exec("UPDATE users SET is_owner = 1 WHERE id = (SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1)");
  for (const [id, token] of [["owner", "token-principal"], ["other", "token-outra"]]) sqlite.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)").run(`s-${id}`, id, await digest(token), new Date(Date.now() + 3_600_000).toISOString(), new Date().toISOString());
  const request = (token: string) => new Request("https://crm.test/x", { headers: { Cookie: `karrer_session=${token}` } });
  return { env, request };
}

describe("administrador principal na sessão", () => {
  it("o status da sessão, a sessão corrente e o carregamento por id entregam isOwner: só o principal é true", async () => {
    const { env, request } = await setup();
    expect((await authStatus(request("token-principal"), env)).user?.isOwner).toBe(true);
    expect((await authStatus(request("token-outra"), env)).user?.isOwner).toBe(false);
    expect((await currentUser(request("token-principal"), env))?.isOwner).toBe(true);
    expect((await currentUser(request("token-outra"), env))?.isOwner).toBe(false);
    expect((await loadSessionUserById(env, "owner"))?.isOwner).toBe(true);
    expect((await loadSessionUserById(env, "other"))?.isOwner).toBe(false);
  });
});
