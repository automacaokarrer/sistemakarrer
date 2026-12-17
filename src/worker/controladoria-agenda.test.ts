import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { loadCourtAgenda } from "./controladoria";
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
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  return { sqlite, env };
}

const dono = { id: "u1", name: "Responsável", role: "admin", isOwner: true } as unknown as SessionUser;
const HOJE = "2026-12-17";

function intimacao(sqlite: DatabaseSync, id: string, cnj: string, avisadoEm: string, analise: Record<string, string | null>, tribunal = "TJAM", orgao: string | null = null) {
  sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, cnj_number, available_on, original_text, processing_status, tribunal, court_body) VALUES (?, 'djen', ?, ?, ?, ?, 'texto', 'needs_review', ?, ?)")
    .run(id, id, `hash-${id}`, cnj, avisadoEm, tribunal, orgao);
  sqlite.prepare("INSERT INTO publication_analysis (publication_id, doc_kind, session_from, session_to, hearing_on, hearing_time, hearing_kind, client_name, analyzer_version) VALUES (?, 'intimacao', ?, ?, ?, ?, ?, ?, 2)")
    .run(id, analise.sessionFrom ?? null, analise.sessionTo ?? null, analise.hearingOn ?? null, analise.hearingTime ?? null, analise.hearingKind ?? null, analise.cliente ?? null);
}

