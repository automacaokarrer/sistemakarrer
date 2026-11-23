import { describe, expect, it } from "vitest";
import { actTypeLabel, decodeHtmlEntities, detectActType, extractProcessSection, firstContentSentence, isSigiloso, summarizeAct } from "./intimacao-analysis";
import { ATA_DE_SESSAO, ATO_ORDINATORIO_TRF1, AVISO_SIGILO, CNJ_ATA, CNJ_ATA_CANCELADO, DECISAO_MONOCRATICA, EXTINCAO_POR_PAGAMENTO, SENTENCA_COM_AUDIENCIA, TEXTO_COM_ENTIDADES } from "./intimacao-fixtures";

describe("tarefa 1 — trecho do processo em atas de sessão", () => {
  it("acha o item do CNJ dentro da ata e extrai relator, partes, decisão e votação", () => {
    const section = extractProcessSection(ATA_DE_SESSAO, CNJ_ATA)!;
    expect(section.texto.startsWith(`33. ${CNJ_ATA}`)).toBe(true);
    expect(section.texto).not.toContain("0166794");
    expect(section.texto).not.toContain("34. ");
    expect(section).toMatchObject({ classe: "Recurso Inominado Cível", relator: "Juíza Sicrana Modelo", recorrente: "Cliente Teste da Silva", recorrido: "Banco Gama S.A.", situacao: "julgado", votacao: "por maioria" });
    expect(section.decisao).toContain("Improcedência");
    expect(section.magistrados).toContain("Beltrano Silva");
  });

  it("trata item sem decisão (julgamento cancelado) e CNJ ausente", () => {
    expect(extractProcessSection(ATA_DE_SESSAO, CNJ_ATA_CANCELADO)).toMatchObject({ situacao: "julgamento_cancelado", decisao: null });
    expect(extractProcessSection(ATA_DE_SESSAO, "9999999-99.2026.8.04.0000")).toBeNull();
    expect(extractProcessSection(ATA_DE_SESSAO, null)).toBeNull();
    expect(extractProcessSection(ATA_DE_SESSAO, "123")).toBeNull();
  });

  it("encontra o item mesmo quando a ata vem cortada logo depois dele", () => {
    const cut = ATA_DE_SESSAO.slice(0, ATA_DE_SESSAO.indexOf("34. "));
    expect(extractProcessSection(cut, CNJ_ATA)?.decisao).toContain("Improcedência");
  });

  it("o resumo de uma ata fala do processo, não do cabeçalho do tribunal", () => {
    const summary = summarizeAct(ATA_DE_SESSAO, CNJ_ATA);
    expect(summary.tipo).toBe("ata_de_sessao");
    expect(summary.whatHappened).toContain("Improcedência");
    expect(summary.whatHappened).not.toContain("PODER JUDICIÁRIO");
    expect(summary.trechoDoProcesso?.recorrente).toBe("Cliente Teste da Silva");
  });
});

