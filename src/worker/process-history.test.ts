import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { controladoriaProcessMovements, controladoriaStalled, refreshProcessMovements } from "./controladoria-stalled";
import { backfillProcessHistory, loadHistoryProgress } from "./process-history";
import type { AppEnv, SessionUser } from "./types";

vi.mock("./api-hub-secrets", () => ({ getApiHubSecret: vi.fn(async () => undefined) }));
const djenMock = vi.hoisted(() => ({ items: [] as Array<Record<string, unknown>> }));
vi.mock("./socks-fetch-cf", () => ({ socksFetch: vi.fn(async () => ({ status: 200, body: JSON.stringify({ items: djenMock.items }) })) }));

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
  const addProcess = (id: string, cnj: string | null, status = "active") =>
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, normalized_cnj, cnj_number, created_at) VALUES (?, ?, ?, ?, ?, ?, '2026-01-10T10:00:00Z')").run(id, `KRR-${id}`, `Processo ${id}`, status, cnj, cnj);
  return { sqlite, env, addProcess };
}

const CNJ_A = "00001110120268040001";
const CNJ_B = "00002220120268040001";
const CNJ_C = "00003330120268040001";
const hit = (cnj: string, movimentos: Array<{ codigo: number; nome: string; dataHora: string; complementosTabelados?: Array<{ nome: string }> }>) => ({ _source: { numeroProcesso: cnj, grau: "G1", classe: { nome: "Procedimento Comum" }, movimentos } });
const datajud = (hits: unknown[]) => (async () => new Response(JSON.stringify({ hits: { hits } }), { status: 200 })) as unknown as typeof fetch;

