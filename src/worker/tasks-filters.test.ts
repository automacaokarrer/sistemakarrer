import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { listTasks } from "./tasks";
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
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0039_legal_referrals.sql", "0042_tasks_link_url.sql", "0083_publication_task_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

function insertTask(sqlite: DatabaseSync, id: string, dueAt: string | null, assigneeId: string | null = null): void {
  sqlite.prepare(`INSERT INTO tasks (id, title, status, priority, due_at, assignee_id) VALUES (?, ?, 'todo', 'normal', ?, ?)`)
    .run(id, `Tarefa ${id}`, dueAt, assigneeId);
}

describe("GET /api/tasks — filtro por intervalo de prazo (dueFrom/dueTo)", () => {
  it("retorna só as tarefas com prazo dentro do intervalo informado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertTask(sqlite, "task-before", "2026-09-30T12:00:00.000Z");
      insertTask(sqlite, "task-inside-1", "2026-10-05T12:00:00.000Z");
      insertTask(sqlite, "task-inside-2", "2026-10-20T12:00:00.000Z");
      insertTask(sqlite, "task-after", "2026-11-02T12:00:00.000Z");
      insertTask(sqlite, "task-no-due", null);

      const env = buildEnv(sqlite);
      const url = new URL("https://example.test/api/tasks?dueFrom=2026-10-01T00:00:00.000Z&dueTo=2026-11-01T00:00:00.000Z&limit=200");
      const result = await (await listTasks(env, url, { id: "user-1" } as SessionUser)).json() as { tasks: Array<{ id: string }> };
      expect(result.tasks.map((task) => task.id).sort()).toEqual(["task-inside-1", "task-inside-2"]);
    } finally { sqlite.close(); }
  });

  it("combina o intervalo de prazo com o filtro por responsável", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-ana', 'Ana', 'ana@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-joao', 'João', 'joao@karrer.test', 'hash', 'salt')").run();
      insertTask(sqlite, "task-ana", "2026-10-05T12:00:00.000Z", "user-ana");
      insertTask(sqlite, "task-joao", "2026-10-06T12:00:00.000Z", "user-joao");

      const env = buildEnv(sqlite);
      const url = new URL("https://example.test/api/tasks?dueFrom=2026-10-01T00:00:00.000Z&dueTo=2026-11-01T00:00:00.000Z&assigneeId=user-ana&limit=200");
      const result = await (await listTasks(env, url, { id: "user-1" } as SessionUser)).json() as { tasks: Array<{ id: string }> };
      expect(result.tasks.map((task) => task.id)).toEqual(["task-ana"]);
    } finally { sqlite.close(); }
  });
  it("combina busca textual com responsavel e processo vinculado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-ana", "Ana", "ana@karrer.test", "hash", "salt");
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-joao", "Joao", "joao@karrer.test", "hash", "salt");
      sqlite.prepare("INSERT INTO legal_processes (id, internal_code, normalized_cnj, cnj_number, title) VALUES (?, ?, ?, ?, ?)")
        .run("process-1", "KRR-2026-0001", "00000012320268040001", "0000001-23.2026.8.04.0001", "Execucao tributaria");
      sqlite.prepare("INSERT INTO tasks (id, process_id, title, description, status, priority, assignee_id) VALUES (?, ?, ?, ?, 'todo', 'normal', ?)")
        .run("task-ana", "process-1", "Conferir contestacao", "Revisar documentos", "user-ana");
      sqlite.prepare("INSERT INTO tasks (id, process_id, title, description, status, priority, assignee_id) VALUES (?, ?, ?, ?, 'todo', 'normal', ?)")
        .run("task-joao", "process-1", "Protocolar peticao", "Atualizar andamento", "user-joao");

      const env = buildEnv(sqlite);
      const byProcess = await (await listTasks(env, new URL("https://example.test/api/tasks?q=Execucao%20tributaria&limit=200"), { id: "user-1" } as SessionUser)).json() as { tasks: Array<{ id: string }> };
      expect(byProcess.tasks.map((task) => task.id).sort()).toEqual(["task-ana", "task-joao"]);

      const combined = await (await listTasks(env, new URL("https://example.test/api/tasks?q=contestacao&assigneeId=user-ana&processId=process-1&limit=200"), { id: "user-1" } as SessionUser)).json() as { tasks: Array<{ id: string }> };
      expect(combined.tasks.map((task) => task.id)).toEqual(["task-ana"]);
    } finally { sqlite.close(); }
  });
});