describe("tarefa 5 — tipo do ato e resumo pelo dispositivo", () => {
  it("identifica o tipo de cada ato", () => {
    expect(detectActType(ATA_DE_SESSAO)).toBe("ata_de_sessao");
    expect(detectActType(SENTENCA_COM_AUDIENCIA)).toBe("sentenca");
    expect(detectActType(EXTINCAO_POR_PAGAMENTO)).toBe("sentenca");
    expect(detectActType(DECISAO_MONOCRATICA)).toBe("decisao_monocratica");
    expect(detectActType(ATO_ORDINATORIO_TRF1)).toBe("ato_ordinatorio");
    expect(detectActType(AVISO_SIGILO)).toBe("sigilo");
    expect(detectActType("Intime-se a parte para se manifestar em 5 dias.")).toBe("intimacao");
    expect(actTypeLabel("sentenca")).toBe("Sentença");
  });

  it("sentença que cita audiência e pagamento resume o DISPOSITIVO", () => {
    const summary = summarizeAct(SENTENCA_COM_AUDIENCIA, "0600109-36.2025.8.04.2900");
    expect(summary.determination).toContain("julgo parcialmente procedentes");
    expect(summary.whatHappened).toContain("julgo parcialmente procedentes");
    expect(summary.whatHappened).not.toContain("PODER JUDICIÁRIO");
    expect(summary.determination).not.toContain("assinado");
  });

  it("extinção por pagamento: decisão é a extinção da execução", () => {
    expect(summarizeAct(EXTINCAO_POR_PAGAMENTO).determination).toContain("julgo extinta a execução");
  });

  it("ato ordinatório: determinação é o comando, não a assinatura nem a observação padrão", () => {
    const summary = summarizeAct(ATO_ORDINATORIO_TRF1);
    expect(summary.determination).toContain("no prazo de 15");
    expect(summary.determination).not.toContain("Observação");
    expect(summary.whatHappened).not.toContain("Advogados:");
  });

  it("firstContentSentence pula cabeçalhos e listas de advogados", () => {
    expect(firstContentSentence("PODER JUDICIÁRIO DO ESTADO DO AMAZONAS. Processo nº 123. Advogado(s): Fulano (OAB 1). Fica a parte intimada para juntar documentos no prazo de 5 dias.")).toContain("Fica a parte intimada");
  });
});

describe("tarefa 9 — entidades HTML e sigilo", () => {
  it("decodifica entidades nomeadas e numéricas sem tocar no restante", () => {
    expect(decodeHtmlEntities(TEXTO_COM_ENTIDADES)).toBe("Água Branca ª Vara Cível – audiência em Manaus – João & Maria. Atenção à decisão");
    expect(decodeHtmlEntities("sem entidade & nada &naoexiste; fim")).toBe("sem entidade & nada &naoexiste; fim");
  });

  it("aviso de sigilo não é resumido", () => {
    expect(isSigiloso(AVISO_SIGILO)).toBe(true);
    expect(isSigiloso("Intime-se para manifestação sobre o sigilo bancário dos autos, no prazo de 5 dias, conforme petição anexa e documentos já juntados ao processo eletrônico.")).toBe(false);
    expect(summarizeAct(AVISO_SIGILO)).toMatchObject({ sigiloso: true, determination: null });
  });
});

import { classifyPublicationText } from "./publications";

describe("tarefa 5 — classificação do CRM corrigida pelo tipo do ato", () => {
  it("sentença que cita audiência/pagamento não vira Audiência/Pagamento; ata vira Ata de sessão", () => {
    expect(classifyPublicationText(SENTENCA_COM_AUDIENCIA)).toBe("Sentença / decisão");
    expect(classifyPublicationText(EXTINCAO_POR_PAGAMENTO)).toBe("Sentença / decisão");
    expect(classifyPublicationText(ATA_DE_SESSAO)).toBe("Ata de sessão");
    expect(classifyPublicationText(DECISAO_MONOCRATICA)).toBe("Sentença / decisão");
  });

  it("o que já funcionava continua igual", () => {
    expect(classifyPublicationText("Designada audiência de conciliação.")).toBe("Audiência");
    expect(classifyPublicationText("O pagamento deverá ser comprovado nos autos.")).toBe("Pagamento");
    expect(classifyPublicationText("Ficam apresentadas contrarrazões no prazo legal.")).toBe("Contrarrazões");
  });
});

import { ATA_COM_IMPEDIMENTO, CNJ_ATA_IMPEDIMENTO, EXTINCAO_JUIZADO_SEM_TITULO } from "./intimacao-fixtures";

