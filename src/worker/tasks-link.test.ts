import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createTask, updateTask } from "./tasks";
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
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0039_legal_referrals.sql", "0042_tasks_link_url.sql", "0047_task_idempotency.sql", "0083_publication_task_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

function insertUser(sqlite: DatabaseSync, id: string): void {
  sqlite.prepare("INSERT OR IGNORE INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, 'hash', 'salt')").run(id, `Usuário ${id}`, `${id}@karrer.test`);
}

describe("campo de link (pasta/documento) nas tarefas", () => {
  it("salva o link ao criar uma tarefa", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertUser(sqlite, "user-1");
      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Revisar documentos", linkUrl: "https://drive.google.com/drive/folders/abc123" }) });
      await createTask(request, env, { id: "user-1" } as SessionUser);

      const row = sqlite.prepare("SELECT link_url AS linkUrl FROM tasks").get() as { linkUrl: string };
      expect(row.linkUrl).toBe("https://drive.google.com/drive/folders/abc123");
    } finally { sqlite.close(); }
  });

  it("rejeita um link que não comece com http:// ou https://", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Revisar documentos", linkUrl: "javascript:alert(1)" }) });
      await expect(createTask(request, env, { id: "user-1" } as SessionUser)).rejects.toThrow();
    } finally { sqlite.close(); }
  });

  it("não cria uma segunda tarefa quando o mesmo envio é repetido", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertUser(sqlite, "user-1");
      const env = buildEnv(sqlite);
      const makeRequest = () => new Request("https://example.test/api/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Revisar documentos", priority: "high", idempotencyKey: "task-page-1" }),
      });
      const first = await createTask(makeRequest(), env, { id: "user-1" } as SessionUser);
      const second = await createTask(makeRequest(), env, { id: "user-1" } as SessionUser);
      expect(first.status).toBe(201);
      expect(second.status).toBe(200);
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM tasks").get()).toMatchObject({ total: 1 });
    } finally { sqlite.close(); }
  });

  it("permite adicionar e depois remover o link de uma tarefa já existente", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertUser(sqlite, "user-1");
      sqlite.prepare("INSERT INTO tasks (id, title, status, priority) VALUES ('task-1', 'Tarefa', 'todo', 'normal')").run();
      const env = buildEnv(sqlite);

      const addRequest = new Request("https://example.test/api/tasks/task-1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ linkUrl: "https://drive.google.com/drive/folders/xyz" }) });
      await updateTask(addRequest, env, { id: "user-1" } as SessionUser, "task-1");
      expect((sqlite.prepare("SELECT link_url AS linkUrl FROM tasks WHERE id = 'task-1'").get() as { linkUrl: string }).linkUrl).toBe("https://drive.google.com/drive/folders/xyz");

      const clearRequest = new Request("https://example.test/api/tasks/task-1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ linkUrl: "" }) });
      await updateTask(clearRequest, env, { id: "user-1" } as SessionUser, "task-1");
      expect((sqlite.prepare("SELECT link_url AS linkUrl FROM tasks WHERE id = 'task-1'").get() as { linkUrl: string | null }).linkUrl).toBeNull();
    } finally { sqlite.close(); }
  });
});
