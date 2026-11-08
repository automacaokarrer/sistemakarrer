import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createProcess, listProcesses, processesReport } from "./processes";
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
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql", "0037_legal_process_type.sql", "0039_legal_referrals.sql", "0052_process_client_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

async function seed(env: AppEnv, user: SessionUser) {
  const alpha = await createProcess(new Request("https://example.test/api/processes", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Ação de cobrança Alpha", status: "active", processType: "consumer", phase: "Conhecimento", stage: "Petição inicial", situation: "Em andamento", responsibleUserId: user.id, cnjNumber: "0000001-23.2026.8.04.0001", parties: [{ name: "Ana Paula Souza", role: "client" }] }),
  }), env, user).then((response) => response.json() as Promise<{ processId: string; internalCode: string }>);
  const beta = await createProcess(new Request("https://example.test/api/processes", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Reclamação trabalhista Beta", status: "archived", processType: "labor", parties: [{ name: "Bruno Lima", role: "client" }] }),
  }), env, user).then((response) => response.json() as Promise<{ processId: string; internalCode: string }>);
  return { alpha, beta };
}

describe("relatório de processos", () => {
  it("inclui processos arquivados quando nenhum status é informado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      await seed(env, user);

      const allResponse = await listProcesses(env, new URL("https://example.test/api/processes?limit=50"));
      const allBody = await allResponse.json() as { processes: Array<{ status: string }>; pagination: { total: number } };
      expect(allBody.pagination.total).toBe(2);
      expect(allBody.processes.map((process) => process.status).sort()).toEqual(["active", "archived"]);

      const archivedResponse = await listProcesses(env, new URL("https://example.test/api/processes?status=archived&limit=50"));
      const archivedBody = await archivedResponse.json() as { processes: Array<{ status: string }> };
      expect(archivedBody.processes).toHaveLength(1);
      expect(archivedBody.processes[0].status).toBe("archived");
    } finally { sqlite.close(); }
  });

  it("faz busca global por nome, parte, CPF e telefone na listagem", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuario de teste", "test@example.test", "hash", "salt");
      sqlite.prepare("INSERT INTO contacts (id, phone, phone2, name, cpf) VALUES (?, ?, ?, ?, ?)")
        .run("contact-global", "5592999887766", "559298887766", "Cliente Global", "12345678901");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const created = await createProcess(new Request("https://example.test/api/processes", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Processo de busca global",
          status: "active",
          responsibleUserId: user.id,
          parties: [
            { name: "Cliente Global", role: "client", contactId: "contact-global", document: "123.456.789-01" },
            { name: "Parte Contraria", role: "passive" },
          ],
        }),
      }), env, user).then((response) => response.json() as Promise<{ processId: string }>);

      const search = async (value: string) => {
        const response = await listProcesses(env, new URL(`https://example.test/api/processes?q=${encodeURIComponent(value)}&limit=50`));
        const body = await response.json() as { processes: Array<{ id: string }>; pagination: { total: number } };
        expect(body.pagination.total).toBe(1);
        expect(body.processes.map((process) => process.id)).toEqual([created.processId]);
      };

      await search("Cliente Global");
      await search("Parte Contraria");
      await search("123.456.789-01");
      await search("(92) 99988-7766");
    } finally { sqlite.close(); }
  });

  it("filtra por código interno e devolve só os processos daquele código", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const { alpha } = await seed(env, user);

      const response = await processesReport(env, new URL(`https://example.test/api/processes/report?code=${encodeURIComponent(alpha.internalCode)}`));
      expect(response.status).toBe(200);
      const body = await response.json() as { total: number; processes: Array<{ internalCode: string }> };
      expect(body.total).toBe(1);
      expect(body.processes).toHaveLength(1);
      expect(body.processes[0].internalCode).toBe(alpha.internalCode);
    } finally { sqlite.close(); }
  });

  it("filtra por uma seleção explícita de processos (checklist do relatório)", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const { alpha, beta } = await seed(env, user);

      const response = await processesReport(env, new URL(`https://example.test/api/processes/report?processIds=${alpha.processId},${beta.processId}`));
      const body = await response.json() as { total: number; processes: Array<{ id: string }> };
      expect(body.total).toBe(2);
      expect(body.processes.map((process) => process.id).sort()).toEqual([alpha.processId, beta.processId].sort());

      const singleResponse = await processesReport(env, new URL(`https://example.test/api/processes/report?processIds=${alpha.processId}`));
      const singleBody = await singleResponse.json() as { total: number; processes: Array<{ id: string }> };
      expect(singleBody.total).toBe(1);
      expect(singleBody.processes[0].id).toBe(alpha.processId);
    } finally { sqlite.close(); }
  });

  it("filtra pelo número do processo (CNJ) tanto formatado quanto só com dígitos", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      await seed(env, user);

      const byDigits = await processesReport(env, new URL("https://example.test/api/processes/report?cnjNumber=00000012320268040001"));
      const byDigitsBody = await byDigits.json() as { total: number };
      expect(byDigitsBody.total).toBe(1);

      const byFormatted = await processesReport(env, new URL(`https://example.test/api/processes/report?cnjNumber=${encodeURIComponent("0000001-23.2026.8.04.0001")}`));
      const byFormattedBody = await byFormatted.json() as { total: number };
      expect(byFormattedBody.total).toBe(1);
    } finally { sqlite.close(); }
  });

  it("filtra por parte e por status, e agrega por status/tipo/responsável", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const { alpha } = await seed(env, user);
      const latestMovementAt = new Date(Date.now() + 60_000).toISOString();
      sqlite.prepare("INSERT INTO process_timeline (id, process_id, event_type, title, description, source, happened_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run("timeline-1", alpha.processId, "updated", "Petição protocolada", "Documentos recebidos.", "judicial", latestMovementAt, "user-1");

      const byParty = await processesReport(env, new URL("https://example.test/api/processes/report?party=bruno"));
      const byPartyBody = await byParty.json() as { total: number; processes: Array<{ clientNames: string | null }> };
      expect(byPartyBody.total).toBe(1);
      expect(byPartyBody.processes[0].clientNames).toBe("Bruno Lima");

      const all = await processesReport(env, new URL("https://example.test/api/processes/report"));
      const allBody = await all.json() as {
        total: number;
        byStatus: Array<{ status: string; total: number }>;
        byProcessType: Array<{ processType: string; total: number }>;
        byResponsible: Array<{ responsibleUserName: string; total: number }>;
        byPhase: Array<{ phase: string; total: number }>;
        bySituation: Array<{ situation: string; total: number }>;
        movements: Array<{ title: string; source: string; processTitle: string }>;
        processes: Array<{ phase: string | null; stage: string | null; situation: string | null; latestMovementTitle: string | null; movementCount: number }>;
      };
      expect(allBody.total).toBe(2);
      expect(allBody.byStatus.sort((a, b) => a.status.localeCompare(b.status))).toEqual([
        { status: "active", total: 1 },
        { status: "archived", total: 1 },
      ]);
      expect(allBody.byProcessType.find((item) => item.processType === "consumer")).toMatchObject({ total: 1 });
      expect(allBody.byResponsible.find((item) => item.responsibleUserName === "Usuário de teste")).toMatchObject({ total: 1 });
      expect(allBody.byResponsible.find((item) => item.responsibleUserName === "Sem responsável")).toMatchObject({ total: 1 });
      expect(allBody.byPhase.find((item) => item.phase === "Conhecimento")).toMatchObject({ total: 1 });
      expect(allBody.bySituation.find((item) => item.situation === "Em andamento")).toMatchObject({ total: 1 });
      expect(allBody.movements).toContainEqual(expect.objectContaining({ title: "Petição protocolada", source: "judicial", processTitle: "Ação de cobrança Alpha" }));
      expect(allBody.processes.find((item) => item.phase === "Conhecimento")).toMatchObject({ stage: "Petição inicial", situation: "Em andamento", latestMovementTitle: "Petição protocolada", movementCount: 2 });

      const onlyActive = await processesReport(env, new URL("https://example.test/api/processes/report?status=active"));
      const onlyActiveBody = await onlyActive.json() as { total: number };
      expect(onlyActiveBody.total).toBe(1);

      const onlyKnowledge = await processesReport(env, new URL("https://example.test/api/processes/report?phase=Conhecimento&situation=Em%20andamento&updatedFrom=2026-10-01"));
      const onlyKnowledgeBody = await onlyKnowledge.json() as { total: number; movements: Array<{ title: string }> };
      expect(onlyKnowledgeBody.total).toBe(1);
      expect(onlyKnowledgeBody.movements[0].title).toBe("Petição protocolada");
    } finally { sqlite.close(); }
  });
});
