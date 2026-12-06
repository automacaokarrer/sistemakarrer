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

  it("recupera a vogal quando o tribunal manda um único marcador (distribuído, cível, número…)", () => {
    const r = String.fromCodePoint(0xfffd);
    // Exatamente como a API do DJEN entrega: os bytes de U+FFFD lidos como Latin-1.
    expect(repairMojibake("informa que foi distribuï¿½do, nos termos do art. 285")).toBe("informa que foi distribuído, nos termos do art. 285");
    expect(repairMojibake(`foi distribu${r}do e a ação foi distribu${r}da`)).toBe("foi distribuído e a ação foi distribuída");
    expect(repairMojibake(`Juizado Especial C${r}vel, n${r}mero 12, ${r}ltimo ato p${r}blico, ju${r}zo`)).toBe("Juizado Especial Cível, número 12, último ato público, juízo");
    expect(repairMojibake(`JUIZADO ESPECIAL C${r}VEL`)).toBe("JUIZADO ESPECIAL CÍVEL");
    // Depois de número, o marcador é o ordinal.
    expect(repairMojibake(`também de 10${r}Enunciado 97, N${r} 123 e ${r}${r}`)).toContain("10º Enunciado 97, Nº 123");
    // Texto sem corrupção não muda.
    expect(repairMojibake("foi distribuído ao juízo cível")).toBe("foi distribuído ao juízo cível");
  });

  it("recupera qualquer palavra do léxico (não só a lista fixa), com a caixa certa, e não inventa o que não conhece", () => {
    const r = String.fromCodePoint(0xfffd);
    expect(repairMojibake(`A decis${r}o e os honor${r}rios; intima${r}${r}o; AUDI${r}NCIA; Audi${r}ncia; indeniza${r}${r}o`)).toBe("A decisão e os honorários; intimação; AUDIÊNCIA; Audiência; indenização");
    expect(repairMojibake(`s${r}ntese de assuntos in${r}ditos`)).toContain(r); // fora do léxico: não chuta
  });
});
