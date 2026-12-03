import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildContractsDailyMessage, buildContractsWeeklyMessage, isContractsReportHour, isFridayInManaus, loadContractsDailySnapshot, loadContractsWeekSnapshot, sendContractsReports, weekStart } from "./contracts-report";
import { sendDailyWhatsAppReports } from "./daily-report";
import type { AppEnv } from "./types";

const hub = vi.hoisted(() => ({ phones: {} as Record<string, string | undefined> }));
const zapi = vi.hoisted(() => ({ sent: [] as Array<{ phone: string; text: string }>, failFor: null as string | null }));
vi.mock("./api-hub-secrets", () => ({ getApiHubSecret: vi.fn(async (_env: unknown, name: string) => hub.phones[name]) }));
vi.mock("./zapi", () => ({
  sendTextDetailed: vi.fn(async (_env: unknown, phone: string, text: string) => {
    if (zapi.failFor === phone) throw new Error("Z-API fora do ar");
    zapi.sent.push({ phone, text });
    return { messageId: `m${zapi.sent.length}` };
  }),
}));

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  let seq = 0;
  const lead = (name: string, stage = "Primeiro contato") => {
    seq += 1;
    sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES (?, ?, ?)").run(`ct${seq}`, `5592900000${seq}`, name);
    sqlite.prepare("INSERT INTO conversations (id, contact_id, created_at) VALUES (?, ?, '2026-11-24T14:00:00Z')").run(`cv${seq}`, `ct${seq}`);
    sqlite.prepare("INSERT INTO conversation_channels (id, conversation_id, contact_id, stage) VALUES (?, ?, ?, ?)").run(`ch${seq}`, `cv${seq}`, `ct${seq}`, stage);
    return { conversationId: `cv${seq}`, channelId: `ch${seq}` };
  };
  const stageEvent = (entityId: string, stage: string, at: string, action = "conversation.flow.update") =>
    sqlite.prepare("INSERT INTO audit_logs (id, action, entity_type, entity_id, metadata_json, created_at) VALUES (?, ?, 'conversation', ?, ?, ?)").run(crypto.randomUUID(), action, entityId, JSON.stringify({ stage }), at);
  const humanMessage = (conversationId: string, at: string, userId = "u1") =>
    sqlite.prepare("INSERT INTO messages (id, conversation_id, sender_user_id, direction, type, body, status, created_at) VALUES (?, ?, ?, 'outbound', 'text', 'oi', 'sent', ?)").run(crypto.randomUUID(), conversationId, userId, at);
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('u1', 'Rodrigo', 'r@k.test', 'h', 's', 'attendant', 1, 1), ('u2', 'Andresa', 'a@k.test', 'h', 's', 'attendant', 1, 1)").run();
  return { sqlite, env, lead, stageEvent, humanMessage };
}

beforeEach(() => { hub.phones = { KARINY_WHATSAPP_PHONE: "5592911111111", ALYSSON_WHATSAPP_PHONE: "5592922222222", THIAGO_WHATSAPP_PHONE: "5592933333333" }; zapi.sent = []; zapi.failFor = null; });

describe("datas e horário do relatório de contratos", () => {
  it("16h em Manaus, semana de segunda a domingo e sexta-feira", () => {
    expect(isContractsReportHour(new Date("2026-11-29T20:00:00.000Z"))).toBe(true);
    expect(isContractsReportHour(new Date("2026-11-29T21:00:00.000Z"))).toBe(false);
    expect(weekStart("2026-11-27")).toBe("2026-11-23");
    expect(weekStart("2026-11-29")).toBe("2026-11-23");
    expect(isFridayInManaus("2026-11-27")).toBe(true);
    expect(isFridayInManaus("2026-11-28")).toBe(false);
  });
});

