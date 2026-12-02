// Estratégia da contestação (Fase 4): decide, a partir dos dados extraídos (com origem), quais blocos entram na peça e POR QUÊ.
// Puro e seguro para o navegador. Nenhuma regra afirma nada que o documento não mostre: faltou dado = "sem dados" (nunca "não se aplica" por suposição).
// A saída é SUGESTÃO: o advogado liga/desliga cada bloco na tela.

import { correctedCauseValue, exceedsJuizado, isIsoDate, juizadoCeilingCents } from "./contestation-calc";
import type { ContestationData } from "./contestation-data";

export type ThesisKind = "trigger" | "fixed";
export interface ThesisCatalogEntry { key: string; title: string; kind: ThesisKind; group: "preliminar" | "merito" | "pedido"; description: string }

/** Blocos da biblioteca de teses. Os "trigger" entram por regra; os "fixed" fazem parte da maioria das peças. */
export const THESIS_CATALOG: ThesisCatalogEntry[] = [
  { key: "incompetencia_complexidade", title: "Incompetência por complexidade", kind: "trigger", group: "preliminar", description: "Juizado + matéria que exige perícia." },
  { key: "incompetencia_valor", title: "Incompetência pelo valor (acima de 40 salários mínimos)", kind: "trigger", group: "preliminar", description: "Juizado + conteúdo econômico acima da alçada." },
  { key: "incompetencia_territorial", title: "Incompetência territorial", kind: "trigger", group: "preliminar", description: "Autor domiciliado fora do foro de eleição." },
  { key: "impugnacao_valor_causa", title: "Impugnação ao valor da causa", kind: "trigger", group: "preliminar", description: "Valor atribuído menor que o conteúdo econômico dos pedidos." },
  { key: "impugnacao_gratuidade", title: "Impugnação à gratuidade da justiça", kind: "trigger", group: "preliminar", description: "Gratuidade pedida ou deferida." },
  { key: "inepcia", title: "Inépcia da inicial", kind: "trigger", group: "preliminar", description: "Pedidos genéricos, ilíquidos, condicionais ou incompatíveis." },
  { key: "decadencia", title: "Decadência (art. 178, II, CC)", kind: "trigger", group: "preliminar", description: "Erro ou dolo alegado + contrato com mais de 4 anos." },
  { key: "ilegitimidade_socio", title: "Ilegitimidade passiva do sócio", kind: "trigger", group: "preliminar", description: "Sócio pessoa física no polo passivo." },
  { key: "regularizacao_polo_passivo", title: "Regularização do polo passivo", kind: "trigger", group: "preliminar", description: "Empresa errada ou incompleta no polo passivo." },
  { key: "inexistencia_conexao", title: "Inexistência de conexão / apensamento", kind: "trigger", group: "preliminar", description: "Pedido de apensamento ou conexão com outra ação." },
  { key: "justa_causa_citacao", title: "Justa causa na citação (art. 246, §1º-B, CPC)", kind: "trigger", group: "preliminar", description: "Citação eletrônica não confirmada, seguida de citação por outro meio." },
  { key: "tutela_revogacao", title: "Revogação ou modificação da tutela deferida", kind: "trigger", group: "merito", description: "Tutela de urgência deferida (total ou em parte)." },
  { key: "tutela_manutencao_indeferimento", title: "Manutenção do indeferimento da tutela", kind: "trigger", group: "merito", description: "Tutela de urgência indeferida." },
  { key: "inadimplencia_anterior", title: "Inadimplência anterior e regularidade da rescisão", kind: "trigger", group: "merito", description: "Mora do autor anterior à ação." },
  { key: "restituicao_art_32a", title: "Restituição pelo art. 32-A da Lei 6.766/79", kind: "trigger", group: "merito", description: "Contrato posterior à Lei 13.786/2018." },
  { key: "corretagem", title: "Corretagem (quem recebeu, termo assinado, prescrição trienal)", kind: "trigger", group: "merito", description: "Pedido de devolução de corretagem." },
  { key: "pedido_contraposto", title: "Pedido contraposto (resolução por culpa do autor)", kind: "trigger", group: "pedido", description: "Juizado + mora do autor." },
  { key: "suspensao_pagamentos", title: "Suspensão dos pagamentos / tutela de urgência", kind: "fixed", group: "merito", description: "Resposta ao pedido de suspensão dos pagamentos." },
  { key: "esclarecimentos_empreendimento", title: "Esclarecimentos sobre as ações civis públicas e a regularidade do empreendimento", kind: "fixed", group: "merito", description: "Varia por empreendimento." },
  { key: "contrato_adesao", title: "Legalidade do contrato e do contrato de adesão", kind: "fixed", group: "merito", description: "Texto-base de defesa do contrato." },
  { key: "restituicao_retencao", title: "Restituição: retenção, corretagem e forma de devolução", kind: "fixed", group: "merito", description: "Usa os cenários do Cálculo." },
  { key: "danos_morais", title: "Danos morais (inexistência, mero descumprimento e quantum)", kind: "fixed", group: "merito", description: "Texto-base." },
  { key: "selic", title: "Selic (atualização de eventual condenação)", kind: "fixed", group: "merito", description: "Texto-base." },
];
export const thesisEntry = (key: string): ThesisCatalogEntry | undefined => THESIS_CATALOG.find((entry) => entry.key === key);

