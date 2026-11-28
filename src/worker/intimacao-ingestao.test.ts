import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { syncPublications } from "./publications";
import { ATA_DE_SESSAO, ATO_ORDINATORIO_TRF1, CNJ_ATA, SENTENCA_COM_AUDIENCIA } from "./intimacao-fixtures";
import type { AppEnv } from "./types";

const djen = vi.hoisted(() => ({ items: [] as Array<Record<string, unknown>> }));
vi.mock("./socks-fetch-cf", () => ({ socksFetch: vi.fn(async () => ({ status: 200, body: JSON.stringify({ items: djen.items }) })) }));

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.prepare("INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES ('l1', 'Advogado Exemplo', '1111', 'AM', 'am1111')").run();
  sqlite.prepare("INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES ('l2', 'Advogada Dois', '2222', 'AM', 'am2222')").run();
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = {
    DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => Promise.all(list.map((item) => item.run())) },
    CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) },
  } as unknown as AppEnv;
  return { sqlite, env };
}

const item = (id: number, cnj: string, text: string, extra: Record<string, unknown> = {}) => ({
  id, numeroProcesso: cnj.replace(/\D/g, ""), siglaTribunal: "TJAM", nomeOrgao: "Vara Única", nomeClasse: "PROCEDIMENTO COMUM", tipoComunicacao: "Intimação",
  dataDisponibilizacao: "2026-11-20", texto: text, ...extra,
});