describe("contratos do dia e da semana (dados reais do banco)", () => {
  it("conta gerados, recebidos e assinados no dia de Manaus, sem contar duas vezes a mesma conversa", async () => {
    const { env, lead, stageEvent } = setup();
    const maria = lead("Maria da Silva");
    const joao = lead("João Souza");
    const ana = lead("Ana Lima", "awaiting_contract");
    lead("Pedro", "contract_sent");
    stageEvent(maria.channelId, "contract_sent", "2026-11-26T14:30:00Z");
    stageEvent(maria.channelId, "contract_sent", "2026-11-26T15:00:00Z"); // repetido: conta 1
    stageEvent(joao.conversationId, "contract_signed", "2026-11-26T18:00:00Z", "lead.stage.update");
    stageEvent(ana.channelId, "contract_sent", "2026-11-27T02:00:00Z"); // 26/11 22h em Manaus: ainda é dia 26
    stageEvent(ana.channelId, "contract_sent", "2026-11-27T10:00:00Z"); // outro dia
    const snapshot = await loadContractsDailySnapshot(env, "2026-11-26");
    expect(snapshot.generated.map((e) => e.client).sort()).toEqual(["Ana Lima", "Maria da Silva"]);
    expect(snapshot.signed.map((e) => e.client)).toEqual(["João Souza"]);
    expect(snapshot.received).toHaveLength(0);
    expect(snapshot.funnel).toMatchObject({ awaitingContract: 1, contractSent: 1 });
    const text = buildContractsDailyMessage(snapshot);
    expect(text).toContain("RELATÓRIO DE CONTRATOS");
    expect(text).toContain("Quinta-feira, 26/11/2026 · 16h (Manaus)");
    expect(text).toContain("Contratos gerados hoje:* *2*");
    expect(text).toContain("Maria da Silva");
    expect(text).toContain("Contratos assinados hoje:* *1*");
    expect(text).toContain("Aguardando contrato: *1*");
  });

  it("cliente com mais de um contrato conta pela quantidade, no dia e na semana", async () => {
    const { sqlite, env, lead, stageEvent } = setup();
    const maria = lead("Maria da Silva");
    lead("Sem quantidade");
    stageEvent(maria.channelId, "contract_signed", "2026-11-26T14:00:00Z");
    stageEvent("ch2", "contract_signed", "2026-11-26T15:00:00Z");
    sqlite.prepare("INSERT INTO contract_events (id, kind, quantity, channel_id, conversation_id, contact_id, instance_ref, created_at, occurred_on, source) VALUES ('e1', 'signed', 3, ?, ?, 'ct1', 'env-default', '2026-11-26T14:00:00Z', '2026-11-26', 'chat')").run(maria.channelId, maria.conversationId);
    const text = buildContractsDailyMessage(await loadContractsDailySnapshot(env, "2026-11-26"));
    expect(text).toContain("Contratos assinados hoje:* *4*");
    expect(text).toContain("3 contratos");
    expect((await loadContractsWeekSnapshot(env, "2026-11-27")).signed).toBe(4);
  });

  it("resumo da semana: contratos dia a dia, leads atendidos, mensagens, leads novos e por atendente", async () => {
    const { env, lead, stageEvent, humanMessage } = setup();
    const a = lead("A"); const b = lead("B"); const c = lead("C");
    stageEvent(a.channelId, "contract_sent", "2026-11-23T14:00:00Z");
    stageEvent(b.channelId, "contract_sent", "2026-11-25T14:00:00Z");
    stageEvent(b.channelId, "contract_signed", "2026-11-26T14:00:00Z");
    stageEvent(c.channelId, "contract_signed", "2026-11-20T14:00:00Z"); // semana anterior: fora
    humanMessage(a.conversationId, "2026-11-23T15:00:00Z", "u1");
    humanMessage(a.conversationId, "2026-11-23T16:00:00Z", "u1");
    humanMessage(b.conversationId, "2026-11-25T15:00:00Z", "u2");
    humanMessage(c.conversationId, "2026-11-20T15:00:00Z", "u1"); // semana anterior
    const week = await loadContractsWeekSnapshot(env, "2026-11-27");
    expect(week).toMatchObject({ from: "2026-11-23", to: "2026-11-27", generated: 2, signed: 1, attendedLeads: 2, humanMessages: 3, newLeads: 3 });
    expect(week.days).toHaveLength(5);
    expect(week.days.find((d) => d.day === "2026-11-25")).toMatchObject({ generated: 1, signed: 0 });
    expect(week.byAttendant).toEqual([{ name: "Rodrigo", leads: 1, messages: 2 }, { name: "Andresa", leads: 1, messages: 1 }]);
    const text = buildContractsWeeklyMessage(week);
    expect(text).toContain("RESUMO DA SEMANA");
    expect(text).toContain("23/11 a 27/11/2026");
    expect(text).toContain("Leads atendidos: *2*");
    expect(text).toContain("Rodrigo: *1* lead (2 msgs)");
  });
});

