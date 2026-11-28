import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { deleteTask, listTasks } from "./tasks";
import { getProcess } from "./processes";
import type { AppEnv, SessionUser } from "./types";

function buildEnv(sqlite: DatabaseSync): AppEnv {
  const prepare = (query: string) => ({
    all: async () => ({ results: sqlite.prepare(query).all() }),
    bind: (...values: unknown[]) => ({
      query, values,
      first: async () => sqlite.prepare(query).get(...values as []),
      all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
    }),
  });
  return { DB: { prepare } } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql", "0037_legal_process_type.sql", "0039_legal_referrals.sql", "0042_tasks_link_url.sql", "0052_process_client_origin.sql", "0080_task_history_and_protocol_team.sql", "0083_publication_task_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

describe("nome de quem criou a tarefa (para achar tarefas delegadas a outra pessoa)", () => {
  it("GET /api/tasks traz createdByName mesmo quando a tarefa está atribuída a outra pessoa", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-kariny', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-rodrigo', 'Rodrigo', 'rodrigo@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, assignee_id, created_by) VALUES ('task-1', 'Analisar matéria', 'todo', 'normal', 'user-rodrigo', 'user-kariny')").run();

      const env = buildEnv(sqlite);
      const url = new URL("https://example.test/api/tasks?limit=200");
      const result = await (await listTasks(env, url, { id: "user-kariny" } as SessionUser)).json() as { tasks: Array<{ id: string; assigneeName: string | null; createdByName: string | null }> };
      expect(result.tasks).toHaveLength(1);
      expect(result.tasks[0].assigneeName).toBe("Rodrigo");
      expect(result.tasks[0].createdByName).toBe("Kariny");
    } finally { sqlite.close(); }
  });

  it("ficha do processo também traz createdByName nas tarefas vinculadas", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-kariny', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-rodrigo', 'Rodrigo', 'rodrigo@karrer.test', 'hash', 'salt')").run();
      const now = new Date().toISOString();
      sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, nature, status, created_by, created_at, updated_at) VALUES ('proc-1', 'KRR-2026-TESTE', 'Processo teste', 'judicial', 'active', 'user-kariny', ?, ?)").run(now, now);
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, process_id, assignee_id, created_by) VALUES ('task-1', 'Analisar matéria', 'todo', 'normal', 'proc-1', 'user-rodrigo', 'user-kariny')").run();

      const env = buildEnv(sqlite);
      const result = await (await getProcess(env, "proc-1")).json() as { process: { tasks: Array<{ assigneeName: string | null; createdByName: string | null }> } };
      expect(result.process.tasks).toHaveLength(1);
      expect(result.process.tasks[0].assigneeName).toBe("Rodrigo");
      expect(result.process.tasks[0].createdByName).toBe("Kariny");
    } finally { sqlite.close(); }
  });

  it("identifica como encaminhamento jurídico a tarefa gerada pelo fluxo de contrato assinado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-maninho', 'Maninho', 'maninho@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO contacts (id, name, phone) VALUES ('contact-1', 'Cliente', '92999999999')").run();
      sqlite.prepare("INSERT INTO conversations (id, contact_id, stage) VALUES ('conversation-1', 'contact-1', 'contract_signed')").run();
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, contact_id, conversation_id, created_by) VALUES ('task-contract', 'Dar entrada no processo — Cliente', 'todo', 'high', 'contact-1', 'conversation-1', 'user-maninho')").run();
      sqlite.prepare("INSERT INTO legal_referrals (id, conversation_id, contact_id, task_id, status, created_by) VALUES ('ref-1', 'conversation-1', 'contact-1', 'task-contract', 'pending', 'user-maninho')").run();

      const env = buildEnv(sqlite);
      const result = await (await listTasks(env, new URL("https://example.test/api/tasks?limit=200"), { id: "user-maninho" } as SessionUser)).json() as { tasks: Array<{ id: string; createdByName: string | null; creationSource: string | null }> };
      expect(result.tasks).toContainEqual(expect.objectContaining({ id: "task-contract", createdByName: "Encaminhamento jurídico", creationSource: "contract_signed" }));
    } finally { sqlite.close(); }
  });
});

describe("tarefa excluída continua no histórico do processo", () => {
  it("sai da lista de Tarefas, mas o processo guarda a tarefa (concluída ou não)", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-kariny', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-rodrigo', 'Rodrigo', 'rodrigo@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, nature, status, created_by, created_at, updated_at) VALUES ('proc-1', 'KRR-2026-TESTE', 'Processo teste', 'judicial', 'active', 'user-kariny', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')").run();
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, process_id, assignee_id, created_by, completed_at) VALUES ('t-done', 'Réplica à contestação', 'done', 'normal', 'proc-1', 'user-rodrigo', 'user-kariny', '2026-11-10T10:00:00Z')").run();
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, process_id, assignee_id, created_by) VALUES ('t-open', 'Acompanhar despacho', 'todo', 'normal', 'proc-1', 'user-rodrigo', 'user-kariny')").run();
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, created_by) VALUES ('t-free', 'Tarefa solta', 'todo', 'normal', 'user-kariny')").run();
      const env = buildEnv(sqlite);
      const user = { id: "user-kariny", name: "Kariny" } as SessionUser;

      await deleteTask(env, user, "t-done");
      await deleteTask(env, user, "t-open");
      await deleteTask(env, user, "t-free");

      const listed = await (await listTasks(env, new URL("https://example.test/api/tasks?limit=200"), user)).json() as { tasks: unknown[] };
      expect(listed.tasks).toHaveLength(0);
      const detail = await (await getProcess(env, "proc-1")).json() as { process: { tasks: unknown[]; deletedTasks: Array<{ id: string; title: string; status: string; assigneeName: string | null; deletedByName: string | null }> } };
      expect(detail.process.tasks).toHaveLength(0);
      expect(detail.process.deletedTasks.map((task) => task.id).sort()).toEqual(["t-done", "t-open"]);
      expect(detail.process.deletedTasks.find((task) => task.id === "t-done")).toMatchObject({ title: "Réplica à contestação", status: "done", assigneeName: "Rodrigo", deletedByName: "Kariny" });
      // Tarefa sem processo não precisa de histórico no processo.
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM deleted_tasks").get()).toEqual({ n: 2 });
    } finally { sqlite.close(); }
  });
});

