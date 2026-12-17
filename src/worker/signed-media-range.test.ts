import { describe, expect, it } from "vitest";
import { parseByteRange } from "./http";

const size = 203 * 1024 * 1024;

describe("pedido por faixa de bytes no link assinado", () => {
  it("sem cabeçalho, entrega o arquivo inteiro", () => {
    expect(parseByteRange(null, size)).toBeNull();
  });

  it("entende o primeiro pedaço", () => {
    expect(parseByteRange("bytes=0-1048575", size)).toEqual({ offset: 0, length: 1024 * 1024 });
  });

  it("entende pedido aberto até o fim do arquivo", () => {
    expect(parseByteRange("bytes=1000-", size)).toEqual({ offset: 1_000, length: size - 1_000 });
  });

  it("entende pedido pelos últimos bytes", () => {
    expect(parseByteRange("bytes=-500", size)).toEqual({ offset: size - 500, length: 500 });
  });

  it("não deixa o pedido passar do fim do arquivo", () => {
    expect(parseByteRange(`bytes=0-${size + 5_000}`, size)).toEqual({ offset: 0, length: size });
  });

  it("ignora pedido inválido em vez de devolver faixa torta", () => {
    expect(parseByteRange("bytes=", size)).toBeNull();
    expect(parseByteRange("bytes=500-100", size)).toBeNull();
    expect(parseByteRange(`bytes=${size}-`, size)).toBeNull();
    expect(parseByteRange("itens=0-10", size)).toBeNull();
  });
});
