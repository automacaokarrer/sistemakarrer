import { describe, expect, it } from "vitest";
import { pickStyle, settlementFromCalc, CLAUDE_SECTION_IDS, type CalcSnapshot } from "./contestation-draft";
import { PIECE_RULES } from "./contestation-piece";
import type { StyleExample } from "./contestation-style-examples";

const cenario = (id: "contratual" | "art_32a" | "arbitrado", refundCents: number, extra: Record<string, unknown> = {}) => ({
  id, title: `cenário ${id}`, available: true, deductions: [], deductedCents: 0, refundCents, pending: [], ...extra,
});
const snapshot = (scenarios: unknown[]): CalcSnapshot => ({
  rite: "comum", deadline: null, deadlineError: "", deadlineRecess: true, cause: null,
  minimumWageCents: 0, minimumWageIsDefault: true, ceilingCents: 0, exceedsCeiling: null, finance: null,
  scenarios: scenarios as never,
});

describe("proposta de acordo montada pelo cálculo", () => {
  it("usa o valor do cenário contratual e parcela como o escritório faz", () => {
    // 30.309,69 em 15 parcelas é o caso real: 15 x 2.020,64 e 9 centavos na última
    const proposta = settlementFromCalc(snapshot([cenario("contratual", 3_030_969)]), 15);
    expect(proposta).toMatchObject({ refundCents: 3_030_969, installments: 15 });
    expect(proposta!.text).toContain("R$ 30.309,69");
    expect(proposta!.text).toContain("15 (15) parcelas mensais e sucessivas de R$ 2.020,64");
    expect(proposta!.text).toContain("sendo a última de R$ 2.020,73");
    expect(proposta!.text).toContain("15 (quinze) dias após a homologação");
    expect(proposta!.text).toContain("flexível");
  });

  it("não quebra o total: a soma das parcelas é igual ao valor ofertado", () => {
    const proposta = settlementFromCalc(snapshot([cenario("contratual", 3_030_969)]), 15)!;
    const valores = [...proposta.text.matchAll(/R\$ ([\d.]+,\d{2})/g)].map((m) => Math.round(Number(m[1].replace(/\./g, "").replace(",", ".")) * 100));
    const [total, parcela, ultima] = valores;
    expect(parcela * 14 + ultima).toBe(total);
  });

  it("prefere o cenário contratual, que é a tese principal da peça", () => {
    const proposta = settlementFromCalc(snapshot([cenario("arbitrado", 9_999_99), cenario("art_32a", 500_000), cenario("contratual", 100_000)]), 10);
    expect(proposta?.refundCents).toBe(100_000);
  });

  it("cai para o art. 32-A quando o contratual não fechou", () => {
    const proposta = settlementFromCalc(snapshot([cenario("contratual", 100_000, { pending: ["falta a data da rescisão"] }), cenario("art_32a", 250_000)]), 12);
    expect(proposta).toMatchObject({ refundCents: 250_000, installments: 12 });
  });

  it("sem cenário fechado, não existe proposta (nunca inventa número)", () => {
    expect(settlementFromCalc(snapshot([]), 15)).toBeNull();
    expect(settlementFromCalc(snapshot([cenario("contratual", 0)]), 15)).toBeNull();
    expect(settlementFromCalc(snapshot([cenario("contratual", 500_000, { available: false })]), 15)).toBeNull();
  });

  it("parcelamento inválido ou ausente vira o padrão de 15", () => {
    expect(settlementFromCalc(snapshot([cenario("contratual", 150_000)]), null)?.installments).toBe(15);
    expect(settlementFromCalc(snapshot([cenario("contratual", 150_000)]), 0)?.installments).toBe(15);
    expect(settlementFromCalc(snapshot([cenario("contratual", 150_000)]), 999)?.installments).toBe(15);
  });

  it("parcela única sai com a redação certa", () => {
    expect(settlementFromCalc(snapshot([cenario("contratual", 150_000)]), 1)?.text).toContain("em parcela única de R$ 1.500,00");
  });

  it("a proposta está na lista de seções que o Claude pode escrever", () => {
    expect(CLAUDE_SECTION_IDS).toContain("proposta_acordo");
  });

  it("as regras entregues ao conector mandam escrever a proposta e proíbem número inventado", () => {
    const regras = PIECE_RULES.join(" ");
    expect(regras).toContain("PROPOSTA DE ACORDO");
    expect(regras).toMatch(/15 dias após a homologação/i);
    expect(regras).toMatch(/flexível/i);
    expect(regras).toMatch(/corretagem/i);
    expect(regras).toMatch(/NUNCA invente número/i);
    // a ordem da peça precisa citar a proposta antes da síntese, como no modelo do escritório
    // a regra da ordem é a que lista a peça inteira, qualquer que seja o número dela
    const ordem = PIECE_RULES.find((rule) => rule.includes("a ordem, o tom"))!;
    expect(ordem.indexOf("PROPOSTA DE ACORDO")).toBeLessThan(ordem.indexOf("síntese"));
  });
});

describe("escolha do modelo do escritório", () => {
  const modelos: StyleExample[] = [
    { model: 1, rito: "juizado", empreendimento: "Paraíso dos Lagos", sections: {} },
    { model: 3, rito: "comum", empreendimento: "Caminho das Águas", sections: {} },
    { model: 5, rito: "comum", empreendimento: "Chácaras Amazonas", sections: {} },
  ];

  it("escolhe pelo rito e pelo empreendimento", () => {
    expect(pickStyle(modelos, "comum", "Caminho das Águas")?.model).toBe(3);
    expect(pickStyle(modelos, "comum", "Chácaras Amazonas")?.model).toBe(5);
    expect(pickStyle(modelos, "juizado", "Paraíso dos Lagos")?.model).toBe(1);
  });

  it("empreendimento novo, mesmo rito: fica no modelo do rito certo", () => {
    expect(pickStyle(modelos, "comum", "Empreendimento Novo")?.model).toBe(3);
  });

  it("SEM rito identificado não escolhe modelo nenhum, em vez de cair no de Juizado", () => {
    expect(pickStyle(modelos, null, null)).toBeNull();
    expect(pickStyle(modelos, "", null)).toBeNull();
  });

  it("sem rito, mas com empreendimento conhecido, usa o modelo daquele empreendimento", () => {
    expect(pickStyle(modelos, null, "Chácaras Amazonas")?.model).toBe(5);
  });
});
