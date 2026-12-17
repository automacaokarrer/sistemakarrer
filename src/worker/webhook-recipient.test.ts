import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { handleZApiWebhook } from "./webhook";
import { sendMessage } from "./repository";
import { setMessageTaskDone } from "./message-actions";
import type { AppEnv, SessionUser } from "./types";

vi.mock("./auth", () => ({ safeEqual: async () => true }));

function testEnvironment() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of ["0001_initial.sql", "0004_user_profiles.sql", "0006_conversation_waiting.sql", "0011_luna_conversation_control.sql", "0014_message_actions.sql", "0021_zapi_delivery_controls.sql", "0056_api_hub.sql", "0063_zapi_instance_scoping.sql", "0064_zapi_channel_threads.sql", "0065_group_support.sql", "0068_message_kinds.sql", "0074_message_task_done.sql", "0112_contact_instagram.sql", "0113_contact_name_source.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  }
  sqlite.exec(`CREATE TRIGGER test_conversation_channel AFTER INSERT ON conversations
    BEGIN INSERT OR IGNORE INTO conversation_channels (id, conversation_id, contact_id, instance_ref) VALUES (NEW.id, NEW.id, NEW.contact_id, 'env-default'); END;
    CREATE TRIGGER test_message_channel AFTER INSERT ON messages WHEN NEW.channel_id IS NULL
    BEGIN UPDATE messages SET channel_id = NEW.conversation_id WHERE id = NEW.id; END;`);
  const events: Array<{ room: string; event: Record<string, unknown> }> = [];
  const prepare = (sql: string) => ({
    bind: (...values: unknown[]) => ({
      first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
      run: async () => {
        const result = sqlite.prepare(sql).run(...values as []);
        return { meta: { changes: Number(result.changes) } };
      },
    }),
  });
  const env = {
    ZAPI_WEBHOOK_TOKEN: "local-test-token",
    DB: { prepare, batch: async (statements: Array<{ run: () => Promise<unknown> }>) => Promise.all(statements.map((statement) => statement.run())) },
    CHAT_ROOMS: { getByName: (room: string) => ({ broadcast: async (event: Record<string, unknown>) => { events.push({ room, event }); } }) },
  } as unknown as AppEnv;
  const callback = (payload: Record<string, unknown>) => handleZApiWebhook(new Request("https://crm.test/api/webhooks/zapi", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  }), env, "local-test-token");
  return { sqlite, events, callback, env };
}

