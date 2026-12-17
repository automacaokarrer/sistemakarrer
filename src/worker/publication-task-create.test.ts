import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createPublicationTask } from "./publications";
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
  const DB = {
    prepare,
    batch: async (statements: Array<{ query: string; values: unknown[] }>) => {
      sqlite.exec("BEGIN");
      try {
        for (const statement of statements) sqlite.prepare(statement.query).run(...statement.values as []);
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
      return [];
    },
  };
  return { DB } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0114_publication_found_by.sql", "0026_process_management.sql", "0046_publication_task_idempotency.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

describe("criação de tarefa pela Central de Intimações", () => {
  it("grava a tarefa e o vínculo com a publicação no mesmo lote", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-1', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, original_text, processing_status) VALUES ('pub-1', 'hash-1', 'Texto da publicação.', 'needs_review')").run();
      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/publications/pub-1/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Acompanhar providência", priority: "normal", assigneeId: null, dueAt: null }),
      });

      const response = await createPublicationTask(request, env, { id: "user-1", role: "admin" } as SessionUser, "pub-1");
      expect(response.status).toBe(201);
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM tasks").get()).toMatchObject({ total: 1 });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM publication_tasks WHERE publication_id = 'pub-1'").get()).toMatchObject({ total: 1 });
      expect(sqlite.prepare("SELECT observation FROM publication_actions WHERE publication_id = 'pub-1'").get()).toMatchObject({ observation: "Tarefa criada e vinculada à publicação. Saiu de 'Novas' para 'Em andamento'." });
    } finally { sqlite.close(); }
  });

  it("tira a publicação da aba 'Novas' ao criar a tarefa, sem depender da tarefa estar concluída", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-1', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, original_text, processing_status) VALUES ('pub-1', 'hash-1', 'Texto da publicação.', 'needs_review')").run();
      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/publications/pub-1/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Acompanhar providência", priority: "normal", assigneeId: null, dueAt: null }),
      });

      await createPublicationTask(request, env, { id: "user-1", role: "admin" } as SessionUser, "pub-1");
      const row = sqlite.prepare("SELECT operational_status AS operationalStatus FROM judicial_publications WHERE id = 'pub-1'").get() as { operationalStatus: string };
      expect(row.operationalStatus).toBe("action_started");

      const task = sqlite.prepare("SELECT status FROM tasks WHERE process_id IS NULL").get() as { status: string };
      expect(task.status).toBe("todo");
    } finally { sqlite.close(); }
  });

  it("não regride uma publicação que já estava mais adiantada que 'new'", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-1', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, original_text, processing_status, operational_status) VALUES ('pub-1', 'hash-1', 'Texto da publicação.', 'needs_review', 'in_analysis')").run();
      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/publications/pub-1/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Acompanhar providência", priority: "normal", assigneeId: null, dueAt: null }),
      });

      await createPublicationTask(request, env, { id: "user-1", role: "admin" } as SessionUser, "pub-1");
      const row = sqlite.prepare("SELECT operational_status AS operationalStatus FROM judicial_publications WHERE id = 'pub-1'").get() as { operationalStatus: string };
      expect(row.operationalStatus).toBe("in_analysis");
    } finally { sqlite.close(); }
  });

  it("é idempotente e confirma o prazo no mesmo lote da tarefa", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-1', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, original_text, processing_status) VALUES ('pub-1', 'hash-1', 'Texto da publicação.', 'needs_review')").run();
      sqlite.prepare("INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status) VALUES ('deadline-1', 'pub-1', 'critical', '2026-11-20', 'suggested')").run();
      const env = buildEnv(sqlite);
      const makeRequest = () => new Request("https://example.test/api/publications/pub-1/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Contrarrazões", priority: "high", assigneeId: null, dueAt: "2026-11-20T13:00:00.000Z", idempotencyKey: "direct-task-1", deadlineId: "deadline-1", deadlineDueOn: "2026-11-20", confirmDeadline: true }),
      });

      const first = await createPublicationTask(makeRequest(), env, { id: "user-1", role: "admin" } as SessionUser, "pub-1");
      const second = await createPublicationTask(makeRequest(), env, { id: "user-1", role: "admin" } as SessionUser, "pub-1");
      expect(first.status).toBe(201);
      expect(second.status).toBe(200);
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM tasks").get()).toMatchObject({ total: 1 });
      expect(sqlite.prepare("SELECT status, due_on AS dueOn FROM publication_deadlines WHERE id = 'deadline-1'").get()).toMatchObject({ status: "confirmed", dueOn: "2026-11-20" });
    } finally { sqlite.close(); }
  });

  it("recusa prazo inválido e responsável inativo antes de gravar a tarefa", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, active) VALUES ('user-1', 'Kariny', 'kariny@karrer.test', 'hash', 'salt', 1), ('inactive-1', 'Inativo', 'inativo@karrer.test', 'hash', 'salt', 0)").run();
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, original_text, processing_status) VALUES ('pub-1', 'hash-1', 'Texto da publicação.', 'needs_review')").run();
      const env = buildEnv(sqlite);
      const makeRequest = (body: Record<string, unknown>) => new Request("https://example.test/api/publications/pub-1/tasks", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Acompanhar providência", ...body }),
      });

      await expect(createPublicationTask(makeRequest({ dueAt: "prazo-invalido" }), env, { id: "user-1", role: "admin" } as SessionUser, "pub-1")).rejects.toThrow("Prazo da tarefa inválido.");
      await expect(createPublicationTask(makeRequest({ assigneeId: "inactive-1" }), env, { id: "user-1", role: "admin" } as SessionUser, "pub-1")).rejects.toThrow("Responsável da tarefa não encontrado ou está inativo.");
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM tasks").get()).toMatchObject({ total: 0 });
    } finally { sqlite.close(); }
  });
});