describe("entrega por WhatsApp", () => {
  it("manda para a Dra. Karine e o Dr. Alysson (não para o Thiago); na sexta leva também o resumo da semana; repetir não duplica", async () => {
    const { sqlite, env } = setup();
    const friday = new Date("2026-11-27T20:00:00.000Z");
    const first = await sendContractsReports(env, friday);
    expect(first).toMatchObject({ recipientsConfigured: 2, messagesSent: 4, messagesFailed: 0 });
    expect(new Set(zapi.sent.map((item) => item.phone))).toEqual(new Set(["5592911111111", "5592922222222"]));
    expect(zapi.sent.filter((item) => item.phone === "5592922222222").map((item) => item.text.includes("RESUMO DA SEMANA"))).toEqual([false, true]);
    expect(sqlite.prepare("SELECT recipient_key AS k, COUNT(*) AS n FROM daily_whatsapp_report_deliveries WHERE report_kind = 'contracts' GROUP BY 1 ORDER BY 1").all()).toEqual([{ k: "alysson", n: 2 }, { k: "karine", n: 2 }]);
    const again = await sendContractsReports(env, friday);
    expect(again).toMatchObject({ messagesSent: 0, messagesSkipped: 4 });
    expect(zapi.sent).toHaveLength(4);
  });

  it("fora da sexta vai só o relatório do dia (sábado inclusive)", async () => {
    const { env } = setup();
    const saturday = await sendContractsReports(env, new Date("2026-11-28T20:00:00.000Z"));
    expect(saturday.messagesSent).toBe(2);
    expect(zapi.sent.every((item) => !item.text.includes("RESUMO DA SEMANA"))).toBe(true);
  });

  it("falha de um destinatário não impede o outro e a falha fica registrada para nova tentativa", async () => {
    const { sqlite, env } = setup();
    zapi.failFor = "5592922222222";
    const result = await sendContractsReports(env, new Date("2026-11-28T20:00:00.000Z"));
    expect(result).toMatchObject({ messagesSent: 1, messagesFailed: 1 });
    expect(sqlite.prepare("SELECT recipient_key AS k, status, error_message AS e FROM daily_whatsapp_report_deliveries ORDER BY recipient_key").all()).toEqual([{ k: "alysson", status: "failed", e: "Z-API fora do ar" }, { k: "karine", status: "sent", e: null }]);
    zapi.failFor = null;
    const retry = await sendContractsReports(env, new Date("2026-11-28T20:30:00.000Z"));
    expect(retry).toMatchObject({ messagesSent: 1, messagesSkipped: 1 });
  });

  it("telefone não cadastrado é avisado no resumo e não derruba o envio dos demais", async () => {
    const { env } = setup();
    hub.phones.ALYSSON_WHATSAPP_PHONE = undefined;
    const result = await sendContractsReports(env, new Date("2026-11-28T20:00:00.000Z"));
    expect(result).toMatchObject({ recipientsConfigured: 1, messagesSent: 1, missingRecipients: ["alysson"] });
  });

  it("REGRESSÃO: o relatório diário das 17h agora chega também ao Dr. Alysson (a tabela só aceitava Karine e Thiago)", async () => {
    const { sqlite, env } = setup();
    const result = await sendDailyWhatsAppReports(env, new Date("2026-11-28T21:00:00.000Z"));
    expect(result).toMatchObject({ recipientsConfigured: 3, messagesSent: 15, messagesFailed: 0 });
    expect(sqlite.prepare("SELECT recipient_key AS k, COUNT(*) AS n FROM daily_whatsapp_report_deliveries WHERE report_kind = 'daily' GROUP BY 1 ORDER BY 1").all()).toEqual([{ k: "alysson", n: 5 }, { k: "karine", n: 5 }, { k: "thiago", n: 5 }]);
  });
});
