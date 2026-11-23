import { cleanText } from "./http";
import type { ZApiPayload } from "./types";

export type IncomingMediaType = "text" | "image" | "audio" | "video" | "document";

export interface IncomingReaction {
  targetMessageId: string;
  emoji: string;
  reactor: string;
}

export interface IncomingContent {
  type: IncomingMediaType;
  /** Tipo real quando não é texto/mídia simples (location, contact, poll, sticker...). `null` = mensagem comum. */
  kind: string | null;
  body: string | null;
  payload: Record<string, unknown> | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  fileName: string | null;
  mime: string | null;
  duration: number | null;
  reaction: IncomingReaction | null;
}

export function formatPhoneForDisplay(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    const local = digits.slice(4);
    return `+55 (${digits.slice(2, 4)}) ${local.slice(0, local.length - 4)}-${local.slice(-4)}`;
  }
  return digits ? `+${digits}` : value.trim();
}

function boundedPayload(value: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    return JSON.stringify(value).length <= 8_000 ? value : { truncated: true };
  } catch {
    return null;
  }
}

function content(partial: Partial<IncomingContent> & Pick<IncomingContent, "type">): IncomingContent {
  return { kind: null, body: null, payload: null, mediaUrl: null, thumbnailUrl: null, fileName: null, mime: null, duration: null, reaction: null, ...partial };
}

function textKind(kind: string | null, body: string, payload: Record<string, unknown> | null = null): IncomingContent {
  return content({ type: "text", kind, body: cleanText(body, 10_000), payload: boundedPayload(payload) });
}

function unavailable(label: string, media: string): IncomingContent {
  return textKind("media_unavailable", `${label} recebido(a), mas a Z-API não conseguiu baixar o arquivo. Abra no WhatsApp para ver.`, { media });
}

function describeObject(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["title", "name", "message", "text", "description", "body", "caption"]) {
    const item = record[key];
    if (typeof item === "string" && item.trim() && !parts.includes(item.trim())) parts.push(item.trim());
    if (parts.length >= 3) break;
  }
  return parts.join(" — ");
}

function optionNames(options: Array<{ name?: string }> | undefined): string[] {
  return (options ?? []).map((option) => cleanText(option?.name, 200)).filter((name): name is string => Boolean(name));
}

function formatEventTime(seconds: unknown): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Manaus", dateStyle: "short", timeStyle: "short" }).format(new Date(seconds * 1000));
}

function mapsUrl(latitude: unknown, longitude: unknown): string | null {
  return typeof latitude === "number" && typeof longitude === "number" ? `https://www.google.com/maps?q=${latitude},${longitude}` : null;
}

/** Cartão de contato do WhatsApp (vCard) vira texto legível; o cartão visual usa `payload`. */
export function formatSharedContact(contact: NonNullable<ZApiPayload["contact"]>): { body: string; name: string; phones: string[] } {
  const vCard = typeof contact.vCard === "string" ? contact.vCard.replace(/\\n/g, "\n") : "";
  const vCardName = vCard.match(/^FN:(.+)$/m)?.[1]?.trim();
  const name = cleanText(contact.displayName, 120) ?? cleanText(vCardName, 120) ?? "Sem nome";
  const fromVCard = [...vCard.matchAll(/^(?:item\d+\.)?TEL[^:\n]*:(.+)$/gm)].map((match) => match[1].trim());
  const rawPhones = contact.phones?.length ? contact.phones : fromVCard;
  const phones = [...new Set(rawPhones.filter((phone) => typeof phone === "string" && phone.trim()).map(formatPhoneForDisplay))];
  return { name, phones, body: ["📇 Contato compartilhado", `Nome: ${name}`, ...phones.map((phone) => `Telefone: ${phone}`)].join("\n") };
}

const RICH_OBJECTS: Record<string, { emoji: string; label: string; kind: string }> = {
  buttonsMessage: { emoji: "🔘", label: "Mensagem com botões", kind: "buttons" },
  hydratedTemplate: { emoji: "📄", label: "Mensagem de modelo", kind: "template" },
  carouselMessage: { emoji: "🎠", label: "Carrossel", kind: "carousel" },
  product: { emoji: "🛍️", label: "Produto", kind: "product" },
  order: { emoji: "🧾", label: "Pedido", kind: "order" },
  reviewOrder: { emoji: "🧾", label: "Status do pedido", kind: "order_status" },
  reviewAndPay: { emoji: "💳", label: "Pedido para pagamento", kind: "order_payment" },
  requestPayment: { emoji: "💳", label: "Pedido de pagamento", kind: "payment_request" },
  sendPayment: { emoji: "💳", label: "Pagamento enviado", kind: "payment" },
  pinMessage: { emoji: "📌", label: "Mensagem fixada", kind: "pin" },
  statusImage: { emoji: "↩️", label: "Resposta a um status (imagem)", kind: "status_reply" },
  statusVideo: { emoji: "↩️", label: "Resposta a um status (vídeo)", kind: "status_reply" },
  statusAudio: { emoji: "↩️", label: "Resposta a um status (áudio)", kind: "status_reply" },
};

