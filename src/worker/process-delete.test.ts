import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { HttpError } from "./http";
import { createProcess, deleteProcess } from "./processes";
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
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql", "0037_legal_process_type.sql", "0052_process_client_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

describe("exclusão de processo (botão 'Excluir processo' na ficha)", () => {
  it("remove o processo e seus vínculos próprios, mas apenas desvincula tarefas e eventos ligados a ele", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Responsável", "resp@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      const createRequest = new Request("https://example.test/api/processes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Processo cadastrado errado", status: "active", parties: [{ name: "Fulano de Tal", role: "client" }] }),
      });
      const createResponse = await createProcess(createRequest, env, user);
      const created = await createResponse.json() as { processId: string };
      const processId = created.processId;

      sqlite.prepare("INSERT INTO tasks (id, title, status, priority, process_id, created_at, updated_at) VALUES (?, 'Tarefa vinculada', 'todo', 'normal', ?, datetime('now'), datetime('now'))")
        .run("task-1", processId);

      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM process_parties WHERE process_id = ?").get(processId)).toMatchObject({ total: 1 });

      const deleteResponse = await deleteProcess(env, user, processId);
      expect(deleteResponse.status).toBe(200);

      expect(sqlite.prepare("SELECT * FROM legal_processes WHERE id = ?").get(processId)).toBeUndefined();
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM process_parties WHERE process_id = ?").get(processId)).toMatchObject({ total: 0 });

      const task = sqlite.prepare("SELECT process_id AS processId FROM tasks WHERE id = 'task-1'").get() as { processId: string | null };
      expect(task.processId).toBeNull();

      const auditRow = sqlite.prepare("SELECT action, entity_type AS entityType FROM audit_logs WHERE entity_id = ? ORDER BY created_at DESC LIMIT 1").get(processId) as { action: string; entityType: string };
      expect(auditRow.action).toBe("process.delete");
      expect(auditRow.entityType).toBe("legal_process");
    } finally { sqlite.close(); }
  });

  it("rejeita a exclusão de um processo que não existe", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Responsável", "resp@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      await expect(deleteProcess(env, user, "processo-inexistente")).rejects.toThrow(HttpError);
    } finally { sqlite.close(); }
  });
});
