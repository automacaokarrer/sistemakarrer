import { describe, expect, it } from "vitest";
import { abortLargeUpload, startLargeUpload, uploadLargePart } from "./large-upload";
import type { AppEnv, SessionUser } from "./types";

const mb = 1024 * 1024;

/** R2 de mentira: guarda objetos e partes em memória, o suficiente para exercitar as regras. */
function fakeMedia() {
  const objects = new Map<string, string>();
  const parts: { key: string; uploadId: string; partNumber: number; size: number }[] = [];
  const aborted: string[] = [];
  let nextUploadId = 1;
  return {
    objects, parts, aborted,
    async createMultipartUpload(key: string) {
      return { key, uploadId: `upload-${nextUploadId++}` };
    },
    resumeMultipartUpload(key: string, uploadId: string) {
      return {
        key, uploadId,
        async uploadPart(partNumber: number, value: ArrayBuffer) {
          parts.push({ key, uploadId, partNumber, size: value.byteLength });
          return { partNumber, etag: `etag-${partNumber}` };
        },
        async abort() { aborted.push(uploadId); },
        async complete() { return { key, size: 0 } as never; },
      };
    },
    async put(key: string, value: string) { objects.set(key, value); },
    async get(key: string) {
      const stored = objects.get(key);
      return stored === undefined ? null : { async json<T>() { return JSON.parse(stored) as T; } };
    },
    async delete(key: string) { objects.delete(key); },
  };
}

function fakeEnv(media = fakeMedia()): { env: AppEnv; media: ReturnType<typeof fakeMedia> } {
  return { env: { MEDIA: media, API_HUB_ENCRYPTION_KEY: "chave-de-teste-apenas" } as unknown as AppEnv, media };
}

const user = { id: "user-1", name: "Andrezza" } as SessionUser;
const outro = { id: "user-2", name: "Outro" } as SessionUser;

function startRequest(body: Record<string, unknown>): Request {
  return new Request("https://exemplo/api/uploads/large/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

async function startDocument(env: AppEnv, size = 203 * mb) {
  const response = await startLargeUpload(startRequest({ fileName: "processo da DNA.pdf", mime: "application/pdf", kind: "document", size }), env, user);
  return { response, body: await response.json() as { mediaKey: string; uploadId: string; token: string; partSize: number; parts: number } };
}

function partUrl(start: { mediaKey: string; uploadId: string; token: string }, part: number, overrides: Record<string, string> = {}): URL {
  const query = new URLSearchParams({ mediaKey: start.mediaKey, uploadId: start.uploadId, token: start.token, part: String(part), ...overrides });
  return new URL(`https://exemplo/api/uploads/large/part?${query}`);
}

function partRequest(bytes: number): Request {
  return new Request("https://exemplo/api/uploads/large/part", { method: "PUT", body: new Uint8Array(bytes) });
}

describe("envio de arquivo grande em partes", () => {
  it("abre o upload de um arquivo de 203 MB e divide em pedaços", async () => {
    const { env } = fakeEnv();
    const { response, body } = await startDocument(env);
    expect(response.status).toBe(201);
    expect(body.mediaKey).toMatch(/^uploads\/\d{4}-\d{2}-\d{2}\/[a-f0-9-]+-processo_da_DNA\.pdf$/);
    expect(body.partSize).toBe(16 * mb);
    expect(body.parts).toBe(Math.ceil(203 * mb / (16 * mb)));
  });

  it("recusa documento acima do teto do aplicativo do WhatsApp", async () => {
    const { env } = fakeEnv();
    await expect(startLargeUpload(startRequest({ fileName: "enorme.pdf", mime: "application/pdf", kind: "document", size: 3 * 1024 * mb }), env, user))
      .rejects.toMatchObject({ status: 413 });
  });

  it("mantém o teto menor de imagem, áudio e vídeo", async () => {
    const { env } = fakeEnv();
    await expect(startLargeUpload(startRequest({ fileName: "foto.jpg", mime: "image/jpeg", kind: "image", size: 40 * mb }), env, user))
      .rejects.toMatchObject({ status: 413 });
  });

  it("grava a parte recebida no upload certo", async () => {
    const { env, media } = fakeEnv();
    const { body } = await startDocument(env);
    const response = await uploadLargePart(partRequest(1_024), env, user, partUrl(body, 1));
    expect(await response.json()).toEqual({ partNumber: 1, etag: "etag-1" });
    expect(media.parts).toEqual([{ key: body.mediaKey, uploadId: body.uploadId, partNumber: 1, size: 1_024 }]);
  });

  it("não deixa outra pessoa continuar o upload de quem começou", async () => {
    const { env } = fakeEnv();
    const { body } = await startDocument(env);
    await expect(uploadLargePart(partRequest(1_024), env, outro, partUrl(body, 1))).rejects.toMatchObject({ status: 401 });
  });

  it("recusa token adulterado e chave fora da nossa pasta", async () => {
    const { env } = fakeEnv();
    const { body } = await startDocument(env);
    const adulterado = `${body.token.split(".")[0]}.${"a".repeat(64)}`;
    await expect(uploadLargePart(partRequest(10), env, user, partUrl(body, 1, { token: adulterado }))).rejects.toMatchObject({ status: 401 });
    await expect(uploadLargePart(partRequest(10), env, user, partUrl(body, 1, { mediaKey: "segredos/chave.txt" }))).rejects.toMatchObject({ status: 422 });
  });

  it("recusa pedaço vazio, numeração inválida e pedaço grande demais", async () => {
    const { env } = fakeEnv();
    const { body } = await startDocument(env);
    await expect(uploadLargePart(partRequest(0), env, user, partUrl(body, 1))).rejects.toMatchObject({ status: 422 });
    await expect(uploadLargePart(partRequest(10), env, user, partUrl(body, 0))).rejects.toMatchObject({ status: 422 });
    await expect(uploadLargePart(partRequest(33 * mb), env, user, partUrl(body, 1))).rejects.toMatchObject({ status: 413 });
  });

  it("cancelar devolve o espaço: aborta o upload e apaga o registro pendente", async () => {
    const { env, media } = fakeEnv();
    const { body } = await startDocument(env);
    expect(media.objects.has(`${body.mediaKey}.upload-meta.json`)).toBe(true);
    const request = new Request("https://exemplo/api/uploads/large/abort", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaKey: body.mediaKey, uploadId: body.uploadId, token: body.token }),
    });
    await abortLargeUpload(request, env, user);
    expect(media.aborted).toEqual([body.uploadId]);
    expect(media.objects.has(`${body.mediaKey}.upload-meta.json`)).toBe(false);
  });
});
