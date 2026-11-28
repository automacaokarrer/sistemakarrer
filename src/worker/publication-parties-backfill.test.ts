import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppEnv } from "./types";

const socksFetch = vi.fn();
vi.mock("./socks-fetch-cf", () => ({ socksFetch: (...args: unknown[]) => socksFetch(...args) }));

import { backfillPublicationParties } from "./publications";

function fixture() {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_initial.sql", "0002_user_access.sql", "0003_email_confirmation.sql", "0025_judicial_publications.sql"]) db.exec(readFileSync(join(process.cwd(), "migrations", name), "utf8"));
  const add = (id: string, cnj: string, sourceId: string | null, parties: string | null = null, cancelled: string | null = null) => db.prepare(
    "INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, cnj_number, tribunal, operational_status, original_text, parties_json, cancelled_at, published_on) VALUES (?, ?, ?, ?, ?, 'TJAM', 'new', 'Texto', ?, ?, '2026-11-20')",
  ).run(id, sourceId ? "djen" : "manual", sourceId, id, cnj, parties, cancelled);
  const wrap = (sql: string, values: SQLInputValue[]) => { const st = db.prepare(sql); return { first: async () => st.get(...values) ?? null, all: async () => ({ results: st.all(...values) }), run: async () => ({ meta: { changes: Number(st.run(...values).changes) } }) }; };
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: SQLInputValue[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  const partiesOf = () => Object.fromEntries((db.prepare("SELECT id, parties_json AS p FROM judicial_publications ORDER BY id").all() as Array<{ id: string; p: string | null }>).map((row) => [row.id, row.p]));
  return { db, env, add, partiesOf };
}

const respond = (items: unknown[]) => ({ status: 200, body: JSON.stringify({ status: "success", items }) });
const destinatarios = (autor: string, reu: string) => [{ nome: autor, polo: "A" }, { nome: reu, polo: "P" }];

beforeEach(() => socksFetch.mockReset());

describe("recuperação das partes das intimações antigas", () => {
  it("preenche só o que está NULL, não sobrescreve, marca o que o DJEN não devolve e ignora manuais e canceladas", async () => {
    const { env, add, partiesOf } = fixture();
    add("a", "00012345620268040001", "100");
    add("b", "00012345620268040001", "101", '[{"nome":"JÁ TINHA","polo":"A"}]');
    add("c", "00012345620268040001", "102"); // o DJEN não devolve mais
    add("d", "00099999920268040001", null); // manual: sem id do DJEN
    add("e", "00088888820268040001", "300", null, "2026-11-21T00:00:00Z"); // cancelada
    socksFetch.mockResolvedValue(respond([
      { id: 100, destinatarios: destinatarios("MARIA", "BANCO X") },
      { id: 101, destinatarios: destinatarios("NÃO DEVE SOBRESCREVER", "OUTRO") },
    ]));

    const result = await backfillPublicationParties(env, 10);
    expect(result).toMatchObject({ cnjs: 1, updated: 1, notFound: 1, remaining: 0, stopped: null });
    const stored = partiesOf();
    expect(JSON.parse(stored.a as string)).toEqual(destinatarios("MARIA", "BANCO X"));
    expect(stored.b).toBe('[{"nome":"JÁ TINHA","polo":"A"}]');
    expect(stored.c).toBe("[]");
    expect(stored.d).toBeNull();
    expect(stored.e).toBeNull();
    expect(socksFetch).toHaveBeenCalledTimes(1);
    expect(String(socksFetch.mock.calls[0][1])).toContain("numeroProcesso=00012345620268040001");
    // Segunda rodada: nada na fila, nenhuma consulta nova ao DJEN.
    expect(await backfillPublicationParties(env, 10)).toMatchObject({ cnjs: 0, updated: 0, remaining: 0 });
    expect(socksFetch).toHaveBeenCalledTimes(1);
  });

  it("se o DJEN falhar, para sem marcar nada e tenta de novo na rodada seguinte", async () => {
    const { env, add, partiesOf } = fixture();
    add("a", "00012345620268040001", "100");
    add("b", "00022345620268040001", "200");
    socksFetch.mockResolvedValue({ status: 429, body: "limite" });
    const failed = await backfillPublicationParties(env, 10);
    expect(failed.stopped).toContain("429");
    expect(failed).toMatchObject({ cnjs: 0, updated: 0, remaining: 2 });
    expect(partiesOf()).toEqual({ a: null, b: null });

    socksFetch.mockResolvedValue(respond([{ id: 100, destinatarios: destinatarios("ANA", "RÉU") }, { id: 200, destinatarios: destinatarios("BIA", "RÉU") }]));
    const ok = await backfillPublicationParties(env, 10);
    expect(ok).toMatchObject({ updated: 2, remaining: 0, stopped: null });
  });

  it("respeita o limite de processos por rodada", async () => {
    const { env, add } = fixture();
    for (let index = 0; index < 5; index += 1) add(`p${index}`, `0001234562026804000${index}`, String(500 + index));
    socksFetch.mockResolvedValue(respond([]));
    const result = await backfillPublicationParties(env, 2);
    expect(result.cnjs).toBe(2);
    expect(result.remaining).toBe(3);
    expect(socksFetch).toHaveBeenCalledTimes(2);
  });
});
