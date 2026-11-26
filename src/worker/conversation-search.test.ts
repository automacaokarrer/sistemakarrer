import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { listConversations } from "./repository";

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE contacts (id TEXT PRIMARY KEY, name TEXT, phone TEXT, phone2 TEXT, cpf TEXT, email TEXT, bank TEXT, is_group INTEGER DEFAULT 0, client_type TEXT);
    CREATE TABLE conversation_channels (id TEXT PRIMARY KEY, conversation_id TEXT, contact_id TEXT, instance_ref TEXT, assignee_id TEXT,
      created_at TEXT, last_message_at TEXT, unread_count INTEGER DEFAULT 0, online INTEGER DEFAULT 0, last_seen_at TEXT, waiting_since TEXT,
      service_status TEXT DEFAULT 'new', stage TEXT, classification TEXT DEFAULT 'warm', score INTEGER DEFAULT 50, luna_autonomous_enabled INTEGER DEFAULT 0,
      luna_enabled_by TEXT, luna_enabled_at TEXT, updated_at TEXT, lost_at TEXT, lost_reason_code TEXT, lost_reason_text TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, channel_id TEXT, sender_user_id TEXT, direction TEXT, type TEXT, body TEXT, status TEXT, created_at TEXT, deleted_at TEXT, kind TEXT, file_name TEXT);
  `);
  const people: Array<[string, string, string, string | null, string | null, string | null]> = [
    ["a", "Maria Rosana", "5597991386218", null, "11122233344", "maria@exemplo.com"],
    ["b", "Eli Marinho", "5592991194079", "5592988887777", null, null],
    ["c", "José 100%_Teste", "5592900000003", null, null, null],
  ];
  for (const [id, name, phone, phone2, cpf, email] of people) {
    db.prepare("INSERT INTO contacts (id, name, phone, phone2, cpf, email) VALUES (?, ?, ?, ?, ?, ?)").run(id, name, phone, phone2, cpf, email);
    db.prepare("INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref, created_at, last_message_at) VALUES (?, ?, ?, 'env-default', '2026-11-01T10:00:00Z', '2026-11-02T10:00:00Z')").run(id, id, id);
  }
  db.prepare("INSERT INTO messages (id, channel_id, direction, type, body, created_at) VALUES ('m1', 'b', 'inbound', 'text', 'Preciso do contrato da financeira Banco Master', '2026-11-02T10:00:00Z')").run();
  db.prepare("INSERT INTO messages (id, channel_id, direction, type, body, created_at, deleted_at) VALUES ('m2', 'a', 'inbound', 'text', 'texto secreto apagado', '2026-11-02T10:00:00Z', '2026-11-03T10:00:00Z')").run();
  const env = { DB: { prepare: (sql: string) => {
    const statement = db.prepare(sql);
    const run = (values: unknown[]) => ({ all: async () => ({ results: statement.all(...(values as never[])) }) });
    return { ...run([]), bind: (...values: unknown[]) => run(values) };
  } } } as never;
  const ids = async (search: string) => ((await (await listConversations(env, new URL(`https://crm.test/api/conversations?search=${encodeURIComponent(search)}`))).json()) as { conversations: Array<{ id: string }> }).conversations.map((item) => item.id).sort();
  const lastMessage = async (id: string) => ((await (await listConversations(env, new URL("https://crm.test/api/conversations"))).json()) as { conversations: Array<{ id: string; lastMessage: string | null }> }).conversations.find((item) => item.id === id)?.lastMessage;
  return { ids, lastMessage, db };
}

describe("busca de conversas no banco", () => {
  it("prévia da conversa mostra o nome do PDF enviado pelo cliente", async () => {
    const { lastMessage, db } = setup();
    db.prepare("INSERT INTO messages (id, channel_id, direction, type, body, created_at, file_name) VALUES ('d1', 'c', 'inbound', 'document', NULL, '2026-11-05T10:00:00Z', 'Declaração de Hipossuficiência.pdf')").run();
    expect(await lastMessage("c")).toBe("📎 Declaração de Hipossuficiência.pdf");
    db.prepare("INSERT INTO messages (id, channel_id, direction, type, body, created_at, file_name) VALUES ('d2', 'c', 'inbound', 'document', 'segue o documento', '2026-11-06T10:00:00Z', 'x.pdf')").run();
    expect(await lastMessage("c")).toBe("segue o documento");
  });

  it("acha por nome, telefone (com máscara), segundo telefone, CPF, e-mail e texto de mensagem", async () => {
    const { ids } = setup();
    expect(await ids("rosana")).toEqual(["a"]);
    expect(await ids("(92) 99119-4079")).toEqual(["b"]);
    expect(await ids("99119")).toEqual(["b"]);
    expect(await ids("88887777")).toEqual(["b"]);
    expect(await ids("111.222.333-44")).toEqual(["a"]);
    expect(await ids("maria@exemplo")).toEqual(["a"]);
    expect(await ids("banco master")).toEqual(["b"]);
  });

  it("ignora mensagem apagada e trata % e _ como texto literal", async () => {
    const { ids } = setup();
    expect(await ids("texto secreto")).toEqual([]);
    expect(await ids("100%_")).toEqual(["c"]);
    expect(await ids("%")).toEqual(["c"]);
    expect(await ids("zzz")).toEqual([]);
  });
});
