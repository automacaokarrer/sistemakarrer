import { describe, expect, it } from "vitest";
import { emptyContestationData, normalizeContestationData, type ContestationData } from "./contestation-data";
import { assembleDraft, calcMemo, calcVariables, computeCalcSnapshot, formatFieldValue, placeholdersIn, resolveVariables } from "./contestation-draft";
import type { StyleExample } from "./contestation-style-examples";
import type { ThesisRow } from "./contestation-theses-core";

/** Caso FICTÍCIO. */
function caso(extra: Record<string, string | number> = {}): ContestationData {
  const data = emptyContestationData();
  const fields: Record<string, string | number> = {
    "processo.rito": "comum", "processo.cnj": "0000000-00.2026.8.04.0001", "processo.juizo": "Vara Cível Teste", "processo.comarca": "Manaus", "processo.gratuidade": "pedida",
    "partes.autor_nome": "Fulano de Tal", "partes.reus": "Empresa Teste Ltda.", "partes.empreendimento": "Loteamento Teste",
    "citacao.data_ciencia": "2026-09-02", "contrato.data": "2020-01-10", "contrato.valor_total": 5_000_000, "financeiro.saldo_devedor": 4_000_000, "financeiro.total_pago": 1_200_000,
    "financeiro.primeiro_atraso": "2026-01-10", "processo.data_distribuicao": "2026-03-01", ...extra,
  };
  for (const [key, value] of Object.entries(fields)) data.fields[key] = { value, source: null };
  data.requests = [{ text: "Danos morais", valueCents: 1_000_000, source: null }];
  return data;
}
const thesis = (over: Partial<ThesisRow>): ThesisRow => ({ id: "t", key: "danos_morais", scopeRito: "any", scopeEmpreendimento: null, title: "Danos morais", body: "Texto sobre {{partes.autor_nome}}.", status: "reviewed", version: 3, reviewedBy: "u", reviewedAt: "x", source: "manual", updatedAt: "", ...over });
const style: StyleExample = { model: 9, rito: "comum", empreendimento: "Loteamento Teste", sections: { enderecamento: "AO JUÍZO DA {{processo.juizo}}\nProcesso {{processo.cnj}}", fecho_assinaturas: "Nestes termos.\n{{processo.comarca}}, [PREENCHER: data da petição]." } };

describe("variáveis da minuta", () => {
  it("formata dinheiro, data e opção; o que falta vira [PREENCHER] e é listado", () => {
    const data = caso();
    expect(formatFieldValue("contrato.valor_total", data)).toBe("R$ 50.000,00");
    expect(formatFieldValue("citacao.data_ciencia", data)).toBe("02/09/2026");
    expect(formatFieldValue("processo.gratuidade", data)).toBe("Pedida (ainda sem decisão)");
    expect(formatFieldValue("contrato.numero", data)).toBeNull();
    const result = resolveVariables("Valor {{contrato.valor_total}} do contrato {{contrato.numero}} e {{calc.prazo_final}} e {{nao.existe}}", data, {});
    expect(result.text).toBe("Valor R$ 50.000,00 do contrato [PREENCHER: Número do contrato] e [PREENCHER: Último dia para contestar] e [PREENCHER: nao.existe]");
    expect(result.missing).toEqual(["contrato.numero", "calc.prazo_final", "nao.existe"]);
    expect(placeholdersIn(result.text)).toHaveLength(3);
  });

  it("variáveis calculadas vêm do módulo de cálculo (prazo, valor da causa, alçada, restituição)", () => {
    const data = caso();
    data.calc.restitution.contractualBp = 1500;
    const snapshot = computeCalcSnapshot(data);
    const vars = calcVariables(snapshot);
    expect(vars["calc.prazo_inicio"]).toBe("03/09/2026");
    expect(vars["calc.prazo_final"]).toBe("24/09/2026");
    expect(vars["calc.valor_causa_principal"]).toBe("R$ 50.000,00"); // 40.000 de saldo + 10.000 de pedidos
    expect(vars["calc.valor_causa_subsidiario"]).toBe("R$ 60.000,00");
    expect(vars["calc.alcada_juizado"]).toBe("R$ 64.840,00");
    expect(vars["calc.restituicao_contratual"]).toBe("R$ 10.200,00"); // 12.000 − 15%
    expect(vars["calc.restituicao_art_32a"]).toBeUndefined(); // faltam dados (fruição): não vira número na peça
  });
});

