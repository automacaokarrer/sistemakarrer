import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { listPublications, registerPublicationProvidence } from "./publications";
import { completeTaskProvidence, updateTask } from "./tasks";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ sql, values, first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const batch = async (statements: Array<{ sql: string; values: unknown[] }>) => {
    sqlite.exec("BEGIN");
    try { for (const statement of statements) sqlite.prepare(statement.sql).run(...statement.values as []); sqlite.exec("COMMIT"); } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    return [];
  };
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES ('kariny', 'Dra. Kariny', 'k@karrer.test', 'h', 's', 'admin'), ('ana', 'Ana Souza', 'a@karrer.test', 'h', 's', 'attendant')").run();
  return { sqlite, env: { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch } } as unknown as AppEnv };
}
const post = (body: unknown) => new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const kariny = { id: "kariny", name: "Dra. Kariny", role: "admin", permissions: { publications: true, settings: true } } as unknown as SessionUser;
const ana = { id: "ana", name: "Ana Souza", role: "attendant", permissions: { tasks: true, publications: true } } as unknown as SessionUser;
const status = (sqlite: DatabaseSync, id = "pub-1") => (sqlite.prepare("SELECT operational_status AS s FROM judicial_publications WHERE id = ?").get(id) as { s: string }).s;

function publication(sqlite: DatabaseSync, id: string, published: string, state = "new") {
  sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, cnj_number, original_text, operational_status, published_on, processing_status) VALUES (?, ?, '00012345620268040001', 'Intime-se a parte autora para manifestação.', ?, ?, 'classified')").run(id, `h-${id}`, state, published);
}

describe("lista de intimações", () => {
  it("não lidas no topo, lidas em andamento no meio e concluídas no fim (mesmo sendo mais novas)", async () => {
    const { sqlite, env } = setup();
    publication(sqlite, "lida-nova", "2026-12-07", "action_started");
    publication(sqlite, "nao-lida-antiga", "2026-12-01");
    publication(sqlite, "concluida-nova", "2026-12-07", "completed");
    publication(sqlite, "nao-lida-nova", "2026-12-05");
    const body = await (await listPublications(env, kariny, new URL("https://crm.test/api/publications"))).json() as { publications: Array<{ id: string }> };
    expect(body.publications.map((item) => item.id)).toEqual(["nao-lida-nova", "nao-lida-antiga", "lida-nova", "concluida-nova"]);
  });
});

describe("ciência com encaminhamento (só o básico)", () => {
  it("sem prazo na intimação: exige a data, grava o prazo confirmado, cria a tarefa para a pessoa escolhida e marca como lida", async () => {
    const { sqlite, env } = setup();
    publication(sqlite, "pub-1", "2026-12-07");
    await expect(registerPublicationProvidence(post({ measureType: "petition", assigneeId: "ana" }), env, kariny, "pub-1")).rejects.toThrow(/informe o prazo/);
    await expect(registerPublicationProvidence(post({ measureType: "petition", dueOn: "2026-12-15" }), env, kariny, "pub-1")).rejects.toThrow(/para quem/);
    const response = await registerPublicationProvidence(post({ measureType: "petition", assigneeId: "ana", dueOn: "2026-12-15", note: "Juntar o comprovante.", idempotencyKey: "k1" }), env, kariny, "pub-1");
    expect(response.status).toBe(201);
    expect(status(sqlite)).toBe("action_started");
    const task = sqlite.prepare("SELECT t.title, t.assignee_id AS a, t.due_at AS d, t.description AS ds, t.status FROM tasks t JOIN publication_tasks pt ON pt.task_id = t.id WHERE pt.publication_id = 'pub-1'").get() as { title: string; a: string; d: string; ds: string; status: string };
    expect(task).toMatchObject({ a: "ana", d: "2026-12-15T22:00:00.000Z", status: "todo" });
    expect(task.title).toBe("Petição protocolada — 0001234-56.2026.8.04.0001");
    expect(task.ds).toContain("Orientação: Juntar o comprovante.");
    expect(sqlite.prepare("SELECT due_on AS d, status AS s, validated_by AS v FROM publication_deadlines WHERE publication_id = 'pub-1' AND kind = 'legal'").get()).toEqual({ d: "2026-12-15", s: "confirmed", v: "kariny" });
    const read = sqlite.prepare("SELECT observation AS o FROM publication_actions WHERE action_type = 'read'").get() as { o: string };
    expect(read.o).toContain("tarefa para Ana Souza, prazo 15/12/2026");
    // Duplo clique: a mesma chave não cria outra tarefa.
    await registerPublicationProvidence(post({ measureType: "petition", assigneeId: "ana", dueOn: "2026-12-15", idempotencyKey: "k1" }), env, kariny, "pub-1");
    expect((sqlite.prepare("SELECT COUNT(*) AS n FROM publication_tasks").get() as { n: number }).n).toBe(1);
    // A lista mostra com quem está a tarefa.
    const list = await (await listPublications(env, kariny, new URL("https://crm.test/api/publications"))).json() as { publications: Array<{ openTaskAssignee: string | null }> };
    expect(list.publications[0].openTaskAssignee).toBe("Ana Souza");
  });

  it("com prazo já identificado, usa o prazo da intimação; 'Apenas ciência' conclui sem tarefa", async () => {
    const { sqlite, env } = setup();
    publication(sqlite, "pub-1", "2026-12-07");
    publication(sqlite, "pub-2", "2026-12-07");
    sqlite.prepare("INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status) VALUES ('d1', 'pub-1', 'legal', '2026-12-18', 'suggested')").run();
    await registerPublicationProvidence(post({ measureType: "manifestation", assigneeId: "ana" }), env, kariny, "pub-1");
    expect(sqlite.prepare("SELECT due_at AS d FROM tasks").get()).toEqual({ d: "2026-12-18T22:00:00.000Z" });
    expect(sqlite.prepare("SELECT status AS s FROM publication_deadlines WHERE id = 'd1'").get()).toEqual({ s: "suggested" });
    const response = await registerPublicationProvidence(post({ measureType: "acknowledgement" }), env, kariny, "pub-2");
    expect(response.status).toBe(200);
    expect(status(sqlite, "pub-2")).toBe("completed");
    expect((sqlite.prepare("SELECT COUNT(*) AS n FROM publication_tasks WHERE publication_id = 'pub-2'").get() as { n: number }).n).toBe(0);
  });
});

