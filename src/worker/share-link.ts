import { HttpError, parseByteRange } from "./http";
import type { AppEnv } from "./types";

/**
 * Link público de download para arquivo que o WhatsApp não aceita como anexo.
 *
 * Por que existe: a Z-API recusa documento acima de 100 MB ("Size limit 100mb", HTTP 400,
 * confirmado em produção com o processo de 203,5 MB da Andrezza). Acima desse teto o arquivo
 * segue como LINK COM PRÉ-VISUALIZAÇÃO no WhatsApp; o cliente toca no cartão, abre esta página
 * e baixa o PDF inteiro, no tamanho real.
 *
 * Endereço CURTO (`/a/<código>`): os dados ficam na tabela `share_links` e o cartão do WhatsApp
 * mostra um endereço pequeno, legível. O código tem 12 caracteres sorteados (mais de 70 bits),
 * então não há como adivinhar. A tabela ainda permite revogar um link, saber se o cliente baixou
 * e, na fase seguinte, apontar o mesmo endereço para a cópia no Google Drive.
 *
 * Endereço LONGO (`/arquivo/<token>`): formato anterior, com os dados assinados dentro do próprio
 * endereço. Continua funcionando para não quebrar os links já enviados a clientes.
 */

/** Teto do fornecedor para documento. Acima disso o anexo é recusado e o envio vira link. */
export const PROVIDER_DOCUMENT_LIMIT_BYTES = 100 * 1024 * 1024;
/** Validade do link, decidida com o responsável em 14/12/2026: 30 dias. */
export const SHARE_LINK_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface SharePayload {
  /** Chave do objeto guardado. */
  k: string;
  /** Nome do arquivo como o cliente vai ver. */
  n: string;
  /** Tipo do conteúdo. */
  m: string;
  /** Tamanho em bytes. */
  s: number;
  /** Validade (epoch em segundos). */
  e: number;
}

async function shareHmacKey(env: AppEnv): Promise<CryptoKey> {
  const raw = env.API_HUB_ENCRYPTION_KEY?.trim();
  if (!raw) throw new HttpError("API_HUB_ENCRYPTION_KEY não configurada.", 503);
  const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`share-link:${raw}`));
  return crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(value.substr(index * 2, 2), 16);
  return bytes;
}

