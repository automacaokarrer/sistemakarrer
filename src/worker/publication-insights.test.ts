import { describe, expect, it } from "vitest";
import { analyzePublication } from "./publication-analysis";
import { buildInsights } from "./publication-insights";

const base = { cnj: "00012345620268040001", tribunal: "TJAM", courtBody: "Vara Cível", proceduralClass: "PROCEDIMENTO COMUM CíVEL", partiesJson: null as string | null };
const run = (text: string, documentType: string, extra: Partial<typeof base> = {}) => {
  const partiesJson = extra.partiesJson ?? base.partiesJson;
  const analysis = analyzePublication({ text, documentType, partiesJson });
  return buildInsights({ ...base, ...extra, text, analysis }, false);
};

describe("textos do card da intimação", () => {
  it("sentença: resultado, recursos padrão sugeridos e partes", () => {
    const parties = JSON.stringify([{ nome: "MARIA SILVA", polo: "A" }, { nome: "BANCO X S.A.", polo: "P" }]);
    const insights = run("SENTENÇA Trata-se de ação. Ante o exposto, JULGO PARCIALMENTE PROCEDENTES os pedidos para condenar a ré ao pagamento de R$ 3.000,00.", "Sentença", { partiesJson: parties });
    expect(insights.determination).toContain("parcialmente procedente");
    expect(insights.suggestedAction).toContain("embargos de declaração (5 dias úteis)");
    expect(insights.suggestedAction).toContain("apelação (15 dias úteis)");
    expect(insights.attention.join(" ")).toContain("não foram validados");
    expect(insights.attention.join(" ")).toContain("R$ 3.000,00");
    expect(insights.outcomeLabel).toBe("Pedido julgado parcialmente procedente");
  });

  it("intimação curta do PJe: evento, prazo do tribunal e parte contrária", () => {
    const parties = JSON.stringify([{ nome: "LEONARDO SALES", polo: "A" }, { nome: "AMBAR ENERGIA S.A.", polo: "P" }]);
    const insights = run("Para advogados/curador/defensor de AMBAR ENERGIA S.A. com prazo de 15 dias úteis - Referente ao evento JUNTADA DE ACÓRDÃO (23/11/2026).", "Intimação", { partiesJson: parties });
    expect(insights.determination).toBe("Movimentação do PJe: Juntada de acórdão — prazo 15 dias úteis informado pelo tribunal.");
    expect(insights.attention).toContain("O prazo foi informado pelo próprio tribunal na intimação.");
    expect(insights.parties).toMatchObject({ cliente: "AMBAR ENERGIA S.A.", contraparte: "LEONARDO SALES" });
  });

  it("audiência sem data avisa que o DJEN não informou; com data diz quando", () => {
    const semData = run("Para advogados/curador/defensor de MUNICIPIO DE BORBA com prazo de 5 dias corridos - Referente ao evento AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (16/10/2026).", "Intimação");
    expect(semData.suggestedAction).toContain("o DJEN não informou");
    expect(semData.attention.join(" ")).toContain("não veio no DJEN");
    expect(semData.attention.join(" ")).toContain("prazo em dobro");
    const comData = run("Designo audiência de Conciliação para o dia 06/11/2026, às 14h00.", "Despacho");
    expect(comData.suggestedAction).toContain("06/11/2026 às 14:00");
  });

  it("sessão virtual vira ciência com o período; sigilo e ata não vazam texto", () => {
    const pauta = run("Para advogados/curador/defensor de BANCO X - Referente ao evento INCLUSÃO DO PROCESSO PARA JULGAMENTO ELETRÔNICO DE MÉRITO PARA SESSÃO VIRTUAL DE 30/11/2026 00:00 ATÉ 10/12/2026 23:59 (15/10/2026).", "Intimação");
    expect(pauta.determination).toBe("Processo incluído em julgamento eletrônico (sessão virtual de 30/11/2026 a 10/12/2026).");
    expect(pauta.suggestedAction).toContain("Acompanhar o julgamento");
    const sigilo = run("Sigilo - Acesse o sistema Projudi do Tribunal de Justiça do Amazonas para mais detalhes.", "Sentença", { partiesJson: JSON.stringify([{ nome: "SIGILO", polo: "A" }, { nome: "SIGILO", polo: "P" }]) });
    expect(sigilo.attention.join(" ")).toContain("sigilo");
    const ata = buildInsights({ ...base, text: "Ata da 80ª sessão ".repeat(2000), analysis: analyzePublication({ text: "Ata da 80ª sessão", documentType: "Ata de sesso", partiesJson: null }) }, false);
    expect(ata.determination).toContain("abra o inteiro teor");
  });

  it("não quebra sem análise gravada e limita textos longos", () => {
    const insights = buildInsights({ ...base, text: "Despacho. Intime-se. ".repeat(500), analysis: null }, false);
    expect(insights.attention.length).toBeGreaterThan(0);
    expect((insights.determination ?? "").length).toBeLessThanOrEqual(700);
  });
});
