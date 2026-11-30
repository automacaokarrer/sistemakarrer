import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { buildContractsReport, contractKindForStage, contractQuantity, contractsReport, manausDay, recordContractEvent } from "./contracts";
import { updateConversationTag } from "./tags";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) }, CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) } } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u1', 'Ana', 'ana@k.test', 'h', 's')").run();
  const addClient = (id: string, name: string, ref = "env-default") => {
    sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES (?, ?, ?)").run(`ct-${id}`, `5592900000${id.padStart(3, "0")}`, name);
    sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run(`cv-${id}`, `ct-${id}`);
    sqlite.prepare("INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref) VALUES (?, ?, ?, ?)").run(`ch-${id}`, `cv-${id}`, `ct-${id}`, ref);
    return { channelId: `ch-${id}`, conversationId: `cv-${id}`, contactId: `ct-${id}`, instanceRef: ref };
  };
  return { sqlite, env, addClient, user: { id: "u1", name: "Ana" } as SessionUser };
}

const row = (over: Partial<Parameters<typeof buildContractsReport>[0][number]>) => ({ id: "x", kind: "signed" as const, quantity: 1, channelId: "c", contactId: "k", instanceRef: "env-default", createdAt: "2026-11-30T12:00:00Z", day: "2026-11-30", clientName: "Fulano", clientPhone: "55", byName: "Ana", source: "chat", ...over });

