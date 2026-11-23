import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { markLeadLost, quickStartContact, reopenLead, sendSharedItem } from "./repository";
import type { AppEnv, SessionUser } from "./types";

function environment() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  }
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES ('c1', '5592999990000', 'Cliente')").run();
  sqlite.prepare("INSERT INTO contacts (id, phone, name, is_group) VALUES ('g1', '120363019502650977-group', 'Grupo', 1)").run();
  for (const [contact, conversation] of [["c1", "conv1"], ["g1", "conv2"]]) {
    sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run(conversation, contact);
    sqlite.prepare("INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref) VALUES (?, ?, ?, 'env-default')").run(conversation, conversation, contact);
  }
  const prepare = (sql: string) => ({
    bind: (...values: unknown[]) => ({
      sql, values,
      first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
    }),
  });
  const env = {
    ENVIRONMENT: "development",
    DB: { prepare, batch: async (statements: Array<{ sql: string; values: unknown[] }>) => { for (const s of statements) sqlite.prepare(s.sql).run(...s.values as []); } },
    CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) },
  } as unknown as AppEnv;
  const user = { id: "u1", name: "Atendente", email: "a@example.test", role: "admin" } as unknown as SessionUser;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES ('u1', 'Atendente', 'a@example.test', 'h', 's', 'admin')").run();
  const quick = (body: Record<string, unknown>) => quickStartContact(new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, user);
  const post = (conversationId: string, type: "location" | "contact", body: Record<string, unknown>) =>
    sendSharedItem(new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dedupeKey: crypto.randomUUID(), ...body }) }), env, user, conversationId, type);
  const lose = (conversationId: string, body: Record<string, unknown>) => markLeadLost(new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, user, conversationId);
  const reopen = (conversationId: string) => reopenLead(env, user, conversationId);
  return { sqlite, post, quick, lose, reopen };
}

