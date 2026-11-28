import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createProcess, getProcess, listTaskProcessOptions, updateProcess } from "./processes";
import { createTask } from "./tasks";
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
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql", "0037_legal_process_type.sql", "0039_legal_referrals.sql", "0042_tasks_link_url.sql", "0047_task_idempotency.sql", "0052_process_client_origin.sql", "0080_task_history_and_protocol_team.sql", "0083_publication_task_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

describe("tarefa inicial do cadastro de processo", () => {
  it("salva processo e tarefa inicial no mesmo lote e retorna a confirmação", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Kariny", "kariny@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1", name: "Kariny" } as SessionUser;
      const response = await createProcess(new Request("https://example.test/api/processes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Processo com tarefa inicial",
          initialTaskTitle: "Conferir providência inicial",
          initialTaskAssigneeId: "user-1",
          initialTaskPriority: "high",
          initialTaskDueAt: "2026-11-01",
          parties: [],
        }),
      }), env, user);

      expect(response.status).toBe(200);
      const result = await response.json() as { processId: string; initialTaskCreated: boolean };
      expect(result.initialTaskCreated).toBe(true);
      expect(sqlite.prepare("SELECT title, process_id AS processId, status, priority, assignee_id AS assigneeId, created_by AS createdBy, due_at AS dueAt FROM tasks WHERE process_id = ?").get(result.processId))
        .toMatchObject({ title: "Conferir providência inicial", processId: result.processId, status: "todo", priority: "high", assigneeId: "user-1", createdBy: "user-1", dueAt: "2026-11-01T00:00:00.000Z" });
      expect(sqlite.prepare("SELECT action, entity_type AS entityType FROM audit_logs WHERE entity_id = ? ORDER BY created_at").all(result.processId)).toEqual([{ action: "process.create", entityType: "legal_process" }]);
      expect(sqlite.prepare("SELECT action, entity_type AS entityType FROM audit_logs WHERE entity_type = 'task' ORDER BY created_at").all()).toEqual([{ action: "task.create", entityType: "task" }]);

      const detail = await getProcess(env, result.processId);
      expect((await detail.json() as { process: { tasks: Array<{ title: string }> } }).process.tasks).toEqual([{ title: "Conferir providência inicial", description: null, status: "todo", priority: "high", dueAt: "2026-11-01T00:00:00.000Z", assigneeName: "Kariny", createdByName: "Kariny", creationSource: null, id: expect.any(String) }]);
    } finally { sqlite.close(); }
  });

  it("atualiza o processo e permite criar uma nova tarefa vinculada sem duplicação", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Kariny", "kariny@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1", name: "Kariny" } as SessionUser;
      const created = await createProcess(new Request("https://example.test/api/processes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Processo antes da edição", parties: [], lawyerIds: [] }),
      }), env, user);
      const { processId } = await created.json() as { processId: string };

      const updated = await updateProcess(new Request("https://example.test/api/processes/" + processId, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Processo editado", parties: [], lawyerIds: [] }),
      }), env, user, processId);
      expect(updated.status).toBe(200);
      const options = await listTaskProcessOptions(env, new URL("https://example.test/api/tasks/process-options?q=Processo%20editado"));
      expect(await options.json()).toEqual({ processes: [{ id: processId, internalCode: expect.any(String), cnjNumber: null, title: "Processo editado" }] });

      const taskPayload = { title: "Revisar processo editado", processId: "outro-processo", priority: "normal", idempotencyKey: "edit-task-process-1" };
      const firstTask = await createTask(new Request("https://example.test/api/processes/" + processId + "/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(taskPayload),
      }), env, user, processId);
      const secondTask = await createTask(new Request("https://example.test/api/processes/" + processId + "/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(taskPayload),
      }), env, user, processId);
      expect(firstTask.status).toBe(201);
      expect(secondTask.status).toBe(200);
      expect((await getProcess(env, processId).then((response) => response.json()) as { process: { title: string; tasks: Array<{ id: string; title: string }> } }).process).toMatchObject({
        title: "Processo editado",
        tasks: [{ title: "Revisar processo editado" }],
      });
      expect(sqlite.prepare("SELECT COUNT(*) AS count FROM tasks WHERE process_id = ?").get(processId)).toMatchObject({ count: 1 });
    } finally { sqlite.close(); }
  });

  it("vincula ao processo único do cliente o encaminhamento jurídico que já existia", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Kariny", "kariny@example.test", "hash", "salt");
      sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES ('contact-1', '5592999999999', 'Gerdson')").run();
      sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES ('conversation-1', 'contact-1')").run();
      sqlite.prepare("INSERT INTO tasks (id, contact_id, conversation_id, title, status, priority) VALUES ('task-1', 'contact-1', 'conversation-1', 'Dar entrada no processo — Gerdson', 'todo', 'high')").run();
      sqlite.prepare("INSERT INTO legal_referrals (id, conversation_id, contact_id, task_id, status, created_by) VALUES ('ref-1', 'conversation-1', 'contact-1', 'task-1', 'pending', 'user-1')").run();
      const env = buildEnv(sqlite);
      const response = await createProcess(new Request("https://example.test/api/processes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Processo do Gerdson", parties: [{ name: "Gerdson", role: "client", contactId: "contact-1" }] }),
      }), env, { id: "user-1", name: "Kariny" } as SessionUser);
      const { processId } = await response.json() as { processId: string };

      expect(sqlite.prepare("SELECT process_id AS processId FROM tasks WHERE id = 'task-1'").get()).toMatchObject({ processId });
    } finally { sqlite.close(); }
  });
});
