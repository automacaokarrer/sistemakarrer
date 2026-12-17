import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { pullDjenHistory } from "./process-history";
import type { AppEnv } from "./types";

vi.mock("./api-hub-secrets", () => ({ getApiHubSecret: vi.fn(async () => undefined) }));
vi.mock("./socks-fetch-cf", () => ({ socksFetch: vi.fn(async () => ({ status: 200, body: JSON.stringify({ items: [] }) })) }));

const CNJ = "00001110120268040001";
const NOSSA_OAB = "6310";
const OUTRA_OAB = "18266";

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
  const addProcess = (id: string, status = "active") =>
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, normalized_cnj, cnj_number, created_at) VALUES (?, ?, 'Processo', ?, ?, ?, '2026-01-10T10:00:00Z')").run(id, `ASTR-${id}`, status, CNJ, CNJ);
  // As migrations já cadastram os advogados do escritório; garante o usado no teste sem duplicar.
  sqlite.prepare("INSERT OR IGNORE INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier, active) VALUES ('adv-teste', 'Alyssonn Antonio Karrer de Melo Monteiro', ?, 'AM', ?, 1)").run(NOSSA_OAB, `AM${NOSSA_OAB}`);
  return { sqlite, env, addProcess };
}

const dia = (atras: number) => new Date(Date.now() - atras * 86_400_000).toISOString().slice(0, 10);
const advogado = (oab: string) => ({ advogado: { nome: "Fulano", numero_oab: oab, uf_oab: "AM" } });
/** Por padrão a comunicação sai no nome de OUTRO advogado — é justamente o caso que a busca por OAB não pega. */
const comunicacao = (id: number, atras: number, texto: string, oabs: string[] = [OUTRA_OAB]) => ({
  id, dataDisponibilizacao: dia(atras), siglaTribunal: "TJAM", nomeOrgao: "Segunda Câmara Cível",
  tipoComunicacao: "Intimação", tipoDocumento: "Intimação", texto, destinatarioadvogados: oabs.map(advogado),
});
const djenCom = (items: unknown[]) => (async () => items) as never;
const semEventoDjen = "SELECT COUNT(*) AS n FROM process_timeline WHERE event_type = 'djen'";