describe("contratos: registro", () => {
  it("quantidade e etapa", () => {
    expect([contractQuantity(3), contractQuantity("2"), contractQuantity(0), contractQuantity(51), contractQuantity(1.5), contractQuantity(undefined)]).toEqual([3, 2, null, null, null, null]);
    expect([contractKindForStage("contract_sent"), contractKindForStage("contract_signed"), contractKindForStage("forwarded_legal"), contractKindForStage("awaiting_contract")]).toEqual(["sent", "signed", "signed", "sent"]); // "Aguardando contrato" = enviado
    expect(contractKindForStage("contract_received")).toBeNull();
    expect(manausDay(new Date("2026-12-01T02:00:00Z"))).toBe("2026-11-30"); // 22h de Manaus ainda é dia 30
  });

  it("uma linha por conversa e tipo; marcar de novo corrige a quantidade, sem duplicar; encaminhado ao Jurídico não sobrescreve", async () => {
    const { sqlite, env, addClient, user } = setup();
    const client = addClient("1", "Maria");
    expect(await recordContractEvent(env, user, client, "signed", 2)).toBe(2);
    expect(await recordContractEvent(env, user, client, "signed", null)).toBe(2); // sem quantidade: mantém
    expect(await recordContractEvent(env, user, client, "signed", 4)).toBe(4); // correção
    expect(await recordContractEvent(env, user, client, "signed", 9, { keepExisting: true })).toBe(4); // "encaminhado ao Jurídico" não muda
    expect(await recordContractEvent(env, user, client, "sent", null)).toBe(1);
    expect(sqlite.prepare("SELECT kind, quantity FROM contract_events ORDER BY kind").all()).toEqual([{ kind: "sent", quantity: 1 }, { kind: "signed", quantity: 4 }]);
  });

  it("etiqueta de contrato com quantidade: grava e devolve as quantidades atuais ao chat", async () => {
    const { sqlite, env, addClient, user } = setup();
    const client = addClient("2", "João");
    const patch = (tagId: string, contractCount?: number) => new Request("https://crm.test/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ tagId, active: true, contractCount }) });
    await updateConversationTag(patch("contract_sent", 3), env, user, client.channelId);
    const again = await (await updateConversationTag(patch("contract_sent", 2), env, user, client.channelId)).json() as { contracts: { sent: number | null; signed: number | null } };
    expect(again.contracts).toEqual({ sent: 2, signed: null });
    expect(sqlite.prepare("SELECT stage FROM conversation_channels WHERE id = ?").get(client.channelId)).toEqual({ stage: "contract_sent" });
  });
});

describe("contratos: relatório", () => {
  const rows = [
    row({ id: "a", day: "2026-11-30", quantity: 2, contactId: "k1", channelId: "c1" }), // hoje (seg), 2 contratos
    row({ id: "b", day: "2026-11-28", contactId: "k2", channelId: "c2" }), // sábado da semana anterior
    row({ id: "c", day: "2026-11-02", contactId: "k3", channelId: "c3", instanceRef: "x" }), // mês atual, canal Karrer
    row({ id: "d", day: "2026-10-15", contactId: "k4", channelId: "c4" }), // mês anterior
    row({ id: "e", kind: "sent", day: "2026-11-25", quantity: 3, contactId: "k5", channelId: "c5" }), // 3 enviados, nenhum assinado
    row({ id: "f", kind: "sent", day: "2026-11-20", quantity: 2, contactId: "k1", channelId: "c1" }), // enviado c1 (assinou 2 de 2)
    row({ id: "g", kind: "sent", day: "2026-11-10", quantity: 3, contactId: "k6", channelId: "c6" }), // 3 enviados…
    row({ id: "h", day: "2026-11-12", quantity: 1, contactId: "k6", channelId: "c6" }), // …1 assinado → faltam 2
  ];
  const report = buildContractsReport(rows, { from: "2026-11-01", to: "2026-11-30", origin: "all", today: "2026-11-30" });

  it("cards de hoje, semana (segunda a hoje), mês e período somam as quantidades", () => {
    expect(report.cards.signedToday).toBe(2);
    expect(report.cards.signedWeek).toBe(2); // semana de 30/11 (segunda): só o de hoje
    expect(report.cards.signedMonth).toBe(2 + 1 + 1 + 1); // a(2) + b + c + h
    expect(report.cards.signedPeriod).toBe(5);
    expect(report.cards.signedClientsPeriod).toBe(4);
    expect(report.cards.sentPeriod).toBe(3 + 2 + 3);
  });

  it("enviados que ainda não assinaram: enviados − assinados por cliente (hoje, sem depender do período)", () => {
    expect(report.pending.map((item) => [item.clientName, item.missing])).toEqual([["Fulano", 2], ["Fulano", 3]]);
    expect(report.cards.pendingContracts).toBe(5);
    expect(report.cards.pendingClients).toBe(2);
    expect(report.pending.find((item) => item.day === "2026-11-10")).toMatchObject({ sent: 3, signed: 1, missing: 2, daysWaiting: 20 });
  });

  it("gráficos: um ponto por dia (inclusive zeros), por semana e 12 meses; filtro de origem", () => {
    expect(report.daily).toHaveLength(30);
    expect(report.daily.find((item) => item.day === "2026-11-30")).toEqual({ day: "2026-11-30", signed: 2, sent: 0 });
    expect(report.daily.find((item) => item.day === "2026-11-05")).toEqual({ day: "2026-11-05", signed: 0, sent: 0 });
    expect(report.weekly.at(-1)).toEqual({ weekStart: "2026-11-30", signed: 2, sent: 0 });
    expect(report.monthly).toHaveLength(12);
    expect(report.monthly.at(-1)).toMatchObject({ month: "2026-11", signed: 5 });
    expect(report.monthly.at(-2)).toMatchObject({ month: "2026-10", signed: 1 });
    expect(buildContractsReport(rows, { from: "2026-11-01", to: "2026-11-30", origin: "karrer", today: "2026-11-30" }).cards.signedPeriod).toBe(1);
    expect(buildContractsReport(rows, { from: "2026-11-01", to: "2026-11-30", origin: "traffic", today: "2026-11-30" }).cards.signedPeriod).toBe(4);
  });

  it("rota do relatório lê o banco real", async () => {
    const { env, addClient, user } = setup();
    await recordContractEvent(env, user, addClient("3", "Cliente Real"), "signed", 2);
    const body = await (await contractsReport(env, new URL("https://crm.test/api/contracts/report?origin=traffic"))).json() as ReturnType<typeof buildContractsReport>;
    expect(body.cards.signedToday).toBe(2);
    expect(body.signed[0]).toMatchObject({ clientName: "Cliente Real", quantity: 2, origin: "traffic", byName: "Ana" });
  });
});

describe("contratos enviados: 'Aguardando contrato' e a migration 0088", () => {
  it("clientes hoje em 'Aguardando contrato' entram como enviados; perdido/sem viabilidade não aparecem como pendentes", async () => {
    const { sqlite, env, addClient } = setup();
    const a = addClient("20", "Aguardando A");
    const b = addClient("21", "Aguardando B (perdido)");
    addClient("22", "Recebido");
    sqlite.prepare("UPDATE conversation_channels SET stage = 'awaiting_contract' WHERE id IN (?, ?)").run(a.channelId, b.channelId);
    sqlite.prepare("UPDATE conversation_channels SET stage = 'contract_received' WHERE id = 'ch-22'").run();
    sqlite.prepare("INSERT INTO audit_logs (id, action, entity_type, entity_id, metadata_json, created_at) VALUES ('w1', 'lead.stage.update', 'conversation', ?, '{\"stage\":\"awaiting_contract\"}', '2026-11-12T15:00:00Z')").run(a.channelId);
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0088_contract_sent_backfill.sql"), "utf8"));
    expect(sqlite.prepare("SELECT channel_id AS c, kind, quantity, occurred_on AS d FROM contract_events ORDER BY channel_id").all()).toEqual([
      { c: "ch-20", kind: "sent", quantity: 1, d: "2026-11-12" }, { c: "ch-21", kind: "sent", quantity: 1, d: expect.any(String) },
    ]);
    sqlite.prepare("UPDATE conversation_channels SET lost_at = '2026-11-20T12:00:00Z' WHERE id = ?").run(b.channelId);
    const body = await (await contractsReport(env, new URL("https://crm.test/api/contracts/report?all=1"))).json() as ReturnType<typeof buildContractsReport>;
    expect(body.pending.map((item) => item.clientName)).toEqual(["Aguardando A"]);
    expect(body.cards.pendingContracts).toBe(1);
  });
});

describe("contratos: migration com dados já existentes (backfill)", () => {
  it("contratos já assinados antes da tabela entram com 1, na data da marcação", () => {
    const { sqlite, addClient } = setup();
    const a = addClient("10", "Já Assinou");
    const b = addClient("11", "Só Etapa Atual");
    addClient("12", "Ainda Não");
    sqlite.prepare("UPDATE conversation_channels SET stage = 'contract_signed', updated_at = '2026-11-05T15:00:00Z' WHERE id = ?").run(b.channelId);
    sqlite.prepare("INSERT INTO audit_logs (id, action, entity_type, entity_id, metadata_json, created_at) VALUES ('l1', 'conversation.flow.update', 'conversation', ?, '{\"status\":\"in_progress\",\"stage\":\"contract_signed\"}', '2026-10-20T01:00:00Z')").run(a.channelId);
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0087_contract_events.sql"), "utf8"));
    expect(sqlite.prepare("SELECT channel_id AS c, kind, quantity, occurred_on AS d, source FROM contract_events ORDER BY channel_id").all()).toEqual([
      { c: "ch-10", kind: "signed", quantity: 1, d: "2026-10-19", source: "backfill" }, // 01h UTC = 21h do dia 19 em Manaus
      { c: "ch-11", kind: "signed", quantity: 1, d: "2026-11-05", source: "backfill" },
    ]);
  });
});