describe("ingestão do DJEN: duplicidade, regra de prazo e partes", () => {
  it("o mesmo teor (CNJ + data + texto) com outro id não cria linha nova: soma a ocorrência", async () => {
    const { sqlite, env } = setup();
    djen.items = [
      item(1, "1000669-10.2019.4.01.3200", ATO_ORDINATORIO_TRF1),
      item(2, "1000669-10.2019.4.01.3200", ATO_ORDINATORIO_TRF1),
      item(3, "1000669-10.2019.4.01.3200", ATO_ORDINATORIO_TRF1 + " Complemento diferente."),
    ];
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    const rows = sqlite.prepare("SELECT source_publication_id AS id, occurrences FROM judicial_publications ORDER BY source_publication_id").all();
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === "1")).toMatchObject({ occurrences: expect.any(Number) });
    expect(sqlite.prepare("SELECT SUM(occurrences) AS total FROM judicial_publications").get()).toEqual({ total: 3 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM publication_audit_logs WHERE action = 'publication.duplicate_merged'").get()).toEqual({ n: 1 });
  });

  it("guarda destinatarios quando o DJEN não manda 'partes' e classifica pelo tipo do ato", async () => {
    const { sqlite, env } = setup();
    djen.items = [item(10, "0600109-36.2025.8.04.2900", SENTENCA_COM_AUDIENCIA, { destinatarios: [{ nome: "Cliente Teste da Silva", polo: "A" }] }), item(11, CNJ_ATA, ATA_DE_SESSAO)];
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    const sentence = sqlite.prepare("SELECT classification, parties_json AS parties, summary_json AS summary FROM judicial_publications WHERE source_publication_id = '10'").get() as { classification: string; parties: string; summary: string };
    expect(sentence.classification).toBe("Sentença / decisão");
    expect(JSON.parse(sentence.parties)[0].nome).toBe("Cliente Teste da Silva");
    expect(JSON.parse(sentence.summary).determination).toContain("julgo parcialmente procedentes");
    const ata = sqlite.prepare("SELECT classification, summary_json AS summary FROM judicial_publications WHERE source_publication_id = '11'").get() as { classification: string; summary: string };
    expect(ata.classification).toBe("Ata de sessão");
    expect(JSON.parse(ata.summary).whatHappened).toContain("Improcedência");
  });

  it("audiência com data no texto ganha prazo ideal, crítico e legal (margens de 5 e 2 dias úteis); sem data não inventa nada", async () => {
    const { sqlite, env } = setup();
    const future = new Date(Date.now() + 20 * 86_400_000);
    while ([0, 6].includes(future.getUTCDay())) future.setUTCDate(future.getUTCDate() + 1);
    const iso = future.toISOString().slice(0, 10);
    const br = `${iso.slice(8)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    djen.items = [
      item(40, "0600200-36.2025.8.04.2900", `DESPACHO Designo audiência de Conciliação para o dia ${br}, às 14h00. Intimem-se as partes.`, { tipoDocumento: "Despacho" }),
      item(41, "0600201-36.2025.8.04.2900", "Para advogados/curador/defensor de MUNICIPIO DE BORBA - Referente ao evento AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (16/10/2026).", { tipoDocumento: "Intimação" }),
    ];
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    const deadlines = (id: string) => sqlite.prepare("SELECT d.kind, d.due_on AS dueOn, d.rule_key AS rule, d.status FROM publication_deadlines d JOIN judicial_publications p ON p.id = d.publication_id WHERE p.source_publication_id = ? AND d.kind IN ('ideal', 'critical', 'legal') ORDER BY d.kind").all(id) as Array<{ kind: string; dueOn: string; rule: string; status: string }>;
    const withDate = deadlines("40");
    expect(withDate.map((row) => row.kind)).toEqual(["critical", "ideal", "legal"]);
    const byKind = Object.fromEntries(withDate.map((row) => [row.kind, row]));
    expect(byKind.legal).toMatchObject({ dueOn: iso, rule: "hearing_date_from_text", status: "suggested" });
    expect(byKind.critical.dueOn < iso).toBe(true);
    expect(byKind.ideal.dueOn < byKind.critical.dueOn).toBe(true);
    expect(deadlines("41")).toEqual([]);
  });

  it("cada intimação capturada já nasce com a análise da Controladoria (partes, tipo, desfecho)", async () => {
    const { sqlite, env } = setup();
    djen.items = [item(30, "0600109-36.2025.8.04.2900", SENTENCA_COM_AUDIENCIA, { tipoDocumento: "Sentença", destinatarios: [{ nome: "AUTORA", polo: "A" }, { nome: "RÉU S.A.", polo: "P" }] }), item(31, CNJ_ATA, ATA_DE_SESSAO, { tipoDocumento: "Ata de sesso" })];
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    const rows = sqlite.prepare("SELECT p.source_publication_id AS id, a.doc_kind AS kind, a.category AS category, a.outcome AS outcome FROM judicial_publications p JOIN publication_analysis a ON a.publication_id = p.id ORDER BY p.source_publication_id").all();
    expect(rows).toEqual([{ id: "30", kind: "sentenca", category: "recurso", outcome: expect.any(String) }, { id: "31", kind: "ata", category: null, outcome: null }]);
  });

  it("a sincronização completa as partes de uma intimação já gravada sem elas, sem sobrescrever as que existem", async () => {
    const { sqlite, env } = setup();
    djen.items = [item(20, "0600109-36.2025.8.04.2900", SENTENCA_COM_AUDIENCIA), item(21, "0600110-36.2025.8.04.2900", ATO_ORDINATORIO_TRF1, { destinatarios: [{ nome: "PRIMEIRA", polo: "A" }] })];
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    expect(sqlite.prepare("SELECT parties_json AS p FROM judicial_publications WHERE source_publication_id = '20'").get()).toEqual({ p: null });

    djen.items = [
      item(20, "0600109-36.2025.8.04.2900", SENTENCA_COM_AUDIENCIA, { destinatarios: [{ nome: "AUTORA", polo: "A" }, { nome: "RÉU S.A.", polo: "P" }] }),
      item(21, "0600110-36.2025.8.04.2900", ATO_ORDINATORIO_TRF1, { destinatarios: [{ nome: "SEGUNDA", polo: "A" }] }),
    ];
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    const rows = sqlite.prepare("SELECT source_publication_id AS id, parties_json AS p FROM judicial_publications ORDER BY source_publication_id").all() as Array<{ id: string; p: string }>;
    expect(JSON.parse(rows.find((row) => row.id === "20")!.p)).toEqual([{ nome: "AUTORA", polo: "A" }, { nome: "RÉU S.A.", polo: "P" }]);
    expect(JSON.parse(rows.find((row) => row.id === "21")!.p)).toEqual([{ nome: "PRIMEIRA", polo: "A" }]);
  });

  it("regra de prazo ativa gera SUGESTÃO quando o texto não informa prazo; regra inativa ou tabela vazia não gera nada", async () => {
    const { sqlite, env } = setup();
    const text = "SENTENÇA Julgo procedente o pedido. Ante o exposto, condeno a ré. Publique-se.";
    djen.items = [item(20, "0700000-00.2026.8.04.0001", text, { nomeOrgao: "Juizado Especial Cível" })];
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM publication_deadlines WHERE kind = 'legal'").get()).toEqual({ n: 0 });

    sqlite.prepare("DELETE FROM judicial_publications").run();
    sqlite.prepare("INSERT INTO publication_deadline_rules (id, act_type, court_like, days, method, active, validated, notes) VALUES ('r0', 'sentenca', '%juizado%', 10, 'business', 0, 0, 'inativa')").run();
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM publication_deadlines WHERE kind = 'legal'").get()).toEqual({ n: 0 });

    sqlite.prepare("DELETE FROM judicial_publications").run();
    sqlite.prepare("UPDATE publication_deadline_rules SET active = 1 WHERE id = 'r0'").run();
    await syncPublications(env, null, { from: "2026-11-20", to: "2026-11-20" });
    const legal = sqlite.prepare("SELECT status, days_count AS days, source_text AS source FROM publication_deadlines WHERE kind = 'legal'").get() as { status: string; days: number; source: string };
    expect(legal).toMatchObject({ status: "suggested", days: 10 });
    expect(legal.source).toContain("NÃO validada");
  });
});