describe("montagem da minuta", () => {
  it("segue a ordem da peça, usa a biblioteca por rito, marca rascunho e lista o que falta", () => {
    const data = caso();
    data.draft.claude = {
      tempestividade: { text: "O prazo vai de {{calc.prazo_inicio}} a {{calc.prazo_final}}.", sources: [{ fileId: "f1", fileName: "citacao.pdf", page: 2 }], savedAt: "2026-12-02" },
      sintese_fatos: { text: "O autor {{partes.autor_nome}} alega X.", sources: [], savedAt: "2026-12-02" },
    };
    const theses = [thesis({}), thesis({ id: "g", key: "impugnacao_gratuidade", title: "Impugnação à gratuidade", body: "Impugna-se a gratuidade.", status: "draft", version: 1 }), thesis({ id: "j", scopeRito: "juizado", key: "selic", body: "juizado" })];
    const draft = assembleDraft({ data, theses, styles: [style] });
    const ids = draft.sections.map((section) => section.id);
    expect(ids[0]).toBe("enderecamento");
    expect(ids.indexOf("tempestividade")).toBeLessThan(ids.indexOf("sintese_fatos"));
    expect(ids.indexOf("lib:impugnacao_gratuidade")).toBeLessThan(ids.indexOf("realidade_dos_fatos"));
    expect(ids.indexOf("realidade_dos_fatos")).toBeLessThan(ids.indexOf("lib:danos_morais"));
    expect(ids[ids.length - 1]).toBe("fecho_assinaturas");

    const get = (id: string) => draft.sections.find((section) => section.id === id)!;
    expect(get("tempestividade").text).toBe("O prazo vai de 03/09/2026 a 24/09/2026.");
    expect(get("tempestividade").sources[0].page).toBe(2);
    expect(get("sintese_fatos").text).toContain("Fulano de Tal");
    expect(get("lib:danos_morais")).toMatchObject({ state: "ok", origin: "biblioteca", block: { version: 3, status: "reviewed" } });
    expect(get("lib:impugnacao_gratuidade")).toMatchObject({ state: "rascunho", warning: expect.stringContaining("NÃO revisado") });
    expect(get("lib:selic").state).toBe("sem_texto"); // só existe versão do Juizado e o caso é de rito comum
    expect(get("enderecamento")).toMatchObject({ origin: "modelo", state: "rascunho", numbered: false });
    expect(get("enderecamento").text).toContain("Vara Cível Teste");
    expect(get("realidade_dos_fatos").state).toBe("sem_texto");
    expect(draft.libraryVersions).toEqual({ danos_morais: 3, impugnacao_gratuidade: 1 });
    const pending = draft.pending.map((item) => `${item.sectionId}: ${item.what}`);
    expect(pending).toContain("realidade_dos_fatos: O Claude ainda não escreveu esta parte.");
    expect(pending.some((item) => item.startsWith("fecho_assinaturas") && item.includes("data da petição"))).toBe(true);
  });

  it("a edição do advogado substitui o texto montado; proposta de acordo é só dele; bloco desligado não entra", () => {
    const data = caso();
    data.strategy.settlement = "Proposta escrita pelo advogado.";
    data.strategy.overrides = { impugnacao_gratuidade: "off" };
    data.draft.edits = { "lib:danos_morais": "Texto ajustado para {{partes.reus}}" };
    const draft = assembleDraft({ data, theses: [thesis({})], styles: [] });
    const ids = draft.sections.map((section) => section.id);
    expect(ids).not.toContain("lib:impugnacao_gratuidade");
    expect(draft.sections.find((section) => section.id === "proposta_acordo")).toMatchObject({ origin: "advogado", text: "Proposta escrita pelo advogado." });
    const edited = draft.sections.find((section) => section.id === "lib:danos_morais")!;
    expect(edited).toMatchObject({ edited: true, text: "Texto ajustado para Empresa Teste Ltda." });
    expect(draft.sections.find((section) => section.id === "enderecamento")?.state).toBe("sem_texto"); // sem modelo e sem texto do Claude
  });

  it("remove do início do bloco o título repetido; sem estratégia ligada nada de biblioteca entra", () => {
    const data = emptyContestationData();
    const draft = assembleDraft({ data, theses: [thesis({ body: "Danos morais\nCorpo do texto." })], styles: [] });
    expect(draft.sections.find((section) => section.id === "lib:danos_morais")?.text).toBe("Corpo do texto.");
  });
});

describe("memória de cálculo", () => {
  it("traz prazo, valor da causa, quadro financeiro e cenários com os números do sistema", () => {
    const data = caso();
    data.calc.restitution.contractualBp = 1500;
    data.calc.installments = 10;
    const memo = calcMemo(data);
    expect(memo.map((block) => block.heading.slice(0, 2))).toEqual(["1.", "2.", "3.", "4."]);
    const deadline = Object.fromEntries(memo[0].rows);
    expect(deadline["Último dia para contestar"]).toBe("24/09/2026");
    const cause = Object.fromEntries(memo[1].rows);
    expect(cause["Valor da causa corrigido (art. 292, II e VI, CPC)"]).toBe("R$ 50.000,00");
    expect(memo[1].notes.join(" ")).toMatch(/padrão/);
    const restitution = memo[3].rows.map(([label, value]) => `${label} ${value}`).join("\n");
    expect(restitution).toContain("Valor a restituir R$ 10.200,00");
    expect(restitution).toContain("10x de R$ 1.020,00");
  });

  it("sem data de referência o prazo fica como pendência explícita", () => {
    const data = caso();
    delete data.fields["citacao.data_ciencia"];
    expect(calcMemo(data)[0].notes.join(" ")).toMatch(/não foi calculado/);
  });
});

describe("estado da minuta nos dados", () => {
  it("é validado e guarda só partes conhecidas do Claude e edições de seções válidas", () => {
    const data = normalizeContestationData({ fields: {}, draft: { claude: { sintese_fatos: { text: " Texto ", sources: [{ fileId: "f", page: 2 }, { lixo: 1 }] }, inventada: { text: "x" } }, edits: { "lib:selic": "novo", "../x": "y" }, reviewedBy: "Ana" } }, { strict: false });
    expect(Object.keys(data.draft.claude)).toEqual(["sintese_fatos"]);
    expect(data.draft.claude.sintese_fatos.text).toBe("Texto");
    expect(data.draft.claude.sintese_fatos.sources).toHaveLength(1);
    expect(data.draft.edits).toEqual({ "lib:selic": "novo" });
    expect(() => normalizeContestationData({ fields: {}, draft: { claude: { inventada: { text: "x" } } } })).toThrow(/Parte da minuta desconhecida/);
    expect(normalizeContestationData({ fields: {} }).draft).toEqual({ claude: {}, edits: {}, reviewedBy: null, reviewedAt: null });
  });
});
