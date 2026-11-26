import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProcess } from "./processes";
import { updateConversationStatus } from "./repository";
import { updateConversationTag } from "./tags";
import { listLegalReferrals, updateLegalReferral } from "./legal-referrals";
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
    expect(notice.body).toContain("Contrato assinado — Marcelle Salviano");
    expect(notice.body).toContain("Dar entrada no processo");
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

  it("marcar a etiqueta 'Contrato assinado' também avisa a Dra. Kariny (e desmarcar/remarcar não duplica)", async () => {
    const { env, ana, customer, json } = setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: `z-${Math.random()}` }), { status: 200 }));
    const client = await customer("5592984078295", "João Lima");
    const sends = () => fetchMock.mock.calls.filter((call) => String(call[0]).includes("send-text")).length;
    await updateConversationTag(json({ tagId: "tag-waiting-contract", active: true }), env, ana, client.channelId);
    expect(sends()).toBe(0);
    await updateConversationTag(json({ tagId: "tag-contract-signed", active: true }), env, ana, client.channelId);
    expect(sends()).toBe(1);
    await updateConversationTag(json({ tagId: "tag-contract-signed", active: false }), env, ana, client.channelId);
    await updateConversationTag(json({ tagId: "tag-contract-signed", active: true }), env, ana, client.channelId);
    expect(sends()).toBe(1);
  });

  it("protocolo: grava quem protocolou e o dia, recusa data futura e pessoa inativa, e limpa ao voltar para aguardando", async () => {
    const { sqlite, env, ana, kariny, customer, json } = setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ messageId: "z" }), { status: 200 }));
    const client = await customer("5592984078295", "Marcelle Salviano");
    await updateConversationStatus(json({ status: "in_progress", stage: "contract_signed" }), env, ana, client.channelId);
    const referral = sqlite.prepare("SELECT id FROM legal_referrals").get() as { id: string };
    const patch = (body: unknown) => updateLegalReferral(json(body), env, kariny, referral.id);
    const list = async () => ((await (await listLegalReferrals(env)).json()) as { referrals: Array<Record<string, unknown>> }).referrals[0];

    await expect(patch({ status: "filed", filedOn: "2999-01-01" })).rejects.toThrow(/futuro/);
    await expect(patch({ status: "filed", filedOn: "25/11/2026" })).rejects.toThrow(/AAAA-MM-DD/);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('off', 'Inativo', 'off@k.test', 'h', 's', 'attendant', 1, 0)").run();
    await expect(patch({ status: "filed", filedByUserId: "off" })).rejects.toThrow(/inativa/);
    expect((await list()).status).toBe("pending");

    await patch({ status: "filed", filedOn: "2026-11-20", filedByUserId: "ana" });
    expect(await list()).toMatchObject({ status: "filed", filedOn: "2026-11-20", filedByUserId: "ana", filedByName: "Ana Atendente" });

    await patch({ filedOn: "2026-11-21" });
    expect(await list()).toMatchObject({ status: "filed", filedOn: "2026-11-21", filedByName: "Ana Atendente" });

    await patch({ status: "pending" });
    expect(await list()).toMatchObject({ status: "pending", filedOn: null, filedByUserId: null, filedByName: null });

    await patch({ status: "filed" });
    expect(await list()).toMatchObject({ status: "filed", filedOn: manausDate(), filedByUserId: "kariny" });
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
