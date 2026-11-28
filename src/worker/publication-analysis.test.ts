import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ANALYZER_VERSION, analyzePublication, backfillPublicationAnalysis, storePublicationAnalysis } from "./publication-analysis";
import type { AppEnv } from "./types";

const STUB = "Para advogados/curador/defensor de BANCO EXEMPLO S.A. com prazo de 15 dias úteis - Referente ao evento JUNTADA DE ACÓRDÃO (23/11/2026).";
const PARTIES = JSON.stringify([{ nome: "MARIA DA SILVA", polo: "A" }, { nome: "BANCO EXEMPLO S.A.", polo: "P" }]);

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
  const add = (id: string, text: string, documentType: string | null, parties: string | null = null, status = "needs_review", published = "2026-11-24") => sqlite.prepare(
    "INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, cnj_number, tribunal, operational_status, processing_status, original_text, document_type, parties_json, published_on) VALUES (?, 'djen', ?, ?, '00012345620268040001', 'TJAM', 'new', ?, ?, ?, ?, ?)",
  ).run(id, id, id, status, text, documentType, parties, published);
  return { sqlite, env, add };
}

describe("análise estruturada da intimação", () => {
  it("junta o que vem do DJEN (partes, tipo) com o que sai do texto", () => {
    expect(analyzePublication({ text: STUB, documentType: "Intimação", partiesJson: PARTIES })).toMatchObject({
      docKind: "intimacao", category: "recurso", eventName: "JUNTADA DE ACÓRDÃO", eventOn: "2026-11-23", clientName: "BANCO EXEMPLO S.A.", counterpartyName: "MARIA DA SILVA",
      deadlineDays: 15, deadlineMethod: "business", deadlineMethodExplicit: 1, deadlineOrigin: "stub", outcome: null,
    });
    const sentence = analyzePublication({ text: "SENTENÇA ... JULGO PARCIALMENTE PROCEDENTES os pedidos. Condeno ao pagamento de R$ 1.500,00 (mov. 9).", documentType: "Sentença", partiesJson: null });
    expect(sentence).toMatchObject({ docKind: "sentenca", category: "recurso", outcome: "parcialmente_procedente", movement: "9", clientName: null, counterpartyName: null });
    expect(JSON.parse(sentence.amountsJson as string)).toEqual([1500]);
  });

  it("entidades HTML são decodificadas antes de ler", () => {
    expect(analyzePublication({ text: "Para advogados de A com prazo de 5 dias &uacute;teis - Referente ao evento JUNTADA DE ATO ORDINAT&Oacute;RIO (18/11/2026).", documentType: "Intimação", partiesJson: null }).deadlineDays).toBe(5);
  });
});

describe("gravação e reprocessamento", () => {
  it("grava, atualiza no mesmo lugar e lê as partes gravadas", async () => {
    const { sqlite, env, add } = setup();
    add("a", STUB, "Intimação");
    expect(await storePublicationAnalysis(env, "a")).toBe(true);
    expect(sqlite.prepare("SELECT client_name AS c, counterparty_name AS o, deadline_days AS d, analyzer_version AS v FROM publication_analysis").all()).toEqual([{ c: "BANCO EXEMPLO S.A.", o: null, d: 15, v: ANALYZER_VERSION }]);
    sqlite.prepare("UPDATE judicial_publications SET parties_json = ? WHERE id = 'a'").run(PARTIES);
    await storePublicationAnalysis(env, "a");
    expect(sqlite.prepare("SELECT COUNT(*) AS n, MAX(counterparty_name) AS o FROM publication_analysis").get()).toEqual({ n: 1, o: "MARIA DA SILVA" });
    expect(await storePublicationAnalysis(env, "nao-existe")).toBe(false);
  });

  it("o backfill pega só o que falta ou está em versão antiga, ignora canceladas e informa o que sobra", async () => {
    const { sqlite, env, add } = setup();
    add("a", STUB, "Intimação");
    add("b", "SENTENÇA Julgo improcedentes os pedidos.", "Sentença");
    add("c", "Texto cancelado", "Intimação", null, "cancelled");
    add("d", "Despacho. Intime-se no prazo de 10 dias úteis.", "Despacho");
    const first = await backfillPublicationAnalysis(env, 2);
    expect(first).toEqual({ analyzed: 2, failed: 0, remaining: 1 });
    expect(await backfillPublicationAnalysis(env, 10)).toEqual({ analyzed: 1, failed: 0, remaining: 0 });
    expect(await backfillPublicationAnalysis(env, 10)).toEqual({ analyzed: 0, failed: 0, remaining: 0 });
    expect(sqlite.prepare("SELECT publication_id AS id FROM publication_analysis ORDER BY publication_id").all()).toEqual([{ id: "a" }, { id: "b" }, { id: "d" }]);
    // Regras novas (versão maior): tudo volta para a fila e é recalculado sem duplicar.
    sqlite.prepare("UPDATE publication_analysis SET analyzer_version = 0").run();
    expect(await backfillPublicationAnalysis(env, 10)).toEqual({ analyzed: 3, failed: 0, remaining: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM publication_analysis").get()).toEqual({ n: 3 });
  });

  it("falha de gravação não derruba a captura (tabela ausente)", async () => {
    const { sqlite, env, add } = setup();
    add("a", STUB, "Intimação");
    sqlite.exec("DROP TABLE publication_analysis");
    expect(await storePublicationAnalysis(env, "a")).toBe(false);
    expect(await backfillPublicationAnalysis(env, 10)).toMatchObject({ analyzed: 0 });
  });
});
