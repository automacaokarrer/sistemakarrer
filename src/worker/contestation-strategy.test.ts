import { describe, expect, it } from "vitest";
import { emptyContestationData, normalizeContestationData, normalizeStrategy, type ContestationData } from "./contestation-data";
import { THESIS_CATALOG, evaluateStrategy, economicContentCents } from "./contestation-strategy";

/** Caso FICTÍCIO (nenhum dado de cliente real). */
function caso(values: Record<string, string | number>, requests: Array<{ text: string; valueCents: number | null }> = []): ContestationData {
  const data = emptyContestationData();
  for (const [key, value] of Object.entries(values)) data.fields[key] = { value, source: null };
  data.requests = requests.map((request) => ({ ...request, source: null }));
  return data;
}
const byKey = (data: ContestationData, minimumWageCents: number | null = null) => Object.fromEntries(evaluateStrategy(data, { minimumWageCents }).map((item) => [item.key, item]));

describe("estratégia da contestação", () => {
  it("o catálogo cobre os 17 gatilhos e tem chaves únicas e válidas", () => {
    expect(THESIS_CATALOG.filter((entry) => entry.kind === "trigger")).toHaveLength(17);
    expect(new Set(THESIS_CATALOG.map((entry) => entry.key)).size).toBe(THESIS_CATALOG.length);
    for (const entry of THESIS_CATALOG) expect(entry.key).toMatch(/^[a-z][a-z0-9_]{1,59}$/);
  });

  it("sem dados nenhum gatilho é afirmado: tudo vira 'sem dados' (só os blocos padrão entram)", () => {
    const items = evaluateStrategy(emptyContestationData(), { minimumWageCents: null });
    for (const item of items.filter((entry) => THESIS_CATALOG.find((c) => c.key === entry.key)?.kind === "trigger")) {
      expect(item.state, item.key).toBe("unknown");
      expect(item.included, item.key).toBe(false);
      expect(item.reason.length).toBeGreaterThan(5);
    }
    expect(items.filter((item) => item.included).map((item) => item.key).sort()).toEqual(["contrato_adesao", "danos_morais", "esclarecimentos_empreendimento", "restituicao_retencao", "selic", "suspensao_pagamentos"]);
  });

  it("Juizado + alçada: compara o conteúdo econômico com 40 salários mínimos e exige o salário informado", () => {
    const base = caso({ "processo.rito": "juizado", "financeiro.saldo_devedor": 5_000_000 }, [{ text: "Danos morais", valueCents: 2_500_000 }]);
    expect(economicContentCents(base)?.cents).toBe(7_500_000);
    expect(byKey(base).incompetencia_valor.state).toBe("unknown");
    expect(byKey(base, 162_100).incompetencia_valor.state).toBe("suggested"); // 75.000 > 64.840
    expect(byKey(base, 162_100).incompetencia_valor.reason).toMatch(/75\.000,00/);
    expect(byKey(base, 200_000).incompetencia_valor.state).toBe("not_applicable"); // 75.000 <= 80.000
    expect(byKey({ ...base, fields: { ...base.fields, "processo.rito": { value: "comum", source: null } } }, 162_100).incompetencia_valor.state).toBe("not_applicable");
  });

  it("valor da causa menor que o conteúdo econômico → impugnação", () => {
    const data = caso({ "processo.valor_causa": 3_000_000, "contrato.valor_total": 5_000_000 }, [{ text: "Danos morais", valueCents: 1_000_000 }]);
    expect(byKey(data).impugnacao_valor_causa.state).toBe("suggested");
    expect(byKey(caso({ "processo.valor_causa": 9_000_000, "contrato.valor_total": 5_000_000 })).impugnacao_valor_causa.state).toBe("not_applicable");
  });

  it("competência territorial: autor fora do foro de eleição", () => {
    expect(byKey(caso({ "partes.autor_domicilio": "Itacoatiara/AM", "contrato.foro": "Foro da Comarca de Manaus/AM" })).incompetencia_territorial.state).toBe("suggested");
    expect(byKey(caso({ "partes.autor_domicilio": "Manaus - AM", "contrato.foro": "Comarca de Manaus/AM" })).incompetencia_territorial.state).toBe("not_applicable");
    expect(byKey(caso({ "partes.autor_domicilio": "Manaus/AM" })).incompetencia_territorial.state).toBe("unknown");
  });

  it("gratuidade, tutela e Lei 13.786/2018", () => {
    expect(byKey(caso({ "processo.gratuidade": "pedida" })).impugnacao_gratuidade.state).toBe("suggested");
    expect(byKey(caso({ "processo.gratuidade": "nao_pedida" })).impugnacao_gratuidade.state).toBe("not_applicable");
    expect(byKey(caso({ "decisoes.tutela": "parcial" })).tutela_revogacao.state).toBe("suggested");
    expect(byKey(caso({ "decisoes.tutela": "indeferida" })).tutela_manutencao_indeferimento.state).toBe("suggested");
    expect(byKey(caso({ "decisoes.tutela": "indeferida" })).tutela_revogacao.state).toBe("not_applicable");
    expect(byKey(caso({ "contrato.data": "2019-03-10" })).restituicao_art_32a.state).toBe("suggested");
    expect(byKey(caso({ "contrato.data": "2018-12-27" })).restituicao_art_32a.state).toBe("not_applicable");
    expect(byKey(caso({ "contrato.data": "2018-12-28" })).restituicao_art_32a.state).toBe("suggested");
  });

  it("decadência: erro/dolo alegado + contrato com mais de 4 anos até a distribuição", () => {
    const old = caso({ "sinais.erro_dolo": "sim", "contrato.data": "2020-02-29", "processo.data_distribuicao": "2024-03-02" });
    expect(byKey(old).decadencia.state).toBe("suggested"); // 29/02/2020 + 4 anos = 29/02/2024
    const recent = caso({ "sinais.erro_dolo": "sim", "contrato.data": "2020-02-29", "processo.data_distribuicao": "2024-02-29" });
    expect(byKey(recent).decadencia.state).toBe("not_applicable"); // exatamente 4 anos ainda não passou
    expect(byKey(caso({ "sinais.erro_dolo": "nao" })).decadencia.state).toBe("not_applicable");
    expect(byKey(caso({ "sinais.erro_dolo": "sim" })).decadencia.state).toBe("unknown");
  });

  it("mora anterior à ação e pedido contraposto (só Juizado)", () => {
    const data = caso({ "processo.rito": "juizado", "financeiro.primeiro_atraso": "2026-01-10", "processo.data_distribuicao": "2026-03-01" });
    expect(byKey(data).inadimplencia_anterior.state).toBe("suggested");
    expect(byKey(data).pedido_contraposto.state).toBe("suggested");
    expect(byKey({ ...data, fields: { ...data.fields, "processo.rito": { value: "comum", source: null } } }).pedido_contraposto.state).toBe("not_applicable");
    expect(byKey(caso({ "financeiro.primeiro_atraso": "2026-05-01", "processo.data_distribuicao": "2026-03-01" })).inadimplencia_anterior.state).toBe("not_applicable");
  });

  it("corretagem: pelo sinal ou por pedido do autor que cita corretagem", () => {
    expect(byKey(caso({ "sinais.pedido_corretagem": "sim" })).corretagem.state).toBe("suggested");
    expect(byKey(caso({}, [{ text: "Devolução da taxa de CORRETAGEM", valueCents: 100 }])).corretagem.state).toBe("suggested");
    expect(byKey(caso({ "sinais.pedido_corretagem": "nao" })).corretagem.state).toBe("not_applicable");
  });

  it("sinais por leitura (sócio, polo, conexão, citação, inépcia, perícia)", () => {
    const flags = { "sinais.socio_polo_passivo": "sim", "sinais.polo_passivo_incompleto": "sim", "sinais.pedido_apensamento": "sim", "sinais.citacao_eletronica_nao_confirmada": "sim", "sinais.pedidos_inepcia": "sim", "sinais.pericia": "sim", "processo.rito": "juizado" };
    const items = byKey(caso(flags));
    for (const key of ["ilegitimidade_socio", "regularizacao_polo_passivo", "inexistencia_conexao", "justa_causa_citacao", "inepcia", "incompetencia_complexidade"]) expect(items[key].state, key).toBe("suggested");
    expect(byKey(caso({ ...flags, "processo.rito": "comum" })).incompetencia_complexidade.state).toBe("not_applicable");
  });

  it("a escolha do advogado vence a sugestão, nos dois sentidos, e sempre aparece o motivo", () => {
    const data = caso({ "processo.gratuidade": "pedida", "decisoes.tutela": "indeferida" });
    data.strategy.overrides = { impugnacao_gratuidade: "off", tutela_revogacao: "on" };
    const items = byKey(data);
    expect(items.impugnacao_gratuidade).toMatchObject({ state: "suggested", override: "off", included: false });
    expect(items.tutela_revogacao).toMatchObject({ state: "not_applicable", override: "on", included: true });
    expect(items.impugnacao_gratuidade.evidence).toEqual(["processo.gratuidade"]);
  });

  it("estratégia salva é validada: chaves e valores; acordo é texto do advogado", () => {
    expect(normalizeStrategy({ overrides: { corretagem: "on", decadencia: "off" }, settlement: "  Proposta X  " }, true)).toEqual({ overrides: { corretagem: "on", decadencia: "off" }, settlement: "Proposta X" });
    expect(() => normalizeStrategy({ overrides: { "../x": "on" } }, true)).toThrow(/Bloco inválido/);
    expect(() => normalizeStrategy({ overrides: { corretagem: "talvez" } }, true)).toThrow(/Bloco inválido/);
    expect(normalizeStrategy({ overrides: { corretagem: "talvez", ok_bloco: "off" } }, false).overrides).toEqual({ ok_bloco: "off" });
    const data = normalizeContestationData({ fields: {}, strategy: { overrides: { corretagem: "on" }, settlement: null } });
    expect(data.strategy.overrides).toEqual({ corretagem: "on" });
    expect(normalizeContestationData({ fields: {} }).strategy).toEqual({ overrides: {}, settlement: null });
  });
});
