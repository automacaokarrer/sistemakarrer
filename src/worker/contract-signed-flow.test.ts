import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProcess } from "./processes";
import { updateConversationStatus } from "./repository";
import { updateConversationTag } from "./tags";
import { listLegalReferrals, resendProtocolNotice, updateLegalReferral } from "./legal-referrals";
import { manausDate } from "./publications";
import { handleZApiWebhook } from "./webhook";
import type { AppEnv, SessionUser } from "./types";

vi.mock("./auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("./auth")>()), safeEqual: async () => true }));

const KARINY_PHONE = "5592999990001";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const events: Array<{ room: string; event: Record<string, unknown> }> = [];
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = {
    ENVIRONMENT: "production", ZAPI_WEBHOOK_TOKEN: "t", ZAPI_INSTANCE_ID: "i", ZAPI_INSTANCE_TOKEN: "k", ZAPI_CLIENT_TOKEN: "c", KARINY_WHATSAPP_PHONE: KARINY_PHONE,
    DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => Promise.all(list.map((item) => item.run())) },
    CHAT_ROOMS: { getByName: (room: string) => ({ broadcast: async (event: Record<string, unknown>) => { events.push({ room, event }); } }) },
  } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('kariny', 'Dra. Kariny', 'kariny@k.test', 'h', 's', 'admin', 1, 1)").run();
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active, can_chat) VALUES ('ana', 'Ana Atendente', 'ana@k.test', 'h', 's', 'attendant', 1, 1, 1)").run();
  const ana = { id: "ana", name: "Ana Atendente", role: "attendant", permissions: { chat: true } } as unknown as SessionUser;
  const kariny = { id: "kariny", name: "Dra. Kariny", role: "admin", permissions: { processes: true, chat: true } } as unknown as SessionUser;
  const customer = async (phone: string, name: string) => {
    await handleZApiWebhook(new Request("https://crm.test/api/webhooks/zapi/t", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messageId: `m-${phone}`, phone, senderName: name, text: { message: "Olá" } }) }), env, "t");
    const row = sqlite.prepare("SELECT cc.id AS channelId, cc.conversation_id AS conversationId, cc.contact_id AS contactId FROM conversation_channels cc JOIN contacts c ON c.id = cc.contact_id WHERE c.phone = ?").get(phone) as { channelId: string; conversationId: string; contactId: string };
    sqlite.prepare("UPDATE conversations SET assignee_id = 'ana' WHERE id = ?").run(row.conversationId);
    return row;
  };
  const json = (body: unknown) => new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { sqlite, env, events, ana, kariny, customer, json };
}

afterEach(() => vi.restoreAllMocks());