describe("achados na conferência em produção (23/11)", () => {
  it("sentença de Juizado sem o título SENTENÇA é sentença (não 'Pagamento') e o resumo é o dispositivo", () => {
    expect(detectActType(EXTINCAO_JUIZADO_SEM_TITULO)).toBe("sentenca");
    expect(classifyPublicationText(EXTINCAO_JUIZADO_SEM_TITULO)).toBe("Sentença / decisão");
    const summary = summarizeAct(EXTINCAO_JUIZADO_SEM_TITULO);
    expect(summary.determination).toContain("JULGO EXTINTA");
    expect(summary.whatHappened).toContain("JULGO EXTINTA");
    expect(summary.whatHappened).not.toContain("Dispensado relatório, decido.");
  });

  it("'Impedimentos' não entra no nome do relator", () => {
    const section = extractProcessSection(ATA_COM_IMPEDIMENTO, CNJ_ATA_IMPEDIMENTO)!;
    expect(section.relator).toBe("Juiz Fulano de Tal");
    expect(section.recorrente).toBe("APA Móveis");
    expect(section.decisao).toContain("Não-Provimento");
  });

  it("aviso comum que só cita 'julgo' sem dispositivo não vira sentença", () => {
    expect(detectActType("Intime-se a parte autora para, no prazo de 5 dias, informar se julgo antecipado interessa.")).toBe("intimacao");
  });
});

import { ATO_ORDINATORIO_VISTA, DECISAO_CUMPRIMENTO_SEM_TITULO, DECISAO_RECURSO_CURTA, SENTENCA_LONGA_COM_DEFIRO } from "./intimacao-fixtures";

describe("achados da 2ª conferência em produção (24/11)", () => {
  it("sentença longa: o dispositivo é o FIM (ante o exposto), não o 'defiro' solto da fundamentação", () => {
    const summary = summarizeAct(SENTENCA_LONGA_COM_DEFIRO);
    expect(summary.tipo).toBe("sentenca");
    expect(summary.determination?.startsWith("Ante o exposto, julgo parcialmente procedentes")).toBe(true);
    expect(summary.whatHappened).toContain("R$ 3.000,00");
    expect(summary.determination).not.toContain("gratuidade");
  });

  it("decisão curta em recurso (conheço e nego provimento) deixa de ser 'Recurso' genérico e traz a decisão", () => {
    expect(detectActType(DECISAO_RECURSO_CURTA)).toBe("decisao_monocratica");
    expect(classifyPublicationText(DECISAO_RECURSO_CURTA)).toBe("Sentença / decisão");
    expect(summarizeAct(DECISAO_RECURSO_CURTA).determination?.startsWith("Pelas razões acima destacadas")).toBe(true);
  });

  it("decisão sem título (homologo cálculos / defiro penhora) é decisão e o resumo não corta em 'art.'", () => {
    expect(detectActType(DECISAO_CUMPRIMENTO_SEM_TITULO)).toBe("decisao_monocratica");
    const summary = summarizeAct(DECISAO_CUMPRIMENTO_SEM_TITULO);
    expect(summary.determination).toContain("HOMOLOGO os cálculos");
    expect(summary.determination).toContain("SISBAJUD");
  });

  it("ato ordinatório: a frase do comando vai inteira (abreviação 'art.' não corta) e a assinatura fica de fora", () => {
    expect(detectActType(ATO_ORDINATORIO_VISTA)).toBe("ato_ordinatorio");
    const summary = summarizeAct(ATO_ORDINATORIO_VISTA);
    expect(summary.determination).toContain("dou vista obrigatória");
    expect(summary.determination).toContain("pelo prazo de 05 (cinco) dias");
    expect(summary.determination).not.toContain("OBSERVAÇÃO");
    expect(summary.whatHappened.startsWith("Nesta data, nos termos do art. 203, § 4º, do CPC")).toBe(true);
  });

  it("firstContentSentence não divide frase em 'art.' nem em 'mov.'", () => {
    expect(firstContentSentence("Conforme o art. 98 do CPC e a mov. 12, fica deferida a gratuidade da justiça à parte autora.")).toContain("fica deferida a gratuidade");
  });
});
