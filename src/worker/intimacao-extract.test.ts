import { describe, expect, it } from "vitest";
import { extractAmounts, extractDeadlineFromText, extractFacts, extractHearing, extractMovement, extractOutcome } from "./intimacao-extract";

describe("prazo escrito no texto", () => {
  it("dias com método explícito, com número por extenso entre parênteses e sem método (regra geral: úteis)", () => {
    expect(extractDeadlineFromText("Intimem-se para manifestar em 15 dias úteis.")).toMatchObject({ dias: 15, metodo: "business", metodoExplicito: true });
    expect(extractDeadlineFromText("Concedo o prazo de 5 (cinco) dias corridos para cumprimento.")).toMatchObject({ dias: 5, metodo: "calendar", metodoExplicito: true });
    expect(extractDeadlineFromText("Intime-se a parte para, no prazo de 15 (quinze) dias, manifestar-se.")).toMatchObject({ dias: 15, metodo: "business", metodoExplicito: false });
  });

  it("prazo por extenso, data e prazo legal genérico", () => {
    expect(extractDeadlineFromText("Abra-se vista às partes para que, no prazo comum de cinco dias, tenham ciência.")).toMatchObject({ dias: 5, metodoExplicito: false });
    expect(extractDeadlineFromText("Para advogados de X com prazo de 4 de Novembro de 2026 - Referente ao evento Y")).toMatchObject({ dias: null, data: "2026-11-04" });
    expect(extractDeadlineFromText("A parte deverá se manifestar no prazo legal.")).toMatchObject({ dias: null, generico: true });
    expect(extractDeadlineFromText("Cumpra-se. Intime-se.")).toBeNull();
  });
});

describe("desfecho da decisão", () => {
  it("mérito: parcialmente procedente vence; procedente + improcedente no mesmo dispositivo = parcialmente procedente", () => {
    expect(extractOutcome("Ante o exposto, JULGO PARCIALMENTE PROCEDENTES os pedidos e extingo o processo com resolução do mérito.")?.tipo).toBe("parcialmente_procedente");
    expect(extractOutcome("JULGO PROCEDENTE o pedido de danos materiais e JULGO IMPROCEDENTE o de danos morais.")?.tipo).toBe("parcialmente_procedente");
    expect(extractOutcome("Ante o exposto, JULGO TOTALMENTE IMPROCEDENTES os pedidos formulados pela autora.")?.tipo).toBe("improcedente");
    expect(extractOutcome("Ante o exposto, julgo procedente o pedido inicial.")?.tipo).toBe("procedente");
  });

  it("recurso: provido, desprovido e parcialmente provido", () => {
    expect(extractOutcome("CONHEÇO E NEGO PROVIMENTO ao recurso, mantendo a sentença.")?.tipo).toBe("desprovido");
    expect(extractOutcome("Ante o exposto, conheço dos embargos de declaração e nego-lhes provimento.")?.tipo).toBe("desprovido");
    expect(extractOutcome("Ementa: ... RECURSO PARCIALMENTE PROVIDO.")?.tipo).toBe("parcialmente_provido");
    expect(extractOutcome("Dou provimento ao agravo quanto ao item 1 e nego provimento quanto ao item 2.")?.tipo).toBe("parcialmente_provido");
    expect(extractOutcome("Dou provimento ao recurso para reformar a sentença.")?.tipo).toBe("provido");
    expect(extractOutcome("Não conheço do recurso por intempestivo.")?.tipo).toBe("nao_conhecido");
  });

  it("extinção e homologação só valem quando não há mérito/recurso; narrativa no passado não decide", () => {
    expect(extractOutcome("Portanto, nos termos do art. 924, II, do CPC, extingo o presente cumprimento de sentença.")?.tipo).toBe("extinto");
    expect(extractOutcome("HOMOLOGO, por sentença, o acordo celebrado entre as partes.")?.tipo).toBe("homologado");
    expect(extractOutcome("Trata-se de recurso contra sentença que julgou improcedentes os pedidos. Observo que o feito comporta julgamento monocrático.")).toBeNull();
  });

  it("usa o nome do evento do PJe como reforço", () => {
    expect(extractOutcome("", "JULGADA PROCEDENTE EM PARTE A AÇÃO")).toMatchObject({ tipo: "parcialmente_procedente", trecho: "JULGADA PROCEDENTE EM PARTE A AÇÃO" });
    expect(extractOutcome("", "CONHECIDO O RECURSO DE PARTE E NÃO-PROVIDO")?.tipo).toBe("desprovido");
    expect(extractOutcome("", "JUNTADA DE CERTIDÃO")).toBeNull();
  });
});

