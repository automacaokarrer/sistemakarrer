import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deliverStoredMedia } from "./repository";
import { sendLinkPreview, sendMedia } from "./zapi";

vi.mock("./zapi", () => ({
  sendMedia: vi.fn(async () => "provider-doc-1"),
  sendLinkPreview: vi.fn(async () => "provider-link-1"),
  sendTextDetailed: vi.fn(),
  sendLocation: vi.fn(),
  sendContactCard: vi.fn(),
  fetchContactProfilePicture: vi.fn(),
}));
vi.mock("./luna-passive", () => ({ scheduleHumanConversationMemory: vi.fn(), scheduleHumanConversationMemoryFlush: vi.fn() }));
afterEach(() => vi.resetAllMocks());

const mb = 1024 * 1024;

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE messages (
    id TEXT PRIMARY KEY, conversation_id TEXT, channel_id TEXT, sender_user_id TEXT, direction TEXT, type TEXT, body TEXT,
    media_key TEXT, file_name TEXT, mime TEXT, size INTEGER, duration INTEGER, status TEXT, zapi_instance_ref TEXT,
    created_at TEXT, zapi_message_id TEXT, recipient_phone TEXT, error_message TEXT, payload_json TEXT);
    CREATE TABLE conversation_channels (id TEXT PRIMARY KEY, conversation_id TEXT, contact_id TEXT, instance_ref TEXT,
      last_message_at TEXT, service_status TEXT, updated_at TEXT);
    CREATE TABLE contacts (id TEXT PRIMARY KEY, phone TEXT);
    CREATE TABLE zapi_send_dedupe (dedupe_key TEXT PRIMARY KEY, request_hash TEXT, status TEXT, message_id TEXT,
      provider_message_id TEXT, recipient_phone TEXT, error_code TEXT, updated_at TEXT);
    CREATE TABLE audit_logs (id TEXT, actor_id TEXT, action TEXT, entity_type TEXT, entity_id TEXT, metadata_json TEXT);
    CREATE TABLE share_links (id TEXT PRIMARY KEY, media_key TEXT, file_name TEXT, mime TEXT, size INTEGER,
      conversation_id TEXT, message_id TEXT, created_by TEXT, created_at TEXT, expires_at TEXT, revoked_at TEXT,
      download_count INTEGER DEFAULT 0, last_download_at TEXT, drive_file_id TEXT, drive_web_url TEXT);
    INSERT INTO contacts (id, phone) VALUES ('contato-1', '5592999990000');
    INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref, service_status)
      VALUES ('conversa-1', 'conversa-1', 'contato-1', 'env-default', 'in_progress');`);
  const mediaDelete = vi.fn(async () => undefined);
  const env = {
    API_HUB_ENCRYPTION_KEY: "chave-de-teste-apenas",
    APP_BASE_URL: "https://crmkarrer.com.br",
    DB: {
      prepare: (sql: string) => {
        const run = (values: SQLInputValue[]) => {
          const statement = db.prepare(sql);
          return {
            first: async () => statement.get(...values) ?? null,
            run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
            all: async () => ({ results: statement.all(...values) }),
          };
        };
        return { bind: (...values: SQLInputValue[]) => run(values), ...run([]) };
      },
      batch: async (statements: { run: () => Promise<unknown> }[]) => Promise.all(statements.map((statement) => statement.run())),
    },
    CHAT_ROOMS: { getByName: () => ({ broadcast: vi.fn(async () => undefined) }) },
    MEDIA: { delete: mediaDelete },
  } as never;
  return { db, env, user: { id: "atendente-1", name: "Andrezza" } as never, mediaDelete };
}

function entrada(size: number, overrides: Record<string, unknown> = {}) {
  return {
    kind: "document" as const, mediaKey: "uploads/2026-12-14/abc-processo.pdf", fileName: "processo da DNA.pdf",
    mime: "application/pdf", size, caption: null, duration: null, dedupeKey: `envio-${size}-${Math.random()}`,
    contentHash: "hash-1", inlineDataUrl: null, ...overrides,
  };
}

describe("documento acima do teto do WhatsApp vira cartão com link", () => {
  it("203 MB: não tenta o anexo, manda o cartão com título, descrição e imagem", async () => {
    const { db, env, user } = fixture();
    const response = await deliverStoredMedia(env, user, "conversa-1", entrada(203 * mb));
    expect(response.status).toBe(201);
    expect(sendMedia).not.toHaveBeenCalled();
    expect(sendLinkPreview).toHaveBeenCalledTimes(1);
    const [, phone, link] = (sendLinkPreview as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [unknown, string, Record<string, string>];
    expect(phone).toBe("5592999990000");
    expect(link.title).toBe("processo da DNA.pdf");
    expect(link.linkDescription).toContain("203,0 MB");
    expect(link.image).toBe("https://crmkarrer.com.br/karrer-logo.png");
    // Link CURTO: o cartão do WhatsApp mostrava um endereço gigante antes do encurtamento.
    expect(link.linkUrl).toMatch(/^https:\/\/crmkarrer\.com\.br\/a\/[A-Za-z0-9]{12}$/);
    // Exigência literal da doc da Z-API: o texto precisa TERMINAR com o mesmo endereço do link.
    expect(link.message.endsWith(link.linkUrl)).toBe(true);
    const row = db.prepare("SELECT status, payload_json FROM messages").get() as { status: string; payload_json: string };
    expect(row.status).toBe("sent");
    expect(JSON.parse(row.payload_json).share.url).toBe(link.linkUrl);
  });

  it("87,5 MB (o maior que o escritório já enviou): continua como anexo normal", async () => {
    const { env, user } = fixture();
    await deliverStoredMedia(env, user, "conversa-1", entrada(Math.round(87.5 * mb)));
    expect(sendLinkPreview).not.toHaveBeenCalled();
    expect(sendMedia).toHaveBeenCalledTimes(1);
  });

  it("vídeo grande não vira link: a troca vale só para documento", async () => {
    const { env, user } = fixture();
    await deliverStoredMedia(env, user, "conversa-1", entrada(120 * mb, { kind: "video", mime: "video/mp4" }));
    expect(sendLinkPreview).not.toHaveBeenCalled();
    expect(sendMedia).toHaveBeenCalledTimes(1);
  });

  it("falha de envio grande apaga o arquivo guardado, para não pagar armazenamento à toa", async () => {
    const { db, env, user, mediaDelete } = fixture();
    (sendLinkPreview as unknown as { mockRejectedValueOnce: (reason: Error) => void })
      .mockRejectedValueOnce(new Error("A Z-API recusou o envio do link."));
    const response = await deliverStoredMedia(env, user, "conversa-1", entrada(203 * mb));
    expect(response.status).toBe(502);
    expect(mediaDelete).toHaveBeenCalledWith("uploads/2026-12-14/abc-processo.pdf");
    const row = db.prepare("SELECT status, error_message, payload_json FROM messages").get() as { status: string; error_message: string; payload_json: string | null };
    expect(row.status).toBe("failed");
    expect(row.error_message).toContain("recusou");
    expect(row.payload_json).toBeNull();
  });

  it("falha de arquivo pequeno NÃO apaga o arquivo", async () => {
    const { env, user, mediaDelete } = fixture();
    (sendMedia as unknown as { mockRejectedValueOnce: (reason: Error) => void }).mockRejectedValueOnce(new Error("instância desconectada"));
    await deliverStoredMedia(env, user, "conversa-1", entrada(4 * mb, { inlineDataUrl: "data:application/pdf;base64,AAA" }));
    expect(mediaDelete).not.toHaveBeenCalled();
  });
});
