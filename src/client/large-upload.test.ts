import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { LARGE_UPLOAD_THRESHOLD_BYTES, planParts, sendLargeMedia } from "./large-upload";

const mb = 1024 * 1024;

function fakeFile(size: number, name = "processo.pdf"): File {
  const file = new File(["x"], name, { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: size });
  // jsdom fatia Blob de 1 byte; o que importa aqui é o intervalo pedido, então registramos a chamada.
  return file;
}

interface Call { path: string; init?: RequestInit }

function transportOk(calls: Call[]) {
  return (async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path === "/api/uploads/large/start") return { mediaKey: "uploads/2026-12-14/abc-processo.pdf", uploadId: "u-1", token: "1.aa", partSize: 16 * mb, parts: 13 };
    if (path.startsWith("/api/uploads/large/part")) {
      const part = Number(new URLSearchParams(path.split("?")[1]).get("part"));
      return { partNumber: part, etag: `etag-${part}` };
    }
    if (path.endsWith("/media/large")) return { message: { id: "m-1" } };
    return {};
  }) as never;
}

describe("fatiamento do arquivo", () => {
  it("divide 203 MB em pedaços de 16 MB, cobrindo o arquivo inteiro sem sobreposição", () => {
    const parts = planParts(203 * mb, 16 * mb);
    expect(parts).toHaveLength(13);
    expect(parts[0]).toEqual({ partNumber: 1, start: 0, end: 16 * mb });
    expect(parts.at(-1)).toEqual({ partNumber: 13, start: 192 * mb, end: 203 * mb });
    parts.forEach((part, index) => { if (index) expect(part.start).toBe(parts[index - 1].end); });
  });

  it("arquivo menor que um pedaço vira uma parte só", () => {
    expect(planParts(3 * mb, 16 * mb)).toEqual([{ partNumber: 1, start: 0, end: 3 * mb }]);
  });

  it("o corte de envio em partes fica abaixo do limite de 100 MB da Cloudflare", () => {
    expect(LARGE_UPLOAD_THRESHOLD_BYTES).toBeLessThan(100 * mb);
  });
});

describe("envio em partes", () => {
  it("sobe todas as partes e fecha o envio com a lista completa", async () => {
    const calls: Call[] = [];
    const result = await sendLargeMedia<{ message: { id: string } }>({
      conversationId: "conv-1", file: fakeFile(203 * mb), kind: "document", dedupeKey: "dedupe-1",
      caption: "segue o processo", transport: transportOk(calls),
    });
    expect(result.message.id).toBe("m-1");
    const partCalls = calls.filter((call) => call.path.startsWith("/api/uploads/large/part"));
    expect(partCalls).toHaveLength(13);
    expect(partCalls[0].init?.method).toBe("PUT");
    const finish = calls.at(-1)!;
    expect(finish.path).toBe("/api/conversations/conv-1/media/large");
    const payload = JSON.parse(String(finish.init?.body)) as { parts: { partNumber: number }[]; caption: string; dedupeKey: string };
    expect(payload.parts.map((part) => part.partNumber)).toEqual(Array.from({ length: 13 }, (_, index) => index + 1));
    expect(payload.caption).toBe("segue o processo");
    expect(payload.dedupeKey).toBe("dedupe-1");
  });

  it("informa o progresso em ordem crescente até 100%", async () => {
    const ratios: number[] = [];
    await sendLargeMedia({
      conversationId: "conv-1", file: fakeFile(48 * mb), kind: "document", dedupeKey: "d",
      onProgress: (ratio) => ratios.push(ratio), transport: transportOk([]),
    });
    expect(ratios[0]).toBe(0);
    expect(ratios.at(-1)).toBe(1);
    expect([...ratios].sort((a, b) => a - b)).toEqual(ratios);
  });

  it("repete o pedaço quando a rede oscila, sem perder o envio inteiro", async () => {
    let falhas = 0;
    const transport = vi.fn(async (path: string) => {
      if (path === "/api/uploads/large/start") return { mediaKey: "uploads/2026-12-14/abc-processo.pdf", uploadId: "u-1", token: "1.aa", partSize: 16 * mb, parts: 2 };
      if (path.startsWith("/api/uploads/large/part")) {
        if (falhas++ < 2) throw new ApiError("Sem resposta do sistema.", 0);
        const part = Number(new URLSearchParams(path.split("?")[1]).get("part"));
        return { partNumber: part, etag: `etag-${part}` };
      }
      return { message: { id: "m-2" } };
    });
    const result = await sendLargeMedia<{ message: { id: string } }>({
      conversationId: "conv-1", file: fakeFile(20 * mb), kind: "document", dedupeKey: "d", transport: transport as never,
    });
    expect(result.message.id).toBe("m-2");
    expect(falhas).toBeGreaterThan(2);
  });

  it("não insiste quando o servidor recusa por regra, e cancela o upload para não deixar lixo", async () => {
    const calls: Call[] = [];
    const transport = (async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      if (path === "/api/uploads/large/start") return { mediaKey: "uploads/2026-12-14/abc-processo.pdf", uploadId: "u-1", token: "1.aa", partSize: 16 * mb, parts: 2 };
      if (path.startsWith("/api/uploads/large/part")) throw new ApiError("Upload inválido.", 401);
      return {};
    }) as never;
    await expect(sendLargeMedia({ conversationId: "conv-1", file: fakeFile(20 * mb), kind: "document", dedupeKey: "d", transport }))
      .rejects.toMatchObject({ status: 401 });
    expect(calls.filter((call) => call.path.startsWith("/api/uploads/large/part"))).toHaveLength(1);
    expect(calls.at(-1)!.path).toBe("/api/uploads/large/abort");
  });
});
