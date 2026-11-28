import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { businessDaysBetween, controladoriaOverview, requestRedistribution } from "./controladoria";
import { manausDate } from "./publications";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => Promise.all(list.map((item) => item.run())) }, CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) } } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES ('l1', 'Alysson Exemplo', '1', 'AM', 'am1')").run();
  const admin = { id: "adm", name: "Admin", role: "admin", permissions: { publications: true } } as unknown as SessionUser;
  let seq = 0;
  const add = (options: { days?: number; due?: string | null; status?: string; kind?: string; category?: string | null; outcome?: string | null; tribunal?: string; published?: string; cnj?: string; classe?: string; client?: string; counter?: string; origin?: string | null; created?: string }) => {
    seq += 1;
    const id = `p${seq}`;
    const cnj = options.cnj ?? `000000${seq}0120268040001`.slice(0, 20);
    sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, cnj_number, tribunal, court_body, procedural_class, operational_status, original_text, published_on, available_on, created_at) VALUES (?, 'djen', ?, ?, ?, ?, 'Vara', ?, ?, 'x', ?, ?, ?)")
      .run(id, id, id, cnj, options.tribunal ?? "TJAM", options.classe ?? "PROCEDIMENTO COMUM CíVEL", options.status ?? "new", options.published ?? "2026-11-20", options.published ?? "2026-11-19", options.created ?? "2026-11-20T12:00:00Z");
    sqlite.prepare("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?, 'l1', 'recipient')").run(id);
    if (options.due !== null && options.due !== undefined) sqlite.prepare("INSERT INTO publication_deadlines (id, publication_id, kind, due_on, days_count, counting_method, status) VALUES (?, ?, 'legal', ?, ?, 'business', 'suggested')").run(`d${seq}`, id, options.due, options.days ?? 15);
    sqlite.prepare("INSERT INTO publication_analysis (publication_id, doc_kind, category, event_name, client_name, counterparty_name, outcome, deadline_origin, analyzer_version) VALUES (?, ?, ?, 'JUNTADA DE ACÓRDÃO', ?, ?, ?, ?, 1)")
      .run(id, options.kind ?? "intimacao", options.category ?? "diligencia", options.client ?? "CLIENTE A", options.counter ?? "RÉU B", options.outcome ?? null, options.origin === undefined ? "stub" : options.origin);
    return id;
  };
  const call = async (query = "", user = admin) => (await controladoriaOverview(env, user, new URL(`https://crm.test/api/controladoria/overview${query}`))).json() as Promise<Record<string, any>>;
  return { sqlite, env, add, call, admin };
}

afterEach(() => vi.useRealTimers());

describe("dias úteis entre datas", () => {
  it("conta sem o dia de partida, ignora fim de semana e feriado, e vale para o passado", () => {
    const holidays = new Set(["2026-11-20"]);
    expect(businessDaysBetween("2026-11-27", "2026-11-30", holidays)).toBe(1); // sex -> seg
    expect(businessDaysBetween("2026-11-30", "2026-11-27", holidays)).toBe(-1);
    expect(businessDaysBetween("2026-11-19", "2026-11-23", holidays)).toBe(1); // 20 é feriado
    expect(businessDaysBetween("2026-11-28", "2026-11-28", holidays)).toBe(0);
  });
});

