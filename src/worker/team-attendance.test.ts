import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { activeMinutes, buildTeamAttendance, buildTeamAttendanceText, loadTeamAttendance } from "./team-attendance";
import type { AppEnv } from "./types";

const at = (time: string) => `2026-11-30T${time}:00Z`;

describe("atendimento da equipe: tempo ativo", () => {
  it("agrupa mensagens com até 10 min entre elas em sessões; cada sessão vale no mínimo 1 min", () => {
    expect(activeMinutes([])).toBe(0);
    expect(activeMinutes([at("12:00")])).toBe(1);
    expect(activeMinutes([at("12:00"), at("12:05"), at("12:12")])).toBe(12); // uma sessão de 12 min
    expect(activeMinutes([at("12:00"), at("12:04"), at("14:00"), at("14:02")])).toBe(4 + 2); // duas sessões
    expect(activeMinutes([at("12:00"), at("12:30")])).toBe(2); // sessões soltas de 1 min cada
  });
});

describe("atendimento da equipe: montagem e texto", () => {
  const messages = [
    { userId: "u1", userName: "Maninho Criativos", channelId: "c1", ref: "env-default", at: at("13:00"), phone: "5592900000001" },
    { userId: "u1", userName: "Maninho Criativos", channelId: "c1", ref: "env-default", at: at("13:06"), phone: "5592900000001" },
    { userId: "u1", userName: "Maninho Criativos", channelId: "c2", ref: "outra", at: at("15:00"), phone: "5592900000002" },
    { userId: "u2", userName: "Ana Atendente", channelId: "c3", ref: "env-default", at: at("16:00"), phone: "5592900000003" },
    { userId: "u1", userName: "Maninho Criativos", channelId: "c9", ref: "env-default", at: at("16:30"), phone: "5592999990001" }, // aviso do sistema à Dra. Kariny: não é lead
  ];
  const data = buildTeamAttendance({
    reportDate: "2026-11-30", messages, teamPhones: ["5592999990001"],
    contracts: [{ userId: "u1", ref: "env-default", kind: "signed", quantity: 3, clients: 2 }, { userId: "u1", ref: "env-default", kind: "sent", quantity: 1, clients: 1 }, { userId: "fora", ref: "env-default", kind: "signed", quantity: 5, clients: 5 }],
    pending: [
      { userId: "u1", userName: "Maninho Criativos", clientName: "FULANO DE TAL", ref: "env-default", stage: "awaiting_documents" },
      { userId: "u2", userName: "Ana Atendente", clientName: "Beltrano", ref: "outra", stage: "awaiting_contract" },
      { userId: null, userName: null, clientName: "Ninguém atende", ref: "env-default", stage: "awaiting_documents" }, // fora do chat: não entra
      { userId: "u1", userName: "Maninho Criativos", clientName: "Cicrano", ref: "env-default", stage: "contract_signed" }, // não está pendente
    ],
  });

  it("conta leads, mensagens, tempo, contratos e pendentes por usuário e por número; ignora aviso do sistema e quem está fora do chat", () => {
    const maninho = data.users.find((user) => user.userId === "u1")!;
    expect(maninho.byOrigin.traffic).toMatchObject({ leads: 1, messages: 2, activeMinutes: 6, signed: 3, signedClients: 2, sent: 1 });
    expect(maninho.byOrigin.karrer).toMatchObject({ leads: 1, messages: 1, activeMinutes: 1, signed: 0 });
    expect(maninho.pending).toEqual([{ clientName: "FULANO DE TAL", origin: "traffic", what: "documentos" }]);
    expect(data.users.map((user) => user.userId)).toEqual(["u1", "u2"]); // contrato de quem não atendeu hoje não entra
    expect(data.totals.traffic).toMatchObject({ leads: 2, signed: 3 });
    expect(data.totals.karrer).toMatchObject({ leads: 1 });
  });

  it("texto: só usuários do sistema, separado por Tráfego e Karrer, com pendentes", () => {
    const text = buildTeamAttendanceText(data);
    expect(text).toContain("ATENDIMENTO DA EQUIPE");
    expect(text).toContain("🔴 Tráfego: *2* leads atendidos");
    expect(text).toContain("🟡 Karrer: *1* lead atendido");
    expect(text).toContain("👤 *Maninho Criativos*");
    expect(text).toContain("🔴 Tráfego: 1 lead · 2 mensagens · ⏱ 6 min · 📄 3 contratos assinados · 📤 1 enviado");
    expect(text).toContain("Pendentes do cliente (1)");
    expect(text).toContain("FULANO DE TAL — documentos 🔴");
    expect(text).not.toContain("Ninguém atende");
    expect(text.length).toBeLessThan(3500);
    expect(buildTeamAttendanceText(buildTeamAttendance({ reportDate: "2026-11-30", messages: [], teamPhones: [], contracts: [], pending: [] }))).toContain("Nenhum atendimento registrado hoje");
  });
});

describe("atendimento da equipe: banco", () => {
  it("lê mensagens humanas do dia (Manaus), contratos e pendentes do banco", async () => {
    const sqlite = new DatabaseSync(":memory:");
    for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
    sqlite.exec("PRAGMA foreign_keys = OFF");
    const wrap = (sql: string, values: unknown[]) => ({
      first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
    });
    const env = { KARINY_WHATSAPP_PHONE: "5592999990001", DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u1', 'Maninho Criativos', 'm@k.t', 'h', 's')").run();
    const client = (id: string, name: string, phone: string, ref: string, stage = "Primeiro contato") => {
      sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES (?, ?, ?)").run(`ct-${id}`, phone, name);
      sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run(`cv-${id}`, `ct-${id}`);
      sqlite.prepare("INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref, stage, assignee_id) VALUES (?, ?, ?, ?, ?, 'u1')").run(`ch-${id}`, `cv-${id}`, `ct-${id}`, ref, stage);
    };
    client("1", "Cliente Tráfego", "5592900000001", "env-default", "awaiting_documents");
    client("2", "Dra. Kariny", "5592999990001", "env-default");
    const send = (id: string, channel: string, when: string, status = "sent") => sqlite.prepare("INSERT INTO messages (id, conversation_id, channel_id, sender_user_id, direction, type, body, status, zapi_instance_ref, created_at) VALUES (?, ?, ?, 'u1', 'outbound', 'text', 'oi', ?, 'env-default', ?)").run(id, channel.replace("ch-", "cv-"), channel, status, when);
    send("m1", "ch-1", "2026-11-30T14:00:00Z"); send("m2", "ch-1", "2026-11-30T14:03:00Z"); send("m3", "ch-1", "2026-11-30T14:04:00Z", "failed");
    send("m4", "ch-1", "2026-12-01T05:00:00Z"); // 01h de Manaus do dia 1 — fora
    send("m5", "ch-2", "2026-11-30T15:00:00Z"); // aviso do sistema à Dra. Kariny — não é lead
    sqlite.prepare("INSERT INTO contract_events (id, kind, quantity, channel_id, contact_id, instance_ref, created_by, occurred_on) VALUES ('e1', 'signed', 2, 'ch-1', 'ct-1', 'env-default', 'u1', '2026-11-30')").run();
    const data = await loadTeamAttendance(env, "2026-11-30");
    expect(data.users).toHaveLength(1);
    expect(data.users[0].byOrigin.traffic).toMatchObject({ leads: 1, messages: 2, activeMinutes: 3, signed: 2 });
    expect(data.users[0].pending).toEqual([{ clientName: "Cliente Tráfego", origin: "traffic", what: "documentos" }]);
  });
});
