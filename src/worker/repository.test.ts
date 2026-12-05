import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { HttpError } from "./http";
import { contactInput, conversationStatus, getMedia, leadStage, listConversationAssignmentEvents, listMessages, markConversationRead, mediaDownloadName, updateConversationAssignee, updateConversationLuna } from "./repository";

describe("status operacional da conversa", () => {
  it.each(["new", "in_progress", "waiting_customer", "resolved"])("aceita %s", (status) => {
    expect(conversationStatus(status)).toBe(status);
  });

  it("recusa um status desconhecido", () => {
    expect(() => conversationStatus("archived")).toThrow(HttpError);
  });
});

describe("edição de cliente", () => {
  const pending = { phone: "(92) 99999-9999", name: "", cpf: "", classification: "warm" };

  it("permite atualizar um contato incompleto sem inventar CPF", () => {
    expect(contactInput(pending, true)).toMatchObject({ phone: "5592999999999", name: null, cpf: null, profileComplete: false });
  });

  it("marca a ficha completa quando nome e CPF válido são preenchidos", () => {
    expect(contactInput({ ...pending, name: "Maria", cpf: "111.444.777-35", classification: "hot" }, true))
      .toMatchObject({ cpf: "11144477735", classification: "hot", profileComplete: true });
  });

  it("recusa CPF inválido e mantém obrigatoriedade na criação", () => {
    expect(() => contactInput({ ...pending, cpf: "123" }, true)).toThrow(HttpError);
    expect(() => contactInput(pending)).toThrow(HttpError);
  });

  it("preserva o identificador privado ao editar outros dados, sem convertê-lo em telefone", () => {
    const lid = "65998849469@lid";
    expect(contactInput({ ...pending, phone: lid, name: "Contato" }, true, lid).phone).toBe(lid);
    expect(() => contactInput({ ...pending, phone: lid, name: "Contato" }, true)).toThrow(HttpError);
  });

  it("aceita a etapa operacional do lead no cadastro", () => {
    expect(contactInput({ ...pending, name: "Contato", leadStage: "contract_signed" }, true)).toMatchObject({ leadStage: "contract_signed" });
    expect(() => leadStage("etapa-inexistente")).toThrow(HttpError);
  });

  it("exige o nome de quem indicou quando a origem é indicação", () => {
    expect(() => contactInput({ ...pending, name: "Contato", origin: "referral" }, true)).toThrow("Informe quem indicou o cliente.");
    expect(contactInput({ ...pending, name: "Contato", origin: "referral", referrerName: "Ana Paula" }, true))
      .toMatchObject({ origin: "referral", referrerName: "Ana Paula" });
    expect(contactInput({ ...pending, name: "Contato", origin: "instagram", referrerName: "Ignorado" }, true))
      .toMatchObject({ origin: "instagram", referrerName: null });
  });

  it("aceita e normaliza a área de atendimento e seus detalhes", () => {
    expect(contactInput({ ...pending, name: "Contato", serviceArea: "labor", serviceAreaDetails: { employer: "Empresa", jobTitle: "Analista", ignored: 42 } }, true))
      .toMatchObject({ serviceArea: "labor", serviceAreaDetailsJson: JSON.stringify({ employer: "Empresa", jobTitle: "Analista" }) });
    expect(contactInput({ ...pending, name: "Contato", serviceArea: "unknown" }, true)).toMatchObject({ serviceArea: null, serviceAreaDetailsJson: null });
  });
});