describe("identidade do destinatário Z-API", () => {
  it("preserva LID recebido e vincula o número real posterior à mesma conversa", async () => {
    const { sqlite, callback, events } = testEnvironment();
    try {
      const lid = "65998849469@lid";
      expect((await callback({ messageId: "in-1", phone: lid, chatLid: lid, text: { message: "Olá" } })).status).toBe(201);
      expect(sqlite.prepare("SELECT phone, chat_lid FROM contacts").get()).toEqual({ phone: lid, chat_lid: lid });

      expect((await callback({ messageId: "in-2", phone: "5592984078295", chatLid: lid, text: { message: "Retorno" } })).status).toBe(201);
      expect(sqlite.prepare("SELECT phone, chat_lid FROM contacts").get()).toEqual({ phone: "5592984078295", chat_lid: lid });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM contacts").get()).toEqual({ total: 1 });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM conversations").get()).toEqual({ total: 1 });
      expect(events).toContainEqual(expect.objectContaining({ room: "__inbox__", event: expect.objectContaining({ type: "message.incoming" }) }));
    } finally { sqlite.close(); }
  });

  it("substitui um nome ausente pelo nome real recebido depois", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      const lid = "273529975083158@lid";
      await callback({ messageId: "name-1", phone: lid, chatLid: lid, text: { message: "Olá" } });
      expect(sqlite.prepare("SELECT name FROM contacts").get()).toEqual({ name: null });

      await callback({ messageId: "name-2", phone: "554396716088", chatLid: lid, senderName: "Paulo Oliveira", text: { message: "Meu nome é Paulo" } });
      expect(sqlite.prepare("SELECT name, phone, chat_lid FROM contacts").get()).toEqual({
        name: "Paulo Oliveira", phone: "554396716088", chat_lid: lid,
      });
    } finally { sqlite.close(); }
  });

  it("grava mensagem de grupo em instância gerenciada, nomeando o contato pelo grupo", async () => {
    const { sqlite, env } = testEnvironment();
    try {
      const group = (payload: Record<string, unknown>) => handleZApiWebhook(new Request("https://crm.test/api/webhooks/zapi/managed", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      }), env, "local-test-token", undefined, "local-test-token", "managed-instance");
      const response = await group({ messageId: "grp-1", phone: "120363019502650977-group", isGroup: true, chatName: "Clientes Apagão",
        senderName: "Maria Souza", participantPhone: "5592999990000", text: { message: "Bom dia" } });

      expect(response.status).toBe(201);
      expect(sqlite.prepare("SELECT phone, name, is_group FROM contacts").get()).toEqual({ phone: "120363019502650977-group", name: "Clientes Apagão", is_group: 1 });
      expect(sqlite.prepare("SELECT type, body, direction, sender_participant FROM messages").get())
        .toEqual({ type: "text", body: "Bom dia", direction: "inbound", sender_participant: "Maria Souza · +55 (92) 99999-0000" });

      await group({ messageId: "grp-2", phone: "120363019502650977-group", isGroup: true, chatName: "Clientes Apagão",
        senderName: "João Lima", participantPhone: "5592888880000", text: { message: "Obrigado" } });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM contacts").get()).toEqual({ total: 1 });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM messages").get()).toEqual({ total: 2 });
    } finally { sqlite.close(); }
  });

  it("também grava grupos na instância padrão", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      expect((await callback({ messageId: "grp-default", phone: "120363019502650977-group", isGroup: true, chatName: "Grupo", text: { message: "Oi" } })).status).toBe(201);
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM messages").get()).toEqual({ total: 1 });
    } finally { sqlite.close(); }
  });

  it("marca como enviada pelo celular a mensagem fromMe com fromApi=false", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      await callback({ messageId: "ph-1", phone: "5592999990000", fromMe: true, fromApi: false, text: { message: "Digitei no celular" } });
      await callback({ messageId: "ph-2", phone: "5592999990000", fromMe: true, fromApi: true, text: { message: "Veio do CRM" } });
      const rows = sqlite.prepare("SELECT body, payload_json FROM messages ORDER BY rowid").all() as Array<{ body: string; payload_json: string | null }>;
      expect(JSON.parse(rows[0].payload_json ?? "{}")).toMatchObject({ origin: "phone" });
      expect(rows[1].payload_json).toBeNull();
    } finally { sqlite.close(); }
  });

  it("REVOKE não vira balão e a mensagem apagada continua legível, só com a marca", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      await callback({ messageId: "rv-1", phone: "5592999990000", text: { message: "Conteúdo que não pode sumir" } });
      const res = await callback({ messageId: "rv-n", phone: "5592999990000", fromMe: false, notification: "REVOKE", referencedMessage: { messageId: "rv-1" } });
      expect(res.status).toBe(200);
      const rows = sqlite.prepare("SELECT body, deleted_at, payload_json FROM messages").all() as Array<{ body: string; deleted_at: string | null; payload_json: string | null }>;
      expect(rows).toHaveLength(1);
      expect(rows[0].body).toBe("Conteúdo que não pode sumir");
      expect(rows[0].deleted_at).toBeNull();
      expect(JSON.parse(rows[0].payload_json ?? "{}").revokedAt).toBeTruthy();
    } finally { sqlite.close(); }
  });

  it("não duplica o contato quando o WhatsApp chega sem o 9º dígito e o cadastro tem o 9", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES ('c-nine', '5592991126544', 'Cadastro Manual')").run();
      await callback({ messageId: "nine-1", phone: "559291126544", text: { message: "Oi" } });
      const contacts = sqlite.prepare("SELECT id, phone, name FROM contacts").all() as Array<{ id: string; phone: string; name: string }>;
      expect(contacts).toHaveLength(1);
      expect(contacts[0]).toMatchObject({ id: "c-nine", phone: "5592991126544" });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM messages").get()).toEqual({ total: 1 });
    } finally { sqlite.close(); }
  });

  it("aviso do sistema não conta como mensagem não lida do cliente, mas mensagem real conta", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      await callback({ messageId: "sys-1", phone: "5592999990000", notification: "CALL_MISSED_VOICE" });
      expect(sqlite.prepare("SELECT unread_count AS n FROM conversation_channels").get()).toEqual({ n: 0 });
      await callback({ messageId: "real-1", phone: "5592999990000", text: { message: "Olá" } });
      expect(sqlite.prepare("SELECT unread_count AS n FROM conversation_channels").get()).toEqual({ n: 1 });
    } finally { sqlite.close(); }
  });

  it("eco do envio pelo CRM que chega antes do ID não duplica a mensagem", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      await callback({ messageId: "seed", phone: "5592999990000", text: { message: "Olá" } });
      const channel = sqlite.prepare("SELECT id, conversation_id AS cid FROM conversation_channels").get() as { id: string; cid: string };
      sqlite.prepare("INSERT INTO messages (id, conversation_id, channel_id, direction, type, body, status, created_at) VALUES ('crm-1', ?, ?, 'outbound', 'text', 'Resposta do CRM', 'sending', ?)")
        .run(channel.cid, channel.id, new Date().toISOString());
      const res = await callback({ messageId: "echo-1", phone: "5592999990000", fromMe: true, fromApi: true, text: { message: "Resposta do CRM" } });
      expect(res.status).toBe(200);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM messages WHERE direction = 'outbound'").get()).toEqual({ n: 1 });
      expect(sqlite.prepare("SELECT zapi_message_id AS z FROM messages WHERE id = 'crm-1'").get()).toEqual({ z: "echo-1" });
    } finally { sqlite.close(); }
  });

  it("grava a mensagem citada quando o cliente responde, e marca encaminhadas", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      expect((await callback({ messageId: "orig-1", phone: "5592984078295", fromMe: true, fromApi: true, text: { message: "Segue a guia para pagamento. " + "Detalhe ".repeat(80) } })).status).toBe(201);
      expect((await callback({ messageId: "reply-1", phone: "5592984078295", referenceMessageId: "orig-1", text: { message: "Já paguei" } })).status).toBe(201);
      expect((await callback({ messageId: "reply-2", phone: "5592984078295", referenceMessageId: "nao-existe", forwarded: true, text: { message: "ok" } })).status).toBe(201);
      const rows = sqlite.prepare("SELECT zapi_message_id AS id, payload_json AS payload FROM messages WHERE zapi_message_id LIKE 'reply-%' ORDER BY zapi_message_id").all() as Array<{ id: string; payload: string }>;
      expect(JSON.parse(rows[0].payload)).toMatchObject({ quoted: { messageId: "orig-1", found: true, fromMe: true } });
      expect(JSON.parse(rows[0].payload).quoted.text.length).toBeLessThanOrEqual(240);
      expect(JSON.parse(rows[0].payload).quoted.text.startsWith("Segue a guia")).toBe(true);
      expect(JSON.parse(rows[1].payload)).toMatchObject({ quoted: { messageId: "nao-existe", found: false }, forwarded: true });
    } finally { sqlite.close(); }
  });

  it("grupo: marca a mensagem como tarefa concluída (verde), desfaz, e recusa fora de grupo ou em aviso do sistema", async () => {
    const { sqlite, env, callback } = testEnvironment();
    try {
      sqlite.exec("PRAGMA foreign_keys = OFF");
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES ('u1', 'Ana', 'ana@e.test', 'h', 's', 'admin')").run();
      const ana = { id: "u1", name: "Ana", role: "admin" } as SessionUser;
      const post = (done: unknown) => new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done }) });
      await callback({ messageId: "grp-1", phone: "120363019502650977-group", isGroup: true, chatName: "Equipe", senderName: "Maria", participantPhone: "5592999990000", text: { message: "Precisamos da guia hoje" } });
      await callback({ messageId: "dm-1", phone: "5592984078295", text: { message: "Oi, mensagem privada" } });
      const row = (zapiId: string) => sqlite.prepare("SELECT id, channel_id AS channelId FROM messages WHERE zapi_message_id = ?").get(zapiId) as { id: string; channelId: string };
      const group = row("grp-1");

      const done = await (await setMessageTaskDone(post(true), env, ana, group.channelId, group.id)).json() as { message: { taskDoneAt: string; taskDoneByName: string } };
      expect(done.message.taskDoneAt).toBeTruthy();
      expect(done.message.taskDoneByName).toBe("Ana");
      const firstStamp = done.message.taskDoneAt;
      const again = await (await setMessageTaskDone(post(true), env, { ...ana, id: "u1" }, group.channelId, group.id)).json() as { message: { taskDoneAt: string } };
      expect(again.message.taskDoneAt).toBe(firstStamp);
      const reopened = await (await setMessageTaskDone(post(false), env, ana, group.channelId, group.id)).json() as { message: { taskDoneAt: string | null } };
      expect(reopened.message.taskDoneAt).toBeNull();
      expect(sqlite.prepare("SELECT action FROM audit_logs WHERE action LIKE 'message.task%' ORDER BY rowid").all()).toEqual([{ action: "message.task_done" }, { action: "message.task_done" }, { action: "message.task_reopened" }]);

      const direct = row("dm-1");
      await expect(setMessageTaskDone(post(true), env, ana, direct.channelId, direct.id)).rejects.toThrow(/somente em grupos/);
      await expect(setMessageTaskDone(post("sim"), env, ana, group.channelId, group.id)).rejects.toThrow(/done/);
      await expect(setMessageTaskDone(post(true), env, ana, group.channelId, "nao-existe")).rejects.toThrow(/não encontrada/);
    } finally { sqlite.close(); }
  });

  it("responder pelo CRM envia a citação à Z-API e grava a mensagem citada", async () => {
    const { sqlite, callback, env } = testEnvironment();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ messageId: "crm-reply-1" }), { status: 200 }));
    try {
      (env as unknown as Record<string, unknown>).ENVIRONMENT = "production";
      Object.assign(env, { ZAPI_INSTANCE_ID: "instance", ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client" });
      expect((await callback({ messageId: "cli-1", phone: "5592984078295", text: { message: "Quando vence a guia? " + "x".repeat(500) } })).status).toBe(201);
      const original = sqlite.prepare("SELECT id, channel_id AS channelId FROM messages WHERE zapi_message_id = 'cli-1'").get() as { id: string; channelId: string };
      sqlite.prepare("PRAGMA foreign_keys = OFF").run();
      const user = { id: "u1", name: "Ana", role: "admin", permissions: {} } as never;
      const request = new Request("https://crm.test/api/conversations/x/messages", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: "Vence dia 10.", dedupeKey: "k-reply-1", replyToMessageId: original.id }) });
      const response = await sendMessage(request, env, user, original.channelId);
      expect(response.status).toBe(201);
      const sent = JSON.parse(String(fetchMock.mock.calls.find((call) => String(call[0]).includes("send-text"))?.[1]?.body));
      expect(sent).toMatchObject({ message: "Vence dia 10.", messageId: "cli-1" });
      const stored = sqlite.prepare("SELECT payload_json AS payload FROM messages WHERE zapi_message_id = 'crm-reply-1'").get() as { payload: string };
      expect(JSON.parse(stored.payload)).toMatchObject({ quoted: { messageId: "cli-1", found: true, fromMe: false } });
      expect(JSON.parse(stored.payload).quoted.text.length).toBeLessThanOrEqual(240);
      const missing = new Request("https://crm.test/api/conversations/x/messages", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: "oi", dedupeKey: "k-reply-2", replyToMessageId: "nao-existe" }) });
      await expect(sendMessage(missing, env, user, original.channelId)).rejects.toThrow(/não foi encontrada/);
    } finally { sqlite.close(); }
  });

  it("guarda localização, contato e enquete com o tipo real e os dados estruturados", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      await callback({ messageId: "k-loc", phone: "5592999990000", location: { latitude: -3.1, longitude: -60.02, address: "Av. Eduardo Ribeiro, Manaus" } });
      await callback({ messageId: "k-con", phone: "5592999990000", contact: { displayName: "Ana", phones: ["5592988887777"] } });
      await callback({ messageId: "k-pol", phone: "5592999990000", poll: { question: "Melhor dia?", pollMaxOptions: 1, options: [{ name: "Seg" }, { name: "Ter" }] } });

      const rows = sqlite.prepare("SELECT type, kind, body, payload_json FROM messages ORDER BY created_at, rowid").all() as Array<{ type: string; kind: string; body: string; payload_json: string }>;
      expect(rows.map((row) => [row.type, row.kind])).toEqual([["text", "location"], ["text", "contact"], ["text", "poll"]]);
      expect(rows[0].body).toContain("https://www.google.com/maps?q=-3.1,-60.02");
      expect(JSON.parse(rows[0].payload_json)).toMatchObject({ latitude: -3.1, longitude: -60.02 });
      expect(JSON.parse(rows[2].payload_json)).toMatchObject({ question: "Melhor dia?", options: ["Seg", "Ter"] });
    } finally { sqlite.close(); }
  });

  it("anexa reação à mensagem original sem criar mensagem nova e remove quando vazia", async () => {
    const { sqlite, callback, events } = testEnvironment();
    try {
      await callback({ messageId: "base-1", phone: "5592999990000", text: { message: "Olá" } });
      const react = (value: string) => callback({ messageId: `rx-${value || "off"}`, phone: "5592999990000", reaction: { value, reactionBy: "5592999990000", referencedMessage: { messageId: "base-1" } } });

      expect((await react("👍")).status).toBe(201);
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM messages").get()).toEqual({ total: 1 });
      expect(sqlite.prepare("SELECT emoji FROM message_reactions").all()).toEqual([{ emoji: "👍" }]);
      expect(events).toContainEqual(expect.objectContaining({ event: expect.objectContaining({ type: "message.updated" }) }));

      await react("");
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM message_reactions").get()).toEqual({ total: 0 });
    } finally { sqlite.close(); }
  });

  it("não perde conteúdo desconhecido: vira aviso visível em vez de sumir", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      expect((await callback({ messageId: "k-unk", phone: "5592999990000", futureMessageType: { a: 1 } })).status).toBe(201);
      expect(sqlite.prepare("SELECT kind, body FROM messages").get()).toEqual({ kind: "unsupported", body: "⚠️ Mensagem do tipo «futureMessageType» recebida. Abra no WhatsApp para ver o conteúdo." });
    } finally { sqlite.close(); }
  });

  it("recusa associar telefone e LID já vinculados a contatos diferentes", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      sqlite.prepare("INSERT INTO contacts (id, phone) VALUES (?, ?), (?, ?)")
        .run("first", "5592984078295", "second", "65998849469@lid");
      await expect(callback({ messageId: "in-conflict", phone: "5592984078295", chatLid: "65998849469@lid", text: { message: "Olá" } }))
        .rejects.toMatchObject({ status: 409 });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM messages").get()).toEqual({ total: 0 });
    } finally { sqlite.close(); }
  });

  it("sinaliza callback de outro destinatário sem esconder o estado de entrega", async () => {
    const { sqlite, callback, events } = testEnvironment();
    try {
      sqlite.prepare("INSERT INTO contacts (id, phone, chat_lid) VALUES (?, ?, ?)")
        .run("contact-1", "5592984078295", "65998849469@lid");
      sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run("conversation-1", "contact-1");
      sqlite.prepare(`INSERT INTO messages (id, conversation_id, direction, type, body, status, zapi_message_id, recipient_phone)
        VALUES (?, ?, 'outbound', 'text', 'Teste', 'sent', ?, ?)`).run("message-1", "conversation-1", "provider-1", "5592984078295");

      expect((await callback({ type: "MessageStatusCallback", ids: ["provider-1"], status: "RECEIVED", phone: "5592984078296" })).status).toBe(200);
      expect(sqlite.prepare("SELECT status, recipient_mismatch_at IS NOT NULL AS mismatch FROM messages WHERE id = ?").get("message-1"))
        .toEqual({ status: "delivered", mismatch: 1 });
      expect(sqlite.prepare("SELECT action FROM audit_logs").get()).toEqual({ action: "message.recipient_mismatch" });
      expect(events).toContainEqual(expect.objectContaining({ room: "conversation-1", event: expect.objectContaining({ type: "message.updated", message: expect.objectContaining({ recipientMismatch: true, canEdit: false, canDelete: false }) }) }));
    } finally { sqlite.close(); }
  });

  it("aceita callback pelo LID conhecido e deixa mensagens antigas sem destinatário gravado", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      sqlite.prepare("INSERT INTO contacts (id, phone, chat_lid) VALUES (?, ?, ?)")
        .run("contact-1", "5592984078295", "65998849469@lid");
      sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run("conversation-1", "contact-1");
      sqlite.prepare(`INSERT INTO messages (id, conversation_id, direction, type, status, zapi_message_id, recipient_phone)
        VALUES (?, ?, 'outbound', 'text', 'sent', ?, ?), (?, ?, 'outbound', 'text', 'sent', ?, NULL)`)
        .run("message-1", "conversation-1", "provider-1", "5592984078295", "message-2", "conversation-1", "provider-2");
      await callback({ type: "MessageStatusCallback", ids: ["provider-1", "provider-2"], status: "READ", phone: "65998849469@lid" });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM messages WHERE recipient_mismatch_at IS NOT NULL").get()).toEqual({ total: 0 });
      expect(sqlite.prepare("SELECT recipient_phone AS recipientPhone FROM messages WHERE id = 'message-2'").get()).toEqual({ recipientPhone: null });
    } finally { sqlite.close(); }
  });

  it("does not flag a public JID for the same phone", async () => {
    const { sqlite, callback } = testEnvironment();
    try {
      sqlite.prepare("INSERT INTO contacts (id, phone) VALUES (?, ?)").run("contact-1", "5531992078787");
      sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES (?, ?)").run("conversation-1", "contact-1");
      sqlite.prepare(`INSERT INTO messages (id, conversation_id, direction, type, body, status, zapi_message_id, recipient_phone)
        VALUES (?, ?, 'outbound', 'text', 'Teste', 'sent', ?, ?)`).run("message-1", "conversation-1", "provider-1", "5531992078787");

      await callback({ type: "MessageStatusCallback", ids: ["provider-1"], status: "RECEIVED", phone: "5531992078787@c.us" });
      expect(sqlite.prepare("SELECT recipient_mismatch_at IS NOT NULL AS mismatch FROM messages WHERE id = ?").get("message-1"))
        .toEqual({ mismatch: 0 });
    } finally { sqlite.close(); }
  });

  it("mantém o mesmo cliente em canais separados quando chega por instâncias diferentes", async () => {
    const { sqlite, callback, events, env } = testEnvironment();
    try {
      const office = (payload: Record<string, unknown>) => handleZApiWebhook(new Request("https://crm.test/api/webhooks/zapi-hub/office", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      }), env, "office-webhook", undefined, "office-webhook", "office");
      await callback({ messageId: "traffic-1", phone: "5592984078295", text: { message: "Tráfego" } });
      await office({ messageId: "office-1", phone: "5592984078295", text: { message: "Karrer" } });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM contacts").get()).toEqual({ total: 1 });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM conversations").get()).toEqual({ total: 1 });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM conversation_channels").get()).toEqual({ total: 2 });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM messages WHERE zapi_instance_ref = 'env-default'").get()).toEqual({ total: 1 });
      expect(sqlite.prepare("SELECT COUNT(*) AS total FROM messages WHERE zapi_instance_ref = 'office'").get()).toEqual({ total: 1 });
      const conversationRooms = [...new Set(events.filter((event) => event.room !== "__inbox__").map((event) => event.room))];
      expect(conversationRooms).toHaveLength(2);
    } finally { sqlite.close(); }
  });
});
