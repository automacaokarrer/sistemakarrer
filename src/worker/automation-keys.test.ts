import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";

const secret = vi.hoisted(() => ({ value: "github_pat_teste_token" as string | undefined }));
vi.mock("./api-hub-secrets", () => ({ getApiHubSecret: vi.fn(async () => secret.value) }));
import { automationGitHubStatus, automationGitHubToken, revokeAutomationKey, sha256Hex } from "./automation-keys";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  return { sqlite, env: { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv };
}
const KEY = "k".repeat(20) + "chave-da-maquina-de-teste-123456";
const call = (key?: string) => new Request("https://crm.test/api/automation/github-token", { method: "POST", headers: key ? { "X-Automation-Key": key } : {} });

describe("chave de automação do envio ao GitHub", () => {
  it("chave certa recebe só o GITHUB_TOKEN, sem cache, e o uso fica registrado", { timeout: 30_000 }, async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO automation_keys (id, purpose, label, key_hash) VALUES ('m1', 'git-push', 'Computador', ?)").run(await sha256Hex(KEY));
    const response = await automationGitHubToken(call(KEY), env);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ token: "github_pat_teste_token", repository: "automacaokarrer/sistemakarrer" });
    expect(sqlite.prepare("SELECT use_count AS n, last_used_at IS NOT NULL AS used FROM automation_keys").get()).toEqual({ n: 1, used: 1 });
    expect(sqlite.prepare("SELECT action FROM audit_logs").all()).toEqual([{ action: "automation.github_token.issued" }]);
    // O banco guarda só o hash: a chave em si não aparece em lugar nenhum.
    expect(JSON.stringify(sqlite.prepare("SELECT * FROM automation_keys").all())).not.toContain(KEY);
    expect(JSON.stringify(sqlite.prepare("SELECT * FROM audit_logs").all())).not.toContain("github_pat_teste_token");
    // A tela vê a máquina e o uso, nunca a chave.
    const status = await (await automationGitHubStatus(env)).json() as { keys: Array<Record<string, unknown>> };
    expect(status.keys[0]).toMatchObject({ id: "m1", label: "Computador", useCount: 1 });
    expect(JSON.stringify(status)).not.toContain(KEY);
  });

  it("sem chave, chave errada ou revogada: recusado; sem token cadastrado: pede o cadastro", { timeout: 30_000 }, async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO automation_keys (id, purpose, label, key_hash) VALUES ('m1', 'git-push', 'Computador', ?)").run(await sha256Hex(KEY));
    await expect(automationGitHubToken(call(), env)).rejects.toThrow(/ausente/);
    await expect(automationGitHubToken(call("x".repeat(40)), env)).rejects.toThrow(/inválida ou revogada/);
    secret.value = undefined;
    await expect(automationGitHubToken(call(KEY), env)).rejects.toThrow(/Cadastre o token/);
    secret.value = "github_pat_teste_token";
    await revokeAutomationKey(env, { id: "owner" } as SessionUser, "m1");
    await expect(automationGitHubToken(call(KEY), env)).rejects.toThrow(/inválida ou revogada/);
    await expect(revokeAutomationKey(env, { id: "owner" } as SessionUser, "m1")).rejects.toThrow(/já revogada/);
    expect((await (await automationGitHubStatus(env)).json() as { keys: unknown[] }).keys).toEqual([]);
  });
});
