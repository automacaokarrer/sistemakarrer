import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildMorningMessages, isMorningReportHour, loadMorningSnapshot, resendMorningReport, sendMorningReports } from "./morning-report";
import type { AppEnv } from "./types";

const hub = vi.hoisted(() => ({ phones: {} as Record<string, string | undefined> }));
const zapi = vi.hoisted(() => ({ sent: [] as Array<{ phone: string; text: string }> }));
vi.mock("./api-hub-secrets", () => ({ getApiHubSecret: vi.fn(async (_env: unknown, name: string) => hub.phones[name]) }));
vi.mock("./zapi", () => ({ sendTextDetailed: vi.fn(async (_env: unknown, phone: string, text: string) => { zapi.sent.push({ phone, text }); return { messageId: `m${zapi.sent.length}` }; }) }));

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
  sqlite.prepare("INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES ('l1', 'Kariny Bianca', '1', 'AM', 'am1')").run();
  let seq = 0;
  const add = (createdAt: string, options: { due?: string; client?: string; counter?: string; kind?: string; cnj?: string } = {}) => {
    seq += 1;
    const id = `p${seq}`;
    sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, cnj_number, tribunal, court_body, procedural_class, operational_status, original_text, published_on, available_on, created_at) VALUES (?, 'djen', ?, ?, ?, 'TJAM', '1ª Vara Cível', 'PROCEDIMENTO COMUM', 'new', 'texto', '2026-11-27', '2026-11-26', ?)")
      .run(id, id, id, options.cnj ?? `000000${seq}0120268040001`.slice(0, 20), createdAt);
    sqlite.prepare("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?, 'l1', 'recipient')").run(id);
    sqlite.prepare("INSERT INTO publication_analysis (publication_id, doc_kind, client_name, counterparty_name, analyzer_version) VALUES (?, ?, ?, ?, 1)").run(id, options.kind ?? "intimacao", options.client ?? "CLIENTE EXEMPLO", options.counter ?? "RÉU S.A.");
    if (options.due) sqlite.prepare("INSERT INTO publication_deadlines (id, publication_id, kind, due_on, days_count, counting_method, status) VALUES (?, ?, 'legal', ?, 10, 'business', 'suggested')").run(`d${seq}`, id, options.due);
    return id;
  };
  return { sqlite, env, add };
}

beforeEach(() => { hub.phones = { KARINY_WHATSAPP_PHONE: "5592911111111", ALYSSON_WHATSAPP_PHONE: "5592922222222", ADMIN_WHATSAPP_PHONE: "5592933333333" }; zapi.sent = []; });