describe("agenda do tribunal na Controladoria", () => {
  it("lista julgamento e audiência futuros, em ordem, com a antecedência do aviso", async () => {
    const { sqlite, env } = setup();
    intimacao(sqlite, "p-sessao", "00011110120268040001", "2026-11-30", { sessionFrom: "2027-05-31", sessionTo: "2027-05-31", cliente: "DNA" });
    intimacao(sqlite, "p-audiencia", "00022220120268040001", "2026-12-07", { hearingOn: "2027-02-19", hearingTime: "09:00", hearingKind: "conciliação", cliente: "FULANO" });

    const agenda = await loadCourtAgenda(env, dono, HOJE);
    expect(agenda.total).toBe(2);
    expect(agenda.itens.map((item) => [item.tipo, item.data, item.diasAteOAto, item.diasDeAviso])).toEqual([
      ["audiência", "2027-02-19", 64, 74],
      ["julgamento", "2027-05-31", 165, 182],
    ]);
    expect(agenda.itens[1]).toMatchObject({ cliente: "DNA", dataFim: null });
    expect(agenda.itens[0]).toMatchObject({ hora: "09:00", especie: "conciliação" });
  });

  it("mantém o intervalo da sessão virtual e ignora ato que já passou", async () => {
    const { sqlite, env } = setup();
    intimacao(sqlite, "p-virtual", "00033330120268040001", "2026-12-01", { sessionFrom: "2027-01-25", sessionTo: "2027-01-31" });
    intimacao(sqlite, "p-passado", "00044440120268040001", "2026-10-01", { sessionFrom: "2026-11-10", sessionTo: "2026-11-10" });
    intimacao(sqlite, "p-audiencia-velha", "00055550120268040001", "2026-09-01", { hearingOn: "2026-09-20" });

    const agenda = await loadCourtAgenda(env, dono, HOJE);
    expect(agenda.itens).toHaveLength(1);
    expect(agenda.itens[0]).toMatchObject({ tipo: "julgamento", data: "2027-01-25", dataFim: "2027-01-31" });
  });

  it("junta o mesmo ato avisado em várias intimações (uma por parte) e fica com o aviso mais antigo", async () => {
    const { sqlite, env } = setup();
    const cnj = "00066660120268040001";
    intimacao(sqlite, "parte-a", cnj, "2026-12-11", { sessionFrom: "2027-03-08", sessionTo: "2027-03-08" });
    intimacao(sqlite, "parte-b", cnj, "2026-11-19", { sessionFrom: "2027-03-08", sessionTo: "2027-03-08" });
    intimacao(sqlite, "parte-c", cnj, "2026-12-14", { sessionFrom: "2027-03-08", sessionTo: "2027-03-08" });

    const agenda = await loadCourtAgenda(env, dono, HOJE);
    expect(agenda.total).toBe(1);
    expect(agenda.itens[0]).toMatchObject({ avisadoEm: "2026-11-19", diasDeAviso: 109 });
  });

  it("não mostra ato de intimação cancelada", async () => {
    const { sqlite, env } = setup();
    intimacao(sqlite, "p-cancelada", "00077770120268040001", "2026-12-01", { sessionFrom: "2027-02-01", sessionTo: "2027-02-01" });
    sqlite.prepare("UPDATE judicial_publications SET cancelled_at = '2026-12-05'").run();
    expect((await loadCourtAgenda(env, dono, HOJE)).total).toBe(0);
  });

  it("audiência fora do estado mostra a hora de lá e a hora de Manaus", async () => {
    const { sqlite, env } = setup();
    intimacao(sqlite, "p-sp", "00099990120268260001", "2026-12-01", { hearingOn: "2027-02-19", hearingTime: "09:00" }, "TJSP", "2ª Vara Cível de São Paulo");
    const item = (await loadCourtAgenda(env, dono, HOJE)).itens[0];
    // São Paulo é UTC-3: uma hora à frente de Manaus
    expect(item).toMatchObject({ uf: "SP", estado: "São Paulo", mesmoFusoDeManaus: false, hora: "09:00", horaManaus: "08:00", mudouDeDia: false });
  });

  it("outro estado no mesmo fuso de Manaus não ganha conversão, mas fica identificado", async () => {
    const { sqlite, env } = setup();
    intimacao(sqlite, "p-ro", "00099990120268220001", "2026-12-01", { hearingOn: "2027-02-20", hearingTime: "09:00" }, "TJRO", "1ª Vara Cível de Porto Velho");
    const item = (await loadCourtAgenda(env, dono, HOJE)).itens[0];
    expect(item).toMatchObject({ uf: "RO", mesmoFusoDeManaus: true, hora: "09:00", horaManaus: null });
  });

  it("ato em Manaus não mostra conversão nenhuma", async () => {
    const { sqlite, env } = setup();
    intimacao(sqlite, "p-am", "00099990120268040001", "2026-12-01", { hearingOn: "2027-02-21", hearingTime: "09:00" }, "TJAM", "1ª Vara Cível da Comarca de Manaus");
    const item = (await loadCourtAgenda(env, dono, HOJE)).itens[0];
    expect(item).toMatchObject({ uf: "AM", mesmoFusoDeManaus: true, horaManaus: null });
  });

  it("tribunal de fuso incerto fica marcado para conferência, sem inventar hora", async () => {
    const { sqlite, env } = setup();
    // TRT14 cobre Rondônia (UTC-4) e Acre (UTC-5): não dá para afirmar o fuso
    intimacao(sqlite, "p-trt14", "00099990120265140001", "2026-12-01", { hearingOn: "2027-02-22", hearingTime: "09:00" }, "TRT14", "Vara do Trabalho");
    const item = (await loadCourtAgenda(env, dono, HOJE)).itens[0];
    expect(item).toMatchObject({ uf: null, estado: null, mesmoFusoDeManaus: null, horaManaus: null });
  });

  it("traz o código do processo quando a intimação está vinculada", async () => {
    const { sqlite, env } = setup();
    const cnj = "00088880120268040001";
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, normalized_cnj, cnj_number) VALUES ('proc-1', 'ASTR-00919', 'Caso', 'active', ?, ?)").run(cnj, cnj);
    intimacao(sqlite, "p-vinculada", cnj, "2026-12-01", { sessionFrom: "2027-04-10", sessionTo: "2027-04-10" });
    sqlite.prepare("UPDATE judicial_publications SET process_id = 'proc-1' WHERE id = 'p-vinculada'").run();
    const agenda = await loadCourtAgenda(env, dono, HOJE);
    expect(agenda.itens[0]).toMatchObject({ codigo: "ASTR-00919", processId: "proc-1" });
  });
});