describe("movimento, valores e audiência", () => {
  it("lê movimento e valores sem repetir", () => {
    expect(extractMovement("manifestação no mov. 78.1, na qual")).toBe("78.1");
    expect(extractMovement("homologados no movimento 44")).toBe("44");
    expect(extractMovement("sem movimento citado")).toBeNull();
    expect(extractAmounts("condeno ao pagamento de R$ 5.000,00 e R$ 1.234,56; novamente R$ 5.000,00")).toEqual([5000, 1234.56]);
  });

  it("audiência com data e hora nas formas comuns", () => {
    expect(extractHearing("Designo audiência de Conciliação para o dia 06/11/2026, às 14h00.")).toEqual({ data: "2026-11-06", hora: "14:00", tipo: "conciliacao" });
    expect(extractHearing("Fica designada para 10/12/2026 às 09:30 a audiência de instrução e julgamento.")).toMatchObject({ data: "2026-12-10", hora: "09:30", tipo: "instrucao e julgamento" });
    expect(extractHearing("audiência una designada para o dia 5 de dezembro de 2026, às 9h30")).toMatchObject({ data: "2026-12-05" });
    expect(extractHearing("Sem audiência alguma neste texto, prazo de 10/11/2026.")).toBeNull();
  });
});

describe("fatos completos de uma intimação", () => {
  it("intimação curta do PJe: cliente, prazo, evento e categoria", () => {
    const facts = extractFacts({ text: "Para advogados/curador/defensor de LEONARDO ARAUJO com prazo de 15 dias úteis - Referente ao evento JUNTADA DE ACÓRDÃO (23/11/2026).", tipoDocumento: "Intimação" });
    expect(facts).toMatchObject({ docKind: "intimacao", evento: "JUNTADA DE ACÓRDÃO", categoria: "recurso" });
    expect(facts.prazo).toMatchObject({ dias: 15, metodo: "business", origem: "stub" });
    expect(facts.stub?.cliente).toBe("LEONARDO ARAUJO");
  });

  it("prazo de 1 dia útil e sessão virtual só para ciência", () => {
    expect(extractFacts({ text: "Para advogados/curador/defensor de ANA com prazo de 1 dia útil - Referente ao evento JUNTADA DE ATO ORDINATÓRIO (18/11/2026).", tipoDocumento: "Intimação" }).prazo).toMatchObject({ dias: 1, metodo: "business" });
    const pauta = extractFacts({ text: "Para advogados/curador/defensor de BANCO X - Referente ao evento INCLUSÃO DO PROCESSO PARA JULGAMENTO ELETRÔNICO DE MÉRITO PARA SESSÃO VIRTUAL DE 30/11/2026 00:00 ATÉ 10/12/2026 23:59 (15/10/2026).", tipoDocumento: "Intimação" });
    expect(pauta).toMatchObject({ categoria: "ciencia", prazo: null });
    expect(pauta.stub?.sessaoVirtual).toEqual({ de: "2026-11-30", ate: "2026-12-10" });
  });

  it("sentença: desfecho, valores e categoria de recurso", () => {
    const facts = extractFacts({ text: "SENTENÇA Trata-se de ação... Ante o exposto, JULGO PARCIALMENTE PROCEDENTES os pedidos para condenar a ré ao pagamento de R$ 3.000,00, a título de danos morais, nos termos do mov. 12.", tipoDocumento: "Sentença" });
    expect(facts).toMatchObject({ docKind: "sentenca", categoria: "recurso", movimento: "12", valores: [3000] });
    expect(facts.desfecho?.tipo).toBe("parcialmente_procedente");
  });

  it("custas: só quando a frase PEDE o recolhimento; condenação em custas não conta", () => {
    expect(extractFacts({ text: "Fica a parte intimada para comprovar o recolhimento das custas, no prazo de 5 (cinco) dias, sob pena de extinção.", tipoDocumento: "Decisão" }).categoria).toBe("custas");
    expect(extractFacts({ text: "Ante o exposto, JULGO IMPROCEDENTES os pedidos. Condeno a autora ao pagamento das custas e honorários.", tipoDocumento: "Sentença" }).categoria).toBe("recurso");
  });

  it("defesa: citação para contestar; contestação já apresentada não", () => {
    expect(extractFacts({ text: "Cite-se e intime-se o réu para apresentar sua contestação, no prazo de 15 dias.", tipoDocumento: "Despacho Inicial" }).categoria).toBe("defesa");
    expect(extractFacts({ text: "Considerando que a parte requerida apresentou contestação, determino a intimação do autor para réplica no prazo de 15 dias.", tipoDocumento: "Decisão" }).categoria).toBe("diligencia");
  });

  it("audiência designada vira categoria de audiência e ata de sessão não gera fatos", () => {
    expect(extractFacts({ text: "Designo audiência de Conciliação para o dia 06/11/2026, às 14h00.", tipoDocumento: "Despacho" })).toMatchObject({ categoria: "audiencia", audiencia: { data: "2026-11-06", hora: "14:00" } });
    expect(extractFacts({ text: "Ata da 80ª sessão... " + "julgo procedente ".repeat(5000), tipoDocumento: "Ata de sesso" })).toMatchObject({ docKind: "ata", desfecho: null, prazo: null, categoria: null });
  });

  it("texto vazio ou sem nada acionável não quebra", () => {
    expect(extractFacts({ text: "", tipoDocumento: null })).toMatchObject({ docKind: "outros", prazo: null, desfecho: null, categoria: null, valores: [] });
  });
});