export type TriggerState = "suggested" | "not_applicable" | "unknown";
export interface StrategyItem {
  key: string; title: string; group: ThesisCatalogEntry["group"];
  /** Resultado da regra, antes da escolha do advogado. */
  state: TriggerState;
  /** Por que o bloco entrou (ou por que não, ou o que falta para decidir). Sempre aponta para campos do caso. */
  reason: string;
  /** Campos do caso que sustentam a decisão (para o link de origem na tela). */
  evidence: string[];
  /** Escolha do advogado, se houver. */
  override: "on" | "off" | null;
  /** O bloco entra na minuta? (escolha do advogado; sem escolha, só o que a regra sugeriu). */
  included: boolean;
}

export interface StrategyContext { minimumWageCents: number | null; today?: string }

const text = (data: ContestationData, key: string): string | null => {
  const value = data.fields[key]?.value;
  return typeof value === "string" && value.trim() ? value.trim() : null;
};
const num = (data: ContestationData, key: string): number | null => {
  const value = data.fields[key]?.value;
  return typeof value === "number" ? value : null;
};
const yes = (data: ContestationData, key: string): boolean | null => {
  const value = text(data, key);
  return value === "sim" ? true : value === "nao" ? false : null;
};
const normalize = (value: string): string => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const money = (cents: number): string => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

interface Verdict { state: TriggerState; reason: string; evidence: string[] }
const suggested = (reason: string, evidence: string[] = []): Verdict => ({ state: "suggested", reason, evidence });
const notApplicable = (reason: string, evidence: string[] = []): Verdict => ({ state: "not_applicable", reason, evidence });
const unknown = (reason: string, evidence: string[] = []): Verdict => ({ state: "unknown", reason, evidence });

/** Conteúdo econômico = saldo devedor (ou valor total do contrato) + pedidos indenizatórios (art. 292 CPC). */
export function economicContentCents(data: ContestationData): { cents: number; baseLabel: string; evidence: string[] } | null {
  const balance = num(data, "financeiro.saldo_devedor");
  const total = num(data, "contrato.valor_total");
  const base = balance ?? total;
  if (base == null) return null;
  const requests = data.requests.map((request) => request.valueCents ?? 0);
  return { cents: correctedCauseValue({ baseCents: base, requestsCents: requests }).principalCents, baseLabel: balance != null ? "saldo devedor" : "valor total do contrato", evidence: [balance != null ? "financeiro.saldo_devedor" : "contrato.valor_total"] };
}

type Rule = (data: ContestationData, context: StrategyContext) => Verdict;

function flagRule(key: string, positive: string, negative: string, missing: string): Rule {
  return (data) => {
    const flag = yes(data, key);
    if (flag === true) return suggested(positive, [key]);
    if (flag === false) return notApplicable(negative, [key]);
    return unknown(missing, [key]);
  };
}

