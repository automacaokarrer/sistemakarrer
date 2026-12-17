// Montagem da minuta de contestação (Fase 5). Puro e seguro para o navegador.
// Regra de ouro: TODO valor em reais, data e número da peça vem de um campo conferido (com origem) ou do módulo de cálculo, via {{variável}}.
// O Claude escreve só as partes próprias do caso (usando {{variáveis}}); a biblioteca traz o texto fixo do escritório; o advogado edita e revisa.

import {
  CalcError, computeDeadline, correctedCauseValue, exceedsJuizado, financialSummary, formatIsoBr, juizadoCeilingCents, restitutionScenarios, splitInstallments,
  DEFAULT_MINIMUM_WAGE_CENTS, type DeadlineResult, type FinancialSummary, type Scenario,
} from "./contestation-calc";
import { defaultCalcInputs, defaultStrategy, fieldDef, type ContestationData, type FieldSource } from "./contestation-data";
import { evaluateStrategy, thesisEntry } from "./contestation-strategy";
import { pickThesis, type ThesisRow } from "./contestation-theses-core";
import type { StyleExample } from "./contestation-style-examples";
import { formatBRL } from "./initial-petition-data";

// ---------------------------------------------------------------- partes escritas pelo Claude (e edições do advogado)

export const CLAUDE_SECTIONS: Array<{ id: string; title: string; hint: string }> = [
  { id: "enderecamento", title: "Endereçamento", hint: "Endereçamento ao juízo, número do processo e partes." },
  { id: "qualificacao_requerida", title: "Qualificação da requerida", hint: "Qualificação da requerida e fundamento legal da contestação." },
  { id: "tempestividade", title: "Da tempestividade", hint: "Termo inicial e prazo, usando {{calc.prazo_inicio}} e {{calc.prazo_final}}. Não afirme que é tempestiva sem esses valores." },
  { id: "proposta_acordo", title: "Da proposta de acordo", hint: "Proposta objetiva de composição: valor a restituir, em quantas parcelas, de quanto cada uma e quando vence a primeira. Use os valores do cálculo ({{calc.restituicao_contratual}} ou o cenário aplicável); nunca invente número. Diga que a proposta é flexível e, se for o caso, que o sinal pago na contratação foi comissão de corretagem entregue ao corretor, não à requerida." },
  { id: "sintese_fatos", title: "Síntese dos fatos alegados pelo autor", hint: "Resumo fiel do que o autor alega, sem juízo de valor." },
  { id: "realidade_dos_fatos", title: "Da realidade dos fatos", hint: "Histórico do contrato, pagamentos, mora, notificações e rescisão, só com o que os documentos mostram." },
  { id: "conclusao_pedidos", title: "Da conclusão e dos pedidos", hint: "Um pedido para cada tópico usado na peça." },
  { id: "fecho_assinaturas", title: "Fecho e assinaturas", hint: "Fecho, local, data e assinaturas dos advogados." },
];
export const CLAUDE_SECTION_IDS = CLAUDE_SECTIONS.map((section) => section.id);

export interface DraftClaudeSection { text: string; sources: FieldSource[]; savedAt: string }
export interface DraftState {
  claude: Record<string, DraftClaudeSection>;
  /** Texto editado pelo advogado por id de seção (substitui o montado). */
  edits: Record<string, string>;
  /** Marca "revisada por" da minuta inteira. */
  reviewedBy: string | null;
  reviewedAt: string | null;
}
export const emptyDraftState = (): DraftState => ({ claude: {}, edits: {}, reviewedBy: null, reviewedAt: null });

/** Dados de respostas antigas (sem calc/strategy/draft) ganham os padrões: a montagem nunca quebra por campo ausente. */
export function withDefaults(data: ContestationData): ContestationData {
  return { ...data, calc: data.calc ?? defaultCalcInputs(), strategy: data.strategy ?? defaultStrategy(), draft: data.draft ?? emptyDraftState() };
}

// ---------------------------------------------------------------- cálculo (espelha o painel Cálculo)

