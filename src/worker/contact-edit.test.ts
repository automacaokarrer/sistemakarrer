import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { listContacts, updateContact } from "./repository";
import type { AppEnv, SessionUser } from "./types";

describe("persistência da edição do cliente", () => {
  it("atualiza contato incompleto e classificação nas tabelas reais do esquema", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      for (const migration of ["0001_initial.sql", "0005_contact_avatar_cache.sql", "0006_conversation_waiting.sql", "0011_luna_conversation_control.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql", "0044_contact_origin.sql", "0045_contact_service_area.sql", "0064_zapi_channel_threads.sql", "0065_group_support.sql", "0070_client_type.sql", "0039_legal_referrals.sql", "0077_legal_referral_protocol.sql", "0087_contract_events.sql", "0112_contact_instagram.sql", "0113_contact_name_source.sql"]) {
        sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
      }
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Usuário de teste", "test@example.test", "test-hash", "test-salt");
      sqlite.prepare("INSERT INTO contacts (id, phone) VALUES (?, ?)").run("contact-1", "5592999999999");
      sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run("conversation-1", "contact-1");

      const prepare = (query: string) => ({
        all: async () => ({ results: sqlite.prepare(query).all() }),
        bind: (...values: unknown[]) => ({
          query, values,
          first: async () => sqlite.prepare(query).get(...values as []),
          all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
          run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
        }),
      });
      let broadcasts = 0;
      const env = {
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
        CHAT_ROOMS: { getByName: () => ({ broadcast: async () => { broadcasts += 1; } }) },
      } as unknown as AppEnv;
      const user = { id: "user-1" } as SessionUser;
      const request = new Request("https://example.test/api/contacts/contact-1", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: "5592999999999", phone2: "5592988887777", name: "Maria", cpf: "111.444.777-35", origin: "referral", referrerName: "Ana Paula", serviceArea: "labor", serviceAreaDetails: { employer: "Karrer Logística", jobTitle: "Analista" }, bank: "Banco Karrer", classification: "cold", rgIssuer: "SSP-AM", email: "maria@example.test", email2: "maria.alt@example.test" }),
      });

      const response = await updateContact(request, env, user, "contact-1");
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ id: "contact-1", profileComplete: true });
      const saved = await (await listContacts(env)).json() as { contacts: Array<Record<string, unknown>> };
      expect(saved.contacts[0]).toMatchObject({ id: "contact-1", name: "Maria", cpf: "11144477735", bank: "Banco Karrer", rgIssuer: "SSP-AM", classification: "cold", profileComplete: true,
        phone2: "5592988887777", email: "maria@example.test", email2: "maria.alt@example.test", origin: "referral", referrerName: "Ana Paula", serviceArea: "labor", serviceAreaDetails: { employer: "Karrer Logística", jobTitle: "Analista" } });
      expect(sqlite.prepare("SELECT classification_source, score FROM conversations WHERE contact_id = ?").get("contact-1"))
        .toMatchObject({ classification_source: "manual", score: 25 });
      expect(sqlite.prepare("SELECT action FROM audit_logs WHERE entity_id = ?").get("contact-1"))
        .toMatchObject({ action: "contact.update" });
      // O nome salvo na ficha passa a valer para tudo: a automação da Z-API não pode trocá-lo.
      expect(sqlite.prepare("SELECT name_source FROM contacts WHERE id = ?").get("contact-1")).toMatchObject({ name_source: "team" });
      expect(broadcasts).toBe(1);
    } finally { sqlite.close(); }
  });
});
