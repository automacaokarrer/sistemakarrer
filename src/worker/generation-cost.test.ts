import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { DEFAULT_PRICES, caseCost, costMicros, loadPrices, mcpRecordUsage, parseUsage, usageStats } from "./generation-cost";
import { adminOverview, discountGeneration, reserveGeneration, saveBilling } from "./generation-quota";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  const user = { id: "u", name: "Responsável", role: "admin", permissions: {} } as unknown as SessionUser;
  return { sqlite, env, user };
}

describe("custo real da geração", () => {
  it("cobra pelos quatro baldes e não cobra o raciocínio duas vezes", () => {
    // 1 milhão de tokens em cada balde, aos preços oficiais do Opus 5.5: 4 + 5 + 0,20 + 20 = US$ 29,20.
    const micros = costMicros({ model: null, inputTokens: 1_000_000, cacheWriteTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000, thinkingTokens: 400_000, partial: true }, DEFAULT_PRICES);
    expect(micros).toBe(29_200_000);
  });

  it("recusa número inventado e trata o raciocínio como parte da saída", () => {
    expect(() => parseUsage({ caso_id: "c1" })).toThrow(/Nenhum token informado/);
    expect(() => parseUsage({ entrada: -5 })).toThrow(/entrada/);
    expect(() => parseUsage({ entrada: "muitos" })).toThrow(/entrada/);
    expect(parseUsage({ saida: 100, raciocinio: 900 }).thinkingTokens).toBe(100);
    expect(parseUsage({ saida: 100, parcial: false }).partial).toBe(false);
    expect(parseUsage({ saida: 100 }).partial).toBe(true);
  });

  it("grava a medição na geração do caso e devolve o custo nas duas moedas", async () => {
    const { sqlite, env, user } = setup();
    sqlite.prepare("INSERT INTO generation_usage (id, agent, case_id, user_id, source, period) VALUES ('g1', 'contestacao', 'c1', 'u', 'monthly', '2026-12')").run();
    const answer = await mcpRecordUsage(env, user, { caso_id: "c1", modelo: "claude-opus-5-5", entrada: 2_000, cache_gravado: 119_000, cache_lido: 1_360_000, saida: 33_000, raciocinio: 20_000 }) as Record<string, unknown>;
    // 2.000×4 + 119.000×5 + 1.360.000×0,20 + 33.000×20 por milhão = US$ 1,535
    expect(answer.custo_usd).toBeCloseTo(1.535, 3);
    expect(answer.custo_brl).toBeCloseTo(8.289, 2);
    const row = sqlite.prepare("SELECT model, cache_read_tokens AS r, cost_usd_micros AS micros, partial FROM generation_usage WHERE id = 'g1'").get() as Record<string, number | string>;
    expect(row).toMatchObject({ model: "claude-opus-5-5", r: 1_360_000, micros: 1_535_000, partial: 1 });
    const cost = await caseCost(env, "c1");
    expect(cost).toMatchObject({ costUsd: 1.535, partial: true, tokens: 1_514_000 });
  });

  it("não deixa o agente medir uma geração que não existe", async () => {
    const { env, user } = setup();
    await expect(mcpRecordUsage(env, user, { caso_id: "nao-existe", saida: 10 })).rejects.toThrow(/Não encontrei a geração/);
  });

  it("resume o período separando medidas de não medidas", async () => {
    const { sqlite, env, user } = setup();
    sqlite.prepare("INSERT INTO generation_usage (id, agent, case_id, user_id, source, period) VALUES ('g1', 'contestacao', 'c1', 'u', 'monthly', '2026-12')").run();
    sqlite.prepare("INSERT INTO generation_usage (id, agent, case_id, user_id, source, period) VALUES ('g2', 'inicial', 'c2', 'u', 'monthly', '2026-12')").run();
    await mcpRecordUsage(env, user, { caso_id: "c1", saida: 10_000 });
    const stats = await usageStats(env, "2026-12", await loadPrices(env));
    expect(stats.measured).toBe(1);
    expect(stats.unmeasured).toBe(1);
    expect(stats.costUsd).toBeCloseTo(0.2, 4);
    expect(stats.perPieceBrl?.average).toBeCloseTo(1.08, 2);
  });
});

