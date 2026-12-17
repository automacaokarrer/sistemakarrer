import { HttpError, cleanText, json, readJson } from "./http";
import type { AppEnv, SessionUser } from "./types";
import {
  assertMediaKind, assertMediaSize, assertMediaType, deliverStoredMedia, safeMediaName,
  type MediaKind,
} from "./repository";

/**
 * Envio de arquivo grande em partes.
 *
 * Por que existe: o navegador mandava o arquivo inteiro num POST só, e a Cloudflare recusa
 * requisição acima de 100 MB (413 no edge, antes de chegar no Worker); além disso o Worker lia
 * o arquivo inteiro em memória, com teto de 128 MB. Resultado: nada acima de ~95 MB saía daqui.
 *
 * Como funciona: o navegador fatia o arquivo e manda pedaço por pedaço para um upload multipart
 * do R2. Cada parte é uma requisição pequena, então nenhum teto da Cloudflare é tocado e a RAM do
 * Worker segura só um pedaço de cada vez. No fim, o R2 junta tudo num objeto só e a Z-API recebe
 * uma URL assinada para baixar o arquivo — exatamente o mesmo caminho de entrega do envio pequeno.
 *
 * O que NÃO está aqui: o teto da própria Z-API (a documentação dela fala em 100 MB por documento).
 * Isso é do fornecedor, não nosso; se ela recusar, o texto do erro dela chega ao usuário.
 */

/** Tamanho de cada pedaço. 16 MiB é folgado para a Cloudflare e barato para a RAM do Worker. */
export const UPLOAD_PART_BYTES = 16 * 1024 * 1024;
/** Teto defensivo por parte: mesmo que o cliente minta, nada perto dos 100 MB da Cloudflare passa. */
const MAX_PART_BYTES = 32 * 1024 * 1024;
/** O R2 aceita até 10 000 partes; 2 000 × 16 MiB = 32 GB, muito além do necessário. */
const MAX_PARTS = 2_000;
/** Prazo do token do upload: subir centenas de MB em rede de escritório pode demorar. */
const TOKEN_TTL_SECONDS = 6 * 60 * 60;

interface PendingUpload {
  kind: MediaKind;
  mime: string;
  fileName: string;
  size: number;
  userId: string;
  createdAt: string;
}

function metaKey(mediaKey: string): string {
  return `${mediaKey}.upload-meta.json`;
}

async function uploadHmacKey(env: AppEnv): Promise<CryptoKey> {
  const raw = env.API_HUB_ENCRYPTION_KEY?.trim();
  if (!raw) throw new HttpError("API_HUB_ENCRYPTION_KEY não configurada.", 503);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`large-upload:${raw}`));
  return crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(value.substr(index * 2, 2), 16);
  return bytes;
}

