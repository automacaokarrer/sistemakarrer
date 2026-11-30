import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildStalledMessages, loadPendingStalledAlerts, milestoneOf, sendStalledReports } from "./stalled-report";
import type { AppEnv } from "./types";

const hub = vi.hoisted(() => ({ phones: {} as Record<string, string | undefined> }));
const zapi = vi.hoisted(() => ({ sent: [] as Array<{ phone: string; text: string }> }));
vi.mock("./api-hub-secrets", () => ({ getApiHubSecret: vi.fn(async (_env: unknown, name: string) => hub.phones[name]) }));
vi.mock("./zapi", () => ({ sendTextDetailed: vi.fn(async (_env: unknown, phone: string, text: string) => { zapi.sent.push({ phone, text }); return { messageId: `m${zapi.sent.length}` }; }) }));

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  const ago = (days: number, from = "2026-11-30") => new Date(Date.parse(`${from}T12:00:00Z`) - days * 86_400_000).toISOString();
  const add = (id: string, daysAgo: number | null, extra: { responsible?: string } = {}) => {
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, responsible_user_id, court, comarca, created_at) VALUES (?, ?, ?, 'active', ?, 'TJAM', 'Anamã', ?)").run(id, `KRR-${id}`, `Processo ${id}`, extra.responsible ?? null, ago(500));
    if (daysAgo !== null) sqlite.prepare("INSERT INTO process_timeline (id, process_id, title, source, happened_at) VALUES (?, ?, 'Juntada de petição', 'judicial', ?)").run(`t-${id}`, id, ago(daysAgo));
  };
  return { sqlite, env, add, ago };
}

beforeEach(() => { hub.phones = { KARINY_WHATSAPP_PHONE: "5592911111111", ALYSSON_WHATSAPP_PHONE: "5592922222222" }; zapi.sent = []; });

describe("aviso de processos parados", () => {
  it("marcos de 30, 60, 90 e 180 dias", () => {
    expect([10, 29, 30, 59, 60, 89, 90, 179, 180, 400].map(milestoneOf)).toEqual([null, null, 30, 30, 60, 60, 90, 90, 180, 180]);
  });

  it("avisa só processos COM histórico que passaram de 30 dias, uma vez por marco; sem registro nenhum não entra", async () => {
    const { sqlite, env, add } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('u1', 'Rodrigo', 'r@k.test', 'h', 's', 'attendant', 1, 1)").run();
    add("a", 35, { responsible: "u1" }); add("b", 70); add("c", 10); add("d", null); add("e", 200);
    const pending = await loadPendingStalledAlerts(env, "2026-11-30");
    expect(pending.map((alert) => [alert.process.id, alert.milestone])).toEqual([["e", 180], ["b", 60], ["a", 30]]);

    const first = await sendStalledReports(env, new Date("2026-11-30T12:00:00.000Z"));
    expect(first).toMatchObject({ recipientsConfigured: 2, messagesSent: 2, messagesFailed: 0 });
    expect(new Set(zapi.sent.map((item) => item.phone))).toEqual(new Set(["5592911111111", "5592922222222"]));
    const text = zapi.sent[0].text;
    expect(text).toContain("PROCESSOS PARADOS");
    expect(text).toContain("Segunda-feira, 30/11/2026 · 8h (Manaus)");
    expect(text).toMatch(/Parado há 6 meses e \d+ dias/);
    expect(text).not.toContain("Parado há 200 dias");
    expect(text).toContain("última movimentação (Juntada de petição) em");
    expect(text).toContain("Rodrigo");
    expect(text).toContain("Sem tarefa aberta");
    expect(sqlite.prepare("SELECT process_id AS p, milestone AS m FROM process_stalled_alerts ORDER BY process_id").all()).toEqual([{ p: "a", m: 30 }, { p: "b", m: 60 }, { p: "e", m: 180 }]);

    // Amanhã ninguém novo: não manda nada. Quando "a" passa de 60 dias, avisa de novo (marco novo); "c" ainda não passou de 30.
    expect(await sendStalledReports(env, new Date("2026-12-01T12:00:00.000Z"))).toBeNull();
    sqlite.prepare("UPDATE process_timeline SET happened_at = ? WHERE process_id = 'a'").run("2026-09-20T12:00:00.000Z");
    const later = await loadPendingStalledAlerts(env, "2026-12-01");
    expect(later.map((alert) => [alert.process.id, alert.milestone])).toEqual([["a", 60]]);
  });

  it("não manda no fim de semana e só marca como avisado se alguém recebeu", async () => {
    const { sqlite, env, add } = setup();
    add("a", 40);
    expect(await sendStalledReports(env, new Date("2026-11-29T12:00:00.000Z"))).toBeNull(); // domingo
    hub.phones = {};
    const none = await sendStalledReports(env, new Date("2026-11-30T12:00:00.000Z"));
    expect(none).toMatchObject({ recipientsConfigured: 0, messagesSent: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM process_stalled_alerts").get()).toEqual({ n: 0 }); // sem telefone: tenta de novo no dia seguinte
  });

  it("divide em mensagens de 5 processos e avisa quando sobram para os próximos dias", async () => {
    const { env, add } = setup();
    for (let i = 0; i < 12; i += 1) add(`p${String(i).padStart(2, "0")}`, 40 + i);
    const pending = await loadPendingStalledAlerts(env, "2026-11-30");
    const messages = buildStalledMessages("2026-11-30", pending.slice(0, 7), pending.length);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain("📋 *RESUMO*");
    expect(messages[1]).toContain("e mais 5 processos");
    for (const message of messages) expect(message.length).toBeLessThan(4000);
  });
});