describe("ordem da lista de Tarefas", () => {
  it("tarefa criada nas últimas 24 h aparece primeiro na coluna, mesmo com prioridade normal e prazo longe", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u1', 'Ana', 'ana@karrer.test', 'hash', 'salt')").run();
      const old = new Date(Date.now() - 5 * 86_400_000).toISOString();
      const recent = new Date(Date.now() - 3_600_000).toISOString();
      for (let index = 0; index < 60; index += 1) {
        sqlite.prepare("INSERT INTO tasks (id, title, status, priority, due_at, created_by, created_at, updated_at) VALUES (?, ?, 'todo', 'urgent', '2026-10-01T10:00:00Z', 'u1', ?, ?)").run(`old-${index}`, `Antiga ${index}`, old, old);
      }
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, due_at, created_by, created_at, updated_at) VALUES ('new-1', 'Tarefa nova', 'todo', 'normal', '2027-03-01T10:00:00Z', 'u1', ?, ?)").run(recent, recent);
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, created_by, created_at, updated_at, completed_at) VALUES ('done-new', 'Concluída recente', 'done', 'normal', 'u1', ?, ?, ?)").run(recent, recent, recent);
      const env = buildEnv(sqlite);
      const todo = await (await listTasks(env, new URL("https://example.test/api/tasks?status=todo&page=1&limit=50"), { id: "u1" } as SessionUser)).json() as { tasks: Array<{ id: string }> };
      expect(todo.tasks[0].id).toBe("new-1");
      expect(todo.tasks).toHaveLength(50);
      const done = await (await listTasks(env, new URL("https://example.test/api/tasks?status=done&limit=50"), { id: "u1" } as SessionUser)).json() as { tasks: Array<{ id: string }> };
      expect(done.tasks.map((task) => task.id)).toEqual(["done-new"]);
    } finally { sqlite.close(); }
  });
});

describe("filtro de tarefas por data", () => {
  it("filtra por prazo, criação ou conclusão usando o dia de Manaus (UTC-4) e recusa data inválida", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u1', 'Ana', 'ana@karrer.test', 'hash', 'salt')").run();
      const insert = sqlite.prepare("INSERT INTO tasks (id, title, status, priority, due_at, created_at, completed_at, created_by) VALUES (?, ?, ?, 'normal', ?, ?, ?, 'u1')");
      insert.run("a", "Vence 26/11 23:59 Manaus", "todo", "2026-11-27T03:59:00.000Z", "2026-11-01T10:00:00.000Z", null);
      insert.run("b", "Vence 27/11 00:00 Manaus", "todo", "2026-11-27T04:00:00.000Z", "2026-11-02T10:00:00.000Z", null);
      insert.run("c", "Vence 26/11 08:00", "todo", "2026-11-26T12:00:00.000Z", "2026-11-26T10:00:00.000Z", null);
      insert.run("d", "Concluída 20/11", "done", null, "2026-11-10T10:00:00.000Z", "2026-11-20T15:00:00.000Z");
      insert.run("e", "Sem prazo", "todo", null, "2026-11-26T11:00:00.000Z", null);
      const env = buildEnv(sqlite);
      const user = { id: "u1" } as SessionUser;
      const ids = async (query: string) => ((await (await listTasks(env, new URL(`https://example.test/api/tasks?limit=50&${query}`), user)).json()) as { tasks: Array<{ id: string }> }).tasks.map((task) => task.id).sort();

      expect(await ids("dateFrom=2026-11-26&dateTo=2026-11-26")).toEqual(["a", "c"]);
      expect(await ids("dateFrom=2026-11-27&dateTo=2026-11-27")).toEqual(["b"]);
      expect(await ids("dateFrom=2026-11-26")).toEqual(["a", "b", "c"]);
      expect(await ids("dateTo=2026-11-26")).toEqual(["a", "c"]);
      expect(await ids("dateField=created&dateFrom=2026-11-26&dateTo=2026-11-26")).toEqual(["c", "e"]);
      expect(await ids("dateField=completed&dateFrom=2026-11-20&dateTo=2026-11-20")).toEqual(["d"]);
      expect(await ids("")).toHaveLength(5);
      await expect(ids("dateFrom=26/11/2026")).rejects.toMatchObject({ status: 422 });
      await expect(ids("dateTo=2026-13-45")).rejects.toMatchObject({ status: 422 });
    } finally { sqlite.close(); }
  });
});
