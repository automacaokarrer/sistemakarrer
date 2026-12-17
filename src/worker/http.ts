const securityHeaders = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  for (const [key, value] of Object.entries(securityHeaders)) headers.set(key, value);
  return Response.json(data, { ...init, headers });
}

export function error(message: string, status = 400): Response {
  return json({ error: message }, { status });
}

export async function readJson<T>(request: Request, maxBytes = 1_000_000): Promise<T> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > maxBytes) throw new HttpError("Corpo da requisição muito grande.", 413);
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) throw new HttpError("Use Content-Type application/json.", 415);
  try {
    return await request.json<T>();
  } catch {
    throw new HttpError("JSON inválido.", 400);
  }
}

export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function normalizePhone(value: unknown): string {
  if (typeof value !== "string" || !/^[+()\s\d-]+$/.test(value)) {
    throw new HttpError("WhatsApp inválido. Use DDI, DDD e número.", 422);
  }
  const rawPhone = value.replace(/\D/g, "");
  const phone = rawPhone.length === 10 || rawPhone.length === 11 ? `55${rawPhone}` : rawPhone;
  if (phone.length < 10 || phone.length > 15) throw new HttpError("WhatsApp inválido. Use DDI, DDD e número.", 422);
  return phone;
}

/** Identidade nacional usada para detectar o mesmo telefone BR com ou sem DDI "55" e com ou sem o 9 adicional dos celulares. */
export function phoneIdentity(value: string): string {
  let bare = value.startsWith("55") && (value.length === 12 || value.length === 13) ? value.slice(2) : value;
  if (bare.length === 10) {
    const ddd = parseInt(bare.slice(0, 2), 10);
    const firstDigit = bare[2];
    if (ddd >= 11 && ddd <= 99 && /[6789]/.test(firstDigit)) bare = bare.slice(0, 2) + "9" + bare.slice(2);
  }
  return bare;
}

/** Gera todas as variantes possíveis do mesmo telefone BR (com/sem DDI, com/sem 9 celular) para detecção de duplicata. */
export function phoneVariants(value: string): string[] {
  const identity = phoneIdentity(value);
  const variants = new Set<string>([value, identity, `55${identity}`]);
  if (identity.length === 11) {
    const ddd = parseInt(identity.slice(0, 2), 10);
    if (ddd >= 11 && ddd <= 99 && identity[2] === "9") {
      const noNine = identity.slice(0, 2) + identity.slice(3);
      variants.add(noNine);
      variants.add(`55${noNine}`);
    }
  } else if (identity.length === 10) {
    // Número antigo (sem o 9) de celular: o WhatsApp/Z-API ora entrega assim, ora com o 9.
    const ddd = parseInt(identity.slice(0, 2), 10);
    if (ddd >= 11 && ddd <= 99 && "6789".includes(identity[2])) {
      const withNine = `${identity.slice(0, 2)}9${identity.slice(2)}`;
      variants.add(withNine);
      variants.add(`55${withNine}`);
    }
  }
  return [...variants];
}

export function cleanText(value: unknown, maxLength: number, required = false): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (required && !text) throw new HttpError("Campo obrigatório não informado.", 422);
  if (text.length > maxLength) throw new HttpError(`Campo excede ${maxLength} caracteres.`, 422);
  return text || null;
}

export function routeMatch(pathname: string, pattern: RegExp): RegExpMatchArray | null {
  return pathname.match(pattern);
}

/**
 * `bytes=0-15728639` e `bytes=1000-`: quem baixa arquivo grande costuma pedir por faixa,
 * e sem isso não há retomada de download interrompido.
 */
export function parseByteRange(header: string | null, size: number): { offset: number; length: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Math.min(Number(match[2]), size);
    return suffix > 0 ? { offset: size - suffix, length: suffix } : null;
  }
  const offset = Number(match[1]);
  if (offset >= size) return null;
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (end < offset) return null;
  return { offset, length: end - offset + 1 };
}
