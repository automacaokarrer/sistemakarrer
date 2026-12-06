import { describe, expect, it } from "vitest";
import { generationState } from "./generation";

const requestedAt = "2026-12-06T00:00:00.000Z";
const at = (seconds: number) => Date.parse(requestedAt) + seconds * 1000;
const progress = (read: number, seconds: number) => ({ files: { a: read }, current: "inicial.pdf", lastAt: new Date(at(seconds)).toISOString() });

describe("etapa da geração", () => {
  it("segue fila, leitura, redação e pronta; sem acesso nenhum vira sem resposta", () => {
    const state = (input: Partial<Parameters<typeof generationState>[0]>) => generationState({ requestedAt, pieceAt: null, progress: null, pagesTotal: 100, now: at(20), ...input })?.stage;
    expect(generationState({ requestedAt: null, pieceAt: null, progress: null, pagesTotal: 1 })).toBeNull();
    expect(state({})).toBe("queued");
    expect(state({ now: at(200) })).toBe("silent");
    expect(state({ progress: progress(40, 15) })).toBe("reading");
    expect(state({ progress: progress(100, 50), now: at(60) })).toBe("writing");
    expect(state({ progress: progress(60, 30), now: at(200) })).toBe("writing");
    expect(state({ progress: progress(100, 50), pieceAt: "2026-12-06T00:06:00.000Z", now: at(400) })).toBe("done");
    expect(state({ pieceAt: "2026-12-05T00:00:00.000Z" })).toBe("queued"); // peça de uma geração anterior não conta
  });
});
