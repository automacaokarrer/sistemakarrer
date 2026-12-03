import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { legalReferralHistory, listLegalReferrals, updateLegalReferral } from "./legal-referrals";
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
  for (const migration of ["0001_initial.sql", "0004_user_profiles.sql", "0006_conversation_waiting.sql", "0011_luna_conversation_control.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0034_conversation_assignment_events.sql", "0039_legal_referrals.sql", "0064_zapi_channel_threads.sql", "0077_legal_referral_protocol.sql", "0087_contract_events.sql", "0093_legal_protocol_client_notice.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
  sqlite.exec(`CREATE TRIGGER test_conversation_channel AFTER INSERT ON conversations
    BEGIN INSERT OR IGNORE INTO conversation_channels (id, conversation_id, contact_id, instance_ref) VALUES (NEW.id, NEW.id, NEW.contact_id, 'env-default'); END;`);
}

function insertUser(sqlite: DatabaseSync, id: string): void {
  sqlite.prepare("INSERT OR IGNORE INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, 'hash', 'salt')").run(id, `Usuário ${id}`, `${id}@karrer.test`);
}

function insertContactAndConversation(sqlite: DatabaseSync, contactId: string, conversationId: string, phone: string, name: string): void {
  sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES (?, ?, ?)").run(contactId, phone, name);
  sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run(conversationId, contactId);
}

function insertReferral(sqlite: DatabaseSync, id: string, conversationId: string, contactId: string, createdBy: string, message: string | null = null): void {
  insertUser(sqlite, createdBy);
  sqlite.prepare(`INSERT INTO legal_referrals (id, conversation_id, contact_id, message, status, created_by) VALUES (?, ?, ?, ?, 'pending', ?)`)
    .run(id, conversationId, contactId, message, createdBy);
}

function insertProcess(sqlite: DatabaseSync, id: string, internalCode: string, title: string): void {
  sqlite.prepare(`INSERT INTO legal_processes (id, internal_code, title) VALUES (?, ?, ?)`).run(id, internalCode, title);
}

function linkContactToProcess(sqlite: DatabaseSync, processId: string, contactId: string): void {
  sqlite.prepare(`INSERT INTO process_parties (id, process_id, contact_id, name, role) VALUES (?, ?, ?, 'Cliente', 'client')`)
    .run(`party-${processId}-${contactId}`, processId, contactId);
}

function insertPublication(sqlite: DatabaseSync, id: string, processId: string, courtBody: string | null = null): void {
  sqlite.prepare(`INSERT INTO judicial_publications (id, content_hash, original_text, process_id, court_body) VALUES (?, ?, ?, ?, ?)`)
    .run(id, `hash-${id}`, "Texto da publicação.", processId, courtBody);
}

describe("encaminhamentos para o jurídico (/api/legal-referrals)", () => {
  it("lista encaminhamentos e traz processo e intimações vinculadas pelo contato", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertContactAndConversation(sqlite, "contact-1", "conv-1", "5592999990000", "Cliente Teste");
      insertReferral(sqlite, "ref-1", "conv-1", "contact-1", "attendant-1", "Cliente pediu urgência.");
      insertProcess(sqlite, "proc-1", "KRR-0001", "Processo do cliente");
      linkContactToProcess(sqlite, "proc-1", "contact-1");
      insertPublication(sqlite, "pub-1", "proc-1", "2ª Vara Criminal de Manaus");
      insertPublication(sqlite, "pub-2", "proc-1", "1ª Vara Cível");

      const env = buildEnv(sqlite);
      const result = await (await listLegalReferrals(env)).json() as { referrals: Array<{ id: string; message: string | null; process: { internalCode: string } | null; publicationCount: number; criminalPublicationCount: number }> };
      expect(result.referrals).toHaveLength(1);
      expect(result.referrals[0].message).toBe("Cliente pediu urgência.");
      expect(result.referrals[0].process?.internalCode).toBe("KRR-0001");
      expect(result.referrals[0].publicationCount).toBe(2);
      expect(result.referrals[0].criminalPublicationCount).toBe(1);
    } finally { sqlite.close(); }
  });

  it("os que aguardam protocolo vêm PRIMEIRO (o mais novo no topo); os protocolados depois", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      for (const [index, name] of ["Antigo Protocolado", "Novo Protocolado", "Antigo Pendente", "Novo Pendente"].entries()) {
        insertContactAndConversation(sqlite, "contact-" + index, "conv-" + index, "55929999000" + index, name);
        insertReferral(sqlite, "ref-" + index, "conv-" + index, "contact-" + index, "attendant-1", null);
        sqlite.prepare("UPDATE legal_referrals SET status = ?1, created_at = ?2 WHERE id = ?3").run(index < 2 ? "filed" : "pending", `2026-11-0${index + 1}T10:00:00.000Z`, "ref-" + index);
      }
      const result = await (await listLegalReferrals(buildEnv(sqlite))).json() as { referrals: Array<{ contactName: string }> };
      expect(result.referrals.map((item) => item.contactName)).toEqual(["Novo Pendente", "Antigo Pendente", "Novo Protocolado", "Antigo Protocolado"]);
    } finally { sqlite.close(); }
  });

  it("traz dados do contato, responsável, tarefa e processo (e-mail/cpf sempre lidos ao vivo da tabela contacts)", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertUser(sqlite, "assignee-1");
      insertUser(sqlite, "lawyer-1");
      sqlite.prepare("INSERT INTO contacts (id, phone, name, email, cpf, city, state) VALUES ('contact-1', '5592999990000', 'Cliente Teste', 'cliente@teste.com', '11144477735', 'Manaus', 'AM')").run();
      sqlite.prepare("INSERT INTO conversations (id, contact_id, assignee_id) VALUES ('conv-1', 'contact-1', 'assignee-1')").run();
      insertReferral(sqlite, "ref-1", "conv-1", "contact-1", "attendant-1");
      sqlite.prepare("INSERT INTO tasks (id, contact_id, conversation_id, title, status, priority, assignee_id) VALUES ('task-1', 'contact-1', 'conv-1', 'Dar entrada no processo', 'todo', 'high', 'lawyer-1')").run();
      sqlite.prepare("UPDATE legal_referrals SET task_id = 'task-1' WHERE id = 'ref-1'").run();
      sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, court, comarca) VALUES ('proc-1', 'KRR-0001', 'Processo do cliente', '2ª Vara Cível', 'Manaus')").run();
      linkContactToProcess(sqlite, "proc-1", "contact-1");

      const env = buildEnv(sqlite);
      const result = await (await listLegalReferrals(env)).json() as { referrals: Array<Record<string, unknown>> };
      const referral = result.referrals[0];
      expect(referral.contactEmail).toBe("cliente@teste.com");
      expect(referral.contactCpf).toBe("11144477735");
      expect(referral.assigneeName).toBe("Usuário assignee-1");
      expect(referral.taskTitle).toBe("Dar entrada no processo");
      expect(referral.taskAssigneeName).toBe("Usuário lawyer-1");
      expect((referral.process as { court: string; comarca: string }).court).toBe("2ª Vara Cível");
      expect((referral.process as { court: string; comarca: string }).comarca).toBe("Manaus");
    } finally { sqlite.close(); }
  });

  it("marca como protocolado, grava a data e registra na linha do tempo do processo vinculado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertContactAndConversation(sqlite, "contact-1", "conv-1", "5592999990000", "Cliente Teste");
      insertReferral(sqlite, "ref-1", "conv-1", "contact-1", "attendant-1");
      insertProcess(sqlite, "proc-1", "KRR-0001", "Processo do cliente");
      linkContactToProcess(sqlite, "proc-1", "contact-1");
      insertUser(sqlite, "lawyer-1");

      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/legal-referrals/ref-1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "filed", processNumber: "0000001-86.2026.8.04.0001" }) });
      await updateLegalReferral(request, env, { id: "lawyer-1" } as SessionUser, "ref-1");

      const row = sqlite.prepare("SELECT status, filed_at AS filedAt FROM legal_referrals WHERE id = 'ref-1'").get() as { status: string; filedAt: string | null };
      expect(row.status).toBe("filed");
      expect(row.filedAt).toBeTruthy();

      const timeline = sqlite.prepare("SELECT event_type AS eventType FROM process_timeline WHERE process_id = 'proc-1'").all() as Array<{ eventType: string }>;
      expect(timeline.some((item) => item.eventType === "legal_referral_filed")).toBe(true);

      // o status tambem precisa aparecer na timeline da conversa, mesmo quando nao ha processo vinculado
      const auditRow = sqlite.prepare("SELECT entity_type AS entityType, entity_id AS entityId FROM audit_logs WHERE action = 'legal.referral.status.update'").get() as { entityType: string; entityId: string };
      expect(auditRow.entityType).toBe("conversation");
      expect(auditRow.entityId).toBe("conv-1");
    } finally { sqlite.close(); }
  });

  it("permite editar a observação do atendente sem alterar o status", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertContactAndConversation(sqlite, "contact-1", "conv-1", "5592999990000", "Cliente Teste");
      insertReferral(sqlite, "ref-1", "conv-1", "contact-1", "attendant-1", "Observação original.");

      const env = buildEnv(sqlite);
      const request = new Request("https://example.test/api/legal-referrals/ref-1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Observação atualizada." }) });
      await updateLegalReferral(request, env, { id: "attendant-1" } as SessionUser, "ref-1");

      const row = sqlite.prepare("SELECT message, status FROM legal_referrals WHERE id = 'ref-1'").get() as { message: string; status: string };
      expect(row.message).toBe("Observação atualizada.");
      expect(row.status).toBe("pending");
    } finally { sqlite.close(); }
  });

  it("combina eventos da conversa, atendentes, documentos e do processo vinculado no histórico do lead", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      insertUser(sqlite, "attendant-2");
      insertContactAndConversation(sqlite, "contact-1", "conv-1", "5592999990000", "Cliente Teste");
      insertReferral(sqlite, "ref-1", "conv-1", "contact-1", "attendant-1");
      insertProcess(sqlite, "proc-1", "KRR-0001", "Processo do cliente");
      linkContactToProcess(sqlite, "proc-1", "contact-1");
      sqlite.prepare(`INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id) VALUES ('audit-1', NULL, 'legal.contract.forward.message', 'conversation', 'conv-1')`).run();
      sqlite.prepare(`INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, metadata_json) VALUES ('audit-2', NULL, 'conversation.flow.update', 'conversation', 'conv-1', '{"status":"in_progress","stage":"contract_signed"}')`).run();
      sqlite.prepare(`INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id) VALUES ('audit-3', NULL, 'message.send', 'message', 'msg-1')`).run();
      sqlite.prepare(`INSERT INTO conversation_assignment_events (id, conversation_id, to_user_id, to_user_name) VALUES ('assign-1', 'conv-1', 'attendant-2', 'Atendente Dois')`).run();
      sqlite.prepare(`INSERT INTO contact_documents (id, contact_id, drive_file_id, file_name, mime_type, uploaded_by) VALUES ('doc-1', 'contact-1', 'drive-1', 'contrato-assinado.pdf', 'application/pdf', 'attendant-1')`).run();
      sqlite.prepare(`INSERT INTO process_timeline (id, process_id, event_type, title, source, happened_at) VALUES ('tl-1', 'proc-1', 'created', 'Processo cadastrado', 'system', '2026-01-01T00:00:00.000Z')`).run();

      const env = buildEnv(sqlite);
      const result = await (await legalReferralHistory(env, "ref-1")).json() as { timeline: Array<{ kind: string; action?: string; stage?: string | null }> };
      const kinds = result.timeline.map((item) => item.kind).sort();
      expect(kinds).toEqual(["assignment", "conversation", "conversation", "document", "process"]);
      // mensagens individuais e "conversation.assign" são ruído e não devem aparecer aqui
      expect(result.timeline.some((item) => item.action === "message.send")).toBe(false);
      expect(result.timeline.some((item) => item.action === "conversation.assign")).toBe(false);
      const stageEvent = result.timeline.find((item) => item.kind === "conversation" && item.action === "conversation.flow.update");
      expect(stageEvent?.stage).toBe("contract_signed");
    } finally { sqlite.close(); }
  });
});

describe("fase do cliente", () => {
  it("marca o que já passou, onde está, o próximo passo e o que falta", async () => {
    const { arrangeJourney } = await import("./client-journey");
    const phases = arrangeJourney({ entry: "2026-11-01", contract_signed: "2026-11-05", legal: "2026-11-05" });
    expect(phases.map((phase) => phase.state)).toEqual(["done", "done", "done", "done", "done", "current", "next", "pending"]);
  });
});
