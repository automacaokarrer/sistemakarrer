import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { controladoriaStalled, daysBetween } from "./controladoria-stalled";
import { manausDate } from "./publications";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: 0 } }) });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  const today = manausDate();
  const ago = (days: number) => new Date(Date.parse(`${today}T12:00:00Z`) - days * 86_400_000).toISOString();
  const user = { id: "u", role: "admin", permissions: {} } as unknown as SessionUser;
  const call = async (query = "") => (await controladoriaStalled(env, user, new URL(`https://crm.test/api/controladoria/stalled${query}`))).json() as Promise<Record<string, any>>;
  const addProcess = (id: string, createdDaysAgo: number, status = "active", responsible: string | null = null) =>
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, responsible_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, `KRR-${id}`, `Processo ${id}`, status, responsible, ago(createdDaysAgo));
  return { sqlite, env, call, ago, process: addProcess };
}

describe("Processos parados", () => {
  it("dias corridos entre datas", () => { expect(daysBetween("2026-11-01", "2026-11-30")).toBe(29); expect(daysBetween("2026-11-30", "2026-11-01")).toBe(0); });

  it("lista só processos ATIVOS sem movimentação (linha do tempo ou intimação) há mais de N dias, do mais parado ao menos", async () => {
    const { sqlite, call, ago, process } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('r1', 'Rodrigo', 'r@k.test', 'h', 's', 'attendant', 1, 1)").run();
    process("a", 300, "active", "r1"); // movimentação na linha do tempo há 40 dias
    sqlite.prepare("INSERT INTO process_timeline (id, process_id, title, source, happened_at) VALUES ('t1', 'a', 'Juntada', 'internal', ?)").run(ago(40));
    process("b", 300); // intimação há 100 dias + tarefa aberta
    sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, process_id, cnj_number, operational_status, published_on, original_text) VALUES ('pb', 'djen', 'x', 'h', 'b', '1', 'new', ?, 'texto')").run(ago(100).slice(0, 10));
    sqlite.prepare("INSERT INTO tasks (id, process_id, title, status, priority) VALUES ('tk', 'b', 'Conferir andamento', 'todo', 'normal')").run();
    process("c", 50); // nunca movimentado: conta do cadastro (50 dias)
    process("d", 500, "archived"); // arquivado: fora
    process("e", 10); // recente: fora
    process("f", 300); // movimentado há 5 dias: fora
    sqlite.prepare("INSERT INTO process_timeline (id, process_id, title, source, happened_at) VALUES ('t2', 'f', 'Movimento', 'judicial', ?)").run(ago(5));

    const result = await call();
    expect(result.items.map((item: { id: string }) => item.id)).toEqual(["b", "a"]);
    expect(result.items[0]).toMatchObject({ stalledDays: 100, lastActivityKind: "intimação", openTasks: 1, nextTask: { title: "Conferir andamento" } });
    expect(result.items[1]).toMatchObject({ stalledDays: 40, lastActivityKind: "linha do tempo", responsible: "Rodrigo" });
    expect(result.scope).toBe("historico");
    expect(result.kpis).toEqual({ parados: 2, semTarefaAberta: 1, maisDe90: 1, nuncaMovimentados: 1, arquivados: 0, conferidosDjen: 0 });
    // Processo sem nenhum registro (só cadastro) fica de fora por padrão e entra só por escolha.
    const never = await call("?scope=sem-registro");
    expect(never.items.map((item: { id: string }) => item.id)).toEqual(["c"]);
    expect(never.items[0]).toMatchObject({ stalledDays: 50, lastActivityKind: "cadastro", neverMoved: true });
    expect((await call("?scope=todos")).items.map((item: { id: string }) => item.id)).toEqual(["b", "c", "a"]);
    expect((await call("?days=60")).items.map((item: { id: string }) => item.id)).toEqual(["b"]);
    expect((await call("?withoutTask=1")).items.map((item: { id: string }) => item.id)).toEqual(["a"]);
    expect((await call("?responsibleId=r1")).items.map((item: { id: string }) => item.id)).toEqual(["a"]);
    expect((await call("?responsibleId=none")).items.map((item: { id: string }) => item.id)).toEqual(["b"]);
    expect((await call("?q=processo a&scope=todos")).items.map((item: { id: string }) => item.id)).toEqual(["a"]);
    expect(result.byResponsible).toEqual(expect.arrayContaining([{ id: "r1", name: "Rodrigo", total: 1 }, { id: null, name: "Sem responsável", total: 1 }]));
  });

  it("pagina de 10 em 10 e dias inválidos caem em 30", async () => {
    const { call, process } = setup();
    for (let i = 0; i < 23; i += 1) process(`p${String(i).padStart(2, "0")}`, 100 + i);
    const first = await call("?days=7&scope=todos");
    expect(first.days).toBe(30);
    expect(first.pagination).toMatchObject({ page: 1, limit: 10, total: 23, pages: 3 });
    expect(first.items).toHaveLength(10);
    expect((await call("?page=3&scope=todos")).items).toHaveLength(3);
  });
});