/** Chaves de objeto que nunca representam conteúdo de mensagem. */
const NON_CONTENT_OBJECT_KEYS = new Set(["broadcastRecipients", "referencedMessage", "notificationParameters"]);

/**
 * Converte o payload do webhook em conteúdo do CRM. Retorna `null` somente quando realmente não há
 * nada para mostrar (ex.: mensagem ainda aguardando descriptografia) — qualquer conteúdo desconhecido
 * vira uma mensagem `unsupported` visível, nunca é descartado em silêncio.
 */
export function classifyIncomingContent(payload: ZApiPayload): IncomingContent | null {
  const ad = payload.externalAdReply
    ? { title: cleanText(payload.externalAdReply.title, 200), body: cleanText(payload.externalAdReply.body, 400), sourceUrl: cleanText(payload.externalAdReply.sourceUrl, 500), sourceType: cleanText(payload.externalAdReply.sourceType, 40) }
    : null;

  if (payload.reaction?.referencedMessage?.messageId) {
    const reactor = cleanText(payload.reaction.reactionBy ?? payload.participantPhone ?? payload.phone, 200) ?? "desconhecido";
    return content({ type: "text", kind: "reaction", reaction: { targetMessageId: payload.reaction.referencedMessage.messageId, emoji: payload.reaction.value ?? "", reactor } });
  }

  if (payload.text?.message) {
    const text = payload.text;
    const link = text.url ? { url: cleanText(text.url, 1_000), title: cleanText(text.title, 300), description: cleanText(text.description, 500) } : null;
    const extra: Record<string, unknown> = {};
    if (link) extra.link = link;
    if (ad) extra.adReply = ad;
    return textKind(link ? "link" : null, payload.text.message, Object.keys(extra).length ? extra : null);
  }

  if (payload.image) {
    if (!payload.image.imageUrl) return unavailable("📷 Imagem", "image");
    return content({ type: "image", body: cleanText(payload.image.caption, 2_000), mediaUrl: payload.image.imageUrl, thumbnailUrl: payload.image.thumbnailUrl ?? null, mime: payload.image.mimeType ?? "image/jpeg", payload: ad ? { adReply: ad } : null });
  }
  if (payload.audio) {
    if (!payload.audio.audioUrl) return unavailable("🎤 Áudio", "audio");
    return content({ type: "audio", mediaUrl: payload.audio.audioUrl, mime: payload.audio.mimeType ?? "audio/ogg", duration: payload.audio.seconds ?? null });
  }
  if (payload.video) {
    if (!payload.video.videoUrl) return unavailable("🎬 Vídeo", "video");
    return content({ type: "video", body: cleanText(payload.video.caption, 2_000), mediaUrl: payload.video.videoUrl, mime: payload.video.mimeType ?? "video/mp4", duration: payload.video.seconds ?? null });
  }
  if (payload.document) {
    if (!payload.document.documentUrl) return unavailable("📎 Documento", "document");
    return content({ type: "document", mediaUrl: payload.document.documentUrl, fileName: cleanText(payload.document.fileName ?? payload.document.title, 240) ?? "documento", mime: payload.document.mimeType ?? "application/octet-stream" });
  }
  if (payload.sticker) {
    if (!payload.sticker.stickerUrl) return unavailable("🏷️ Figurinha", "sticker");
    return content({ type: "image", kind: "sticker", mediaUrl: payload.sticker.stickerUrl, mime: payload.sticker.mimeType ?? "image/webp" });
  }

  if (payload.contact && (payload.contact.displayName || payload.contact.vCard || payload.contact.phones?.length)) {
    const shared = formatSharedContact(payload.contact);
    return textKind("contact", shared.body, { name: shared.name, phones: shared.phones });
  }

  if (payload.location && (typeof payload.location.latitude === "number" || typeof payload.location.longitude === "number" || payload.location.address)) {
    const { latitude, longitude, address } = payload.location;
    const url = mapsUrl(latitude, longitude) ?? cleanText(payload.location.url, 1_000);
    return textKind("location", ["📍 Localização compartilhada", address ? cleanText(address, 300) : null, url].filter(Boolean).join("\n"),
      { latitude: latitude ?? null, longitude: longitude ?? null, address: cleanText(address, 300), url });
  }

  if (payload.poll) {
    const options = optionNames(payload.poll.options);
    const question = cleanText(payload.poll.question, 500) ?? "Enquete";
    return textKind("poll", [`📊 Enquete: ${question}`, ...options.map((option) => `• ${option}`)].join("\n"),
      { question, options, maxOptions: payload.poll.pollMaxOptions ?? null });
  }
  if (payload.pollVote) {
    const options = optionNames(payload.pollVote.options);
    return textKind("poll_vote", `🗳️ Voto na enquete: ${options.length ? options.join(", ") : "voto removido"}`, { pollMessageId: payload.pollVote.pollMessageId ?? null, options });
  }

  if (payload.event) {
    const event = payload.event;
    const when = formatEventTime(event.scheduleTime);
    return textKind("event", [`📅 Evento${event.canceled ? " (cancelado)" : ""}: ${cleanText(event.name, 300) ?? "sem nome"}`, cleanText(event.description, 1_000), when ? `Quando: ${when}` : null, cleanText(event.joinLink, 500)].filter(Boolean).join("\n"),
      { name: cleanText(event.name, 300), description: cleanText(event.description, 1_000), canceled: Boolean(event.canceled), joinLink: cleanText(event.joinLink, 500), scheduleTime: event.scheduleTime ?? null });
  }
  if (payload.eventResponse) {
    return textKind("event_response", `📅 Resposta ao evento: ${cleanText(payload.eventResponse.response, 100) ?? "sem resposta"}`, { response: payload.eventResponse.response ?? null });
  }

  if (payload.buttonsResponseMessage) {
    const reply = payload.buttonsResponseMessage;
    return textKind("button_reply", `🔘 Resposta de botão: ${cleanText(reply.message ?? reply.buttonId, 500) ?? "sem texto"}`, { buttonId: reply.buttonId ?? null });
  }
  if (payload.listResponseMessage) {
    const reply = payload.listResponseMessage;
    return textKind("list_reply", `📋 Opção escolhida: ${cleanText(reply.title ?? reply.message ?? reply.selectedRowId, 500) ?? "sem texto"}`, { selectedRowId: reply.selectedRowId ?? null });
  }
  const pix = payload.pixKeyMessage as { key?: string; keyType?: string; merchantName?: string } | undefined;
  if (pix && typeof pix === "object") {
    return textKind("pix", `💠 Chave Pix: ${cleanText(pix.key, 200) ?? "—"}${pix.keyType ? ` (${pix.keyType})` : ""}${pix.merchantName ? ` — ${pix.merchantName}` : ""}`, { key: pix.key ?? null, keyType: pix.keyType ?? null, merchantName: pix.merchantName ?? null });
  }
  for (const [key, meta] of Object.entries(RICH_OBJECTS)) {
    const value = payload[key];
    if (value && typeof value === "object") {
      const summary = describeObject(value);
      return textKind(meta.kind, `${meta.emoji} ${meta.label}${summary ? `: ${summary}` : ""}`, { source: key });
    }
  }

  if (payload.notification) {
    const code = cleanText(payload.notification, 120) ?? "notificação";
    return textKind("notification", `ℹ️ Notificação do WhatsApp: ${code}`, { notification: code });
  }

  if (payload.waitingMessage) return null;

  for (const [key, value] of Object.entries(payload)) {
    if (value && typeof value === "object" && !NON_CONTENT_OBJECT_KEYS.has(key)) {
      return textKind("unsupported", `⚠️ Mensagem do tipo «${key}» recebida. Abra no WhatsApp para ver o conteúdo.`, { rawType: key });
    }
  }
  return null;
}