const isJuizado = (data: ContestationData): boolean | null => { const rito = text(data, "processo.rito"); return rito === "juizado" ? true : rito === "comum" ? false : null; };

const RULES: Record<string, Rule> = {
  incompetencia_complexidade: (data) => {
    const juizado = isJuizado(data);
    if (juizado === null) return unknown("Informe o rito (Juizado ou comum).", ["processo.rito"]);
    if (!juizado) return notApplicable("O processo corre pelo rito comum.", ["processo.rito"]);
    const flag = yes(data, "sinais.pericia");
    if (flag === true) return suggested("Rito do Juizado e os documentos indicam matéria que exige perícia.", ["processo.rito", "sinais.pericia"]);
    if (flag === false) return notApplicable("Juizado, mas sem indicação de perícia nos documentos.", ["sinais.pericia"]);
    return unknown("Juizado: confirme se algum documento mostra a necessidade de perícia.", ["sinais.pericia"]);
  },
  incompetencia_valor: (data, context) => {
    const juizado = isJuizado(data);
    if (juizado === null) return unknown("Informe o rito (Juizado ou comum).", ["processo.rito"]);
    if (!juizado) return notApplicable("O processo corre pelo rito comum.", ["processo.rito"]);
    const content = economicContentCents(data);
    if (!content) return unknown("Informe o saldo devedor ou o valor total do contrato para comparar com a alçada.", ["financeiro.saldo_devedor", "contrato.valor_total"]);
    if (context.minimumWageCents == null) return unknown("Informe o salário mínimo vigente no passo Cálculo para comparar com a alçada de 40 salários.", content.evidence);
    const ceiling = juizadoCeilingCents(context.minimumWageCents);
    if (exceedsJuizado(content.cents, context.minimumWageCents)) return suggested(`Conteúdo econômico de ${money(content.cents)} (${content.baseLabel} + pedidos) acima da alçada de ${money(ceiling)}.`, content.evidence);
    return notApplicable(`Conteúdo econômico de ${money(content.cents)} dentro da alçada de ${money(ceiling)}.`, content.evidence);
  },
  incompetencia_territorial: (data) => {
    const domicile = text(data, "partes.autor_domicilio");
    const forum = text(data, "contrato.foro");
    if (!domicile || !forum) return unknown("Faltam o domicílio do autor ou o foro de eleição do contrato.", ["partes.autor_domicilio", "contrato.foro"]);
    const city = normalize(domicile.split(/[/\-,(]/)[0] ?? "").trim();
    if (!city) return unknown("Não consegui identificar a cidade do autor.", ["partes.autor_domicilio"]);
    if (normalize(forum).includes(city)) return notApplicable("O domicílio do autor está no foro de eleição.", ["partes.autor_domicilio", "contrato.foro"]);
    return suggested(`Autor domiciliado em ${domicile}, fora do foro de eleição do contrato (${forum}).`, ["partes.autor_domicilio", "contrato.foro"]);
  },
  impugnacao_valor_causa: (data) => {
    const attributed = num(data, "processo.valor_causa");
    if (attributed == null) return unknown("Informe o valor atribuído à causa pelo autor.", ["processo.valor_causa"]);
    const content = economicContentCents(data);
    if (!content) return unknown("Informe o saldo devedor ou o valor total do contrato para comparar com o valor da causa.", ["financeiro.saldo_devedor", "contrato.valor_total"]);
    if (attributed < content.cents) return suggested(`Valor da causa de ${money(attributed)} menor que o conteúdo econômico de ${money(content.cents)} (${content.baseLabel} + pedidos).`, ["processo.valor_causa", ...content.evidence]);
    return notApplicable(`Valor da causa (${money(attributed)}) não é menor que o conteúdo econômico (${money(content.cents)}).`, ["processo.valor_causa", ...content.evidence]);
  },
  impugnacao_gratuidade: (data) => {
    const value = text(data, "processo.gratuidade");
    if (!value) return unknown("Informe a situação da gratuidade da justiça.", ["processo.gratuidade"]);
    if (value === "pedida" || value === "deferida") return suggested(value === "pedida" ? "O autor pediu a gratuidade da justiça." : "A gratuidade da justiça foi deferida.", ["processo.gratuidade"]);
    return notApplicable(value === "indeferida" ? "A gratuidade foi indeferida." : "O autor não pediu gratuidade.", ["processo.gratuidade"]);
  },
  inepcia: flagRule("sinais.pedidos_inepcia", "Os documentos mostram pedidos genéricos, ilíquidos, condicionais ou incompatíveis.", "Sem indicação de pedidos genéricos, ilíquidos ou incompatíveis.", "Confira se há pedidos genéricos, ilíquidos, condicionais ou incompatíveis."),
  decadencia: (data, context) => {
    const alleged = yes(data, "sinais.erro_dolo");
    if (alleged === false) return notApplicable("O autor não alega erro ou dolo.", ["sinais.erro_dolo"]);
    if (alleged === null) return unknown("Confira se o autor alega erro ou dolo na contratação.", ["sinais.erro_dolo"]);
    const signedOn = text(data, "contrato.data");
    const reference = text(data, "processo.data_distribuicao") ?? context.today ?? null;
    if (!signedOn || !reference || !isIsoDate(signedOn) || !isIsoDate(reference)) return unknown("Erro/dolo alegado: informe a data do contrato e a da distribuição para conferir os 4 anos.", ["contrato.data", "processo.data_distribuicao"]);
    const limit = addYearsIso(signedOn, 4);
    if (reference > limit) return suggested(`Erro/dolo alegado e contrato de ${signedOn.split("-").reverse().join("/")}, com mais de 4 anos até ${reference.split("-").reverse().join("/")}.`, ["sinais.erro_dolo", "contrato.data", "processo.data_distribuicao"]);
    return notApplicable("Erro/dolo alegado, mas o contrato tem menos de 4 anos.", ["sinais.erro_dolo", "contrato.data"]);
  },
  ilegitimidade_socio: flagRule("sinais.socio_polo_passivo", "Há sócio pessoa física no polo passivo.", "Não há sócio pessoa física no polo passivo.", "Confira se há sócio pessoa física no polo passivo."),
  regularizacao_polo_passivo: flagRule("sinais.polo_passivo_incompleto", "O polo passivo está com a empresa errada ou incompleta.", "O polo passivo está correto.", "Confira se o polo passivo está correto e completo."),
  inexistencia_conexao: flagRule("sinais.pedido_apensamento", "Há pedido de apensamento ou conexão com outra ação.", "Não há pedido de apensamento ou conexão.", "Confira se há pedido de apensamento ou conexão."),
  justa_causa_citacao: flagRule("sinais.citacao_eletronica_nao_confirmada", "Citação eletrônica não confirmada, seguida de citação por outro meio.", "A citação não teve esse problema.", "Confira se a citação eletrônica ficou sem confirmação."),
  tutela_revogacao: (data) => {
    const value = text(data, "decisoes.tutela");
    if (!value) return unknown("Informe o que foi decidido sobre a tutela de urgência.", ["decisoes.tutela"]);
    if (value === "deferida" || value === "parcial") return suggested(value === "deferida" ? "A tutela de urgência foi deferida." : "A tutela de urgência foi deferida em parte.", ["decisoes.tutela"]);
    return notApplicable("A tutela não foi deferida.", ["decisoes.tutela"]);
  },
  tutela_manutencao_indeferimento: (data) => {
    const value = text(data, "decisoes.tutela");
    if (!value) return unknown("Informe o que foi decidido sobre a tutela de urgência.", ["decisoes.tutela"]);
    return value === "indeferida" ? suggested("A tutela de urgência foi indeferida.", ["decisoes.tutela"]) : notApplicable("A tutela não foi indeferida.", ["decisoes.tutela"]);
  },
  inadimplencia_anterior: (data) => {
    const overdue = text(data, "financeiro.primeiro_atraso");
    const filed = text(data, "processo.data_distribuicao");
    if (!overdue || !filed) return unknown("Informe o primeiro vencimento em atraso e a data da distribuição.", ["financeiro.primeiro_atraso", "processo.data_distribuicao"]);
    if (overdue < filed) return suggested(`Primeira parcela em atraso (${overdue.split("-").reverse().join("/")}) anterior à ação (${filed.split("-").reverse().join("/")}).`, ["financeiro.primeiro_atraso", "processo.data_distribuicao"]);
    return notApplicable("O atraso começou depois da distribuição da ação.", ["financeiro.primeiro_atraso", "processo.data_distribuicao"]);
  },
  restituicao_art_32a: (data) => {
    const signedOn = text(data, "contrato.data");
    if (!signedOn) return unknown("Informe a data do contrato.", ["contrato.data"]);
    // A Lei 13.786/2018 foi publicada em 28/12/2018 e vale para contratos posteriores.
    if (signedOn >= "2018-12-28") return suggested(`Contrato de ${signedOn.split("-").reverse().join("/")}, posterior à Lei 13.786/2018.`, ["contrato.data"]);
    return notApplicable(`Contrato de ${signedOn.split("-").reverse().join("/")}, anterior à Lei 13.786/2018.`, ["contrato.data"]);
  },
  corretagem: (data) => {
    const flag = yes(data, "sinais.pedido_corretagem");
    const inRequests = data.requests.some((request) => /corretag/.test(normalize(request.text)));
    if (flag === true || inRequests) return suggested(flag === true ? "O autor pede a devolução da corretagem." : "Há pedido sobre corretagem na lista de pedidos do autor.", ["sinais.pedido_corretagem"]);
    if (flag === false) return notApplicable("O autor não pede a devolução da corretagem.", ["sinais.pedido_corretagem"]);
    return unknown("Confira se o autor pede a devolução da corretagem.", ["sinais.pedido_corretagem"]);
  },
  pedido_contraposto: (data) => {
    const juizado = isJuizado(data);
    if (juizado === null) return unknown("Informe o rito (Juizado ou comum).", ["processo.rito"]);
    if (!juizado) return notApplicable("Pedido contraposto só cabe no Juizado.", ["processo.rito"]);
    const overdue = text(data, "financeiro.primeiro_atraso");
    const open = num(data, "financeiro.parcelas_abertas");
    if (!overdue && open == null) return unknown("Juizado: informe o primeiro atraso ou as parcelas em aberto para avaliar a mora do autor.", ["financeiro.primeiro_atraso", "financeiro.parcelas_abertas"]);
    if (overdue || (open ?? 0) > 0) return suggested("Rito do Juizado e há mora do autor (parcelas em atraso ou em aberto).", ["processo.rito", "financeiro.primeiro_atraso", "financeiro.parcelas_abertas"]);
    return notApplicable("Juizado, mas sem mora do autor nos dados.", ["financeiro.primeiro_atraso"]);
  },
};

function addYearsIso(value: string, years: number): string {
  const [y, m, d] = value.split("-").map(Number);
  const target = new Date(Date.UTC(y + years, m - 1, d));
  // 29/02 + anos não bissextos vira 01/03: volta para o último dia de fevereiro.
  if (target.getUTCMonth() !== m - 1) return new Date(Date.UTC(y + years, m, 0)).toISOString().slice(0, 10);
  return target.toISOString().slice(0, 10);
}

const FIXED_REASON = "Bloco padrão da defesa: entra na maioria das contestações.";

/** Avalia todos os blocos do catálogo com as regras e as escolhas do advogado. */
export function evaluateStrategy(data: ContestationData, context: StrategyContext): StrategyItem[] {
  return THESIS_CATALOG.map((entry) => {
    const rule = RULES[entry.key];
    const verdict: Verdict = rule ? rule(data, context) : suggested(FIXED_REASON);
    const override = data.strategy.overrides[entry.key] ?? null;
    const included = override === "on" ? true : override === "off" ? false : verdict.state === "suggested";
    return { key: entry.key, title: entry.title, group: entry.group, state: verdict.state, reason: verdict.reason, evidence: verdict.evidence, override, included };
  });
}