export interface CalcSnapshot {
  rite: string | null;
  deadline: DeadlineResult | null; deadlineError: string; deadlineRecess: boolean;
  cause: { baseLabel: string; baseCents: number; requestsTotalCents: number; principalCents: number; subsidiaryCents: number | null; authorCents: number | null } | null;
  minimumWageCents: number; minimumWageIsDefault: boolean; ceilingCents: number; exceedsCeiling: boolean | null;
  finance: FinancialSummary | null;
  scenarios: Scenario[] | null;
}

const num = (data: ContestationData, key: string): number | null => { const value = data.fields[key]?.value; return typeof value === "number" ? value : null; };
const txt = (data: ContestationData, key: string): string | null => { const value = data.fields[key]?.value; return typeof value === "string" && value.trim() ? value : null; };

export function computeCalcSnapshot(input: ContestationData): CalcSnapshot {
  const data = withDefaults(input);
  const calc = data.calc;
  const rite = txt(data, "processo.rito");
  const recess = calc.deadline.recess ?? rite !== "juizado";
  const reference = txt(data, "citacao.data_ciencia");
  let deadline: DeadlineResult | null = null;
  let deadlineError = "";
  if (reference) {
    try { deadline = computeDeadline({ referenceDate: reference, mode: calc.deadline.mode, days: calc.deadline.days, countType: "uteis", recess, extraDays: calc.deadline.extraDays }); }
    catch (reason) { deadlineError = reason instanceof CalcError ? reason.message : "Não foi possível calcular o prazo."; }
  }
  const balance = num(data, "financeiro.saldo_devedor");
  const contractValue = num(data, "contrato.valor_total");
  const base = balance ?? contractValue;
  const requests = data.requests.map((item) => item.valueCents).filter((value): value is number => typeof value === "number");
  const cause = base != null ? (() => {
    const result = correctedCauseValue({ baseCents: base, subsidiaryBaseCents: balance != null && contractValue != null ? contractValue : null, requestsCents: requests });
    return { baseLabel: balance != null ? "saldo devedor" : "valor total do contrato", baseCents: base, requestsTotalCents: result.requestsTotalCents, principalCents: result.principalCents, subsidiaryCents: result.subsidiaryCents, authorCents: num(data, "processo.valor_causa") };
  })() : null;
  const wage = calc.minimumWageCents ?? DEFAULT_MINIMUM_WAGE_CENTS;
  let finance: FinancialSummary | null = null;
  try {
    finance = financialSummary({
      downPaymentCents: num(data, "contrato.entrada"), totalPaidCents: num(data, "financeiro.total_pago"), paidInstallments: num(data, "financeiro.parcelas_pagas"), openInstallments: num(data, "financeiro.parcelas_abertas"),
      totalInstallments: num(data, "contrato.qtd_parcelas"), balanceCents: balance, lateChargesCents: num(data, "financeiro.encargos"), firstOverdueOn: txt(data, "financeiro.primeiro_atraso"),
      lastPaymentOn: txt(data, "financeiro.ultimo_pagamento"), referenceOn: calc.referenceOn ?? txt(data, "processo.data_distribuicao"), resolutiveDays: 60,
    });
  } catch { finance = null; }
  const paid = num(data, "financeiro.total_pago");
  const scenarios = paid != null ? restitutionScenarios({
    paidCents: paid, contractValueCents: contractValue, updatedContractValueCents: calc.restitution.updatedContractValueCents,
    contractualRetentionBp: calc.restitution.contractualBp, arbitratedRetentionBp: calc.restitution.arbitratedBp, brokerageMode: calc.restitution.brokerageMode, brokerageCents: calc.restitution.brokerageCents,
    fruitionMonths: calc.restitution.fruitionMonths, lateChargesCents: calc.restitution.lateChargesCents, taxesCents: calc.restitution.taxesCents,
  }) : null;
  return {
    rite, deadline, deadlineError, deadlineRecess: recess, cause, minimumWageCents: wage, minimumWageIsDefault: calc.minimumWageCents == null, ceilingCents: juizadoCeilingCents(wage),
    exceedsCeiling: cause ? exceedsJuizado(cause.principalCents, wage) : null, finance, scenarios,
  };
}