describe("visão geral da Controladoria", () => {
  it("separa abertos, perdidos e cumpridos, conta hoje/amanhã e monta o calendário do mês", async () => {
    const { add, call } = setup();
    const today = manausDate();
    const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    add({ due: today });
    add({ due: day(1) });
    add({ due: day(10) });
    add({ due: day(-3) });
    add({ due: day(-4), status: "completed" });
    add({ due: null, kind: "intimacao" });
    const result = await call();
    expect(result.kpis).toMatchObject({ abertos: 3, perdidos: 1 });
    expect(result.kpis.venceHoje).toBe(1);
    expect(result.lost.total).toBe(1);
    expect(result.lost.items[0].businessDays).toBeLessThan(0);
    const month = (result.month.days as Array<{ date: string; open: number; done: number }>);
    expect(month.reduce((sum, entry) => sum + entry.open + entry.done, 0)).toBeGreaterThanOrEqual(1);
    expect(result.selectedDay.items.length).toBeGreaterThanOrEqual(1);
  });

  it("filtra por processo, tribunal, tipo e desfecho sem mexer nos números do topo", async () => {
    const { add, call } = setup();
    const today = manausDate();
    const future = new Date(Date.parse(`${today}T00:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);
    add({ due: future, cnj: "00001234520268040001", tribunal: "TJAM", kind: "sentenca", outcome: "improcedente" });
    add({ due: future, cnj: "00009999920268050001", tribunal: "TJBA", kind: "intimacao" });
    const all = await call(`?day=${future}`);
    expect(all.selectedDay.items).toHaveLength(2);
    expect((await call(`?day=${future}&tribunal=TJBA`)).selectedDay.items).toHaveLength(1);
    expect((await call(`?day=${future}&q=0000123-45`)).selectedDay.items).toHaveLength(1);
    expect((await call(`?day=${future}&tipo=Sentença`)).selectedDay.items[0].tipo).toBe("Sentença");
    const filtered = await call(`?day=${future}&desfecho=improcedente`);
    expect(filtered.selectedDay.items).toHaveLength(1);
    expect(filtered.kpis.abertos).toBe(2);
    expect(filtered.filtros.tribunais).toEqual(["TJAM", "TJBA"]);
  });

  it("sentença recente sem prazo escrito vira prazo SUGERIDO por regra (embargos), marcado como não validado", async () => {
    const { add, call } = setup();
    const today = manausDate();
    add({ due: null, kind: "sentenca", category: "recurso", outcome: "parcialmente_procedente", published: today, origin: null });
    add({ due: null, kind: "sentenca", category: "recurso", published: "2025-01-10", origin: null }); // antiga demais
    add({ due: null, kind: "despacho", category: "diligencia", published: today, origin: null }); // sem recurso cabível
    const result = await call();
    expect(result.regras.sugeridasNaoValidadas).toBe(1);
    const all = [...result.selectedDay.items, ...result.lost.items] as Array<Record<string, any>>;
    const rule = all.find((item) => item.origem === "regra");
    expect(result.kpis.abertos + result.kpis.perdidos).toBe(1);
    if (rule) expect(rule.titulo).toContain("Embargos de declaração (sugerido)");
    expect(result.kpis.abertos).toBe(1);
  });

  it("usuário sem permissão total só vê o que é dele", async () => {
    const { sqlite, add, call } = setup();
    const today = manausDate();
    const future = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
    const mine = add({ due: future });
    add({ due: future });
    sqlite.prepare("UPDATE judicial_publications SET assigned_user_id = 'u-1' WHERE id = ?").run(mine);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('u-1', 'Colega', 'c@k.test', 'h', 's', 'attendant', 1, 1)").run();
    const restricted = { id: "u-1", name: "Colega", role: "attendant", permissions: {} } as unknown as SessionUser;
    const result = await call(`?day=${future}`, restricted);
    expect(result.selectedDay.items.map((item: { id: string }) => item.id)).toEqual([mine]);
    expect(result.kpis.abertos).toBe(1);
  });
});

describe("pedido de redistribuição", () => {
  it("avisa no chat interno como mensagem do sistema e registra a auditoria", async () => {
    const { sqlite, env, add, admin } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('k', 'Dra. Kariny', 'kariny@k.test', 'h', 's', 'admin', 1, 1)").run();
    const id = add({ due: "2026-12-10" });
    const response = await requestRedistribution(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicationId: id, reason: "Estarei em audiência" }) }), env, admin);
    expect(await response.json()).toEqual({ ok: true });
    const notice = sqlite.prepare("SELECT author_id AS a, author_name AS n, body FROM team_messages ORDER BY id DESC LIMIT 1").get() as { a: string | null; n: string; body: string };
    expect(notice.a).toBeNull();
    expect(notice.n).toBe("Sistema Karrer");
    expect(notice.body).toContain("PEDIDO DE REDISTRIBUIÇÃO");
    expect(notice.body).toContain("Estarei em audiência");
    expect(sqlite.prepare("SELECT user_id AS u FROM team_message_mentions").all()).toEqual([{ u: "k" }]);
    await expect(requestRedistribution(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicationId: "nao-existe" }) }), env, admin)).rejects.toMatchObject({ status: 404 });
  });
});