describe("contrato assinado → Dra. Kariny → processo cadastrado → aviso no chat", () => {
  it("etapa 'Contrato assinado' avisa a Dra. Kariny e cria encaminhamento e tarefa, uma vez só", async () => {
    const { sqlite, env, ana, customer, json } = setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: `z-${Math.random()}` }), { status: 200 }));
    const client = await customer("5592984078295", "Marcelle Salviano");
    const flow = async (note?: string) => (await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed", ...(note ? { legalNote: note } : {}) }), env, ana, client.channelId)).json() as Promise<Record<string, unknown>>;

    expect(await flow("Cliente pediu urgência")).toMatchObject({ ok: true, stage: "contract_signed" });
    const sent = fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text")).map((call) => JSON.parse(String(call[1]?.body)));
    expect(sent).toHaveLength(1);
    expect(sent[0].phone).toBe(KARINY_PHONE);
    expect(sent[0].message).toContain("Marcelle Salviano");
    expect(sent[0].message).toContain("assinado");
    expect(sqlite.prepare("SELECT status, message FROM legal_referrals").all()).toEqual([{ status: "pending", message: "Cliente pediu urgência" }]);
    expect(sqlite.prepare("SELECT title, assignee_id AS assignee FROM tasks").all()).toEqual([{ title: "Dar entrada no processo — Marcelle Salviano", assignee: "kariny" }]);
    // A equipe também é avisada no chat interno, mencionando quem vai protocolar.
    const notice = sqlite.prepare("SELECT id, body FROM team_messages ORDER BY id DESC LIMIT 1").get() as { id: number; body: string };
    expect(notice.body).toContain("CONTRATO ASSINADO\nCliente: Marcelle Salviano");
    expect(notice.body).toContain("Tarefa: Dar entrada no processo");
    expect(sqlite.prepare("SELECT user_id AS userId FROM team_message_mentions WHERE message_id = ?").all(notice.id)).toEqual([{ userId: "kariny" }]);

    await flow();
    await flow();
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM team_messages").get()).toEqual({ n: 1 });
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text"))).toHaveLength(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM legal_referrals").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 1 });
  });

  it("outras etapas não avisam; falha do aviso não desfaz a etapa e é informada", async () => {
    const { sqlite, env, ana, customer, json } = setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "z" }), { status: 200 }));
    const client = await customer("5592984078295", "Maria");
    await updateConversationStatus(json({ status: "in_progress", stage: "awaiting_contract" }), env, ana, client.channelId);
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text"))).toHaveLength(0);
    delete (env as unknown as Record<string, unknown>).KARINY_WHATSAPP_PHONE;
    const result = await (await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed" }), env, ana, client.channelId)).json() as { ok: boolean; legalForwardError?: string };
    expect(result.ok).toBe(true);
    expect(result.legalForwardError).toMatch(/Kariny/);
    expect(sqlite.prepare("SELECT stage FROM conversation_channels WHERE id = ?").get(client.channelId)).toEqual({ stage: "contract_signed" });
  });

  it("cliente do tráfego: o Dr. Alysson recebe um aviso curto (uma vez só); a quantidade de contratos entra no relatório e nas mensagens; sem alarme falso de Drive", async () => {
    const { sqlite, env, ana, customer, json } = setup();
    (env as unknown as Record<string, unknown>).ALYSSON_WHATSAPP_PHONE = "5592999990002";
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: `z-${Math.random()}` }), { status: 200 }));
    const client = await customer("5592984078295", "Marcelle Salviano");
    const sends = () => fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text")).map((call) => JSON.parse(String(call[1]?.body)) as { phone: string; message: string });
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed", contractCount: 3 }), env, ana, client.channelId);
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed", contractCount: 3 }), env, ana, client.channelId);
    expect(sends().map((item) => item.phone)).toEqual([KARINY_PHONE, "5592999990002"]);
    expect(sends()[0].message).toContain("Contratos assinados: 3");
    expect(sends()[1].message).toContain("Contrato assinado (Tráfego)");
    expect(sends()[1].message).toContain("Marcelle Salviano");
    expect(sends()[1].message).toContain("Já foi encaminhado para a Dra. Kariny");
    expect(sqlite.prepare("SELECT kind, quantity, instance_ref AS ref FROM contract_events").all()).toEqual([{ kind: "signed", quantity: 3, ref: "env-default" }]);
    const notice = sqlite.prepare("SELECT body FROM team_messages ORDER BY id DESC LIMIT 1").get() as { body: string };
    expect(notice.body).not.toContain("⚠️");
    expect(notice.body).toContain("Documentação: já está na pasta do Drive do cliente");
    expect(notice.body).toContain("Contratos assinados: 3");

    // Cliente do outro número (Karrer): só a Dra. Kariny é avisada.
    const other = await customer("5592981112222", "Cliente Karrer");
    sqlite.prepare("UPDATE conversation_channels SET instance_ref = 'outra-instancia' WHERE id = ?").run(other.channelId);
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed" }), env, ana, other.channelId);
    expect(sends().filter((item) => item.phone === "5592999990002")).toHaveLength(1);
    expect(sends().filter((item) => item.phone === KARINY_PHONE)).toHaveLength(2);
    // Corrigir a quantidade depois não manda aviso de novo.
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed", contractCount: 2 }), env, ana, client.channelId);
    expect(sqlite.prepare("SELECT quantity FROM contract_events WHERE channel_id = ?").get(client.channelId)).toEqual({ quantity: 2 });
    expect(sends()).toHaveLength(3);
  });

  it("contrato do tráfego assinado antes do aviso existir: o cron envia ao Dr. Alysson uma vez só (e ignora quem já recebeu e o outro número)", async () => {
    const { sqlite, env, ana, customer, json } = setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: `z-${Math.random()}` }), { status: 200 }));
    const sends = () => fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text")).map((call) => JSON.parse(String(call[1]?.body)) as { phone: string; message: string });
    const client = await customer("5592984078295", "ELISANGELA FIGUEIREDO MARINHO");
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed", contractCount: 2 }), env, ana, client.channelId); // sem telefone do Dr. Alysson ainda
    expect(sends().map((item) => item.phone)).toEqual([KARINY_PHONE]);
    (env as unknown as Record<string, unknown>).ALYSSON_WHATSAPP_PHONE = "5592999990002";
    const other = await customer("5592981112222", "Cliente Karrer");
    sqlite.prepare("UPDATE conversation_channels SET instance_ref = 'outra-instancia' WHERE id = ?").run(other.channelId);
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed" }), env, ana, other.channelId);
    const { sendMissedAlyssonNotices } = await import("./tasks");
    expect(await sendMissedAlyssonNotices(env)).toBe(1);
    const alysson = sends().filter((item) => item.phone === "5592999990002");
    expect(alysson).toHaveLength(1);
    expect(alysson[0].message).toContain("ELISANGELA FIGUEIREDO MARINHO");
    expect(alysson[0].message).toContain("Contratos assinados: 2");
    expect(await sendMissedAlyssonNotices(env)).toBe(0); // não repete
    expect(sends().filter((item) => item.phone === "5592999990002")).toHaveLength(1);
    expect(sends().filter((item) => item.phone === KARINY_PHONE)).toHaveLength(2); // Dra. Kariny não recebeu de novo
  });

  it("marcar a etiqueta 'Contrato assinado' também avisa a Dra. Kariny (e desmarcar/remarcar não duplica)", async () => {
    const { env, ana, customer, json } = setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: `z-${Math.random()}` }), { status: 200 }));
    const client = await customer("5592984078295", "João Lima");
    const sends = () => fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text")).length;
    await updateConversationTag(json({ tagId: "awaiting_contract", active: true }), env, ana, client.channelId);
    expect(sends()).toBe(0);
    await updateConversationTag(json({ tagId: "contract_signed", active: true }), env, ana, client.channelId);
    expect(sends()).toBe(1);
    await updateConversationTag(json({ tagId: "contract_signed", active: false }), env, ana, client.channelId);
    await updateConversationTag(json({ tagId: "contract_signed", active: true }), env, ana, client.channelId);
    expect(sends()).toBe(1);
  });

  it("protocolo: grava quem protocolou e o dia, recusa data futura e pessoa inativa, e limpa ao voltar para aguardando", async () => {
    const { sqlite, env, ana, kariny, customer, json } = setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "z" }), { status: 200 }));
    const client = await customer("5592984078295", "Marcelle Salviano");
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed" }), env, ana, client.channelId);
    const referral = sqlite.prepare("SELECT id FROM legal_referrals").get() as { id: string };
    const patch = (body: Record<string, unknown>) => updateLegalReferral(json(body), env, kariny, referral.id);
    await expect(patch({ status: "filed" })).rejects.toThrow(/Informe o número do processo/);
    await expect(patch({ status: "filed", processNumber: "0000001-00.2026.8.04.0001" })).rejects.toThrow(/inválido/);
    const list = async () => ((await (await listLegalReferrals(env)).json()) as { referrals: Array<Record<string, unknown>> }).referrals[0];

    await expect(patch({ status: "filed", filedOn: "2999-01-01" })).rejects.toThrow(/futuro/);
    await expect(patch({ status: "filed", filedOn: "25/11/2026" })).rejects.toThrow(/AAAA-MM-DD/);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('off', 'Inativo', 'off@k.test', 'h', 's', 'attendant', 1, 0)").run();
    await expect(patch({ status: "filed", filedByUserId: "off" })).rejects.toThrow(/inativa/);
    expect((await list()).status).toBe("pending");

    await patch({ status: "filed", filedOn: "2026-11-20", filedByUserId: "ana", processNumber: "0000001-86.2026.8.04.0001" });
    expect(await list()).toMatchObject({ status: "filed", filedOn: "2026-11-20", filedByUserId: "ana", filedByName: "Ana Atendente" });

    await patch({ filedOn: "2026-11-21" });
    expect(await list()).toMatchObject({ status: "filed", filedOn: "2026-11-21", filedByName: "Ana Atendente" });

    await patch({ status: "pending" });
    expect(await list()).toMatchObject({ status: "pending", filedOn: null, filedByUserId: null, filedByName: null });

    await patch({ status: "filed" });
    expect(await list()).toMatchObject({ status: "filed", filedOn: manausDate(), filedByUserId: "kariny" });
  });

  it("protocolo: avisa o cliente com número e consulta pública uma única vez; falha pode ser reenviada", async () => {
    const { sqlite, env, ana, kariny, customer, json } = setup();
    let failing = false;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => failing ? new Response("erro", { status: 500 }) : new Response(JSON.stringify({ messageId: `z-${Math.random()}` }), { status: 200 }));
    const toClient = () => fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text")).map((call) => JSON.parse(String(call[1]?.body)) as { phone: string; message: string }).filter((item) => item.phone === "5592984078295" && item.message.includes("protocolado"));
    const client = await customer("5592984078295", "MARCELLE SALVIANO");
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed" }), env, ana, client.channelId);
    const { id } = sqlite.prepare("SELECT id FROM legal_referrals").get() as { id: string };
    const patch = async (body: unknown) => (await (await updateLegalReferral(json(body), env, kariny, id)).json()) as { clientNotice: { status: string } | null };

    failing = true;
    expect((await patch({ status: "filed", filedOn: "2026-11-20", processNumber: "00000018620268040001" })).clientNotice?.status).toBe("failed");
    expect(sqlite.prepare("SELECT status, client_notice_status AS notice FROM legal_referrals").get()).toEqual({ status: "filed", notice: "failed" });

    failing = false;
    const before = toClient().length;
    const resent = await (await resendProtocolNotice(env, kariny, id)).json() as { clientNotice: { status: string } };
    expect(resent.clientNotice.status).toBe("sent");
    expect(toClient()).toHaveLength(before + 1);
    const text = toClient()[before].message;
    expect(text).toContain("Olá, Marcelle!");
    expect(text).toContain("protocolado em 20/11/2026");
    expect(text).toContain("0000001-86.2026.8.04.0001");
    expect(text).toContain("https://projudi-consulta.tjam.jus.br/publica");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM messages WHERE body LIKE '%protocolado%' AND status = 'sent'").get()).toEqual({ n: 1 });

    // reabrir e protocolar de novo com o mesmo número não manda outra mensagem
    // quantidade de contratos: aparece na lista e pode ser corrigida pelo Jurídico
    const listed = async () => ((await (await listLegalReferrals(env)).json()) as { referrals: Array<{ contractCount: number }> }).referrals[0].contractCount;
    expect(await listed()).toBe(1);
    await patch({ contractCount: 3 });
    expect(await listed()).toBe(3);
    await expect(patch({ contractCount: 0 })).rejects.toThrow(/1 a 50/);

    await patch({ status: "pending" });
    expect((await patch({ status: "filed" })).clientNotice?.status).toBe("skipped");
    expect(toClient()).toHaveLength(before + 1);
    await expect(resendProtocolNotice(env, kariny, id)).rejects.toThrow(/reenvio/);
  });

  it("cadastrar o processo a partir do encaminhamento marca protocolado, liga a tarefa e avisa a equipe no chat", async () => {
    const { sqlite, env, events, ana, kariny, customer, json } = setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: `z-${Math.random()}` }), { status: 200 }));
    const client = await customer("5592984078295", "Marcelle Salviano");
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed" }), env, ana, client.channelId);
    const referral = sqlite.prepare("SELECT id FROM legal_referrals").get() as { id: string };

    const response = await createProcess(json({
      title: "Salviano x Banco", cnjNumber: "0001234-56.2026.8.04.0001", legalReferralId: referral.id,
      parties: [{ name: "Marcelle Salviano", role: "client", contactId: client.contactId }],
    }), env, kariny);
    expect(response.status).toBeLessThan(300);
    const created = await response.json() as { processId: string; internalCode: string };

    expect(sqlite.prepare("SELECT status, filed_at AS filedAt FROM legal_referrals").get()).toMatchObject({ status: "filed", filedAt: expect.any(String) });
    expect(sqlite.prepare("SELECT process_id AS processId FROM tasks").get()).toEqual({ processId: created.processId });
    const notice = sqlite.prepare("SELECT id, author_id AS author, body FROM team_messages ORDER BY id DESC LIMIT 1").get() as { id: number; author: string; body: string };
    expect(notice.author).toBe("kariny");
    expect(notice.body).toContain("foi dada entrada no processo de Marcelle Salviano");
    expect(notice.body).toContain(created.internalCode);
    expect(notice.body).toContain("0001234-56.2026.8.04.0001");
    expect(sqlite.prepare("SELECT user_id AS userId FROM team_message_mentions WHERE message_id = ?").all(notice.id)).toEqual([{ userId: "ana" }]);
    expect(events.some((item) => item.room === "__team__" || (item.event as { type?: string }).type === "team.message")).toBe(true);

    // processo cadastrado sem encaminhamento não manda nada
    const before = sqlite.prepare("SELECT COUNT(*) AS n FROM team_messages").get() as { n: number };
    await createProcess(json({ title: "Outro processo", cnjNumber: "0009999-99.2026.8.04.0001", parties: [] }), env, kariny);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM team_messages").get()).toEqual(before);
  });
});

