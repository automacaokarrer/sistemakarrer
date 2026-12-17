import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { updateContact } from "./repository";
import type { AppEnv, SessionUser } from "./types";

/** Conferências que antes NÃO existiam no servidor: CEP, data de nascimento, RG e nome. */

const MIGRACOES = ["0001_initial.sql", "0005_contact_avatar_cache.sql", "0006_conversation_waiting.sql",
  "0011_luna_conversation_control.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql",
  "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql",
  "0044_contact_origin.sql", "0045_contact_service_area.sql", "0064_zapi_channel_threads.sql",
  "0065_group_support.sql", "0070_client_type.sql", "0039_legal_referrals.sql", "0077_legal_referral_protocol.sql",
  "0087_contract_events.sql", "0112_contact_instagram.sql", "0113_contact_name_source.sql"];

function ambiente() {
  const sqlite = new DatabaseSync(":memory:");
  for (const arquivo of MIGRACOES) sqlite.exec(readFileSync(join(process.cwd(), "migrations", arquivo), "utf8"));
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
    .run("user-1", "Teste", "t@e.test", "h", "s");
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
  const env = {
    DB: { prepare, batch: async (statements: Array<{ query: string; values: unknown[] }>) => {
      for (const statement of statements) sqlite.prepare(statement.query).run(...statement.values as []);
    } },
    CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) },
  } as unknown as AppEnv;
  return { sqlite, env, user: { id: "user-1" } as SessionUser };
}

function salvar(env: AppEnv, user: SessionUser, campos: Record<string, unknown>) {
  const request = new Request("https://example.test/api/contacts/contact-1", {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone: "5592999999999", name: "Maria Souza", cpf: "111.444.777-35", ...campos }),
  });
  return updateContact(request, env, user, "contact-1");
}

describe("conferências da ficha no servidor", () => {
  it("aceita a ficha correta", async () => {
    const { sqlite, env, user } = ambiente();
    try {
      const response = await salvar(env, user, { postalCode: "69000-000", birthDate: "1985-03-21", rg: "1234567-8" });
      expect(response.status).toBe(200);
    } finally { sqlite.close(); }
  });

  it("recusa CEP que não tem 8 dígitos", async () => {
    const { sqlite, env, user } = ambiente();
    try {
      await expect(salvar(env, user, { postalCode: "6900-00" })).rejects.toMatchObject({ status: 422 });
    } finally { sqlite.close(); }
  });

  it("recusa data de nascimento no futuro e ano impossível", async () => {
    const { sqlite, env, user } = ambiente();
    try {
      const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      await expect(salvar(env, user, { birthDate: amanha })).rejects.toMatchObject({ status: 422 });
      await expect(salvar(env, user, { birthDate: "1890-05-10" })).rejects.toMatchObject({ status: 422 });
    } finally { sqlite.close(); }
  });

  it("recusa RG com texto solto e nome que não é nome", async () => {
    const { sqlite, env, user } = ambiente();
    try {
      await expect(salvar(env, user, { rg: "??" })).rejects.toMatchObject({ status: 422 });
      await expect(salvar(env, user, { name: "M" })).rejects.toMatchObject({ status: 422 });
    } finally { sqlite.close(); }
  });

  it("CPF continua conferido pelos dígitos verificadores", async () => {
    const { sqlite, env, user } = ambiente();
    try {
      await expect(salvar(env, user, { cpf: "111.444.777-30" })).rejects.toMatchObject({ status: 422 });
    } finally { sqlite.close(); }
  });
});