describe("relatório das 8h", () => {
  it("roda às 8h de Manaus (12h UTC)", () => {
    expect(isMorningReportHour(new Date("2026-11-30T12:00:00.000Z"))).toBe(true);
    expect(isMorningReportHour(new Date("2026-11-30T13:00:00.000Z"))).toBe(false);
    expect(isMorningReportHour(new Date("2026-11-30T11:00:00.000Z"))).toBe(false);
  });

  it("pega só o que chegou entre as 8h de ontem e as 8h de hoje, com processo, partes e prazo (os que têm prazo primeiro)", async () => {
    const { env, add } = setup();
    add("2026-11-29T11:00:00Z", { client: "ANTES DA JANELA" });
    const semPrazo = add("2026-11-30T05:00:00Z", { client: "SEM PRAZO", kind: "despacho" });
    const comPrazo = add("2026-11-29T15:00:00Z", { due: "2026-12-04", client: "MARIA DA SILVA", counter: "BANCO X S.A.", kind: "sentenca", cnj: "00012345620268040001" });
    add("2026-11-30T13:00:00Z", { client: "DEPOIS DA JANELA" });
    const snapshot = await loadMorningSnapshot(env, "2026-11-30");
    expect(snapshot.total).toBe(2);
    expect(snapshot.arrivals.map((a) => a.id)).toEqual([comPrazo, semPrazo]);
    expect(snapshot.arrivals[0]).toMatchObject({ cliente: "MARIA DA SILVA", contraparte: "BANCO X S.A.", cnj: "00012345620268040001" });
    expect(snapshot.arrivals[0].prazo).toMatchObject({ dueOn: "2026-12-04", sugerido: false });
    expect(snapshot.arrivals[1].prazo).toBeNull();
    const text = buildMorningMessages(snapshot).join("\n");
    expect(text).toContain("INTIMAÇÕES QUE CHEGARAM");
    expect(text).toContain("Segunda-feira, 30/11/2026 · 8h (Manaus)");
    expect(text).toContain("Intimações novas: *2*");
    expect(text).toContain("Processos envolvidos: *2*");
    expect(text).toContain("MARIA DA SILVA × BANCO X S.A.");
    expect(text).toContain("0001234-56.2026.8.04.0001");
    expect(text).toContain("Prazo: *04/12/2026*");
    expect(text).toContain("Prazo: não identificado no texto");
    expect(text).toContain("Kariny Bianca");
  });

  it("divide em várias mensagens quando são muitas intimações e nunca estoura o tamanho do WhatsApp", async () => {
    const { env, add } = setup();
    for (let i = 0; i < 20; i += 1) add("2026-11-29T15:00:00Z", { due: "2026-12-10", client: `CLIENTE NÚMERO ${i} COM NOME BEM COMPRIDO PARA TESTAR`, counter: "EMPRESA RÉ COM RAZÃO SOCIAL LONGA LTDA" });
    const messages = buildMorningMessages(await loadMorningSnapshot(env, "2026-11-30"));
    expect(messages).toHaveLength(4);
    expect(messages[0]).toContain("📬 *RESUMO*");
    expect(messages[1]).not.toContain("📬 *RESUMO*");
    expect(messages[3]).toContain("4/4");
    for (const message of messages) expect(message.length).toBeLessThan(4000);
  });

  it("manda para Karine, Alysson e o administrador; repetir não duplica; avisa quando não chegou nada", async () => {
    const { sqlite, env, add } = setup();
    add("2026-11-29T15:00:00Z", { due: "2026-12-04" });
    const monday = new Date("2026-11-30T12:00:00.000Z");
    const first = await sendMorningReports(env, monday);
    expect(first).toMatchObject({ recipientsConfigured: 3, messagesSent: 3, messagesFailed: 0 });
    expect(new Set(zapi.sent.map((item) => item.phone))).toEqual(new Set(["5592911111111", "5592922222222", "5592933333333"]));
    expect(sqlite.prepare("SELECT recipient_key AS k, COUNT(*) AS n FROM daily_whatsapp_report_deliveries WHERE report_kind = 'morning' GROUP BY 1 ORDER BY 1").all()).toEqual([{ k: "admin", n: 1 }, { k: "alysson", n: 1 }, { k: "karine", n: 1 }]);
    expect(await sendMorningReports(env, monday)).toMatchObject({ messagesSent: 0, messagesSkipped: 3 });
    const tuesday = await sendMorningReports(env, new Date("2026-12-01T12:00:00.000Z"));
    expect(tuesday?.messagesSent).toBe(3);
    expect(zapi.sent.at(-1)?.text).toContain("Nenhuma intimação nova chegou");
  });

  it("sábado e domingo sem nenhuma intimação nova não mandam nada; com intimação, mandam", async () => {
    const { env, add } = setup();
    expect(await sendMorningReports(env, new Date("2026-11-29T12:00:00.000Z"))).toBeNull(); // domingo
    expect(zapi.sent).toHaveLength(0);
    add("2026-11-28T15:00:00Z", { due: "2026-12-04" }); // dentro da janela de domingo (sáb 8h → dom 8h)
    const sunday = await sendMorningReports(env, new Date("2026-11-29T12:00:00.000Z"));
    expect(sunday?.messagesSent).toBe(3);
  });

  it("telefone do administrador ainda não cadastrado: os outros recebem e o resumo avisa quem faltou", async () => {
    const { env, add } = setup();
    add("2026-11-29T15:00:00Z");
    hub.phones.ADMIN_WHATSAPP_PHONE = undefined;
    const result = await sendMorningReports(env, new Date("2026-11-30T12:00:00.000Z"));
    expect(result).toMatchObject({ recipientsConfigured: 2, messagesSent: 2, missingRecipients: ["admin"] });
  });

  it("sem o campo do administrador, usa o número do Thiago já cadastrado; 'só quem falta' manda apenas ao que ainda não recebeu", async () => {
    const { env, add } = setup();
    add("2026-11-29T15:00:00Z");
    hub.phones.ADMIN_WHATSAPP_PHONE = undefined;
    hub.phones.THIAGO_WHATSAPP_PHONE = "5592986096874";
    const result = await sendMorningReports(env, new Date("2026-11-30T12:00:00.000Z"));
    expect(result).toMatchObject({ recipientsConfigured: 3, messagesSent: 3 });
    expect(zapi.sent.map((item) => item.phone)).toContain("5592986096874");
    // repetir sem liberar nada (modo "só quem falta") não duplica para ninguém
    expect(await sendMorningReports(env, new Date("2026-11-30T12:00:00.000Z"))).toMatchObject({ messagesSent: 0, messagesSkipped: 3 });
  });

  it("reenvio manual do administrador: libera as mensagens de hoje e manda de novo para todos, e fica no registro de auditoria", async () => {
    const { sqlite, env, add } = setup();
    const today = new Date().toISOString().slice(0, 10);
    add(`${today}T05:00:00Z`, { due: "2026-12-04" });
    // Hoje (Manaus) = data do relógio; força o relatório de hoje no mesmo dia do reenvio.
    const first = await sendMorningReports(env, new Date());
    if (!first) return; // fim de semana sem intimação: nada a reenviar neste dia
    const before = zapi.sent.length;
    expect(before).toBeGreaterThan(0);
    const admin = { id: "adm", name: "Admin", role: "admin", permissions: {} } as never;
    const response = await resendMorningReport(env, admin);
    expect(response.status).toBe(202);
    expect(zapi.sent.length).toBe(before * 2);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'report.morning.resend'").get()).toEqual({ n: 1 });
  });
});
