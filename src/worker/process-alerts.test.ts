import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { processAlerts } from "./processes";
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
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0052_process_client_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

function inDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function insertUser(sqlite: DatabaseSync, id: string): void {
  sqlite.prepare("INSERT OR IGNORE INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, 'hash', 'salt')").run(id, `Usuário ${id}`, `${id}@karrer.test`);
}

function insertProcess(sqlite: DatabaseSync, id: string, title: string, responsibleUserId: string | null): void {
  if (responsibleUserId) insertUser(sqlite, responsibleUserId);
  sqlite.prepare(`INSERT INTO legal_processes (id, internal_code, title, responsible_user_id) VALUES (?, ?, ?, ?)`).run(id, `KRR-${id}`, title, responsibleUserId);
}

function insertPublication(sqlite: DatabaseSync, id: string, processId: string, status = "new"): void {
  sqlite.prepare(`INSERT INTO judicial_publications (id, content_hash, original_text, process_id, operational_status) VALUES (?, ?, ?, ?, ?)`)
    .run(id, `hash-${id}`, "Texto da publicação.", processId, status);
}

function insertLegalDeadline(sqlite: DatabaseSync, publicationId: string, dueOn: string, status = "confirmed"): void {
  sqlite.prepare(`INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status) VALUES (?, ?, 'legal', ?, ?)`)
    .run(`deadline-${publicationId}`, publicationId, dueOn, status);
}

describe("alertas de intimações urgentes por processo (/api/processes/alerts)", () => {
  it("só mostra intimações de processos onde o usuário é o responsável direto", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertProcess(sqlite, "proc-mine", "Processo do usuário", "user-1");
      insertProcess(sqlite, "proc-other", "Processo de outra pessoa", "user-2");
      insertPublication(sqlite, "pub-mine", "proc-mine");
      insertPublication(sqlite, "pub-other", "proc-other");
      insertLegalDeadline(sqlite, "pub-mine", inDays(1));
      insertLegalDeadline(sqlite, "pub-other", inDays(1));

      const env = buildEnv(sqlite);
      const result = await (await processAlerts(env, { id: "user-1" } as SessionUser)).json() as { alerts: Array<{ publicationId: string }> };
      expect(result.alerts.map((alert) => alert.publicationId)).toEqual(["pub-mine"]);
    } finally { sqlite.close(); }
  });

  it("também considera o advogado principal vinculado ao processo", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertProcess(sqlite, "proc-1", "Processo com advogado principal", null);
      insertUser(sqlite, "user-1");
      sqlite.prepare(`INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier, user_id) VALUES ('lawyer-1', 'Advogada Teste', '1234', 'AM', 'am1234', 'user-1')`).run();
      sqlite.prepare(`INSERT INTO process_lawyers (process_id, lawyer_id, relation_type) VALUES ('proc-1', 'lawyer-1', 'primary')`).run();
      insertPublication(sqlite, "pub-1", "proc-1");
      insertLegalDeadline(sqlite, "pub-1", inDays(0));

      const env = buildEnv(sqlite);
      const result = await (await processAlerts(env, { id: "user-1" } as SessionUser)).json() as { alerts: Array<{ publicationId: string; urgencyLevel: string }> };
      expect(result.alerts).toMatchObject([{ publicationId: "pub-1", urgencyLevel: "prioritario" }]);
    } finally { sqlite.close(); }
  });

  it("ignora prazos confortáveis (médio) e publicações já concluídas", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertProcess(sqlite, "proc-1", "Processo", "user-1");
      insertPublication(sqlite, "pub-medio", "proc-1");
      insertLegalDeadline(sqlite, "pub-medio", inDays(20));
      insertPublication(sqlite, "pub-completed", "proc-1", "completed");
      insertLegalDeadline(sqlite, "pub-completed", inDays(0));

      const env = buildEnv(sqlite);
      const result = await (await processAlerts(env, { id: "user-1" } as SessionUser)).json() as { alerts: unknown[] };
      expect(result.alerts).toEqual([]);
    } finally { sqlite.close(); }
  });
});
