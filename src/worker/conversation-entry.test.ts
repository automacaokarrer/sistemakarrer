import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { listConversationEntryEvents, recordConversationEntry } from "./repository";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE conversations (id TEXT PRIMARY KEY, contact_id TEXT);
    CREATE TABLE conversation_channels (id TEXT PRIMARY KEY, conversation_id TEXT, contact_id TEXT, instance_ref TEXT DEFAULT 'env-default');
    CREATE TABLE conversation_entry_events (id TEXT PRIMARY KEY, conversation_id TEXT, user_id TEXT, user_name TEXT, created_at TEXT);
    INSERT INTO users VALUES ('ana', 'Ana');
    INSERT INTO users VALUES ('joao', 'Joao');
    INSERT INTO conversations VALUES ('conversation-1', 'contact-1');
    INSERT INTO conversation_channels VALUES ('conversation-1', 'conversation-1', 'contact-1', 'env-default');
  `);
  const broadcasts: unknown[] = [];
  const env = {
    DB: { prepare: (sql: string) => ({ bind: (...values: SQLInputValue[]) => {
      const statement = db.prepare(sql);
      return {
        first: async () => statement.get(...values) ?? null,
        all: async () => ({ results: statement.all(...values) }),
        run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
      };
    } }) },
    CHAT_ROOMS: { getByName: () => ({ broadcast: async (event: unknown) => { broadcasts.push(event); } }) },
  } as never;
  return { db, env, broadcasts };
}

describe("entrada de atendentes na conversa", () => {
  it("grava e transmite cada entrada, mesmo sem troca de responsavel", async () => {
    const { db, env, broadcasts } = fixture();
    try {
      await recordConversationEntry(env, { id: "ana", name: "Ana" } as never, "conversation-1");
      await recordConversationEntry(env, { id: "joao", name: "Joao" } as never, "conversation-1");

      const data = await (await listConversationEntryEvents(env, "conversation-1")).json() as { events: Array<{ userId: string; userName: string }> };
      expect(data.events).toHaveLength(2);
      expect(data.events.map((event) => ({ userId: event.userId, userName: event.userName }))).toEqual([
        { userId: "ana", userName: "Ana" },
        { userId: "joao", userName: "Joao" },
      ]);
      expect(broadcasts).toEqual([
        expect.objectContaining({ type: "conversation.entry" }),
        expect.objectContaining({ type: "conversation.entry" }),
      ]);
    } finally {
      db.close();
    }
  });
});
