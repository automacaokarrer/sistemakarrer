import { describe, expect, it } from "vitest";
import { repairMojibake, repairMojibakeJson } from "./text-normalization";

describe("normalização de texto recebido de integrações", () => {
  it("corrige texto UTF-8 interpretado como Windows-1252", () => {
    expect(repairMojibake("DistribuiÃ§Ã£o Processual do Segundo Grau"))
      .toBe("Distribuição Processual do Segundo Grau");
  });

  it("corrige texto que passou duas vezes pela interpretação incorreta", () => {
    const doubleEncoded = "Distribui" + String.fromCodePoint(0xc3, 0x192, 0xc2, 0xa7, 0xc3, 0x192, 0xc2, 0xa3) + "o";
    expect(repairMojibake(doubleEncoded)).toBe("Distribuição");
  });

  it("corrige aspas e travessão corrompidos pelo mesmo problema", () => {
    expect(repairMojibake("Prazo â€“ revisar â€œa publicaçãoâ€"))
      .toBe("Prazo – revisar “a publicação”");
  });

  it("corrige resumo JSON mesmo quando ele mistura texto correto e duplamente codificado", () => {
    const doubleEncoded = "Distribui" + String.fromCodePoint(0xc3, 0x192, 0xc2, 0xa7, 0xc3, 0x192, 0xc2, 0xa3) + "o";
    const repaired = JSON.parse(repairMojibakeJson(JSON.stringify({ whatHappened: doubleEncoded + "; publicação registrada." })) ?? "{}");
    expect(repaired.whatHappened).toBe("Distribuição; publicação registrada.");
  });

  it("não altera texto que já está correto", () => {
    const value = "A publicação foi distribuída corretamente.";
    expect(repairMojibake(value)).toBe(value);
  });

  it("recupera a variante com caractere de substituicao gravada pelo DJEN", () => {
    const replacement = String.fromCodePoint(0xfffd);
    const corrupted = `Distribui${replacement}${replacement}o Processual do Segundo Grau do Tribunal de Justi${replacement}a/AM, no par${replacement}grafo ${replacement}nico`;
    expect(repairMojibake(corrupted)).toBe("Distribuição Processual do Segundo Grau do Tribunal de Justiça/AM, no parágrafo único");
    expect(repairMojibake(`Distribui\u00ef\u00bf\ufffd\u00ef\u00bf\ufffdo`)).toBe("Distribuição");
  });
});
