import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { OFF_HOURS_REPLY_TEXT, offHoursKey, processWeekendAutoReply } from "./luna-weekend";
import type { AppEnv } from "./types";

const send = vi.hoisted(() => vi.fn(async () => ({ messageId: "z1", recipientPhone: "5592990000001" })));
vi.mock("./zapi", () => ({ sendTextDetailed: send }));

// Manaus é UTC-4.
const at = (value: string) => new Date(`${value}:00-04:00`);

describe("aviso fora do horário", () => {
  it("fecha antes das 9h, a partir das 17h30, no fim de semana e em feriado", () => {
    expect(offHoursKey(at("2026-12-03T09:00"))).toBeNull();
    expect(offHoursKey(at("2026-12-03T17:29"))).toBeNull();
    expect(offHoursKey(at("2026-12-03T17:30"))).toBe("2026-12-04");
    expect(offHoursKey(at("2026-12-03T08:59"))).toBe("2026-12-03");
    // Sexta à noite, sábado e domingo formam um período só (um aviso).
    for (const value of ["2026-12-11T18:00", "2026-12-12T10:00", "2026-12-13T23:00", "2026-12-14T07:00"]) expect(offHoursKey(at(value))).toBe("2026-12-14");
    expect(offHoursKey(at("2026-12-08T11:00"))).toBe("2026-12-09"); // padroeira de Manaus
  });

  it("informa o horário", () => {
    expect(OFF_HOURS_REPLY_TEXT).toContain("das 09h às 17h30");
  });

  it("envia uma vez por período e não envia para grupo, mensagem atrasada ou conversa em atendimento", async () => {
    const db = new DatabaseSync(":memory:");
    for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) db.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
    db.exec("PRAGMA foreign_keys = OFF");
    for (const [id, group] of [["a", 0], ["g", 1], ["t", 0]] as const) {
      db.prepare("INSERT INTO contacts (id, phone, name, is_group) VALUES (?, ?, 'Teste', ?)").run("c" + id, "559299000000" + id, group);
      db.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run(id, "c" + id);
      db.prepare("INSERT OR IGNORE INTO conversation_channels (id, conversation_id, contact_id, instance_ref) VALUES (?, ?, ?, 'env-default')").run(id, id, "c" + id);
    }
    const now = at("2026-12-03T19:00");
    db.prepare("INSERT INTO messages (id, conversation_id, channel_id, direction, type, body, status, payload_json, created_at) VALUES ('p', 't', 't', 'outbound', 'text', 'oi', 'sent', '{\"origin\":\"phone\"}', ?)").run(new Date(now.getTime() - 60_000).toISOString());
    const statement = (sql: string, values: SQLInputValue[]) => ({
      first: async () => db.prepare(sql).get(...values) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...values) }),
      run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
    });
    const env = {
      DB: { prepare: (sql: string) => ({ ...statement(sql, []), bind: (...values: SQLInputValue[]) => statement(sql, values) }), batch: async (items: Array<{ run: () => Promise<unknown> }>) => Promise.all(items.map((item) => item.run())) },
      CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) },
    } as unknown as AppEnv;
    const run = (conversationId: string, id: string, createdAt = now) => processWeekendAutoReply(env, { id, conversationId, direction: "inbound", createdAt: createdAt.toISOString() }, now);

    await run("g", "m-g");
    await run("t", "m-t");
    await run("a", "m-old", at("2026-12-03T18:00"));
    expect(send).not.toHaveBeenCalled();
    await run("a", "m1");
    await run("a", "m2");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
