import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createContact } from "./repository";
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
  for (const migration of ["0001_initial.sql", "0006_conversation_waiting.sql", "0011_luna_conversation_control.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0114_publication_found_by.sql", "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql", "0037_legal_process_type.sql", "0039_legal_referrals.sql", "0044_contact_origin.sql", "0045_contact_service_area.sql", "0052_process_client_origin.sql", "0064_zapi_channel_threads.sql", "0070_client_type.sql", "0112_contact_instagram.sql", "0113_contact_name_source.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

describe("sincronização entre cadastro de clientes e processos por CPF", () => {
  it("vincula automaticamente um processo já cadastrado ao criar o cliente com o mesmo CPF", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "test-hash", "test-salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      const processRequest = new Request("https://example.test/api/processes", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Ação revisional", parties: [{ name: "Maria Souza", role: "client", document: "111.444.777-35" }] }),
      });
      await createProcess(processRequest, env, user);
      expect(sqlite.prepare("SELECT contact_id AS contactId FROM process_parties WHERE role = 'client'").get()).toMatchObject({ contactId: null });

      const contactRequest = new Request("https://example.test/api/contacts", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Maria Souza", phone: "5592999999999", cpf: "111.444.777-35" }),
      });
      const response = await createContact(contactRequest, env, user);
      const created = await response.json() as { id: string; linkedProcesses: number };
      expect(created.linkedProcesses).toBe(1);
      expect(sqlite.prepare("SELECT contact_id AS contactId FROM process_parties WHERE role = 'client'").get()).toMatchObject({ contactId: created.id });
    } finally { sqlite.close(); }
  });

  it("vincula automaticamente o cliente já cadastrado ao criar um processo com o CPF correspondente", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "test-hash", "test-salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      const contactRequest = new Request("https://example.test/api/contacts", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "João Pereira", phone: "5592988887777", cpf: "111.444.777-35" }),
      });
      const contactResponse = await createContact(contactRequest, env, user);
      const contact = await contactResponse.json() as { id: string };

      const processRequest = new Request("https://example.test/api/processes", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Reclamação trabalhista", processType: "labor", processTypeDetails: { employer: "Karrer Logística" }, parties: [{ name: "João Pereira", role: "client", document: "11144477735" }] }),
      });
      const processResponse = await createProcess(processRequest, env, user);
      const created = await processResponse.json() as { linkedContactId: string | null; linkedContactName: string | null };
      expect(created.linkedContactId).toBe(contact.id);
      expect(created.linkedContactName).toBe("João Pereira");
      expect(sqlite.prepare("SELECT process_type AS processType, process_type_details_json AS detailsJson FROM legal_processes").get())
        .toMatchObject({ processType: "labor", detailsJson: JSON.stringify({ employer: "Karrer Logística" }) });
    } finally { sqlite.close(); }
  });

  it("vincula o cliente já cadastrado direto pelo contactId escolhido no autocomplete, sem depender do CPF bater", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "test-hash", "test-salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      const contactRequest = new Request("https://example.test/api/contacts", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Ana Paula Souza", phone: "5592977776666", cpf: "111.444.777-35" }),
      });
      const contactResponse = await createContact(contactRequest, env, user);
      const contact = await contactResponse.json() as { id: string };

      // Party sent without "document" at all — the link must come purely from the contactId
      // the autocomplete suggestion carried, not from a CPF-string match (which wouldn't fire here).
      const processRequest = new Request("https://example.test/api/processes", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Ação de indenização", parties: [{ name: "Ana Paula Souza", role: "client", contactId: contact.id }] }),
      });
      await createProcess(processRequest, env, user);
      expect(sqlite.prepare("SELECT contact_id AS contactId FROM process_parties WHERE role = 'client'").get()).toMatchObject({ contactId: contact.id });
    } finally { sqlite.close(); }
  });
});
