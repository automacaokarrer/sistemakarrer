import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { listProcesses, processesReportDetails } from "./processes";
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
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => Promise.all(list.map((item) => item.run())) } } as unknown as AppEnv;
  return { sqlite, env };
}

describe("PDF detalhado de processos", () => {
  it("a busca do seletor acha o processo pelo nome da parte, pelo CPF e pelo número, não só pelo código", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, cnj_number, normalized_cnj) VALUES ('p1', 'KRR-1', 'Ação X', '0000476-75.2025.8.04.2200', '00004767520258042200')").run();
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title) VALUES ('p2', 'KRR-2', 'Outra ação')").run();
    sqlite.prepare("INSERT INTO process_parties (id, process_id, name, role, document) VALUES ('pa1', 'p1', 'ELZINEIA SILVA DO CARMO', 'client', '123.456.789-00')").run();
    const find = async (q: string) => ((await (await listProcesses(env, new URL(`https://crm.test/api/processes?limit=50&q=${encodeURIComponent(q)}`))).json()) as { processes: Array<{ id: string }> }).processes.map((item) => item.id);
    expect(await find("elzineia")).toEqual(["p1"]);
    expect(await find("123.456.789")).toEqual(["p1"]);
    expect(await find("0000476")).toEqual(["p1"]);
    expect(await find("KRR-2")).toEqual(["p2"]);
  });

  it("devolve a ficha completa: partes, advogados, tarefas (inclusive excluídas), intimações com trecho e todas as movimentações", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, cnj_number) VALUES ('p1', 'KRR-1', 'Ação X', '0000476-75.2025.8.04.2200')").run();
    sqlite.prepare("INSERT INTO process_parties (id, process_id, name, role) VALUES ('pa1', 'p1', 'CLIENTE EXEMPLO', 'client'), ('pa2', 'p1', 'BANCO S.A.', 'passive')").run();
    sqlite.prepare("INSERT INTO tasks (id, process_id, title, status, priority) VALUES ('t1', 'p1', 'Minutar recurso', 'todo', 'high')").run();
    sqlite.prepare("INSERT INTO deleted_tasks (id, process_id, title, status, priority, deleted_at, deleted_by_name) VALUES ('t0', 'p1', 'Tarefa apagada', 'todo', 'normal', '2026-11-20T10:00:00Z', 'Ana')").run();
    sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, process_id, cnj_number, tribunal, operational_status, published_on, original_text) VALUES ('pub1', 'djen', 'x', 'h', 'p1', '00004767520258042200', 'TJAM', 'new', '2026-11-20', '<p>SENTENÇA   Julgo procedente o pedido.</p>')").run();
    for (let i = 0; i < 130; i += 1) sqlite.prepare("INSERT INTO process_timeline (id, process_id, event_type, title, source, happened_at) VALUES (?, 'p1', 'note', ?, 'internal', ?)").run(`tl${i}`, `Movimento ${i}`, `2026-10-${String(1 + (i % 28)).padStart(2, "0")}T10:${String(i % 60).padStart(2, "0")}:00Z`);
    const data = await (await processesReportDetails(env, new URL("https://crm.test/api/processes/report/details?processIds=p1,nao-existe"))).json() as { total: number; shown: number; truncated: boolean; items: Array<Record<string, any>> };
    expect(data).toMatchObject({ total: 2, shown: 1, truncated: false });
    const detail = data.items[0];
    expect(detail.internalCode).toBe("KRR-1");
    expect(detail.parties.map((party: { name: string }) => party.name)).toEqual(["CLIENTE EXEMPLO", "BANCO S.A."]);
    expect(detail.tasks).toHaveLength(1);
    expect(detail.deletedTasks).toHaveLength(1);
    expect(detail.publications[0].excerpt).toBe("SENTENÇA Julgo procedente o pedido.");
    expect(detail.publications[0].originalText).toBeUndefined();
    expect(detail.timeline.length).toBe(130); // passa dos 100 da tela: o PDF leva todas
  });

  it("limita a quantidade de processos por PDF e avisa que cortou", async () => {
    const { sqlite, env } = setup();
    const ids: string[] = [];
    for (let i = 0; i < 45; i += 1) { ids.push(`p${i}`); sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title) VALUES (?, ?, ?)").run(`p${i}`, `KRR-${i}`, `Processo ${i}`); }
    const data = await (await processesReportDetails(env, new URL(`https://crm.test/api/processes/report/details?processIds=${ids.join(",")}`))).json() as { total: number; shown: number; truncated: boolean };
    expect(data).toMatchObject({ total: 45, shown: 40, truncated: true });
  });
});