describe("limite mensal por agente", () => {
  async function billing(env: AppEnv, user: SessionUser, body: Record<string, unknown>) {
    await saveBilling(new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ monthlyLimit: 150, defaultUnits: 30, ...body }) }), env, user);
  }

  it("segura o agente caro sem travar o outro", async () => {
    const { sqlite, env, user } = setup();
    await billing(env, user, { limitContestacao: 2, limitInicial: 50 });
    for (const id of ["g1", "g2"]) sqlite.prepare(`INSERT INTO generation_usage (id, agent, case_id, user_id, source, period) VALUES ('${id}', 'contestacao', 'c', 'u', 'monthly', strftime('%Y-%m', 'now', '-4 hours'))`).run();
    await expect(reserveGeneration(env, user, "contestacao", "c3")).rejects.toThrow(/2 gerações mensais da Contestação/);
    await expect(reserveGeneration(env, user, "inicial", "c4")).resolves.toBeTruthy();
  });

  it("em branco mantém o limite único de hoje, somando os dois agentes", async () => {
    const { sqlite, env, user } = setup();
    await billing(env, user, { monthlyLimit: 3 });
    for (const [id, agent] of [["g1", "contestacao"], ["g2", "inicial"], ["g3", "contestacao"]]) sqlite.prepare(`INSERT INTO generation_usage (id, agent, case_id, user_id, source, period) VALUES ('${id}', '${agent}', 'c', 'u', 'monthly', strftime('%Y-%m', 'now', '-4 hours'))`).run();
    await expect(reserveGeneration(env, user, "inicial", "c9")).rejects.toThrow(/limite de 3 gerações do mês/);
    const data = await (await adminOverview(env)).json() as { status: { agents: Array<{ agent: string; limit: number | null; blocked: boolean }> } };
    // usedQuota (só o que consumiu vaga da cota) existe ao lado de used (tudo que o agente gerou no mês)
    expect(data.status.agents).toEqual([{ agent: "inicial", limit: null, used: 1, usedQuota: 1, credit: 0, remaining: null, blocked: false }, { agent: "contestacao", limit: null, used: 2, usedQuota: 2, credit: 0, remaining: null, blocked: false }, { agent: "assessoria", limit: null, used: 0, usedQuota: 0, credit: 0, remaining: null, blocked: false }]);
  });
});

describe("geração que não contou", () => {
  it("sai do limite mas continua no custo, porque os tokens foram gastos", async () => {
    const { sqlite, env, user } = setup();
    const mes = String((sqlite.prepare("SELECT strftime('%Y-%m', 'now', '-4 hours') AS p").get() as { p: string }).p);
    for (const id of ["g1", "g2"]) sqlite.prepare(`INSERT INTO generation_usage (id, agent, case_id, user_id, source, period) VALUES ('${id}', 'contestacao', '${id}', 'u', 'monthly', '${mes}')`).run();
    await mcpRecordUsage(env, user, { caso_id: "g1", saida: 10_000 });
    await mcpRecordUsage(env, user, { caso_id: "g2", saida: 10_000 });
    const pedido = () => new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ discount: true, reason: "Peça saiu fora do padrão" }) });
    await discountGeneration(pedido(), env, user, "g2");
    const data = await (await adminOverview(env)).json() as { status: { used: number }; usage: { measured: number; discounted: number; costUsd: number } };
    expect(data.status.used).toBe(1);               // só uma conta no limite
    expect(data.usage.discounted).toBe(1);
    expect(data.usage.costUsd).toBeCloseTo(0.4, 4); // mas o custo das duas continua à vista
  });

  it("desfazer devolve a geração para a contagem", async () => {
    const { sqlite, env, user } = setup();
    const mes = String((sqlite.prepare("SELECT strftime('%Y-%m', 'now', '-4 hours') AS p").get() as { p: string }).p);
    sqlite.prepare(`INSERT INTO generation_usage (id, agent, case_id, user_id, source, period) VALUES ('g1', 'inicial', 'c1', 'u', 'monthly', '${mes}')`).run();
    const body = (discount: boolean) => new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ discount }) });
    await discountGeneration(body(true), env, user, "g1");
    expect(((await (await adminOverview(env)).json()) as { status: { used: number } }).status.used).toBe(0);
    await discountGeneration(body(false), env, user, "g1");
    expect(((await (await adminOverview(env)).json()) as { status: { used: number } }).status.used).toBe(1);
  });
});