describe("envio de localização e contato", () => {
  it("grava a localização com kind e payload e marca como enviada", async () => {
    const { sqlite, post } = environment();
    try {
      const response = await post("conv1", "location", { latitude: -3.1, longitude: -60.02, title: "Escritório", address: "Av. Eduardo Ribeiro, Manaus" });
      expect(response.status).toBe(201);
      const row = sqlite.prepare("SELECT type, kind, body, status, payload_json AS p FROM messages").get() as { type: string; kind: string; body: string; status: string; p: string };
      expect(row).toMatchObject({ type: "text", kind: "location", status: "sent" });
      expect(row.body).toContain("https://www.google.com/maps?q=-3.1,-60.02");
      expect(JSON.parse(row.p)).toMatchObject({ latitude: -3.1, longitude: -60.02, name: "Escritório" });
    } finally { sqlite.close(); }
  });

  it("grava o contato compartilhado normalizando o telefone brasileiro", async () => {
    const { sqlite, post } = environment();
    try {
      const response = await post("conv1", "contact", { name: "Dra. Ana", phone: "(92) 99999-0000" });
      expect(response.status).toBe(201);
      const row = sqlite.prepare("SELECT kind, body, payload_json AS p FROM messages").get() as { kind: string; body: string; p: string };
      expect(row.kind).toBe("contact");
      expect(JSON.parse(row.p)).toMatchObject({ name: "Dra. Ana", phones: ["+5592999990000"] });
    } finally { sqlite.close(); }
  });

  it("recusa coordenadas e telefone inválidos sem gravar nada", async () => {
    const { sqlite, post } = environment();
    try {
      await expect(post("conv1", "location", { latitude: 95, longitude: 0, title: "x" })).rejects.toMatchObject({ status: 422 });
      await expect(post("conv1", "contact", { name: "Ana", phone: "123" })).rejects.toMatchObject({ status: 422 });
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM messages").get()).toEqual({ n: 0 });
    } finally { sqlite.close(); }
  });

  it("iniciar conversa pelo cartão cria o contato na instância de origem e reaproveita variantes do 9º dígito", async () => {
    const { sqlite, quick } = environment();
    try {
      const first = await quick({ name: "Dra. Ana", phone: "(92) 99999-1111", sourceConversationId: "conv1" });
      expect(first.status).toBe(201);
      const created = await first.json() as { contactId: string; conversationId: string; created: boolean };
      expect(created.created).toBe(true);
      expect(sqlite.prepare("SELECT phone, name FROM contacts WHERE id = ?").get(created.contactId)).toEqual({ phone: "5592999991111", name: "Dra. Ana" });
      expect(sqlite.prepare("SELECT instance_ref AS i FROM conversation_channels WHERE id = ?").get(created.conversationId)).toEqual({ i: "env-default" });
      const again = await quick({ name: "Outro nome", phone: "559299991111", sourceConversationId: "conv1" });
      const repeated = await again.json() as { contactId: string; created: boolean };
      expect(repeated).toMatchObject({ contactId: created.contactId, created: false });
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM contacts").get()).toEqual({ n: 3 });
      await expect(quick({ name: "x", phone: "123" })).rejects.toMatchObject({ status: 422 });
    } finally { sqlite.close(); }
  });

  it("marca o lead como perdido com motivo obrigatório, registra o evento para a Meta e permite reabrir", async () => {
    const { sqlite, lose, reopen } = environment();
    try {
      await expect(lose("conv1", { reasonCode: "inventado", reasonText: "x" })).rejects.toMatchObject({ status: 422 });
      await expect(lose("conv1", { reasonCode: "no_reply", reasonText: "  " })).rejects.toMatchObject({ status: 422 });
      const response = await lose("conv1", { reasonCode: "no_reply", reasonText: "Parou de responder após o orçamento" });
      expect(response.status).toBe(200);
      expect(sqlite.prepare("SELECT lost_reason_code AS c, lost_reason_text AS t, lost_by AS u FROM conversation_channels WHERE id = 'conv1'").get())
        .toEqual({ c: "no_reply", t: "Parou de responder após o orçamento", u: "u1" });
      expect(sqlite.prepare("SELECT event, meta_status AS m FROM lead_loss_events").all()).toEqual([{ event: "lost", m: "pending" }]);
      const notice = sqlite.prepare("SELECT kind, direction, sender_user_id AS u, body, payload_json AS p FROM messages WHERE kind = 'lead_lost'").get() as { kind: string; direction: string; u: string | null; body: string; p: string };
      expect(notice).toMatchObject({ kind: 'lead_lost', direction: 'outbound', u: null });
      expect(notice.body).toContain('Motivo: Não respondeu mais');
      expect(notice.body).toContain('Parou de responder após o orçamento');
      expect(JSON.parse(notice.p)).toMatchObject({ reasonCode: 'no_reply', byName: 'Atendente' });
      await reopen("conv1");
      expect(sqlite.prepare("SELECT body FROM messages WHERE kind = 'lead_reopened'").get()).toEqual({ body: '↩️ Lead reaberto por Atendente' });
      expect(sqlite.prepare("SELECT lost_at AS a FROM conversation_channels WHERE id = 'conv1'").get()).toEqual({ a: null });
      expect(sqlite.prepare("SELECT event FROM lead_loss_events ORDER BY rowid").all()).toEqual([{ event: "lost" }, { event: "reopened" }]);
    } finally { sqlite.close(); }
  });

  it("permite enviar localização e contato para grupo (ID do grupo no phone)", async () => {
    const { sqlite, post } = environment();
    try {
      expect((await post("conv2", "contact", { name: "Ana", phone: "92999990000" })).status).toBe(201);
      expect(sqlite.prepare("SELECT recipient_phone AS r, status FROM messages").get()).toEqual({ r: "120363019502650977-group", status: "sent" });
    } finally { sqlite.close(); }
  });
});