export async function createShareToken(env: AppEnv, input: Omit<SharePayload, "e">, ttlSeconds = SHARE_LINK_TTL_SECONDS): Promise<string> {
  const payload: SharePayload = { ...input, e: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = await crypto.subtle.sign("HMAC", await shareHmacKey(env), new TextEncoder().encode(body));
  return `${body}.${hex(signature)}`;
}

export async function readShareToken(env: AppEnv, token: string): Promise<SharePayload> {
  const [body, signature] = token.split(".");
  if (!body || !signature || !/^[0-9a-f]{64}$/.test(signature)) throw new HttpError("Link inválido.", 404);
  const valid = await crypto.subtle.verify("HMAC", await shareHmacKey(env), hexBytes(signature), new TextEncoder().encode(body));
  if (!valid) throw new HttpError("Link inválido.", 404);
  let payload: SharePayload;
  try {
    payload = JSON.parse(base64UrlDecode(body)) as SharePayload;
  } catch {
    throw new HttpError("Link inválido.", 404);
  }
  if (typeof payload?.k !== "string" || typeof payload?.n !== "string" || typeof payload?.e !== "number") throw new HttpError("Link inválido.", 404);
  if (payload.e < Math.floor(Date.now() / 1000)) throw new HttpError("expirado", 410);
  return payload;
}

export function appBase(env: AppEnv): string {
  const base = env.APP_BASE_URL?.replace(/\/$/, "") ?? "";
  if (!base) throw new HttpError("APP_BASE_URL não configurado para link público.", 503);
  return base;
}

export function shareUrl(env: AppEnv, token: string): string {
  return `${appBase(env)}/arquivo/${token}`;
}

/** Código do link curto: 12 caracteres sorteados (62^12 ≈ 3,2 × 10^21 combinações). */
export function newShareCode(): string {
  const alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

export interface ShareLinkRecord {
  id: string;
  mediaKey: string;
  fileName: string;
  mime: string;
  size: number;
  expiresAt: string;
  revokedAt: string | null;
  driveWebUrl: string | null;
}

/** Cria o link curto e devolve o endereço que vai no cartão do WhatsApp. */
export async function createShareLink(env: AppEnv, input: {
  mediaKey: string; fileName: string; mime: string; size: number;
  conversationId?: string | null; messageId?: string | null; createdBy?: string | null;
}, ttlSeconds = SHARE_LINK_TTL_SECONDS): Promise<{ id: string; url: string; expiresAt: string }> {
  const id = newShareCode();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1_000).toISOString();
  await env.DB.prepare(`INSERT INTO share_links (id, media_key, file_name, mime, size, conversation_id, message_id, created_by, expires_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`)
    .bind(id, input.mediaKey, input.fileName, input.mime || "application/octet-stream", input.size,
      input.conversationId ?? null, input.messageId ?? null, input.createdBy ?? null, expiresAt).run();
  return { id, url: `${appBase(env)}/a/${id}`, expiresAt };
}

async function readShareLink(env: AppEnv, id: string): Promise<ShareLinkRecord> {
  if (!/^[A-Za-z0-9]{6,40}$/.test(id)) throw new HttpError("Link inválido.", 404);
  const row = await env.DB.prepare(`SELECT id, media_key AS mediaKey, file_name AS fileName, mime, size,
    expires_at AS expiresAt, revoked_at AS revokedAt, drive_web_url AS driveWebUrl FROM share_links WHERE id = ?1`)
    .bind(id).first<ShareLinkRecord>();
  if (!row || row.revokedAt) throw new HttpError("Link inválido.", 404);
  if (Date.parse(row.expiresAt) < Date.now()) throw new HttpError("expirado", 410);
  return row;
}

/** Converte o registro curto no mesmo formato do token longo, para as duas rotas servirem a mesma página. */
function asPayload(record: ShareLinkRecord): SharePayload {
  return { k: record.mediaKey, n: record.fileName, m: record.mime, s: record.size, e: Math.floor(Date.parse(record.expiresAt) / 1000) };
}

/** Imagem do cartão no WhatsApp: a Z-API exige URL pública (base64 não é documentado para link). */
export function sharePreviewImage(env: AppEnv): string {
  return `${appBase(env)}/karrer-logo.png`;
}

export function formatBytes(size: number): string {
  if (size >= 1024 * 1024 * 1024) return `${(size / 1024 / 1024 / 1024).toFixed(1).replace(".", ",")} GB`;
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char));
}