/** Variáveis calculadas aceitas nos textos ({{calc.x}}). Só entram as que têm valor. */
export const CALC_VARIABLES: Array<[string, string]> = [
  ["calc.prazo_inicio", "Início da contagem do prazo"], ["calc.prazo_final", "Último dia para contestar"],
  ["calc.valor_causa_principal", "Valor da causa corrigido"], ["calc.valor_causa_subsidiario", "Valor da causa corrigido (versão subsidiária)"], ["calc.pedidos_total", "Soma dos pedidos indenizatórios"],
  ["calc.alcada_juizado", "Alçada do Juizado (40 salários mínimos)"], ["calc.salario_minimo", "Salário mínimo usado"],
  ["calc.restituicao_contratual", "Restituição pela cláusula contratual"], ["calc.restituicao_art_32a", "Restituição pelo art. 32-A"], ["calc.restituicao_arbitrada", "Restituição pelo percentual arbitrado"],
  ["calc.dias_atraso", "Dias em atraso"],
];
const CALC_KEYS = new Set(CALC_VARIABLES.map(([key]) => key));
export const isCalcVariable = (name: string): boolean => CALC_KEYS.has(name);

export function calcVariables(snapshot: CalcSnapshot): Record<string, string> {
  const out: Record<string, string> = {};
  if (snapshot.deadline) { out["calc.prazo_inicio"] = formatIsoBr(snapshot.deadline.start); out["calc.prazo_final"] = formatIsoBr(snapshot.deadline.due); }
  if (snapshot.cause) {
    out["calc.valor_causa_principal"] = formatBRL(snapshot.cause.principalCents);
    if (snapshot.cause.subsidiaryCents != null) out["calc.valor_causa_subsidiario"] = formatBRL(snapshot.cause.subsidiaryCents);
    out["calc.pedidos_total"] = formatBRL(snapshot.cause.requestsTotalCents);
  }
  out["calc.alcada_juizado"] = formatBRL(snapshot.ceilingCents);
  out["calc.salario_minimo"] = formatBRL(snapshot.minimumWageCents);
  for (const scenario of snapshot.scenarios ?? []) {
    if (!scenario.available || scenario.pending.length) continue; // cenário incompleto não vira número na peça
    const key = scenario.id === "contratual" ? "calc.restituicao_contratual" : scenario.id === "art_32a" ? "calc.restituicao_art_32a" : "calc.restituicao_arbitrada";
    out[key] = formatBRL(scenario.refundCents);
  }
  if (snapshot.finance?.overdueDays != null) out["calc.dias_atraso"] = String(snapshot.finance.overdueDays);
  return out;
}

// ---------------------------------------------------------------- variáveis

const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Texto de um campo do caso pronto para entrar na peça (dinheiro em R$, data dd/mm/aaaa, opção pelo rótulo). */
export function formatFieldValue(key: string, data: ContestationData): string | null {
  const def = fieldDef(key);
  const value = data.fields[key]?.value;
  if (!def || value === null || value === undefined) return null;
  if (def.type === "money" && typeof value === "number") return formatBRL(value);
  if (def.type === "date" && typeof value === "string") return formatIsoBr(value);
  if (def.type === "enum" && typeof value === "string") return def.options?.find(([option]) => option === value)?.[1] ?? value;
  return String(value);
}

export function variableLabel(name: string): string {
  return fieldDef(name)?.label ?? CALC_VARIABLES.find(([key]) => key === name)?.[1] ?? name;
}

/** Troca {{variável}} pelo valor; o que não tem valor vira [PREENCHER: ...] (e é listado). Variável desconhecida também vira marcador. */
export function resolveVariables(text: string, data: ContestationData, calc: Record<string, string>): { text: string; missing: string[] } {
  const missing: string[] = [];
  const out = text.replace(VARIABLE, (_match, name: string) => {
    const value = isCalcVariable(name) ? calc[name] ?? null : formatFieldValue(name, data);
    if (value === null || value === undefined || value === "") { missing.push(name); return `[PREENCHER: ${variableLabel(name)}]`; }
    return value;
  });
  return { text: out, missing: [...new Set(missing)] };
}

export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(/\[PREENCHER:\s*([^\]]+)\]/g)].map((match) => match[1].trim());
}

// ---------------------------------------------------------------- seções

