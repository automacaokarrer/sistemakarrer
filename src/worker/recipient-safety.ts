import { HttpError, normalizePhone } from "./http";

export function isZApiLid(value: unknown): value is `${number}@lid` {
  return typeof value === "string" && /^\d{5,20}@lid$/.test(value.trim());
}

function isZApiPhoneJid(value: unknown): value is string {
  return typeof value === "string" && /^\d{10,15}@(c\.us|s\.whatsapp\.net)$/.test(value.trim());
}

/** Identificador de grupo da Z-API: `120363019502650977-group`, `5544999999999-group` ou o formato antigo `5511999999999-1623281429`. */
export function isZApiGroupId(value: unknown): value is string {
  return typeof value === "string" && /^\d{5,25}-(?:group|\d{5,25})$/i.test(value.trim());
}

/** Z-API accepts a telephone number, a public phone JID or the full private @lid address. */
export function normalizeZApiRecipient(value: unknown): string {
  if (isZApiLid(value)) return value.trim();
  // Grupos: a Z-API aceita o ID do grupo (…-group) no campo phone de todos os envios.
  if (isZApiGroupId(value)) return value.trim();
  if (isZApiPhoneJid(value)) return normalizePhone(value.trim().replace(/@(c\.us|s\.whatsapp\.net)$/, ""));
  if (typeof value !== "string" || !/^[+()\s\d-]+$/.test(value)) {
    throw new HttpError("Identificador de WhatsApp inválido.", 422);
  }
  return normalizePhone(value);
}

function brazilianMobileIdentity(phone: string): string | null {
  if (!phone.startsWith("55")) return null;
  const ddd = phone.slice(2, 4);
  const local = phone.slice(4);
  if (!/^[1-9][0-9]$/.test(ddd)) return null;
  if (local.length === 8 && /^[6-9][0-9]{7}$/.test(local)) return `${ddd}${local}`;
  if (local.length === 9 && /^9[6-9][0-9]{7}$/.test(local)) return `${ddd}${local.slice(1)}`;
  return null;
}

/** Fail closed if a provider lookup resolves to a different recipient. */
export function assertSameWhatsAppRecipient(requested: string, resolved: unknown): string {
  const requestedPhone = normalizeZApiRecipient(requested);
  let resolvedPhone: string;
  try {
    resolvedPhone = normalizeZApiRecipient(resolved);
  } catch {
    throw new HttpError("A Z-API não confirmou o WhatsApp do destinatário. Envio interrompido.", 502);
  }

  if (requestedPhone === resolvedPhone) return resolvedPhone;
  if (isZApiLid(requestedPhone) || isZApiLid(resolvedPhone)) {
    throw new HttpError("A Z-API retornou um WhatsApp diferente do destinatário. Envio interrompido.", 502);
  }
  const requestedMobile = brazilianMobileIdentity(requestedPhone);
  if (requestedMobile && requestedMobile === brazilianMobileIdentity(resolvedPhone)) return resolvedPhone;
  throw new HttpError("A Z-API retornou um WhatsApp diferente do destinatário. Envio interrompido.", 502);
}

/** A callback may identify a known contact by its private LID instead of its number. */
export function callbackMatchesRecipient(sentTo: string, reported: unknown, contactPhone: string, contactLid: string | null): boolean {
  let callbackAddress: string | null = null;
  try {
    callbackAddress = normalizeZApiRecipient(reported);
    assertSameWhatsAppRecipient(sentTo, callbackAddress);
    return true;
  } catch {
    try {
      callbackAddress = normalizeZApiRecipient(reported);
    } catch {
      callbackAddress = null;
    }
  }

  // Z-API may return the recipient's private LID in a delivery callback even
  // when the conversation was created from a phone number and has no LID yet.
  // The callback is tied to the provider message id, so this is unresolved
  // identity metadata, not proof that the message went to another contact.
  if (!contactLid || !isZApiLid(contactLid)) return Boolean(callbackAddress && isZApiLid(callbackAddress) && !isZApiLid(sentTo));
  const reportedValue = typeof reported === "string" ? reported.trim() : "";
  const contactLidDigits = contactLid.slice(0, -4);
  const reportedLid = reportedValue === contactLid || reportedValue === contactLidDigits ? contactLid : null;
  const sentLid = isZApiLid(sentTo);
  const callbackLid = Boolean(reportedLid) || Boolean(callbackAddress && isZApiLid(callbackAddress));
  if (sentLid === callbackLid) return false;
  try {
    return sentLid
      ? sentTo === contactLid && (reportedLid === contactLid || (callbackAddress !== null && assertSameWhatsAppRecipient(contactPhone, callbackAddress) === callbackAddress))
      : reportedLid === contactLid && assertSameWhatsAppRecipient(contactPhone, sentTo) === sentTo;
  } catch {
    return false;
  }
}