describe("tarefa de ajuizamento: rodízio Rodrigo → Andrezza → Cellyne, de 5 em 5", () => {
  function withTeam() {
    const ctx = setup();
    const { sqlite } = ctx;
    for (const [id, name, position] of [["rodrigo", "RODRIGO ALENCAR DE ARRUDA CAMARA", 1], ["andrezza", "Andrezza Adriely de Andrade", 2], ["cellyne", "CELLYNE KARRER DA COSTA", 3]] as const) {
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES (?, ?, ?, 'h', 's', 'attendant', 1, 1)").run(id, name, `${id}@k.test`);
      sqlite.prepare("INSERT INTO legal_protocol_team (user_id, position) VALUES (?, ?)").run(id, position);
    }
    // A Dra. Kariny pode estar ativa ou ausente: a regra do rodízio não depende disso.
    const kariny = (minutesAgo: number | null) => {
      sqlite.prepare("DELETE FROM sessions WHERE user_id = 'kariny'").run();
      if (minutesAgo !== null) sqlite.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at) VALUES ('s1', 'kariny', 'th', ?, ?)")
        .run(new Date(Date.now() + 3_600_000).toISOString(), new Date(Date.now() - minutesAgo * 60_000).toISOString());
    };
    return { ...ctx, kariny };
  }
  const sign = async (ctx: ReturnType<typeof withTeam>, index: number) => {
    const client = await ctx.customer(`559299900${String(index).padStart(4, "0")}`, `Cliente ${index}`);
    await updateConversationStatus(ctx.json({ status: "in_progress", stage: "contract_signed" }), ctx.env, ctx.ana, client.channelId);
    return client;
  };
  const owners = (sqlite: DatabaseSync) => (sqlite.prepare("SELECT assignee_id AS a FROM tasks ORDER BY created_at, rowid").all() as Array<{ a: string }>).map((row) => row.a);

  it("a tarefa vai para quem ajuíza (Rodrigo primeiro), mesmo com a Dra. Kariny ativa; ela e quem ajuíza são avisados no chat interno e ela no WhatsApp", async () => {
    const ctx = withTeam();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "z" }), { status: 200 }));
    ctx.kariny(5);
    const client = await sign(ctx, 1);
    expect(owners(ctx.sqlite)).toEqual(["rodrigo"]);
    expect(ctx.sqlite.prepare("SELECT COUNT(*) AS n FROM legal_protocol_assignments").get()).toEqual({ n: 1 });
    const notice = ctx.sqlite.prepare("SELECT id, body FROM team_messages ORDER BY id DESC LIMIT 1").get() as { id: number; body: string };
    expect(notice.body).toContain("Tem processo para ajuizar");
    expect(notice.body).toContain("Ajuizar: Rodrigo (processo 1 de 5");
    expect(notice.body).toContain("Situação: aguardando protocolo");
    expect(notice.body).toContain("Documentação: já está na pasta do Drive do cliente");
    expect(notice.body).not.toContain("ainda não há arquivos");
    expect(notice.body).not.toMatch(/https?:|www./); // sem links
    const mentioned = (ctx.sqlite.prepare("SELECT user_id AS u FROM team_message_mentions WHERE message_id = ?").all(notice.id) as Array<{ u: string }>).map((row) => row.u).sort();
    expect(mentioned).toEqual(["kariny", "rodrigo"]);
    const whatsapp = fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text")).map((call) => JSON.parse(String(call[1]?.body)) as { phone: string; message: string });
    expect(whatsapp[0].phone).toBe(KARINY_PHONE);
    expect(whatsapp[0].message).toContain("Encaminhado para ajuizar: *Rodrigo*");
    expect(whatsapp[0].message).toContain("processo 1 de 5");
    ctx.sqlite.prepare("INSERT INTO contact_documents (id, contact_id, file_name, mime_type, drive_file_id) VALUES ('d1', ?, 'rg.pdf', 'application/pdf', 'drv1')").run(client.contactId);
  });

  it("5 processos para o Rodrigo, os 5 seguintes para a Andrezza, depois 5 para a Cellyne, e o ciclo recomeça", async () => {
    const ctx = withTeam();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "z" }), { status: 200 }));
    ctx.kariny(180);
    for (let index = 1; index <= 16; index += 1) await sign(ctx, index);
    expect(owners(ctx.sqlite)).toEqual([...Array(5).fill("rodrigo"), ...Array(5).fill("andrezza"), ...Array(5).fill("cellyne"), "rodrigo"]);
    const bodies = (ctx.sqlite.prepare("SELECT body FROM team_messages ORDER BY id").all() as Array<{ body: string }>).map((row) => row.body);
    // Mensagem automática do sistema: sem autor humano e sem nome de quem marcou o contrato.
    expect(ctx.sqlite.prepare("SELECT author_id AS a, author_name AS n FROM team_messages ORDER BY id LIMIT 1").get()).toEqual({ a: null, n: "Sistema Karrer" });
    expect(bodies[0]).not.toContain("marcado por");
    expect(bodies[0]).toContain("Ajuizar: Rodrigo (processo 1 de 5");
    expect(bodies[4]).toContain("processo 5 de 5");
    expect(bodies[5]).toContain("Ajuizar: Andrezza (processo 1 de 5");
    expect(bodies[10]).toContain("Ajuizar: Cellyne (processo 1 de 5");
    expect(bodies[15]).toContain("Ajuizar: Rodrigo (processo 1 de 5");
  });

  it("repetir o contrato assinado não duplica a tarefa nem muda quem ajuíza", async () => {
    const ctx = withTeam();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "z" }), { status: 200 }));
    ctx.kariny(null);
    const client = await sign(ctx, 1);
    expect(owners(ctx.sqlite)).toEqual(["rodrigo"]);
    ctx.kariny(1);
    await updateConversationStatus(ctx.json({ status: "in_progress", stage: "contract_signed" }), ctx.env, ctx.ana, client.channelId);
    expect(owners(ctx.sqlite)).toEqual(["rodrigo"]);
    expect(ctx.sqlite.prepare("SELECT COUNT(*) AS n FROM legal_protocol_assignments").get()).toEqual({ n: 1 });
  });

  it("sem equipe cadastrada, a tarefa continua com a Dra. Kariny", async () => {
    const ctx = setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "z" }), { status: 200 }));
    const client = await ctx.customer("5592988887001", "Sem Equipe");
    await updateConversationStatus(ctx.json({ status: "in_progress", stage: "contract_signed" }), ctx.env, ctx.ana, client.channelId);
    expect(ctx.sqlite.prepare("SELECT assignee_id AS a FROM tasks").all()).toEqual([{ a: "kariny" }]);
  });
});

describe("aviso do contrato assinado informa a documentação no Drive", () => {
  it("diz quantos arquivos do cliente já estão no Drive", async () => {
    const ctx = setup();
    (ctx.env as unknown as { APP_BASE_URL: string }).APP_BASE_URL = "https://crm.test";
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "z" }), { status: 200 }));
    const client = await ctx.customer("5592988887777", "Cliente Com Docs");
    for (const [id, name] of [["d1", "rg.pdf"], ["d2", "cpf.pdf"]]) ctx.sqlite.prepare("INSERT INTO contact_documents (id, contact_id, file_name, mime_type, drive_file_id) VALUES (?, ?, ?, 'application/pdf', ?)").run(id, client.contactId, name, `drv-${id}`);
    await updateConversationStatus(ctx.json({ status: "in_progress", stage: "contract_signed" }), ctx.env, ctx.ana, client.channelId);
    const notice = ctx.sqlite.prepare("SELECT body FROM team_messages ORDER BY id DESC LIMIT 1").get() as { body: string };
    expect(notice.body).toContain("Documentação: já está na pasta do Drive (2 arquivos)");
    expect(notice.body).not.toMatch(/https?:|www./); // sem links
  });
});