describe("download de mídia privada", () => {
  it("preserva extensão segura e infere a extensão real quando ela não existe", () => {
    expect(mediaDownloadName("comprovante.png", "image/png")).toBe("comprovante.png");
    expect(mediaDownloadName("imagem da conversa", "image/webp")).toBe("imagem_da_conversa.webp");
    expect(mediaDownloadName("contrato", "application/pdf")).toBe("contrato.pdf");
    expect(mediaDownloadName("dados", "application/json")).toBe("dados.json");
    expect(mediaDownloadName("..", "image/jpeg")).toBe("imagem.jpg");
  });

  it("força download com nome seguro sem perder o tipo do arquivo", async () => {
    const object = {
      body: new Uint8Array([1, 2, 3]),
      httpEtag: '"etag-test"',
      writeHttpMetadata: (headers: Headers) => headers.set("Content-Type", "image/webp"),
    };
    const response = await getMedia({ MEDIA: { get: async () => object } } as never, "media-key",
      new URL("https://crm.test/api/media/media-key?download=1&filename=imagem_da_conversa"));
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="imagem_da_conversa.webp"');
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("preserva o nome original do cliente (acento e espaço) no download e na visualização do PDF", async () => {
    const serve = (query: string) => getMedia({ MEDIA: { get: async () => ({
      body: new Uint8Array([1]), httpEtag: '"e"', writeHttpMetadata: (headers: Headers) => headers.set("Content-Type", "application/pdf"),
    }) } } as never, "media-key", new URL(`https://crm.test/api/files/media-key${query}`));
    const name = encodeURIComponent("Declaração de Hipossuficiência (João).pdf");

    const view = (await serve(`?filename=${name}`)).headers.get("Content-Disposition") ?? "";
    expect(view).toMatch(/^inline; filename="Declara__o_de_Hipossufici_ncia__Jo_o_.pdf"; filename\*=UTF-8''Declara%C3%A7%C3%A3o%20de%20Hipossufici%C3%AAncia%20%28Jo%C3%A3o%29\.pdf$/);
    const download = (await serve(`?download=1&filename=${name}`)).headers.get("Content-Disposition") ?? "";
    expect(download).toContain("attachment; filename=");
    expect(download).toContain("filename*=UTF-8''Declara%C3%A7%C3%A3o");
    // Sem nome na URL, nada muda; nome já seguro não ganha filename*.
    expect((await serve("")).headers.get("Content-Disposition")).toBeNull();
    expect((await serve("?download=1&filename=contrato.pdf")).headers.get("Content-Disposition")).toBe('attachment; filename="contrato.pdf"');
    // Aspas e barras no nome não escapam do cabeçalho.
    const hostile = (await serve(`?filename=${encodeURIComponent('a"b\\c/d é.pdf')}`)).headers.get("Content-Disposition") ?? "";
    expect(hostile).not.toMatch(/filename\*=.*["\\]/);
  });

  it("deixa o PDF abrir no leitor do navegador e mantém os outros tipos isolados", async () => {
    const serve = (type: string) => getMedia({ MEDIA: { get: async () => ({
      body: new Uint8Array([1]), httpEtag: '"e"', writeHttpMetadata: (headers: Headers) => headers.set("Content-Type", type),
    }) } } as never, "media-key");

    const pdf = await serve("application/pdf");
    expect(pdf.headers.get("Content-Security-Policy")).toBe("frame-ancestors 'self'");
    expect(pdf.headers.get("X-Content-Type-Options")).toBe("nosniff");
    for (const type of ["text/html", "image/svg+xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]) {
      expect((await serve(type)).headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    }
  });
});

describe("controle individual da Luna", () => {
  it("autoriza a conversa, remove o atendente e desativa a Luna quando um humano assume", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, role TEXT, active INTEGER, can_chat INTEGER);
        CREATE TABLE conversations (id TEXT PRIMARY KEY, contact_id TEXT, assignee_id TEXT, service_status TEXT, luna_autonomous_enabled INTEGER DEFAULT 0, luna_enabled_by TEXT, luna_enabled_at TEXT, updated_at TEXT);
        CREATE TABLE conversation_channels (id TEXT PRIMARY KEY, conversation_id TEXT, contact_id TEXT, instance_ref TEXT DEFAULT 'env-default', assignee_id TEXT, service_status TEXT, unread_count INTEGER DEFAULT 0, waiting_since TEXT, luna_autonomous_enabled INTEGER DEFAULT 0, luna_enabled_by TEXT, luna_enabled_at TEXT, updated_at TEXT);
        CREATE TABLE audit_logs (id TEXT, actor_id TEXT, action TEXT, entity_type TEXT, entity_id TEXT, metadata_json TEXT);
        CREATE TABLE conversation_assignment_events (id TEXT PRIMARY KEY, conversation_id TEXT, from_user_id TEXT, from_user_name TEXT, to_user_id TEXT, to_user_name TEXT, created_at TEXT);
        INSERT INTO users VALUES ('human-1', 'Atendente', 'attendant', 1, 1);
        INSERT INTO conversations VALUES ('conversation-1', 'contact-1', 'human-1', 'in_progress', 0, NULL, NULL, NULL);
        INSERT INTO conversation_channels (id, conversation_id, contact_id, assignee_id, service_status, unread_count) VALUES ('conversation-1', 'conversation-1', 'contact-1', 'human-1', 'in_progress', 0);
      `);
      const env = {
        DB: { prepare: (sql: string) => ({ bind: (...values: SQLInputValue[]) => {
          const statement = db.prepare(sql);
          return {
            first: async () => statement.get(...values) ?? null,
            run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
          };
        } }) },
        CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) },
      } as never;
      const admin = { id: "admin-1", name: "Admin", role: "admin" } as never;
      const request = (body: unknown) => new Request("https://crm.test", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

      await updateConversationLuna(request({ enabled: true }), env, admin, "conversation-1");
      expect(db.prepare("SELECT assignee_id, luna_autonomous_enabled, luna_enabled_by FROM conversation_channels").get())
        .toMatchObject({ assignee_id: null, luna_autonomous_enabled: 1, luna_enabled_by: "admin-1" });

      await updateConversationAssignee(request({ userId: "human-1" }), env, admin, "conversation-1");
      expect(db.prepare("SELECT assignee_id, luna_autonomous_enabled, luna_enabled_by FROM conversation_channels").get())
        .toMatchObject({ assignee_id: "human-1", luna_autonomous_enabled: 0, luna_enabled_by: null });
    } finally {
      db.close();
    }
  });
});

describe("eventos de atendimento no chat", () => {
  function fixture() {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, role TEXT, active INTEGER, can_chat INTEGER);
      CREATE TABLE conversations (id TEXT PRIMARY KEY, contact_id TEXT, assignee_id TEXT, unread_count INTEGER DEFAULT 0, waiting_since TEXT, service_status TEXT, luna_autonomous_enabled INTEGER DEFAULT 0, luna_enabled_by TEXT, luna_enabled_at TEXT, updated_at TEXT);
      CREATE TABLE conversation_channels (id TEXT PRIMARY KEY, conversation_id TEXT, contact_id TEXT, instance_ref TEXT DEFAULT 'env-default', assignee_id TEXT, unread_count INTEGER DEFAULT 0, waiting_since TEXT, service_status TEXT, luna_autonomous_enabled INTEGER DEFAULT 0, luna_enabled_by TEXT, luna_enabled_at TEXT, updated_at TEXT);
      CREATE TABLE audit_logs (id TEXT, actor_id TEXT, action TEXT, entity_type TEXT, entity_id TEXT, metadata_json TEXT);
      CREATE TABLE conversation_assignment_events (id TEXT PRIMARY KEY, conversation_id TEXT, from_user_id TEXT, from_user_name TEXT, to_user_id TEXT, to_user_name TEXT, created_at TEXT);
      CREATE TABLE conversation_entry_events (id TEXT PRIMARY KEY, conversation_id TEXT, user_id TEXT, user_name TEXT, created_at TEXT);
      INSERT INTO users VALUES ('ana', 'Ana', 'attendant', 1, 1);
      INSERT INTO users VALUES ('joao', 'João', 'attendant', 1, 1);
      INSERT INTO conversations VALUES ('conversation-1', 'contact-1', NULL, 2, '2026-10-20T10:00:00.000Z', 'new', 0, NULL, NULL, NULL);
      INSERT INTO conversation_channels (id, conversation_id, contact_id, assignee_id, unread_count, waiting_since, service_status) VALUES ('conversation-1', 'conversation-1', 'contact-1', NULL, 2, '2026-10-20T10:00:00.000Z', 'new');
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

  it("registra quem iniciou o atendimento ao abrir uma conversa sem responsável", async () => {
    const { db, env, broadcasts } = fixture();
    try {
      const ana = { id: "ana", name: "Ana" } as never;
      await markConversationRead(env, ana, "conversation-1");
      const events = await (await listConversationAssignmentEvents(env, "conversation-1")).json() as { events: Array<{ fromUserId: string | null; toUserId: string; toUserName: string }> };
      expect(events.events).toHaveLength(1);
      expect(events.events[0]).toMatchObject({ fromUserId: null, toUserId: "ana", toUserName: "Ana" });
      expect(broadcasts).toContainEqual(expect.objectContaining({ type: "conversation.assignment" }));
      void db;
    } finally { db.close(); }
  });

  it("registra quem assumiu o atendimento de quem ao reatribuir a conversa", async () => {
    const { db, env } = fixture();
    try {
      const ana = { id: "ana", name: "Ana" } as never;
      await markConversationRead(env, ana, "conversation-1");
      await updateConversationAssignee(new Request("https://crm.test", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: "joao" }) }), env, ana, "conversation-1");
      const events = await (await listConversationAssignmentEvents(env, "conversation-1")).json() as { events: Array<{ fromUserId: string | null; fromUserName: string | null; toUserId: string; toUserName: string }> };
      expect(events.events).toHaveLength(2);
      expect(events.events[1]).toMatchObject({ fromUserId: "ana", fromUserName: "Ana", toUserId: "joao", toUserName: "João" });
    } finally { db.close(); }
  });

  it("não registra evento quando a reatribuição é para a mesma pessoa", async () => {
    const { db, env } = fixture();
    try {
      const ana = { id: "ana", name: "Ana" } as never;
      await markConversationRead(env, ana, "conversation-1");
      await updateConversationAssignee(new Request("https://crm.test", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: "ana" }) }), env, ana, "conversation-1");
      const events = await (await listConversationAssignmentEvents(env, "conversation-1")).json() as { events: unknown[] };
      expect(events.events).toHaveLength(1);
    } finally { db.close(); }
  });
});

describe("histórico de mensagens do chat", () => {
  it("carrega mensagens com o nome de quem enviou, sem ambiguidade de coluna com a tabela users", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, avatar_key TEXT, created_at TEXT);
        CREATE TABLE conversation_channels (id TEXT PRIMARY KEY, conversation_id TEXT, contact_id TEXT, instance_ref TEXT DEFAULT 'env-default');
        INSERT INTO conversation_channels VALUES ('conversation-1', 'conversation-1', 'contact-1', 'env-default');
        CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, channel_id TEXT, sender_user_id TEXT, direction TEXT, type TEXT, body TEXT,
          media_key TEXT, file_name TEXT, duration INTEGER, status TEXT, zapi_message_id TEXT, recipient_phone TEXT,
          edited_at TEXT, deleted_at TEXT, recipient_mismatch_at TEXT, sender_participant TEXT, created_at TEXT);
        INSERT INTO users VALUES ('ana', 'Ana', 'avatar/ana', '2026-10-01T00:00:00.000Z');
        INSERT INTO messages VALUES ('message-1', 'conversation-1', 'conversation-1', 'ana', 'outbound', 'text', 'Olá', NULL, NULL, NULL, 'sent', NULL, NULL, NULL, NULL, NULL, NULL, '2026-10-22T10:00:00.000Z');
        INSERT INTO messages VALUES ('message-2', 'conversation-1', 'conversation-1', NULL, 'inbound', 'text', 'Oi, tudo bem?', NULL, NULL, NULL, 'received', NULL, NULL, NULL, NULL, NULL, NULL, '2026-10-22T10:01:00.000Z');
        ALTER TABLE messages ADD COLUMN kind TEXT;
        ALTER TABLE messages ADD COLUMN payload_json TEXT;
        ALTER TABLE messages ADD COLUMN task_done_at TEXT;
        ALTER TABLE messages ADD COLUMN task_done_by TEXT;
        CREATE TABLE message_reactions (channel_id TEXT, target_zapi_message_id TEXT, reactor TEXT, emoji TEXT, from_me INTEGER, reacted_at TEXT);
      `);
      const env = {
        DB: { prepare: (sql: string) => ({ bind: (...values: SQLInputValue[]) => {
          const statement = db.prepare(sql);
          return { first: async () => statement.get(...values) ?? null, all: async () => ({ results: statement.all(...values) }) };
        } }) },
      } as never;
      const response = await listMessages(env, "conversation-1", new URL("https://crm.test/api/conversations/conversation-1/messages?limit=40"));
      expect(response.status).toBe(200);
      const data = await response.json() as { messages: Array<{ id: string; senderName: string | null; body: string }> };
      expect(data.messages).toHaveLength(2);
      expect(data.messages[0]).toMatchObject({ id: "message-1", senderName: "Ana", senderAvatarUrl: "/api/chat/users/ana/avatar", body: "Olá" });
      expect(data.messages[1]).toMatchObject({ id: "message-2", senderName: null, body: "Oi, tudo bem?" });

      // Outro número do mesmo cliente: só entra com history=all, marcado e sem edição; a paginação atravessa os dois.
      db.exec(`INSERT INTO conversation_channels VALUES ('channel-2', 'conversation-1', 'contact-1', 'second');
        INSERT INTO messages (id, conversation_id, channel_id, direction, type, body, status, created_at) VALUES ('old-1', 'conversation-1', 'channel-2', 'inbound', 'text', 'Antes', 'received', '2026-10-21T10:00:00.000Z');`);
      const page = async (query: string) => await (await listMessages(env, "conversation-1", new URL(`https://crm.test/m?${query}`))).json() as { messages: Array<{ id: string; otherChannelRef?: string; canEdit: boolean }>; hasMore: boolean; nextCursor: string };
      expect((await page("limit=40")).messages).toHaveLength(2);
      const first = await page("limit=2&history=all");
      expect(first.messages.map((item) => item.id)).toEqual(["message-1", "message-2"]);
      expect(first.hasMore).toBe(true);
      const older = await page(`limit=2&history=all&before=${encodeURIComponent(first.nextCursor)}`);
      expect(older.messages).toMatchObject([{ id: "old-1", otherChannelRef: "second", canEdit: false }]);
      expect(older.hasMore).toBe(false);
    } finally { db.close(); }
  });
});