export type SectionOrigin = "biblioteca" | "claude" | "modelo" | "advogado" | "sistema";
export type SectionState = "ok" | "rascunho" | "sem_texto" | "pendente";
export interface DraftSection {
  id: string; heading: string; origin: SectionOrigin; state: SectionState;
  /** Corpo já com variáveis trocadas (e com a edição do advogado, se houver). */
  text: string; edited: boolean;
  /** Origem dos fatos (páginas dos documentos) — só nas partes escritas pelo Claude. */
  sources: FieldSource[];
  /** Bloco da biblioteca usado e a versão (fica registrado na minuta). */
  block?: { key: string; thesisId: string; version: number; status: ThesisRow["status"]; title: string };
  /** Aviso curto para o advogado. */
  warning: string | null;
  /** Dados que faltam nesta seção ({{campos}} sem valor + [PREENCHER] no texto). */
  missing: string[];
  numbered: boolean;
}

export interface AssembleInput { data: ContestationData; theses: ThesisRow[]; styles: StyleExample[]; minimumWageCents?: number | null }
export interface AssembledDraft {
  sections: DraftSection[];
  libraryVersions: Record<string, number>;
  pending: Array<{ sectionId: string; heading: string; what: string }>;
  calcVars: Record<string, string>;
  usedBlocks: string[];
}

const stripHeading = (heading: string, body: string): string => {
  const first = body.split("\n")[0]?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
  return first && first === heading.trim().toLowerCase().replace(/\s+/g, " ") ? body.split("\n").slice(1).join("\n").replace(/^\n+/, "") : body;
};

/** Modelo (parte fixa do escritório) mais parecido com o caso: mesmo rito e, se houver, mesmo empreendimento. */
/** Ordem em que a proposta usa os cenários: a tese principal da peça é a contratual; as outras entram se ela não fechar. */
const SETTLEMENT_PRIORITY: Array<Scenario["id"]> = ["contratual", "art_32a", "arbitrado"];

export interface SettlementProposal { text: string; basis: string; refundCents: number; installments: number }

/**
 * Proposta de acordo montada a partir do CÁLCULO já conferido: valor a restituir, parcelamento e vencimento.
 * Sai como rascunho para o advogado conferir — nenhum número é inventado aqui, todos vêm do cenário do cálculo.
 * Devolve null quando não há cenário fechado: sem número, não existe proposta.
 */
export function settlementFromCalc(snapshot: CalcSnapshot, installments: number | null): SettlementProposal | null {
  const ready = (snapshot.scenarios ?? []).filter((scenario) => scenario.available && !scenario.pending.length && scenario.refundCents > 0);
  const scenario = SETTLEMENT_PRIORITY.map((id) => ready.find((item) => item.id === id)).find(Boolean) ?? null;
  if (!scenario) return null;
  const count = installments && Number.isInteger(installments) && installments >= 1 && installments <= 240 ? installments : 15;
  const parts = splitInstallments(scenario.refundCents, count);
  const first = parts[0];
  const last = parts[parts.length - 1];
  const parcela = count === 1
    ? `em parcela única de ${formatBRL(first)}`
    : `em ${count} (${count}) parcelas mensais e sucessivas de ${formatBRL(first)}${last !== first ? `, sendo a última de ${formatBRL(last)}` : ""}`;
  const text = [
    "A requerida, com o propósito de encerrar o litígio de forma consensual, apresenta proposta de composição amigável, com a resolução do contrato objeto da lide e a devolução parcelada dos valores pagos pela parte autora.",
    `O valor ora ofertado foi apurado com base nos pagamentos comprovados nos autos, segundo ${scenario.title}.`,
    `Propõe a requerida a restituição de ${formatBRL(scenario.refundCents)}, a ser paga ${parcela}, vencendo a primeira 15 (quinze) dias após a homologação do acordo e as seguintes a cada 30 (trinta) dias.`,
    "A proposta é flexível e pode ser ajustada em audiência de conciliação.",
  ].join("\n\n");
  return { text, basis: scenario.title, refundCents: scenario.refundCents, installments: count };
}

