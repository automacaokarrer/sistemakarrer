import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "./http";
import { deleteMessageForEveryone, editTextMessage, normalizeIncoming, normalizeStatusUpdate, sendMedia, sendText, sendTextDetailed } from "./zapi";
import { handleZApiWebhook, presencePhoneCandidates } from "./webhook";

vi.mock("./auth", () => ({ safeEqual: async () => true }));

afterEach(() => vi.restoreAllMocks());

describe("webhook Z-API", () => {
  it("localiza presença com ou sem nono dígito brasileiro", () => {
    expect(presencePhoneCandidates("559284078295")).toEqual(["559284078295", "5592984078295"]);
    expect(presencePhoneCandidates("5592984078295")).toEqual(["5592984078295", "559284078295"]);
    expect(presencePhoneCandidates("12025550123")).toEqual(["12025550123"]);
    expect(presencePhoneCandidates("55999999@lid")).toEqual(["55999999@lid"]);
  });
  it("publica presença do contato mesmo quando o callback usa o número antigo", async () => {
    const broadcast = vi.fn(async () => undefined);
    const lookup = vi.fn(async () => ({ id: "conversation-1" }));
    const update = vi.fn(async () => undefined);
    const bind = vi.fn((...values: unknown[]) => ({ first: lookup, run: update, values }));
    const env = {
      ZAPI_WEBHOOK_TOKEN: "test-token",
      DB: { prepare: vi.fn(() => ({ bind })) },
      CHAT_ROOMS: { getByName: vi.fn(() => ({ broadcast })) },
    } as never;
    const request = new Request("https://crm.test/api/webhooks/zapi/test-token", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "PresenceChatCallback", phone: "559284078295", status: "AVAILABLE", lastSeen: null }),
    });

    expect((await handleZApiWebhook(request, env, "test-token")).status).toBe(200);
    expect(bind.mock.calls[0]?.slice(0, 2)).toEqual(["559284078295", "5592984078295"]);
    expect(update).toHaveBeenCalledOnce();
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: "conversation.presence", online: true }));
  });
  it("normaliza mensagem de texto recebida", () => {
    const message = normalizeIncoming({
      messageId: "za-1",
      phone: "5592999990000",
      senderName: "Maria Souza",
      momment: 1_788_700_000_000,
      text: { message: "Olá" },
    });

    expect(message).toMatchObject({
      phone: "5592999990000",
      name: "Maria Souza",
      zapiMessageId: "za-1",
      direction: "inbound",
      type: "text",
      body: "Olá",
    });
  });

  it("não usa LID como nome quando a Z-API não entrega um nome real", () => {
    const message = normalizeIncoming({
      messageId: "za-lid-name",
      phone: "273529975083158@lid",
      chatLid: "273529975083158@lid",
      senderName: "273529975083158@lid",
      text: { message: "Olá" },
    });

    expect(message.name).toBeNull();
  });

  it("ignora grupos", () => {
    expect(() => normalizeIncoming({ isGroup: true, phone: "5592999990000" })).toThrow(HttpError);
  });

  it("registra contato compartilhado (vCard) como mensagem de texto legível", () => {
    const message = normalizeIncoming({
      messageId: "za-contact", phone: "5592999990000", fromMe: true, momment: 1_788_700_000_000,
      contact: { displayName: "Cesar Baleco", vCard: "BEGIN:VCARD\\nVERSION:3.0\\nFN:Cesar Baleco\\nTEL;type=CELL;waid=5544999999999:+55 44 99999-9999\\nEND:VCARD", phones: ["5544999999999"] },
    });

    expect(message).toMatchObject({ type: "text", direction: "outbound", zapiMessageId: "za-contact" });
    expect(message.body).toBe("📇 Contato compartilhado\nNome: Cesar Baleco\nTelefone: +55 (44) 99999-9999");
  });

  it("extrai telefones do vCard quando a Z-API não envia o array phones", () => {
    const message = normalizeIncoming({
      messageId: "za-contact-2", phone: "5592999990000",
      contact: { vCard: "BEGIN:VCARD\nVERSION:3.0\nFN:Maria Lima\nTEL;type=CELL:+55 92 98888-7777\nitem1.TEL:+1 202 555 0123\nEND:VCARD" },
    });

    expect(message.body).toBe("📇 Contato compartilhado\nNome: Maria Lima\nTelefone: +55 (92) 98888-7777\nTelefone: +12025550123");
  });

  it("aceita mensagem de grupo (phone terminado em -group) em instância gerenciada", () => {
    const message = normalizeIncoming({
      messageId: "za-group-1", phone: "120363019502650977-group", isGroup: true,
      chatName: "Grupo Clientes Apagão", senderName: "Maria Souza", participantPhone: "5592999990000",
      momment: 1_788_700_000_000, text: { message: "Bom dia, pessoal" },
    });

    expect(message).toMatchObject({ phone: "120363019502650977-group", isGroup: true, type: "text", body: "Bom dia, pessoal", senderParticipant: "Maria Souza · +55 (92) 99999-0000" });
  });

  it("nomeia o contato de grupo pelo nome do grupo e não pelo participante", () => {
    const message = normalizeIncoming({
      messageId: "za-group-2", phone: "5592999990000-group", isGroup: true,
      chatName: "Equipe Jurídica", senderName: "Maria Souza", participantPhone: "5592888880000", text: { message: "Ok" },
    });

    expect(message.name).toBe("Equipe Jurídica");
  });

  it("envia texto para grupo usando o ID do grupo no campo phone", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ messageId: "grp-msg-1" }), { status: 200 }));
    const result = await sendTextDetailed({ ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance",
      ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client" } as never, "120363019502650977-group", "Olá");
    expect(result).toEqual({ messageId: "grp-msg-1", recipientPhone: "120363019502650977-group" });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ phone: "120363019502650977-group", message: "Olá" });
  });

  it("responde citando uma mensagem: manda o messageId junto no envio de texto", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ messageId: "reply-1" }), { status: 200 }));
    const env = { ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance", ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client" } as never;
    await sendTextDetailed(env, "5592984078295", "Combinado", "env-default", "orig-9");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ phone: "5592984078295", message: "Combinado", messageId: "orig-9" });
    await sendTextDetailed(env, "5592984078295", "Sem citação");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ phone: "5592984078295", message: "Sem citação" });
  });

  it("continua descartando tipos sem conteúdo suportado", () => {
    expect(() => normalizeIncoming({ messageId: "za-sticker", phone: "5592999990000" })).toThrow(HttpError);
  });

  it("normaliza confirmação de envio", () => {
    expect(normalizeStatusUpdate({
      type: "DeliveryCallback",
      messageId: "za-1",
      phone: "5592999990000",
    })).toEqual([{ messageId: "za-1", status: "sent" }]);
    expect(normalizeStatusUpdate({
      type: "DeliveryCallback",
      messageId: "za-2",
      error: "PHONE_NOT_EXISTS",
    })).toEqual([{ messageId: "za-2", status: "failed" }]);
  });

  it("normaliza atualizações de status em lote", () => {
    expect(normalizeStatusUpdate({
      type: "MessageStatusCallback",
      status: "RECEIVED",
      ids: ["za-1", "za-2"],
      phone: "5592999990000",
    })).toEqual([
      { messageId: "za-1", status: "delivered" },
      { messageId: "za-2", status: "delivered" },
    ]);
    expect(normalizeStatusUpdate({
      type: "MessageStatusCallback",
      status: "PLAYED",
      ids: ["za-3"],
    })).toEqual([{ messageId: "za-3", status: "read" }]);
  });

  it("repete o envio com o número canônico devolvido pela Z-API", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(Response.json([{ exists: true, phone: "559284078295" }]))
      .mockResolvedValueOnce(Response.json({ messageId: "za-canonical" }));

    const providerId = await sendText({
      ENVIRONMENT: "production",
      ZAPI_INSTANCE_ID: "instance",
      ZAPI_INSTANCE_TOKEN: "token",
      ZAPI_CLIENT_TOKEN: "client",
    } as never, "5592984078295", "Teste");

    expect(providerId).toBe("za-canonical");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toMatchObject({ phone: "559284078295" });
  });

  it("registra o destinatário realmente usado após a retentativa", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(Response.json([{ exists: true, phone: "559284078295" }]))
      .mockResolvedValueOnce(Response.json({ messageId: "za-canonical" }));
    const result = await sendTextDetailed({ ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance",
      ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client" } as never, "5592984078295", "Teste");
    expect(result).toEqual({ messageId: "za-canonical", recipientPhone: "559284078295" });
  });

  it("preserva @lid e não consulta outro número após recusa", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ messageId: "lid-1" }));
    const result = await sendTextDetailed({ ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance",
      ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client" } as never, "123456789@lid", "Teste");
    expect(result.recipientPhone).toBe("123456789@lid");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ phone: "123456789@lid" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("usa o ID original e o destinatário gravado para editar e apagar para todos", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ messageId: "edit-operation-id" }))
      .mockResolvedValueOnce(Response.json({ value: true }));
    const env = { ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance", ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client" } as never;
    await editTextMessage(env, "5592999990000", "original-id", "Texto corrigido");
    await deleteMessageForEveryone(env, "5592999990000", "original-id");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ phone: "5592999990000", message: "Texto corrigido", editMessageId: "original-id" });
    const deleteUrl = new URL(String(fetchMock.mock.calls[1]?.[0]));
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("DELETE");
    expect(deleteUrl.searchParams.get("messageId")).toBe("original-id");
    expect(deleteUrl.searchParams.get("phone")).toBe("5592999990000");
    expect(deleteUrl.searchParams.get("owner")).toBe("true");
    expect(deleteUrl.searchParams.has("deleteForMe")).toBe(false);
  });

  it("não confirma exclusão quando a Z-API retorna value false", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ value: false }));
    await expect(deleteMessageForEveryone({ ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance",
      ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client" } as never, "5592999990000", "original-id"))
      .rejects.toThrow("não confirmou");
  });

  it("aceita resposta 204 da Z-API ao apagar para todos", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(deleteMessageForEveryone({ ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance",
      ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client" } as never, "5592999990000", "original-id"))
      .resolves.toBeUndefined();
  });

  it("envia imagem em Base64 pelo endpoint oficial", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ messageId: "za-image" }));
    const providerId = await sendMedia({
      ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance", ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client",
    } as never, "5592999990000", "image", "data:image/png;base64,AAAA", "foto.png", "Legenda");

    expect(providerId).toBe("za-image");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/send-image");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ phone: "5592999990000", image: "data:image/png;base64,AAAA", caption: "Legenda" });
  });

  it("envia documento para identificador privado @lid pelo campo phone", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ messageId: "za-lid-document" }));
    const providerId = await sendMedia({
      ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance", ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client",
    } as never, "214478201290854@lid", "document", "data:application/pdf;base64,AAAA", "procuracao.pdf", null);

    expect(providerId).toBe("za-lid-document");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/send-document/pdf");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ phone: "214478201290854@lid", fileName: "procuracao.pdf" });
  });

  it("propaga a recusa da Z-API ao enviar arquivo para @lid", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ error: "invalid phone" }, { status: 400 }));
    await expect(sendMedia({
      ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance", ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client",
    } as never, "214478201290854@lid", "document", "data:application/pdf;base64,AAAA", "procuracao.pdf", null))
      .rejects.toThrow("A Z-API recusou o envio do arquivo.");
  });

  it("envia documento com extensão e nome corretos", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ id: "za-document" }));
    await sendMedia({
      ENVIRONMENT: "production", ZAPI_INSTANCE_ID: "instance", ZAPI_INSTANCE_TOKEN: "token", ZAPI_CLIENT_TOKEN: "client",
    } as never, "5592999990000", "document", "data:application/pdf;base64,AAAA", "contrato.pdf", null);

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/send-document/pdf");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ fileName: "contrato.pdf" });
  });
});