describe("histórico dos processos (DataJud + DJEN)", () => {
  it("preenche a linha do tempo com os movimentos do CNJ, completa com o DJEN quem o CNJ não achou e nunca duplica", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("a", CNJ_A); addProcess("b", CNJ_B); addProcess("c", CNJ_C); addProcess("sem", null); addProcess("arq", "00004440120268040001", "archived");
    const fetcher = datajud([
      hit(CNJ_A, [{ codigo: 26, nome: "Distribuição", dataHora: "2026-02-01T12:00:00.000Z" }, { codigo: 193, nome: "Decisão", dataHora: "2026-03-15T14:00:00.000Z", complementosTabelados: [{ nome: "Concedida a liminar" }] }]),
      hit(CNJ_B, [{ codigo: 85, nome: "Petição", dataHora: "2026-04-20T10:00:00.000Z" }]),
    ]); // C não vem: sigilo / não enviado
    const djen = vi.fn(async () => [{ id: 998877, dataDisponibilizacao: "2026-05-02", tipoDocumento: "Despacho", nomeOrgao: "1ª Vara", texto: "<p>Despacho   ordinatório</p>" }]) as never;
    const result = await backfillProcessHistory(env, { fetcher, djen });
    expect(result).toMatchObject({ alias: "api_publica_tjam", candidates: 3, datajudRequested: 3, processesFilled: 2, eventsInserted: 3, notFound: 1, djenProcesses: 1, djenEvents: 1, error: null });
    const timeline = sqlite.prepare("SELECT process_id AS p, event_type AS t, title, description, source, happened_at AS at FROM process_timeline ORDER BY process_id, happened_at").all() as Array<Record<string, string>>;
    expect(timeline).toEqual([
      { p: "a", t: "datajud", title: "Distribuição", description: null, source: "judicial", at: "2026-02-01T12:00:00.000Z" },
      { p: "a", t: "datajud", title: "Decisão", description: "Concedida a liminar", source: "judicial", at: "2026-03-15T14:00:00.000Z" },
      { p: "b", t: "datajud", title: "Petição", description: null, source: "judicial", at: "2026-04-20T10:00:00.000Z" },
      { p: "c", t: "djen", title: "Despacho publicada no DJEN", description: "1ª Vara — Despacho ordinatório", source: "judicial", at: "2026-05-02T12:00:00.000Z" },
    ]);
    expect(sqlite.prepare("SELECT process_id AS p, status, datajud_events AS d, djen_events AS j FROM process_history_sync ORDER BY process_id").all()).toEqual([
      { p: "a", status: "ok", d: 2, j: 0 }, { p: "b", status: "ok", d: 1, j: 0 }, { p: "c", status: "not_found", d: 0, j: 1 },
    ]);
    // Nada na fila agora (ok volta só em 7 dias; não encontrado em 3): a rodada seguinte não repete nem duplica.
    expect(await backfillProcessHistory(env, { fetcher, djen })).toMatchObject({ candidates: 0, eventsInserted: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM process_timeline").get()).toEqual({ n: 4 });
    // Reexecutar o mesmo lançamento (por exemplo, após a atualização semanal) não duplica movimentos.
    sqlite.prepare("UPDATE process_history_sync SET next_try_at = '2000-01-01T00:00:00Z'").run();
    await backfillProcessHistory(env, { fetcher, djen });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM process_timeline").get()).toEqual({ n: 4 });
  });

  it("429 do CNJ não perde nada: o processo volta para a fila com espera crescente e o resto segue", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("a", CNJ_A);
    const busy = (async () => new Response("{}", { status: 429 })) as unknown as typeof fetch;
    const djen = vi.fn(async () => { throw new Error("DJEN fora"); }) as never;
    const result = await backfillProcessHistory(env, { fetcher: busy, djen });
    expect(result.error).toContain("429");
    expect(sqlite.prepare("SELECT status, attempts FROM process_history_sync").get()).toEqual({ status: "error", attempts: 1 });
    const next = (sqlite.prepare("SELECT next_try_at AS n FROM process_history_sync").get() as { n: string }).n;
    expect(Date.parse(next) - Date.now()).toBeGreaterThan(25 * 60_000);
  });

  it("o andamento mostra quantos foram preenchidos, e o processo preenchido deixa de ser 'sem nenhum registro' em Processos parados", async () => {
    const { env, addProcess } = setup();
    addProcess("a", CNJ_A); addProcess("b", CNJ_B);
    const user = { id: "u", role: "admin", permissions: {} } as unknown as SessionUser;
    const stalled = async (query: string) => (await controladoriaStalled(env, user, new URL(`https://crm.test/api/controladoria/stalled${query}`))).json() as Promise<Record<string, any>>;
    expect((await stalled("?scope=todos")).kpis).toMatchObject({ parados: 0, nuncaMovimentados: 2 });
    await backfillProcessHistory(env, { fetcher: datajud([hit(CNJ_A, [{ codigo: 1, nome: "Juntada", dataHora: "2026-02-10T12:00:00.000Z" }])]), djen: (async () => []) as never });
    const after = await stalled("");
    expect(after.kpis).toMatchObject({ parados: 1, nuncaMovimentados: 1 });
    expect(after.items[0]).toMatchObject({ id: "a", lastActivityKind: "linha do tempo", lastActivityOn: "2026-02-10" });
    expect(await loadHistoryProgress(env)).toMatchObject({ totalWithCnj: 2, synced: 1, notFound: 1, pending: 0, events: 1 });
  });

  it("últimas movimentações do cartão: junta DJEN, DataJud, equipe e intimações, da mais nova para a mais antiga, com o resumo do CNJ", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("a", CNJ_A);
    const timeline = (id: string, type: string, source: string, title: string, at: string) => sqlite.prepare("INSERT INTO process_timeline (id, process_id, event_type, title, source, happened_at) VALUES (?, 'a', ?, ?, ?, ?)").run(id, type, title, source, at);
    timeline("t1", "datajud", "judicial", "Conclusão", "2026-10-01T12:00:00.000Z");
    timeline("t2", "djen", "judicial", "Despacho publicada no DJEN", "2026-10-13T12:00:00.000Z");
    timeline("t3", "note", "internal", "Cliente contatado", "2026-09-20T12:00:00.000Z");
    sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, process_id, cnj_number, operational_status, published_on, classification, original_text) VALUES ('pub1', 'djen', 'x', 'h', 'a', ?, 'new', '2026-10-05', 'Sentença', 'texto')").run(CNJ_A);
    sqlite.prepare("INSERT INTO process_datajud (cnj, grau, status, classe, assuntos_json, orgao_julgador, fetched_at) VALUES (?, 'G1', 'ok', 'Procedimento Comum', '[\"Indenização\"]', '1ª Vara de Anamã', '2026-11-29T10:00:00Z')").run(CNJ_A);
    const data = await (await controladoriaProcessMovements(env, new URL("https://crm.test/api/controladoria/process-movements?processId=a"))).json() as Record<string, any>;
    expect(data.movements.map((item: { kind: string; title: string }) => [item.kind, item.title])).toEqual([["djen", "Despacho publicada no DJEN"], ["intimacao", "Intimação recebida · Sentença"], ["datajud", "Conclusão"], ["equipe", "Cliente contatado"]]);
    expect(data.totals).toEqual({ timeline: 3, publications: 1 });
    expect(data.datajud).toMatchObject({ classe: "Procedimento Comum", assuntos: ["Indenização"], orgao: "1ª Vara de Anamã" });
    await expect(controladoriaProcessMovements(env, new URL("https://crm.test/x?processId=nao-existe"))).rejects.toMatchObject({ status: 404 });
  });

  it("Atualizar agora: traz o que o DJEN tem na hora, completa com o DataJud em segundo plano e não repete em menos de 3 minutos", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("a", CNJ_A); addProcess("sem", null);
    djenMock.items = [{ id: 55, dataDisponibilizacao: "2026-10-13", tipoDocumento: "Despacho", nomeOrgao: "1ª Vara", texto: "Despacho de mero expediente" }];
    const user = { id: "u", name: "Ana", role: "admin", permissions: {} } as unknown as SessionUser;
    const call = (processId: string) => refreshProcessMovements(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ processId }) }), env, user, { waitUntil: (work: Promise<unknown>) => { void work; } } as unknown as ExecutionContext);
    const first = await call("a");
    expect(first.status).toBe(202);
    expect(await first.json()).toMatchObject({ queued: true, djenInserted: 1, datajudQueued: true });
    expect(sqlite.prepare("SELECT event_type AS t, title FROM process_timeline WHERE process_id = 'a'").all()).toEqual([{ t: "djen", title: "Despacho publicada no DJEN" }]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    sqlite.prepare("INSERT OR REPLACE INTO process_history_sync (process_id, cnj, status, last_try_at, next_try_at) VALUES ('a', ?, 'ok', ?, NULL)").run(CNJ_A, new Date().toISOString());
    expect(await (await call("a")).json()).toMatchObject({ queued: false, reason: "recent" });
    await expect(call("sem")).rejects.toMatchObject({ status: 422 });
    djenMock.items = [];
  });
});