async function signUploadToken(env: AppEnv, mediaKey: string, uploadId: string, userId: string, exp: number): Promise<string> {
  const key = await uploadHmacKey(env);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${mediaKey}|${uploadId}|${userId}|${exp}`));
  return `${exp}.${hex(signature)}`;
}

/** O token amarra o upload ao objeto, ao id do multipart e a QUEM começou: ninguém continua o upload de outro. */
async function assertUploadToken(env: AppEnv, token: unknown, mediaKey: string, uploadId: string, userId: string): Promise<void> {
  if (typeof token !== "string" || !/^\d+\.[0-9a-f]{64}$/.test(token)) throw new HttpError("Upload inválido.", 401);
  const [expText, signature] = token.split(".");
  const exp = Number(expText);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) throw new HttpError("O envio demorou demais e expirou. Tente de novo.", 410);
  const key = await uploadHmacKey(env);
  const valid = await crypto.subtle.verify("HMAC", key, hexBytes(signature), new TextEncoder().encode(`${mediaKey}|${uploadId}|${userId}|${exp}`));
  if (!valid) throw new HttpError("Upload inválido.", 401);
}

/** A chave vem do cliente em toda parte: aceitar só o que nós mesmos geramos evita escrita em qualquer lugar do R2. */
function assertOwnKey(mediaKey: unknown): string {
  if (typeof mediaKey !== "string" || !/^uploads\/\d{4}-\d{2}-\d{2}\/[a-zA-Z0-9._-]{1,260}$/.test(mediaKey)) {
    throw new HttpError("Upload inválido.", 422);
  }
  return mediaKey;
}

function assertUploadId(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 512) throw new HttpError("Upload inválido.", 422);
  return value;
}

/** Passo 1: abre o upload em partes e devolve ao navegador o tamanho do pedaço e o token. */
export async function startLargeUpload(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ fileName?: unknown; mime?: unknown; kind?: unknown; size?: unknown }>(request);
  const kind = assertMediaKind(input.kind);
  const size = Number(input.size);
  assertMediaSize(kind, size);
  const mime = cleanText(input.mime, 160) ?? "application/octet-stream";
  assertMediaType(kind, mime);
  const fileName = safeMediaName(input.fileName, kind);
  const mediaKey = `uploads/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${fileName}`;
  const upload = await env.MEDIA.createMultipartUpload(mediaKey, {
    httpMetadata: { contentType: mime },
    customMetadata: { uploadedBy: user.id },
  });
  const pending: PendingUpload = { kind, mime, fileName, size, userId: user.id, createdAt: new Date().toISOString() };
  await env.MEDIA.put(metaKey(mediaKey), JSON.stringify(pending), { httpMetadata: { contentType: "application/json" } });
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  return json({
    mediaKey,
    uploadId: upload.uploadId,
    token: await signUploadToken(env, mediaKey, upload.uploadId, user.id, exp),
    partSize: UPLOAD_PART_BYTES,
    parts: Math.ceil(size / UPLOAD_PART_BYTES),
  }, { status: 201 });
}

/** Passo 2: recebe um pedaço. O corpo é binário puro, sem multipart/form-data, para não dobrar a memória. */
export async function uploadLargePart(request: Request, env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const mediaKey = assertOwnKey(url.searchParams.get("mediaKey"));
  const uploadId = assertUploadId(url.searchParams.get("uploadId"));
  await assertUploadToken(env, url.searchParams.get("token"), mediaKey, uploadId, user.id);
  const partNumber = Number(url.searchParams.get("part"));
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) throw new HttpError("Parte inválida.", 422);
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_PART_BYTES) throw new HttpError("Pedaço grande demais.", 413);
  const buffer = await request.arrayBuffer();
  if (!buffer.byteLength) throw new HttpError("Pedaço vazio.", 422);
  if (buffer.byteLength > MAX_PART_BYTES) throw new HttpError("Pedaço grande demais.", 413);
  const upload = env.MEDIA.resumeMultipartUpload(mediaKey, uploadId);
  const uploaded = await upload.uploadPart(partNumber, buffer);
  return json({ partNumber: uploaded.partNumber, etag: uploaded.etag });
}

function assertParts(value: unknown): { partNumber: number; etag: string }[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_PARTS) throw new HttpError("Envio incompleto: nenhuma parte recebida.", 422);
  const parts = value.map((entry) => {
    const part = entry as { partNumber?: unknown; etag?: unknown };
    const partNumber = Number(part.partNumber);
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) throw new HttpError("Parte inválida.", 422);
    if (typeof part.etag !== "string" || !part.etag.trim()) throw new HttpError("Parte inválida.", 422);
    return { partNumber, etag: part.etag };
  }).sort((left, right) => left.partNumber - right.partNumber);
  parts.forEach((part, index) => {
    if (part.partNumber !== index + 1) throw new HttpError("Envio incompleto: faltou um pedaço do arquivo.", 422);
  });
  return parts;
}

/** Passo 3: junta as partes, confere o tamanho final e entrega à Z-API pelo mesmo caminho do envio pequeno. */
export async function finishLargeUpload(request: Request, env: AppEnv, user: SessionUser, conversationId: string,
  ctx?: ExecutionContext): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request);
  const mediaKey = assertOwnKey(input.mediaKey);
  const uploadId = assertUploadId(input.uploadId);
  await assertUploadToken(env, input.token, mediaKey, uploadId, user.id);
  const parts = assertParts(input.parts);
  const stored = await env.MEDIA.get(metaKey(mediaKey));
  if (!stored) throw new HttpError("Este envio não está mais disponível. Comece de novo.", 410);
  const pending = await stored.json<PendingUpload>().catch(() => null);
  if (!pending || pending.userId !== user.id) throw new HttpError("Upload inválido.", 401);

  const upload = env.MEDIA.resumeMultipartUpload(mediaKey, uploadId);
  let object: R2Object;
  try {
    object = await upload.complete(parts);
  } catch (reason) {
    await env.MEDIA.delete(metaKey(mediaKey)).catch(() => undefined);
    const detail = reason instanceof Error ? reason.message : "";
    throw new HttpError(`Não foi possível juntar os pedaços do arquivo. Tente enviar de novo.${detail ? ` (${detail.slice(0, 160)})` : ""}`, 409);
  }
  await env.MEDIA.delete(metaKey(mediaKey)).catch(() => undefined);
  // Confere o que REALMENTE chegou, em vez de confiar no tamanho que o navegador declarou.
  if (object.size !== pending.size) {
    await env.MEDIA.delete(mediaKey).catch(() => undefined);
    throw new HttpError(`O arquivo chegou incompleto (${(object.size / 1024 / 1024).toFixed(1)} MB de ${(pending.size / 1024 / 1024).toFixed(1)} MB). Tente enviar de novo.`, 409);
  }

  const caption = cleanText(input.caption, 2_000);
  const durationValue = Number(input.duration ?? 0);
  const duration = pending.kind === "audio" && Number.isFinite(durationValue) ? Math.max(0, Math.min(Math.round(durationValue), 3_600)) : null;
  const key = cleanText(input.dedupeKey, 160) ?? crypto.randomUUID();
  if (!/^[a-zA-Z0-9:_-]+$/.test(key)) throw new HttpError("Identificador de envio invalido.", 422);
  return deliverStoredMedia(env, user, conversationId, {
    kind: pending.kind, mediaKey, fileName: pending.fileName, mime: pending.mime, size: object.size,
    caption, duration, dedupeKey: key,
    // O objeto é único por upload, então a própria chave identifica o conteúdo na trava anti-duplicidade.
    contentHash: mediaKey,
    inlineDataUrl: null,
  }, ctx);
}

/** Cancelamento: devolve o espaço no R2 quando o usuário desiste no meio do envio. */
export async function abortLargeUpload(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request);
  const mediaKey = assertOwnKey(input.mediaKey);
  const uploadId = assertUploadId(input.uploadId);
  await assertUploadToken(env, input.token, mediaKey, uploadId, user.id);
  await env.MEDIA.resumeMultipartUpload(mediaKey, uploadId).abort().catch(() => undefined);
  await env.MEDIA.delete(metaKey(mediaKey)).catch(() => undefined);
  return json({ ok: true });
}