describe("varredura por processo: comunicação recente vira intimação", () => {
  it("grava como intimação, marcada com a origem, e NÃO repete na linha do tempo", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1");
    // o escritório está no processo, mas ESTE ato saiu no nome de outro advogado
    const djen = djenCom([
      comunicacao(900000, 120, "Ato anterior, este sim endereçado ao escritório.", [NOSSA_OAB]),
      comunicacao(900001, 2, "Para advogados de FULANO com prazo de 15 dias úteis - Referente ao evento JUNTADA DE ACÓRDÃO (11/12/2026)."),
    ]);
    await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen);

    const intimacoes = sqlite.prepare("SELECT source, source_publication_id AS sid, found_by AS origem, cnj_number AS cnj, process_id AS processo FROM judicial_publications").all();
    expect(intimacoes).toEqual([{ source: "djen", sid: "900001", origem: "varredura", cnj: CNJ, processo: "p1" }]);
    expect(sqlite.prepare(semEventoDjen).get()).toEqual({ n: 1 }); // só o ato antigo virou linha do tempo
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM publication_lawyers").get()).toEqual({ n: 0 });
    const acao = sqlite.prepare("SELECT observation AS obs FROM publication_actions").get() as { obs: string };
    expect(acao.obs).toContain("varredura");
  });

  it("não cria intimação em processo onde o escritório NÃO aparece como advogado", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1");
    const djen = djenCom([
      comunicacao(900100, 3, "EMENTA: APELAÇÃO CÍVEL. Acórdão de processo que o escritório apenas acompanha."),
      comunicacao(900101, 40, "Decisão anterior, também de outro advogado."),
    ]);
    await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM judicial_publications").get()).toEqual({ n: 0 });
    expect(sqlite.prepare(semEventoDjen).get()).toEqual({ n: 2 });
  });

  it("junta numa só intimação as várias comunicações do MESMO ato (uma por parte)", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1");
    const evento = "Referente ao evento JUNTADA DE ACÓRDÃO (11/12/2026).";
    const djen = djenCom([
      comunicacao(900009, 90, "Ato antigo endereçado ao escritório.", [NOSSA_OAB]),
      comunicacao(900010, 1, `Para advogados/curador/defensor de PARTE A com prazo de 15 dias úteis - ${evento}`),
      comunicacao(900011, 1, `Para advogados/curador/defensor de PARTE B com prazo de 15 dias úteis - ${evento}`),
      comunicacao(900012, 1, `Para advogados/curador/defensor de PARTE C COM NOME MAIS LONGO com prazo de 15 dias úteis - ${evento}`),
    ]);
    await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen);
    expect(sqlite.prepare("SELECT source_publication_id AS sid FROM judicial_publications").all()).toEqual([{ sid: "900012" }]);
  });

  it("comunicação antiga continua só como linha do tempo, sem virar intimação", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1");
    const djen = djenCom([comunicacao(900020, 400, "DECISÃO antiga, de mais de um ano atrás.", [NOSSA_OAB])]);
    const lancamentos = await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM judicial_publications").get()).toEqual({ n: 0 });
    expect(lancamentos).toBe(1);
  });

  it("processo arquivado não gera intimação", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1", "archived");
    const djen = djenCom([comunicacao(900030, 1, "DECISÃO recente em processo arquivado.", [NOSSA_OAB])]);
    await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM judicial_publications").get()).toEqual({ n: 0 });
    expect(sqlite.prepare(semEventoDjen).get()).toEqual({ n: 1 });
  });

  it("comunicação que já é intimação capturada pela busca por OAB não vira outra", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1");
    sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, process_id, cnj_number, original_text, processing_status) VALUES ('ja', 'djen', '900040', 'hash-x', 'p1', ?, 'texto', 'needs_review')").run(CNJ);
    const djen = djenCom([comunicacao(900040, 1, "Mesma comunicação que já foi capturada.", [NOSSA_OAB])]);
    await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM judicial_publications").get()).toEqual({ n: 1 });
    expect(sqlite.prepare(semEventoDjen).get()).toEqual({ n: 0 });
  });

  it("rodar de novo não duplica a intimação nem cria lançamento", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1");
    const djen = djenCom([comunicacao(900050, 3, "DESPACHO recente com prazo de 5 dias úteis.", [NOSSA_OAB])]);
    await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen);
    await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM judicial_publications").get()).toEqual({ n: 1 });
    expect(sqlite.prepare(semEventoDjen).get()).toEqual({ n: 0 });
  });

  it("comunicação sem teor não quebra a varredura", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1");
    const djen = djenCom([comunicacao(900060, 1, "   ", [NOSSA_OAB]), comunicacao(900061, 1, "DECISÃO com teor de verdade.", [NOSSA_OAB])]);
    await expect(pullDjenHistory(env, { id: "p1", cnj: CNJ }, djen)).resolves.toBeTypeOf("number");
    expect(sqlite.prepare("SELECT source_publication_id AS sid FROM judicial_publications").all()).toEqual([{ sid: "900061" }]);
  });

  it("sem lista de advogados na comunicação, decide pelo teor (OAB citada no texto)", async () => {
    const { sqlite, env, addProcess } = setup();
    addProcess("p1");
    const semLista = { id: 900070, dataDisponibilizacao: dia(2), siglaTribunal: "TJAL", nomeOrgao: "Vara Única", tipoComunicacao: "Intimação", texto: `ADV: ALYSSONN ANTONIO KARRER DE MELO MONTEIRO (OAB ${NOSSA_OAB}/AM) - prazo de 15 dias.` };
    await pullDjenHistory(env, { id: "p1", cnj: CNJ }, djenCom([semLista]));
    expect(sqlite.prepare("SELECT source_publication_id AS sid, found_by AS origem FROM judicial_publications").all()).toEqual([{ sid: "900070", origem: "varredura" }]);
  });
});
