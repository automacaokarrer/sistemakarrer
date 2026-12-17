import { api, ApiError } from "./api";

/**
 * Envio de arquivo grande em pedaços.
 *
 * O POST único não serve acima de ~80 MB: a Cloudflare recusa requisição acima de 100 MB antes de
 * chegar ao sistema. Aqui o arquivo é fatiado no navegador e cada pedaço vai numa requisição pequena;
 * o servidor junta tudo no armazenamento e só então manda o arquivo para o WhatsApp.
 */

/** Acima disso o envio vai em pedaços. Abaixo, segue o caminho antigo, que já funciona. */
export const LARGE_UPLOAD_THRESHOLD_BYTES = 80 * 1024 * 1024;
/** Tentativas por pedaço: num envio de 200 MB, uma oscilação de rede no meio não pode perder tudo. */
const PART_ATTEMPTS = 3;

export interface LargeUploadStart {
  mediaKey: string;
  uploadId: string;
  token: string;
  partSize: number;
  parts: number;
}

export interface LargeUploadInput {
  conversationId: string;
  file: File;
  kind: "image" | "audio" | "document" | "video";
  caption?: string | null;
  duration?: number | null;
  dedupeKey: string;
  /** Fração de 0 a 1 do que já subiu, para a barra de progresso. */
  onProgress?: (ratio: number) => void;
  /** Injetável para teste; por padrão usa o `api` real. */
  transport?: typeof api;
}

/** Divide o arquivo em pedaços do tamanho que o servidor pediu. */
export function planParts(size: number, partSize: number): { partNumber: number; start: number; end: number }[] {
  if (!Number.isFinite(size) || size <= 0) throw new Error("Arquivo vazio.");
  if (!Number.isFinite(partSize) || partSize <= 0) throw new Error("Tamanho de pedaço inválido.");
  const parts: { partNumber: number; start: number; end: number }[] = [];
  for (let start = 0, partNumber = 1; start < size; start += partSize, partNumber++) {
    parts.push({ partNumber, start, end: Math.min(start + partSize, size) });
  }
  return parts;
}

async function withRetry<T>(attempt: () => Promise<T>, attempts = PART_ATTEMPTS): Promise<T> {
  let lastReason: unknown;
  for (let tryNumber = 1; tryNumber <= attempts; tryNumber++) {
    try {
      return await attempt();
    } catch (reason) {
      // Erro de regra (arquivo recusado, sessão expirada, upload inválido) não melhora repetindo.
      if (reason instanceof ApiError && reason.status >= 400 && reason.status < 500 && reason.status !== 408) throw reason;
      lastReason = reason;
      if (tryNumber < attempts) await new Promise((resolve) => setTimeout(resolve, 800 * tryNumber));
    }
  }
  throw lastReason instanceof Error ? lastReason : new Error("Não foi possível enviar um pedaço do arquivo.");
}

export async function sendLargeMedia<TMessage>(input: LargeUploadInput): Promise<TMessage> {
  const send = input.transport ?? api;
  const { file } = input;
  const start = await send<LargeUploadStart>("/api/uploads/large/start", {
    method: "POST",
    body: JSON.stringify({ fileName: file.name, mime: file.type || "application/octet-stream", kind: input.kind, size: file.size }),
  });
  const parts = planParts(file.size, start.partSize);
  const uploaded: { partNumber: number; etag: string }[] = [];
  input.onProgress?.(0);
  try {
    for (const part of parts) {
      const query = new URLSearchParams({
        mediaKey: start.mediaKey, uploadId: start.uploadId, token: start.token, part: String(part.partNumber),
      });
      const result = await withRetry(() => send<{ partNumber: number; etag: string }>(`/api/uploads/large/part?${query}`, {
        method: "PUT",
        body: file.slice(part.start, part.end),
        headers: { "Content-Type": "application/octet-stream" },
      }));
      uploaded.push(result);
      input.onProgress?.(part.end / file.size);
    }
    return await send<TMessage>(`/api/conversations/${input.conversationId}/media/large`, {
      method: "POST",
      body: JSON.stringify({
        mediaKey: start.mediaKey, uploadId: start.uploadId, token: start.token, parts: uploaded,
        caption: input.caption ?? null, duration: input.duration ?? null, dedupeKey: input.dedupeKey,
      }),
    });
  } catch (reason) {
    // Desistiu no meio: devolve o espaço do armazenamento em vez de deixar pedaços órfãos.
    await send("/api/uploads/large/abort", {
      method: "POST",
      body: JSON.stringify({ mediaKey: start.mediaKey, uploadId: start.uploadId, token: start.token }),
    }).catch(() => undefined);
    throw reason;
  }
}