describe("conclusão da tarefa com o relatório da providência", () => {
  async function withTask() {
    const ctx = setup();
    publication(ctx.sqlite, "pub-1", "2026-12-07");
    await registerPublicationProvidence(post({ measureType: "petition", assigneeId: "ana", dueOn: "2026-12-15" }), ctx.env, kariny, "pub-1");
    const taskId = (ctx.sqlite.prepare("SELECT id FROM tasks").get() as { id: string }).id;
    return { ...ctx, taskId };
  }

  it("'Demanda resolvida' grava o que foi feito, quando e o protocolo com o nome de quem fez, conclui a tarefa e a intimação", async () => {
    const { sqlite, env, taskId } = await withTask();
    await completeTaskProvidence(post({ whatWasDone: "Petição protocolada no PJe.", doneAt: "2026-12-10T15:20", situation: "completed", protocolStatus: "yes", protocolNumber: "998877", protocolDate: "2026-12-10", protocolSystem: "PJe", proofAttached: true }), env, ana, taskId);
    expect(sqlite.prepare("SELECT status, completed_at IS NOT NULL AS c FROM tasks").get()).toEqual({ status: "done", c: 1 });
    expect(status(sqlite)).toBe("completed");
    const action = sqlite.prepare("SELECT a.what_was_done AS w, a.done_at AS d, a.protocol_number AS n, a.observation AS o, a.actor_id AS actor FROM publication_actions a WHERE a.action_type = 'completed'").get() as { w: string; d: string; n: string; o: string; actor: string };
    expect(action).toMatchObject({ w: "Petição protocolada no PJe.", d: "2026-12-10T15:20", n: "998877", actor: "ana" });
    expect(action.o).toContain("Registrado por Ana Souza ao concluir a tarefa");
    // Só um registro de conclusão: não soma a baixa automática genérica.
    expect((sqlite.prepare("SELECT COUNT(*) AS n FROM publication_actions WHERE action_type = 'completed'").get() as { n: number }).n).toBe(1);
  });

  it("outra situação fecha a tarefa mas deixa a intimação em andamento; tarefa sem intimação é recusada", async () => {
    const { sqlite, env, taskId } = await withTask();
    await completeTaskProvidence(post({ whatWasDone: "Pedi os documentos ao cliente.", doneAt: "2026-12-10T15:20", situation: "awaiting_documents", protocolStatus: "not_applicable" }), env, ana, taskId);
    expect(sqlite.prepare("SELECT status FROM tasks").get()).toEqual({ status: "done" });
    expect(status(sqlite)).toBe("awaiting_documents");
    sqlite.prepare("INSERT INTO tasks (id, title, status, priority, created_by) VALUES ('solta', 'Tarefa solta', 'todo', 'normal', 'kariny')").run();
    await expect(completeTaskProvidence(post({ whatWasDone: "x", doneAt: "2026-12-10", protocolStatus: "no" }), env, ana, "solta")).rejects.toThrow(/não está ligada/);
  });

  it("o caminho antigo (marcar concluída sem relatório) continua baixando a intimação", async () => {
    const { sqlite, env, taskId } = await withTask();
    const request = new Request("https://crm.test/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "done" }) });
    await updateTask(request, env, ana, taskId);
    expect(status(sqlite)).toBe("completed");
  });
});
