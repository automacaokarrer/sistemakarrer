import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { controladoriaStalled } from "./controladoria-stalled";
import { ensureSample, refreshDiagnoses, reviewDiagnosis } from "./process-diagnosis-store";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => { for (const item of list) await item.run(); return []; } } } as unknown as AppEnv;
  return { sqlite, env };
}

describe("classificação guardada e conferência", () => {
  it("classifica, sorteia a amostra sem processos sem dados e a correção da equipe prevalece", async () => {
    const { sqlite, env } = setup();
    for (const id of ["a", "b"]) sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, created_at) VALUES (?, ?, 'Processo', 'active', '2025-01-01T00:00:00Z')").run(id, "K-" + id);
    sqlite.prepare("INSERT INTO process_timeline (id, process_id, event_type, title, description, source, happened_at) VALUES ('t', 'a', 'djen', 'Despacho publicada no DJEN', 'Expeça-se alvará.', 'judicial', '2026-01-10T12:00:00Z')").run();
    expect(await refreshDiagnoses(env, { limit: 10 })).toEqual({ processed: 2, remaining: 0 });
    expect(await ensureSample(env)).toBe(1);
    const user = { id: "u", role: "admin", permissions: {} } as unknown as SessionUser;
    const call = async (query: string) => (await controladoriaStalled(env, user, new URL("https://crm.test/api/controladoria/stalled" + query))).json() as Promise<Record<string, any>>;
    const before = await call("?scope=amostra");
    expect(before.items[0].diagnosis).toMatchObject({ situation: "pagamento", confidence: "provavel", source: "DJEN" });
    await reviewDiagnosis(new Request("https://crm.test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ processId: "a", verdict: "wrong", situation: "acordo" }) }), env, user);
    const after = await call("?scope=amostra&situation=acordo");
    expect(after.items[0].diagnosis).toMatchObject({ situation: "acordo", confidence: "conferido", reviewVerdict: "wrong" });
    expect(after.sample).toEqual({ total: 1, reviewed: 1, correct: 0 });
  });
});
