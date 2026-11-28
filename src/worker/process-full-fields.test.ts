import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createProcess, getProcess, updateProcess } from "./processes";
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
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql", "0037_legal_process_type.sql", "0039_legal_referrals.sql", "0052_process_client_origin.sql", "0053_process_hierarchy_index.sql", "0054_process_drafts.sql", "0080_task_history_and_protocol_team.sql", "0083_publication_task_origin.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

describe("todos os campos do modal 'Novo processo' são gravados no banco", () => {
  it("persiste cada campo da identificação, classificação, partes, fases e observações preenchido no formulário", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Responsável Operacional", "resp@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      // Mirrors exactly the body ProcessesPage.submit() sends: { ...form, cnjNumber: form.cnjNumber || null, parties: processParties(form) }
      const body = {
        title: "Ação de cobrança — Cliente Teste",
        cnjNumber: "0000001-23.2026.8.04.0001",
        protocolNumber: "PROT-9988",
        nature: "judicial",
        legalArea: "Cível",
        actionGroup: "Obrigações",
        actionType: "Cobrança",
        processType: "consumer",
        processTypeDetails: { supplier: "Financeira Exemplo S.A." },
        subject: "Cobrança indevida",
        phase: "Conhecimento",
        stage: "Instrução",
        situation: "Aguardando sentença",
        court: "TJAM",
        branch: "Cível",
        comarca: "Manaus",
        courtDivision: "3ª Vara Cível",
        courtBody: "3ª Vara Cível de Manaus",
        instance: "1º grau",
        distributionDate: "2026-01-10",
        filingDate: "2026-01-15",
        requestDate: "2026-01-05",
        status: "active",
        responsibleUserId: "user-1",
        lawyerIds: ["lawyer-kariny-rodrigues"],
        clientParty: "João da Silva",
        clientDocument: "111.444.777-35",
        clientOrigin: "person_referral",
        clientReferrerName: "Maria de Souza",
        activeParty: "João da Silva",
        passiveParty: "Financeira Exemplo S.A.",
        thirdParties: "Testemunha Um\nTestemunha Dois",
        notes: "Nota visível para a equipe.",
        internalNotes: "Nota interna restrita.",
      };
      const parties = [
        { name: body.clientParty, role: "client", document: body.clientDocument },
        { name: body.activeParty, role: "active" },
        { name: body.passiveParty, role: "passive" },
        { name: "Testemunha Um", role: "third_party" },
        { name: "Testemunha Dois", role: "third_party" },
      ];

      const request = new Request("https://example.test/api/processes", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, parties }),
      });
      const response = await createProcess(request, env, user);
      expect(response.status).toBe(200);
      const created = await response.json() as { processId: string };

      const row = sqlite.prepare("SELECT * FROM legal_processes WHERE id = ?").get(created.processId) as Record<string, unknown>;
      expect(row.title).toBe(body.title);
      expect(row.normalized_cnj).toBe("00000012320268040001");
      expect(row.protocol_number).toBe(body.protocolNumber);
      expect(row.nature).toBe(body.nature);
      expect(row.legal_area).toBe(body.legalArea);
      expect(row.action_group).toBe(body.actionGroup);
      expect(row.action_type).toBe(body.actionType);
      expect(row.process_type).toBe(body.processType);
      expect(JSON.parse(row.process_type_details_json as string)).toEqual(body.processTypeDetails);
      expect(row.subject).toBe(body.subject);
      expect(row.phase).toBe(body.phase);
      expect(row.stage).toBe(body.stage);
      expect(row.situation).toBe(body.situation);
      expect(row.court).toBe(body.court);
      expect(row.branch).toBe(body.branch);
      expect(row.comarca).toBe(body.comarca);
      expect(row.court_division).toBe(body.courtDivision);
      expect(row.court_body).toBe(body.courtBody);
      expect(row.instance).toBe(body.instance);
      expect(row.distribution_date).toBe(body.distributionDate);
      expect(row.filing_date).toBe(body.filingDate);
      expect(row.request_date).toBe(body.requestDate);
      expect(row.status).toBe(body.status);
      expect(row.responsible_user_id).toBe(body.responsibleUserId);
      expect(row.client_origin).toBe(body.clientOrigin);
      expect(row.client_referrer_name).toBe(body.clientReferrerName);
      expect(row.notes).toBe(body.notes);
      expect(row.internal_notes).toBe(body.internalNotes);

      const partyRows = sqlite.prepare("SELECT name, role, document FROM process_parties WHERE process_id = ? ORDER BY role, name").all(created.processId) as Array<{ name: string; role: string; document: string | null }>;
      expect(partyRows).toHaveLength(5);
      expect(partyRows.find((item) => item.role === "client")).toMatchObject({ name: body.clientParty, document: body.clientDocument });
      expect(partyRows.find((item) => item.role === "active")).toMatchObject({ name: body.activeParty });
      expect(partyRows.find((item) => item.role === "passive")).toMatchObject({ name: body.passiveParty });
      expect(partyRows.filter((item) => item.role === "third_party").map((item) => item.name).sort()).toEqual(["Testemunha Dois", "Testemunha Um"]);

      const lawyerRows = sqlite.prepare("SELECT lawyer_id AS lawyerId, relation_type AS relationType FROM process_lawyers WHERE process_id = ?").all(created.processId);
      expect(lawyerRows).toEqual([{ lawyerId: "lawyer-kariny-rodrigues", relationType: "primary" }]);

      // Also confirm the GET endpoint (used by the edit modal) reads every field back, not just the raw row.
      const getResponse = await getProcess(env, created.processId);
      expect(getResponse.status).toBe(200);
      const detail = (await getResponse.json() as { process: Record<string, unknown> }).process;
      expect(detail).toMatchObject({
        title: body.title, cnjNumber: "0000001-23.2026.8.04.0001", protocolNumber: body.protocolNumber, nature: body.nature,
        legalArea: body.legalArea, actionGroup: body.actionGroup, actionType: body.actionType, processType: body.processType,
        processTypeDetails: body.processTypeDetails, subject: body.subject, phase: body.phase, stage: body.stage, situation: body.situation,
        court: body.court, branch: body.branch, comarca: body.comarca, courtDivision: body.courtDivision, courtBody: body.courtBody,
        instance: body.instance, distributionDate: body.distributionDate, filingDate: body.filingDate, requestDate: body.requestDate,
        status: body.status, responsibleUserId: body.responsibleUserId, clientOrigin: body.clientOrigin, clientReferrerName: body.clientReferrerName, notes: body.notes, internalNotes: body.internalNotes,
      });

      const clearProtocolResponse = await updateProcess(new Request("https://example.test/api/processes/" + created.processId, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ protocolNumber: "", parties: [], lawyerIds: [] }),
      }), env, user, created.processId);
      expect(clearProtocolResponse.status).toBe(200);
      expect(sqlite.prepare("SELECT protocol_number AS protocolNumber FROM legal_processes WHERE id = ?").get(created.processId))
        .toMatchObject({ protocolNumber: null });
    } finally { sqlite.close(); }
  });

  it("exige o nome quando a origem é indicação de pessoa e rejeita origens desconhecidas", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Responsável Operacional", "resp@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const request = (clientOrigin: string, clientReferrerName?: string) => new Request("https://example.test/api/processes", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Processo de validação", clientOrigin, clientReferrerName, parties: [], lawyerIds: [] }),
      });

      await expect(createProcess(request("person_referral"), env, user)).rejects.toThrow("Informe o nome da pessoa que indicou o cliente.");
      await expect(createProcess(request("youtube", "Pessoa"), env, user)).rejects.toThrow("Origem do cliente inválida.");
      expect((await createProcess(request("facebook"), env, user)).status).toBe(200);
    } finally { sqlite.close(); }
  });

  it("vincula multiplos recursos ao mesmo processo principal e rejeita ciclos", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Responsavel Operacional", "resp@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1", name: "Responsavel Operacional" } as SessionUser;
      const create = (body: Record<string, unknown>) => createProcess(new Request("https://example.test/api/processes", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ parties: [], lawyerIds: [], ...body }),
      }), env, user);

      const principalResponse = await create({ title: "Processo principal" });
      const principalId = (await principalResponse.json() as { processId: string }).processId;
      const firstResourceId = (await (await create({ title: "Agravo de instrumento", originProcessId: principalId })).json() as { processId: string }).processId;
      const secondResourceId = (await (await create({ title: "Agravo interno", originProcessId: principalId })).json() as { processId: string }).processId;

      const principalDetail = await getProcess(env, principalId);
      expect((await principalDetail.json() as { process: { childProcesses: Array<{ id: string }> } }).process.childProcesses.map((item) => item.id).sort())
        .toEqual([firstResourceId, secondResourceId].sort());
      expect(sqlite.prepare("SELECT origin_process_id AS originProcessId FROM legal_processes WHERE id = ?").get(firstResourceId))
        .toEqual({ originProcessId: principalId });

      const resourceDetail = await getProcess(env, firstResourceId);
      expect(await resourceDetail.json()).toMatchObject({ process: { originProcessId: principalId, originProcessInternalCode: expect.any(String), childProcesses: [] } });

      await expect(updateProcess(new Request("https://example.test/api/processes/" + principalId, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Processo principal", originProcessId: firstResourceId, parties: [], lawyerIds: [] }),
      }), env, user, principalId)).rejects.toThrow("ciclo");
      await expect(updateProcess(new Request("https://example.test/api/processes/" + firstResourceId, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Agravo de instrumento", originProcessId: firstResourceId, parties: [], lawyerIds: [] }),
      }), env, user, firstResourceId)).rejects.toThrow("ciclo");
      await expect(create({ title: "Recurso sem principal", originProcessId: "processo-inexistente" })).rejects.toThrow(/Processo principal/);
    } finally { sqlite.close(); }
  });
});
