import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { getApiHubSummary } from "./api-hub";
import type { AppEnv } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  return { sqlite, env: { API_HUB_ENCRYPTION_KEY: "chave-de-teste-com-tamanho-suficiente-123", APP_BASE_URL: "https://crm.test", DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv };
}

describe("API Hub para quem não é o administrador principal", () => {
  it("devolve só os números (sem ID da instância, sem webhook, sem eventos, sem secrets); o principal vê tudo", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO api_hub_events (id, source, event_type, status, detail) VALUES ('e1', 'zapi', 'zapi.message', 'success', 'detalhe interno')").run();
    const limited = await (await getApiHubSummary(env, false)).json() as { instances: Array<{ instanceId: string; webhookUrl: string | null }>; events: unknown[]; secrets: unknown[]; metrics: { total: number } };
    expect(limited.events).toEqual([]);
    expect(limited.secrets).toEqual([]);
    expect(limited.metrics.total).toBe(0);
    for (const instance of limited.instances) { expect(instance.instanceId).toBe(""); expect(instance.webhookUrl).toBeNull(); }
    const full = await (await getApiHubSummary(env, true)).json() as { events: unknown[]; secrets: unknown[] };
    expect(full.events.length).toBe(1);
    expect(full.secrets.length).toBeGreaterThan(0);
  });
});
