import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { linkPublicationProcess } from "./publications";
import { createProcess } from "./processes";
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
  return {
    DB: {
      prepare,
      batch: async (statements: Array<{ query: string; values: unknown[] }>) => {
        sqlite.exec("BEGIN");
        try {
          for (const statement of statements) sqlite.prepare(statement.query).run(...statement.values as []);
          sqlite.exec("COMMIT");
        } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
      },
    },
    CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) },
  } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0114_publication_found_by.sql", "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql", "0037_legal_process_type.sql", "0052_process_client_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

function insertUser(sqlite: DatabaseSync, id: string): void {
  sqlite.prepare("INSERT OR IGNORE INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, 'hash', 'salt')").run(id, `Usuário ${id}`, `${id}@karrer.test`);
}

function insertPublicationWithTask(sqlite: DatabaseSync, publicationId: string, taskId: string, cnjNumber: string | null = null): void {
  sqlite.prepare(`INSERT INTO judicial_publications (id, content_hash, original_text, cnj_number) VALUES (?, ?, ?, ?)`)
    .run(publicationId, `hash-${publicationId}`, "Texto da publicação.", cnjNumber);
  sqlite.prepare(`INSERT INTO tasks (id, title, status, priority) VALUES (?, ?, 'todo', 'normal')`).run(taskId, `Tarefa ${taskId}`);
  sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, ?)").run(publicationId, taskId);
}

describe("tarefas acompanham o vínculo entre intimação e processo feito depois da tarefa existir", () => {
  it("vincular manualmente uma intimação a um processo propaga para a tarefa já existente", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertUser(sqlite, "user-1");
      insertPublicationWithTask(sqlite, "pub-1", "task-1");
      sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title) VALUES ('proc-1', 'KRR-0001', 'Processo do cliente')").run();

      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/publications/pub-1/process", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ processId: "proc-1" }) });
      await linkPublicationProcess(request, env, { id: "user-1", role: "admin" } as SessionUser, "pub-1");

      const task = sqlite.prepare("SELECT process_id AS processId FROM tasks WHERE id = 'task-1'").get() as { processId: string | null };
      expect(task.processId).toBe("proc-1");
    } finally { sqlite.close(); }
  });

  it("cadastrar um processo e vincular intimações orfãs por CNJ propaga para as tarefas dessas intimações", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertUser(sqlite, "user-1");
      insertPublicationWithTask(sqlite, "pub-1", "task-1", "0000037-15.2018.8.04.0001");

      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/processes", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Ação de cobrança", cnjNumber: "0000037-15.2018.8.04.0001" }),
      });
      const response = await createProcess(request, env, { id: "user-1" } as SessionUser);
      const created = await response.json() as { processId: string };

      const task = sqlite.prepare("SELECT process_id AS processId FROM tasks WHERE id = 'task-1'").get() as { processId: string | null };
      expect(task.processId).toBe(created.processId);
    } finally { sqlite.close(); }
  });
});