describe("varredura do DJEN", () => {
  it("registra quando cada processo foi conferido e para depois de 3 falhas seguidas", async () => {
    const { sweepDjen } = await import("./process-history");
    const { DatabaseSync } = await import("node:sqlite");
    const { readFileSync, readdirSync } = await import("node:fs");
    const sqlite = new DatabaseSync(":memory:");
    for (const file of readdirSync("migrations").filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync("migrations/" + file, "utf8"));
    sqlite.exec("PRAGMA foreign_keys = OFF");
    const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
    const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as never;
    for (let n = 1; n <= 5; n += 1) sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, normalized_cnj, status) VALUES (?, ?, 'P', ?, 'active')").run("p" + n, "K" + n, String(n).padStart(20, "0"));
    const ok = await sweepDjen(env, { limit: 2, djen: (async () => [{ id: "c1", dataDisponibilizacao: "2026-11-20", tipoDocumento: "Despacho", texto: "x" }]) as never });
    expect(ok).toMatchObject({ checked: 2, failed: 0, remaining: 3 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM process_djen_check WHERE checked_at IS NOT NULL").get()).toEqual({ n: 2 });
    const down = await sweepDjen(env, { limit: 5, djen: (async () => { throw new Error("DJEN fora"); }) as never });
    expect(down).toMatchObject({ checked: 0, failed: 3, stopped: "DJEN fora" });
  });
});