export function pickStyle(styles: StyleExample[], rite: string | null, empreendimento: string | null): StyleExample | null {
  const norm = (value: string | null) => (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  let best: { style: StyleExample; score: number } | null = null;
  for (const style of styles) {
    const score = (rite && style.rito === rite ? 2 : 0) + (empreendimento && norm(style.empreendimento) === norm(empreendimento) ? 1 : 0);
    if (!best || score > best.score) best = { style, score };
  }
  // Sem rito identificado nos documentos, nenhum modelo pode ser escolhido: o primeiro da lista é de Juizado,
  // e usá-lo num rito comum colocaria a Lei 9.099 numa peça de vara cível. Melhor não ter texto-base do que ter o errado.
  if (!best || best.score === 0) return null;
  return best.style;
}

export function assembleDraft(input: AssembleInput): AssembledDraft {
  const data = withDefaults(input.data);
  const draft = data.draft;
  const snapshot = computeCalcSnapshot(data);
  const calc = calcVariables(snapshot);
  const rite = txt(data, "processo.rito");
  const empreendimento = txt(data, "partes.empreendimento");
  const style = pickStyle(input.styles, rite, empreendimento);
  const items = evaluateStrategy(data, { minimumWageCents: snapshot.minimumWageCents });
  const sections: DraftSection[] = [];
  const libraryVersions: Record<string, number> = {};
  const usedBlocks: string[] = [];

  const build = (id: string, heading: string, origin: SectionOrigin, raw: string | null, extra: Partial<DraftSection> = {}): DraftSection => {
    const edited = draft.edits[id] !== undefined;
    const source = edited ? draft.edits[id] : raw;
    const resolved = source != null ? resolveVariables(source, data, calc) : { text: "", missing: [] };
    const missing = [...new Set([...resolved.missing.map(variableLabel), ...placeholdersIn(resolved.text)])];
    const state: SectionState = !resolved.text.trim() ? "sem_texto" : extra.state === "rascunho" ? "rascunho" : missing.length ? "pendente" : "ok";
    return { id, heading, origin, text: resolved.text, edited, sources: [], warning: null, numbered: true, ...extra, state, missing };
  };

  const fromClaude = (id: string, title: string, templateKey?: string, numbered = true): DraftSection => {
    const claude = draft.claude[id];
    if (claude) return build(id, title, "claude", claude.text, { sources: claude.sources, numbered });
    const template = templateKey && style ? style.sections[templateKey] ?? null : null;
    if (template) return build(id, title, "modelo", template, { state: "rascunho", numbered, warning: `Texto-base copiado do modelo do escritório (${style?.rito === "juizado" ? "Juizado" : "Vara Cível"}, ${style?.empreendimento}); confira e ajuste ao caso.` });
    return build(id, title, "claude", null, { numbered, warning: "O Claude ainda não escreveu esta parte." });
  };

  sections.push(fromClaude("enderecamento", "Endereçamento", "enderecamento", false));
  sections.push(fromClaude("qualificacao_requerida", "Qualificação da requerida", "qualificacao_requerida", false));
  sections.push(fromClaude("tempestividade", "DA TEMPESTIVIDADE"));
  // Proposta de acordo, em ordem de preferência: texto do advogado > texto escrito pelo Claude > gerada do cálculo.
  // Sem nenhum dos três (cálculo incompleto), a seção não entra: proposta sem número não serve para protocolar.
  if (data.strategy.settlement?.trim()) {
    sections.push(build("proposta_acordo", "DA PROPOSTA DE ACORDO", "advogado", data.strategy.settlement));
  } else if (draft.claude.proposta_acordo) {
    sections.push(fromClaude("proposta_acordo", "DA PROPOSTA DE ACORDO", "proposta_acordo"));
  } else {
    const proposal = settlementFromCalc(snapshot, data.calc.installments ?? null);
    if (proposal) sections.push(build("proposta_acordo", "DA PROPOSTA DE ACORDO", "sistema", proposal.text, {
      state: "rascunho",
      warning: `Proposta montada pelo cálculo (${proposal.basis}), em ${proposal.installments}x. Confira o valor e o parcelamento com o cliente antes de protocolar.`,
    }));
  }
  sections.push(fromClaude("sintese_fatos", "SÍNTESE DOS FATOS ALEGADOS PELO AUTOR"));

  const blockSection = (key: string): DraftSection => {
    const entry = thesisEntry(key);
    const title = entry?.title ?? key;
    const thesis = pickThesis(input.theses, key, rite, empreendimento);
    if (!thesis) return build(`lib:${key}`, title.toUpperCase(), "biblioteca", null, { warning: "Sem texto na biblioteca para este rito/empreendimento: escreva ou carregue o texto." });
    libraryVersions[key] = thesis.version;
    usedBlocks.push(key);
    const heading = thesis.title.toUpperCase();
    const reviewed = thesis.status === "reviewed";
    return build(`lib:${key}`, heading, "biblioteca", stripHeading(thesis.title, thesis.body), {
      state: reviewed ? undefined : "rascunho", warning: reviewed ? null : "RASCUNHO: texto da biblioteca ainda NÃO revisado por advogado.",
      block: { key, thesisId: thesis.id, version: thesis.version, status: thesis.status, title: thesis.title },
    });
  };
  const included = (group: "preliminar" | "merito" | "pedido") => items.filter((item) => item.included && item.group === group).map((item) => item.key);

  for (const key of included("preliminar")) sections.push(blockSection(key));
  sections.push(fromClaude("realidade_dos_fatos", "DA REALIDADE DOS FATOS"));
  for (const key of included("merito")) sections.push(blockSection(key));
  for (const key of included("pedido")) sections.push(blockSection(key));
  sections.push(fromClaude("conclusao_pedidos", "DA CONCLUSÃO E DOS PEDIDOS"));
  sections.push(fromClaude("fecho_assinaturas", "Fecho e assinaturas", "fecho_assinaturas", false));

  const pending: AssembledDraft["pending"] = [];
  for (const section of sections) {
    if (section.state === "sem_texto") pending.push({ sectionId: section.id, heading: section.heading, what: section.warning ?? "Sem texto." });
    if (section.state === "rascunho") pending.push({ sectionId: section.id, heading: section.heading, what: section.block ? "Texto da biblioteca em rascunho (não revisado)." : "Texto-base do modelo: conferir." });
    for (const missing of section.missing) pending.push({ sectionId: section.id, heading: section.heading, what: `Falta: ${missing}` });
  }
  return { sections, libraryVersions, pending, calcVars: calc, usedBlocks };
}

// ---------------------------------------------------------------- memória de cálculo

export interface MemoBlock { heading: string; rows: Array<[string, string]>; notes: string[] }

export function calcMemo(input: ContestationData): MemoBlock[] {
  const data = withDefaults(input);
  const snapshot = computeCalcSnapshot(data);
  const calc = data.calc;
  const blocks: MemoBlock[] = [];

  const deadline: MemoBlock = { heading: "1. Prazo para contestar (sugestão até a validação do advogado)", rows: [], notes: [] };
  const reference = txt(data, "citacao.data_ciencia");
  deadline.rows.push(["Data de referência (recebimento / juntada)", reference ? formatIsoBr(reference) : "não informada"]);
  deadline.rows.push(["Como o prazo começa", calc.deadline.mode === "inclusive" ? "na própria data de referência" : "no dia útil seguinte à data de referência"]);
  deadline.rows.push(["Prazo", `${calc.deadline.days} dias úteis`]);
  deadline.rows.push(["Recesso forense (20/12 a 20/01)", snapshot.deadlineRecess ? "aplicado" : "não aplicado"]);
  if (snapshot.deadline) {
    deadline.rows.push(["Início da contagem", formatIsoBr(snapshot.deadline.start)], ["Último dia para contestar", formatIsoBr(snapshot.deadline.due)]);
    deadline.notes.push(snapshot.deadline.basis, ...snapshot.deadline.warnings);
    if (snapshot.deadline.excluded.length) deadline.notes.push("Dias excluídos: " + snapshot.deadline.excluded.map((day) => `${formatIsoBr(day.date)} (${day.reason})`).join("; "));
  } else deadline.notes.push(snapshot.deadlineError || "Sem data de referência: o prazo não foi calculado.");
  for (const extra of calc.deadline.extraDays) deadline.notes.push(`Sem expediente informado: ${formatIsoBr(extra.from)} a ${formatIsoBr(extra.to)}${extra.reason ? ` — ${extra.reason}` : ""}.`);
  blocks.push(deadline);

  const cause: MemoBlock = { heading: "2. Valor da causa e alçada do Juizado", rows: [], notes: [] };
  if (snapshot.cause) {
    cause.rows.push([`Base (${snapshot.cause.baseLabel})`, formatBRL(snapshot.cause.baseCents)]);
    cause.rows.push(["Pedidos indenizatórios do autor", formatBRL(snapshot.cause.requestsTotalCents)]);
    cause.rows.push(["Valor da causa corrigido (art. 292, II e VI, CPC)", formatBRL(snapshot.cause.principalCents)]);
    if (snapshot.cause.subsidiaryCents != null) cause.rows.push(["Versão subsidiária (valor total do contrato + pedidos)", formatBRL(snapshot.cause.subsidiaryCents)]);
    if (snapshot.cause.authorCents != null) cause.rows.push(["Valor atribuído pelo autor", formatBRL(snapshot.cause.authorCents)]);
    cause.rows.push([`Alçada do Juizado (40 × ${formatBRL(snapshot.minimumWageCents)})`, formatBRL(snapshot.ceilingCents)]);
    cause.rows.push(["Situação", snapshot.exceedsCeiling ? "conteúdo econômico ACIMA da alçada" : "dentro da alçada"]);
    if (snapshot.minimumWageIsDefault) cause.notes.push("Salário mínimo: valor padrão usado nos modelos do escritório; confirme o vigente.");
  } else cause.notes.push("Faltam o saldo devedor ou o valor total do contrato.");
  blocks.push(cause);

  const finance: MemoBlock = { heading: "3. Quadro financeiro do contrato", rows: [], notes: [] };
  const money = (key: string): string => { const value = num(data, key); return value == null ? "não informado" : formatBRL(value); };
  finance.rows.push(["Entrada / sinal", money("contrato.entrada")], ["Total pago", money("financeiro.total_pago")], ["Saldo devedor", money("financeiro.saldo_devedor")], ["Encargos de mora", money("financeiro.encargos")]);
  finance.rows.push(["Parcelas pagas", String(num(data, "financeiro.parcelas_pagas") ?? "não informado")], ["Parcelas em aberto", String(num(data, "financeiro.parcelas_abertas") ?? "não informado")]);
  finance.rows.push(["Último pagamento", formatFieldValue("financeiro.ultimo_pagamento", data) ?? "não informado"], ["Primeira parcela em atraso", formatFieldValue("financeiro.primeiro_atraso", data) ?? "não informado"]);
  if (snapshot.finance) {
    if (snapshot.finance.overdueDays != null) finance.rows.push(["Dias em atraso", String(snapshot.finance.overdueDays)]);
    if (snapshot.finance.resolutiveClauseReached != null) finance.rows.push(["Cláusula resolutiva (60 dias)", snapshot.finance.resolutiveClauseReached ? "atingida" : "não atingida"]);
    finance.notes.push(...snapshot.finance.warnings);
  }
  blocks.push(finance);

  const restitution: MemoBlock = { heading: "4. Simulação de restituição (cenários)", rows: [], notes: [] };
  if (snapshot.scenarios) {
    for (const scenario of snapshot.scenarios) {
      if (!scenario.available) { restitution.notes.push(`${scenario.title}: indisponível — ${scenario.reason ?? "faltam dados"}.`); continue; }
      restitution.rows.push([scenario.title, ""]);
      for (const deduction of scenario.deductions) restitution.rows.push([`   − ${deduction.label}`, `${formatBRL(deduction.cents)} (${deduction.basis})`]);
      restitution.rows.push(["   Total descontado", formatBRL(scenario.deductedCents)], ["   Valor a restituir", formatBRL(scenario.refundCents)]);
      if (calc.installments) { const parts = splitInstallments(scenario.refundCents, calc.installments); restitution.rows.push(["   Parcelamento", `${calc.installments}x de ${formatBRL(parts[0])}${parts[parts.length - 1] !== parts[0] ? ` (última de ${formatBRL(parts[parts.length - 1])})` : ""}`]); }
      for (const pendingItem of scenario.pending) restitution.notes.push(`${scenario.title}: pendente — ${pendingItem}.`);
    }
  } else restitution.notes.push("Falta o total pago para simular a restituição.");
  blocks.push(restitution);
  return blocks;
}