function pageHtml(title: string, body: string, head = ""): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${escapeHtml(title)}</title>
${head}
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f4f1ec; color: #2a2621; }
  .card { width: min(440px, 100%); background: #fff; border-radius: 16px; padding: 32px 28px; text-align: center;
    box-shadow: 0 10px 40px rgb(0 0 0 / 10%); }
  .logo { height: 44px; margin-bottom: 20px; }
  .icon { width: 64px; height: 64px; margin: 0 auto 16px; display: grid; place-items: center; border-radius: 16px;
    background: linear-gradient(140deg, #c8a24a, #8a6c22); color: #fff; font-size: 26px; font-weight: 700; }
  h1 { font-size: 18px; margin: 0 0 6px; word-break: break-word; }
  p { margin: 0 0 20px; font-size: 14px; color: #6b6358; }
  a.button { display: block; padding: 14px 20px; border-radius: 10px; background: #8a6c22; color: #fff;
    text-decoration: none; font-weight: 600; font-size: 15px; }
  a.button:hover { background: #6f5619; }
  small { display: block; margin-top: 18px; font-size: 12px; color: #8d8577; }
</style>
</head>
<body><main class="card">${body}</main></body>
</html>`;
}

function page(title: string, body: string, head = "", status = 200): Response {
  return new Response(pageHtml(title, body, head), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function problemPage(reason: unknown): Response {
  const expired = reason instanceof HttpError && reason.status === 410;
  return page(expired ? "Link expirado" : "Link inválido", `
    <div class="icon">!</div>
    <h1>${expired ? "Este link expirou" : "Link inválido"}</h1>
    <p>${expired
      ? "O prazo para baixar este arquivo terminou. Fale com o escritório para receber um link novo."
      : "Confira se o endereço foi copiado por inteiro, ou peça um link novo ao escritório."}</p>
  `, "", expired ? 410 : 404);
}

function landingPage(env: AppEnv, payload: SharePayload, downloadHref: string): Response {
  const name = escapeHtml(payload.n);
  const size = formatBytes(payload.s);
  const until = new Date(payload.e * 1000).toLocaleDateString("pt-BR", { timeZone: "America/Manaus" });
  const head = [
    `<meta property="og:title" content="${name}" />`,
    `<meta property="og:description" content="Documento do escritório Karrer &amp; Silva · ${size}" />`,
    `<meta property="og:image" content="${sharePreviewImage(env)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].join("\n");
  return page(payload.n, `
    <img class="logo" src="/karrer-logo.png" alt="Karrer &amp; Silva Advocacia" />
    <h1>${name}</h1>
    <p>Documento · ${size}</p>
    <a class="button" href="${downloadHref}">Baixar arquivo</a>
    <small>Link válido até ${until}. Não compartilhe: ele dá acesso ao documento.</small>
  `, head);
}

/** Página do link curto (`/a/<código>`): é a que vai no cartão do WhatsApp hoje. */
export async function shortLandingPage(env: AppEnv, id: string): Promise<Response> {
  try {
    const record = await readShareLink(env, id);
    return landingPage(env, asPayload(record), `/a/${encodeURIComponent(record.id)}/baixar`);
  } catch (reason) {
    return problemPage(reason);
  }
}

/** Página do endereço longo: mantida para os links já enviados antes do encurtamento. */
export async function shareLandingPage(env: AppEnv, token: string): Promise<Response> {
  try {
    const payload = await readShareToken(env, token);
    return landingPage(env, payload, `/arquivo/${encodeURIComponent(token)}/baixar`);
  } catch (reason) {
    return problemPage(reason);
  }
}

/** Download pelo link curto, contando os acessos para o escritório saber se o cliente baixou. */
export async function shortDownload(env: AppEnv, id: string, request: Request): Promise<Response> {
  const record = await readShareLink(env, id);
  const response = await streamStoredFile(env, asPayload(record), request);
  if (request.method !== "HEAD") {
    await env.DB.prepare(`UPDATE share_links SET download_count = download_count + 1,
      last_download_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1`).bind(record.id).run().catch(() => undefined);
  }
  return response;
}

/** Download pelo endereço longo (links antigos). */
export async function shareDownload(env: AppEnv, token: string, request: Request): Promise<Response> {
  return streamStoredFile(env, await readShareToken(env, token), request);
}

/** Entrega do arquivo em si, direto do armazenamento, com suporte a retomada. */
async function streamStoredFile(env: AppEnv, payload: SharePayload, request: Request): Promise<Response> {
  const head = await env.MEDIA.head(payload.k);
  if (!head) throw new HttpError("Arquivo não encontrado.", 404);
  const disposition = `attachment; filename*=UTF-8''${encodeURIComponent(payload.n)}`;
  const common = {
    "Content-Type": payload.m || "application/octet-stream",
    "Content-Disposition": disposition,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (request.method === "HEAD") {
    return new Response(null, { headers: { ...common, "Content-Length": String(head.size) } });
  }
  const range = parseByteRange(request.headers.get("range"), head.size);
  const object = await env.MEDIA.get(payload.k, range ? { range } : undefined);
  if (!object) throw new HttpError("Arquivo não encontrado.", 404);
  if (range) {
    return new Response(object.body, {
      status: 206,
      headers: { ...common, "Content-Length": String(range.length), "Content-Range": `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}` },
    });
  }
  return new Response(object.body, { headers: { ...common, "Content-Length": String(head.size) } });
}