/** Identificador da mensagem que o cliente respondeu (citação) e se a mensagem recebida é um encaminhamento. A Z-API manda só o ID, nunca o texto citado. */
export function quoteReferenceOf(payload: ZApiPayload): { referenceId: string | null; forwarded: boolean } {
  const direct = typeof payload.referenceMessageId === "string" ? payload.referenceMessageId.trim() : "";
  const nested = typeof payload.referencedMessage?.messageId === "string" ? payload.referencedMessage.messageId.trim() : "";
  const referenceId = (direct || nested).slice(0, 200) || null;
  return { referenceId, forwarded: payload.forwarded === true };
}

export interface QuotedSnapshot {
  messageId: string;
  found: boolean;
  fromMe?: boolean;
  type?: string;
  text?: string | null;
}

/** Resume a mensagem original para o balão de citação (fica gravado junto da resposta, sem depender de nova consulta). */
export function quoteSnapshot(referenceId: string, original: { direction: string; type: string; body: string | null; fileName: string | null; kind: string | null } | null): QuotedSnapshot {
  if (!original) return { messageId: referenceId, found: false };
  const label: Record<string, string> = { image: "📷 Imagem", audio: "🎤 Áudio", video: "🎥 Vídeo", document: "📄 Documento" };
  const trimmedBody = (original.body ?? "").replace(/\s+/g, " ").trim();
  // Trunca (cleanText lançaria 422 em textos longos e derrubaria o envio/webhook).
  const snippet = trimmedBody.length > 240 ? `${trimmedBody.slice(0, 237)}...` : trimmedBody;
  const text = snippet || (label[original.type] ? (original.fileName ? `${label[original.type]} · ${original.fileName}` : label[original.type]) : null);
  return { messageId: referenceId, found: true, fromMe: original.direction === "outbound", type: original.type, text };
}
