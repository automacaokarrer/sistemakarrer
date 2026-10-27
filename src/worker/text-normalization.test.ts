import { describe, expect, it } from "vitest";
import { repairMojibake } from "./text-normalization";

describe("normalização de texto recebido de integrações", () => {
  it("corrige texto UTF-8 interpretado como Windows-1252", () => {
    expect(repairMojibake("DistribuiÃ§Ã£o Processual do Segundo Grau"))
      .toBe("Distribuição Processual do Segundo Grau");
  });

  it("corrige aspas e travessão corrompidos pelo mesmo problema", () => {
    expect(repairMojibake("Prazo â€“ revisar â€œa publicaçãoâ€"))
      .toBe("Prazo – revisar “a publicação”");
  });

  it("não altera texto que já está correto", () => {
    const value = "A publicação foi distribuída corretamente.";
    expect(repairMojibake(value)).toBe(value);
  });
});
