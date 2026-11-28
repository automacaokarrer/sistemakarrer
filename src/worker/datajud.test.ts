import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { datajudAlias, deriveDatajudFacts, loadDatajudView, parseDatajudHit, refreshDatajudBatch } from "./datajud";
import type { AppEnv } from "./types";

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
  const addPublication = (id: string, cnj: string) => sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, cnj_number, tribunal, operational_status, published_on, original_text) VALUES (?, 'djen', ?, ?, ?, 'TJAM', 'new', '2026-11-20', 'texto')").run(id, id, id, cnj);
  return { sqlite, env, addPublication };
}

const CNJ_AM = "00001110120268040001";
const hit = (cnj: string, movimentos: Array<{ codigo: number; nome: string; dataHora: string }>) => ({ _source: { numeroProcesso: cnj, grau: "G1", classe: { nome: "Procedimento Comum Cível" }, assuntos: [{ nome: "Seguro" }], orgaoJulgador: { nome: "1ª Vara" }, sistema: { nome: "PJe" }, dataAjuizamento: "20250310120000", movimentos } });
const responder = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("alias do índice do DataJud", () => {
  it("deriva o tribunal dos dígitos J.TR do número CNJ", () => {
    expect(datajudAlias("0000111-01.2026.8.04.0001")).toBe("api_publica_tjam");
    expect(datajudAlias("00001110120268260100")).toBe("api_publica_tjsp");
    expect(datajudAlias("00001110120265110001")).toBe("api_publica_trt11");
    expect(datajudAlias("00001110120264010001")).toBe("api_publica_trf1");
    expect(datajudAlias("00001110120263000001")).toBe("api_publica_stj");
    expect(datajudAlias("00001110120268990001")).toBeNull();
    expect(datajudAlias("123")).toBeNull();
  });
});

describe("fatos derivados das movimentações", () => {
  const move = (nome: string, dataHora: string, complementos: string[] = []) => ({ codigo: 1, nome, dataHora, complementos });
  it("acha a última movimentação relevante, a sentença e o aguardando conclusão", () => {
    const facts = deriveDatajudFacts([move("Distribuição", "2025-03-10T12:00:00.000Z"), move("Julgamento", "2026-05-02T12:00:00.000Z", ["Procedência em parte"]), move("Documento", "2026-05-03T12:00:00.000Z"), move("Conclusão", "2026-06-01T12:00:00.000Z")]);
    expect(facts.sentenca).toEqual({ tipo: "procedente em parte", data: "2026-05-02" });
    expect(facts.ultimaMovimentacao).toEqual({ nome: "Conclusão", data: "2026-06-01" });
    expect(facts.aguardandoConclusao).toEqual({ desde: "2026-06-01" });
  });
  it("conclusão já seguida de decisão não fica 'aguardando', e arquivamento é registrado", () => {
    const facts = deriveDatajudFacts([move("Conclusão", "2026-06-01T12:00:00.000Z"), move("Decisão", "2026-06-05T12:00:00.000Z"), move("Arquivamento", "2026-07-01T12:00:00.000Z")]);
    expect(facts.aguardandoConclusao).toBeNull();
    expect(facts.arquivadoEm).toBe("2026-07-01");
  });
  it("ignora hits sem número CNJ válido", () => {
    expect(parseDatajudHit({ numeroProcesso: "123" })).toBeNull();
    expect(parseDatajudHit(hit(CNJ_AM, [])._source)).toMatchObject({ cnj: CNJ_AM, classe: "Procedimento Comum Cível", dataAjuizamento: "2025-03-10" });
  });
});

describe("atualização em segundo plano do cache do DataJud", () => {
  it("grava o que o CNJ devolveu e marca como não localizado o que ele não devolveu", async () => {
    const { sqlite, env, addPublication } = setup();
    addPublication("p1", CNJ_AM);
    addPublication("p2", "00002220120268040001");
    const fetcher = responder(200, { hits: { hits: [hit(CNJ_AM, [{ codigo: 26, nome: "Distribuição", dataHora: "2025-03-10T12:00:00.000Z" }])] } });
    const result = await refreshDatajudBatch(env, { fetcher });
    expect(result).toMatchObject({ alias: "api_publica_tjam", requested: 2, saved: 1, notFound: 1, error: null });
    expect(sqlite.prepare("SELECT cnj, status FROM process_datajud ORDER BY cnj").all()).toEqual([{ cnj: CNJ_AM, status: "ok" }, { cnj: "00002220120268040001", status: "not_found" }]);
    const view = await loadDatajudView(env, CNJ_AM);
    expect(view).toMatchObject({ status: "ok", classe: "Procedimento Comum Cível", assuntos: ["Seguro"], totalMovimentos: 1 });
    // o que acabou de ser consultado não volta para a fila
    expect((await refreshDatajudBatch(env, { fetcher })).requested).toBe(0);
  });

  it("429 do CNJ vira falha com espera crescente, sem apagar o que já estava em cache", async () => {
    const { sqlite, env, addPublication } = setup();
    addPublication("p1", CNJ_AM);
    await refreshDatajudBatch(env, { fetcher: responder(200, { hits: { hits: [hit(CNJ_AM, [])] } }) });
    const before = sqlite.prepare("SELECT classe FROM process_datajud").get();
    const result = await refreshDatajudBatch(env, { only: [CNJ_AM], fetcher: responder(429) });
    expect(result.error).toContain("429");
    expect(sqlite.prepare("SELECT status, attempts, classe FROM process_datajud").get()).toMatchObject({ status: "ok", attempts: 1, classe: (before as { classe: string }).classe });
  });

  it("tribunal sem índice (404) e número fora do mapa viram 'unsupported' sem derrubar nada", async () => {
    const { sqlite, env, addPublication } = setup();
    addPublication("p1", CNJ_AM);
    addPublication("p2", "00003330120268990001");
    const result = await refreshDatajudBatch(env, { fetcher: responder(404) });
    expect(result.error).toBeTruthy();
    expect(sqlite.prepare("SELECT cnj, status FROM process_datajud ORDER BY cnj").all()).toEqual([{ cnj: CNJ_AM, status: "unsupported" }, { cnj: "00003330120268990001", status: "unsupported" }]);
  });

  it("falha de rede nunca lança", async () => {
    const { env, addPublication } = setup();
    addPublication("p1", CNJ_AM);
    const broken = (async () => { throw new Error("rede caiu"); }) as unknown as typeof fetch;
    await expect(refreshDatajudBatch(env, { fetcher: broken })).resolves.toMatchObject({ error: "rede caiu" });
  });
});
