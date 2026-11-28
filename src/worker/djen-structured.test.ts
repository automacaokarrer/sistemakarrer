import { describe, expect, it } from "vitest";
import { counterpartyOf, documentKind, parseStub, summarizeParties } from "./djen-structured";

describe("partes do DJEN (destinatarios)", () => {
  it("separa por polo, remove repetidas e entende o JSON gravado", () => {
    const raw = [
      { comunicacao_id: 1, nome: "MARIA DA SILVA", polo: "A" },
      { comunicacao_id: 1, nome: "BANCO EXEMPLO S.A.", polo: "P" },
      { comunicacao_id: 1, nome: "  Banco  Exemplo S.A. ", polo: "P" },
      { comunicacao_id: 1, nome: "ADVOCACIA TERCEIRA", polo: "T" },
      { comunicacao_id: 1, nome: "", polo: "A" },
    ];
    for (const input of [raw, JSON.stringify(raw)]) {
      expect(summarizeParties(input)).toEqual({ ativo: ["MARIA DA SILVA"], passivo: ["BANCO EXEMPLO S.A."], terceiros: ["ADVOCACIA TERCEIRA"], total: 3, sigiloso: false });
    }
  });

  it("marca sigilo e tolera lixo", () => {
    expect(summarizeParties([{ nome: "SIGILO", polo: "A" }, { nome: "SIGILO", polo: "P" }]).sigiloso).toBe(true);
    expect(summarizeParties(null)).toEqual({ ativo: [], passivo: [], terceiros: [], total: 0, sigiloso: false });
    expect(summarizeParties("não é json")).toEqual({ ativo: [], passivo: [], terceiros: [], total: 0, sigiloso: false });
    expect(summarizeParties([null, 3, "x", { polo: "A" }]).total).toBe(0);
  });

  it("acha a parte contrária só quando o cliente está em um polo só", () => {
    const parties = summarizeParties([{ nome: "ANA PEREZ", polo: "A" }, { nome: "ESTADO DO AMAZONAS", polo: "P" }, { nome: "OUTRO RÉU", polo: "P" }]);
    expect(counterpartyOf(parties, "ana perez")).toBe("ESTADO DO AMAZONAS e OUTRO RÉU");
    expect(counterpartyOf(parties, "ESTADO DO AMAZONAS")).toBe("ANA PEREZ");
    expect(counterpartyOf(parties, "Fulano Desconhecido")).toBeNull();
    expect(counterpartyOf(parties, null)).toBeNull();
    expect(counterpartyOf(summarizeParties([{ nome: "ANA PEREZ", polo: "A" }]), "ANA PEREZ")).toBeNull();
  });
});

describe("tipo do documento do DJEN", () => {
  it("agrupa os rótulos reais em famílias", () => {
    const cases: Array<[string, string]> = [
      ["Sentença", "sentenca"], ["COM JULGAMENTO DE MÉRITO", "sentenca"], ["SEM JULGAMENTO DE MÉRITO", "sentenca"], ["HOMOLOGATÓRIA DE ACORDO", "sentenca"], ["SENTENÇA DE ARQUIVAMENTO", "sentenca"],
      ["Votos cíveis", "acordao"], ["Votos criminais", "acordao"], ["Decisão", "decisao"], ["DECISÃO SANEADORA", "decisao"], ["DESPACHO/DECISÃO", "decisao"],
      ["DECISÃO MONOCRÁTICA", "decisao_monocratica"], ["Despacho", "despacho"], ["Despacho Inicial", "despacho"], ["Ato ordinatório", "ato_ordinatorio"],
      ["Notificação", "notificacao"], ["Intimação", "intimacao"], ["DISTRIBUICAO DE PROCESSO", "distribuicao"], ["Ata de sesso", "ata"], ["Outros", "outros"], ["", "outros"],
    ];
    for (const [input, expected] of cases) expect(documentKind(input), input).toBe(expected);
    expect(documentKind(null)).toBe("outros");
  });
});

describe("intimação curta do PJe", () => {
  it("lê cliente, prazo em dias, evento e data do evento", () => {
    expect(parseStub("Para advogados/curador/defensor de LEONARDO ARAUJO DE SALES com prazo de 15 dias úteis - Referente ao evento JUNTADA DE PETIÇÃO DE RECURSO ESPECIAL (25/09/2026).")).toEqual({
      cliente: "LEONARDO ARAUJO DE SALES", dias: 15, metodo: "business", prazoData: null, evento: "JUNTADA DE PETIÇÃO DE RECURSO ESPECIAL", eventoEm: "2026-09-25", sessaoVirtual: null,
    });
    const corridos = parseStub("Para advogados/curador/defensor de ERIK BRAGA com prazo de 2 dias corridos - Referente ao evento AUDIÊNCIA DE INSTRUÇÃO REDESIGNADA (16/10/2026).");
    expect(corridos).toMatchObject({ dias: 2, metodo: "calendar", evento: "AUDIÊNCIA DE INSTRUÇÃO REDESIGNADA", eventoEm: "2026-10-16" });
  });

  it("lê prazo informado como data e intimação sem prazo", () => {
    expect(parseStub("Para advogados/curador/defensor de MUNICIPIO DE BORBA com prazo de 4 de Novembro de 2026 - Referente ao evento AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (16/10/2026).")).toMatchObject({
      cliente: "MUNICIPIO DE BORBA", dias: null, metodo: null, prazoData: "2026-11-04", evento: "AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA", eventoEm: "2026-10-16",
    });
    expect(parseStub("Para advogados/curador/defensor de ROBERTO WANG CHEN - ME - Referente ao evento DETERMINAÇÃO DE DILIGÊNCIAS (10/11/2026).")).toMatchObject({
      cliente: "ROBERTO WANG CHEN - ME", dias: null, evento: "DETERMINAÇÃO DE DILIGÊNCIAS",
    });
  });

  it("extrai o período da sessão virtual sem confundir com a data do evento", () => {
    const stub = parseStub("Para advogados/curador/defensor de AMBAR ENERGIA AMAZONAS S.A. - Referente ao evento INCLUSÃO DO PROCESSO PARA JULGAMENTO ELETRÔNICO DE MÉRITO PARA SESSÃO VIRTUAL DE 30/11/2026 00:00 ATÉ 10/12/2026 23:59 (15/10/2026).");
    expect(stub?.sessaoVirtual).toEqual({ de: "2026-11-30", ate: "2026-12-10" });
    expect(stub?.eventoEm).toBe("2026-10-15");
    expect(stub?.cliente).toBe("AMBAR ENERGIA AMAZONAS S.A.");
  });

  it("não inventa nada quando o texto não é desse formato", () => {
    expect(parseStub("DESPACHO Vistos. Intime-se a parte no prazo de 15 (quinze) dias.")).toBeNull();
    expect(parseStub("")).toBeNull();
  });
});
