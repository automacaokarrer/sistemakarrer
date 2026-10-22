import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { updateTask } from "./tasks";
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
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

function insertPublication(sqlite: DatabaseSync, id: string): void {
  sqlite.prepare(`INSERT INTO judicial_publications (id, content_hash, original_text, operational_status) VALUES (?, ?, ?, 'new')`)
    .run(id, `hash-${id}`, "Texto da publicação.");
}

function insertTask(sqlite: DatabaseSync, id: string, status: string): void {
  sqlite.prepare(`INSERT INTO tasks (id, title, status, priority) VALUES (?, ?, ?, 'normal')`).run(id, `Tarefa ${id}`, status);
}

describe("sincronização entre conclusão de tarefa e status da intimação na agenda", () => {
  it("marca a publicação como concluída quando a única tarefa vinculada é finalizada", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "test-hash", "test-salt");
      insertPublication(sqlite, "pub-1");
      insertTask(sqlite, "task-1", "todo");
      sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, ?)").run("pub-1", "task-1");

      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const request = new Request("https://example.test/api/tasks/task-1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "done" }) });
      const response = await updateTask(request, env, user, "task-1");
      expect(response.status).toBe(200);

      expect(sqlite.prepare("SELECT operational_status AS status FROM judicial_publications WHERE id = 'pub-1'").get()).toMatchObject({ status: "completed" });
      expect(sqlite.prepare("SELECT action_type AS actionType FROM publication_actions WHERE publication_id = 'pub-1'").get()).toMatchObject({ actionType: "completed" });
    } finally { sqlite.close(); }
  });

  it("mantém a publicação em andamento quando ainda há outra tarefa pendente", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "test-hash", "test-salt");
      insertPublication(sqlite, "pub-2");
      insertTask(sqlite, "task-2a", "todo");
      insertTask(sqlite, "task-2b", "todo");
      sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, ?)").run("pub-2", "task-2a");
      sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, ?)").run("pub-2", "task-2b");

      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const request = new Request("https://example.test/api/tasks/task-2a", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "done" }) });
      await updateTask(request, env, user, "task-2a");

      expect(sqlite.prepare("SELECT operational_status AS status FROM judicial_publications WHERE id = 'pub-2'").get()).toMatchObject({ status: "action_started" });
    } finally { sqlite.close(); }
  });
});
