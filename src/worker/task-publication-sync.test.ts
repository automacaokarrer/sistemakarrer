import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { listTasks, updateTask } from "./tasks";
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

function insertPublication(sqlite: DatabaseSync, id: string, courtBody: string | null = null): void {
  sqlite.prepare(`INSERT INTO judicial_publications (id, content_hash, original_text, operational_status, court_body) VALUES (?, ?, ?, 'new', ?)`)
    .run(id, `hash-${id}`, "Texto da publicação.", courtBody);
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

  it("destaca como criminal a tarefa vinculada a uma intimação de vara criminal", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertPublication(sqlite, "pub-3", "2ª Vara Criminal da Comarca de Manaus");
      insertPublication(sqlite, "pub-4", "1ª Vara Cível");
      insertTask(sqlite, "task-3", "todo");
      insertTask(sqlite, "task-4", "todo");
      sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, ?)").run("pub-3", "task-3");
      sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, ?)").run("pub-4", "task-4");

      const env = buildEnv(sqlite);
      const result = await (await listTasks(env, new URL("https://example.test/api/tasks?status=todo"), { id: "user-1" } as SessionUser)).json() as { tasks: Array<{ id: string; isCriminal: boolean }> };
      expect(result.tasks.find((task) => task.id === "task-3")).toMatchObject({ isCriminal: true });
      expect(result.tasks.find((task) => task.id === "task-4")).toMatchObject({ isCriminal: false });
    } finally { sqlite.close(); }
  });
});

describe("reabertura de tarefa e baixa da intimação", () => {
  const patch = (env: AppEnv, taskId: string, status: string) => updateTask(new Request("https://example.test/api/tasks/" + taskId, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) }), env, { id: "user-1" } as SessionUser, taskId);
  const setup = () => {
    const sqlite = new DatabaseSync(":memory:");
    loadSchema(sqlite);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)").run("user-1", "Usuário de teste", "test@example.test", "test-hash", "test-salt");
    insertPublication(sqlite, "pub-1");
    insertTask(sqlite, "task-1", "todo");
    sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, ?)").run("pub-1", "task-1");
    return { sqlite, env: buildEnv(sqlite), status: () => (sqlite.prepare("SELECT operational_status AS status FROM judicial_publications WHERE id = 'pub-1'").get() as { status: string }).status };
  };

  it("desfaz a baixa automática quando a tarefa volta a ficar pendente", async () => {
    const { sqlite, env, status } = setup();
    try {
      await patch(env, "task-1", "done");
      expect(status()).toBe("completed");
      await patch(env, "task-1", "in_progress");
      expect(status()).toBe("action_started");
    } finally { sqlite.close(); }
  });

  it("mantém a baixa dada por uma pessoa na intimação", async () => {
    const { sqlite, env, status } = setup();
    try {
      await patch(env, "task-1", "done");
      sqlite.prepare("INSERT INTO publication_actions (id, publication_id, action_type, situation) VALUES ('manual', 'pub-1', 'completed', 'completed')").run();
      await patch(env, "task-1", "todo");
      expect(status()).toBe("completed");
    } finally { sqlite.close(); }
  });
});
