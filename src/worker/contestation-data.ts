// Dados extraídos para a contestação (puro e seguro para o navegador: não importa http.ts).
// Cada campo guarda o valor e a ORIGEM (arquivo e página). Campo sem valor é pendência: nunca é preenchido por suposição.

import type { DraftState } from "./contestation-draft";
import { isIsoDate as isIsoDateGuard, type BrokerageMode, type ExtraDay, type StartMode } from "./contestation-calc";

export type FieldType = "text" | "longtext" | "date" | "money" | "int" | "enum";

export interface FieldDef { key: string; label: string; type: FieldType; options?: Array<[string, string]>; hint?: string }
export interface SectionDef { id: string; title: string; fields: FieldDef[] }

const YES_NO: Array<[string, string]> = [["sim", "Sim"], ["nao", "Não"]];

/** A chave completa de um campo é "secao.campo" (ex.: "processo.cnj"). */
export const SECTIONS: SectionDef[] = [
  { id: "processo", title: "Processo", fields: [
    { key: "cnj", label: "Número do processo (CNJ)", type: "text" },
    { key: "juizo", label: "Juízo", type: "text", hint: "Ex.: 12ª Vara Cível e de Acidentes de Trabalho" },
    { key: "comarca", label: "Comarca", type: "text" },
    { key: "rito", label: "Rito", type: "enum", options: [["juizado", "Juizado Especial"], ["comum", "Procedimento comum (Vara Cível)"]] },
    { key: "valor_causa", label: "Valor atribuído à causa pelo autor", type: "money" },
    { key: "gratuidade", label: "Gratuidade da justiça", type: "enum", options: [["nao_pedida", "Não pedida"], ["pedida", "Pedida (ainda sem decisão)"], ["deferida", "Deferida"], ["indeferida", "Indeferida"]] },
    { key: "data_distribuicao", label: "Data da distribuição", type: "date" },
  ] },
  { id: "partes", title: "Partes", fields: [
    { key: "autor_nome", label: "Autor(es)", type: "text" },
    { key: "autor_domicilio", label: "Domicílio do autor (cidade/UF)", type: "text" },
    { key: "autor_profissao", label: "Profissão do autor", type: "text" },
    { key: "reus", label: "Réus no polo passivo", type: "longtext" },
    { key: "cliente", label: "Cliente que o escritório representa", type: "text" },
    { key: "advogado_contrario", label: "Advogado da parte contrária", type: "text" },
    { key: "empreendimento", label: "Empreendimento", type: "text" },
  ] },
  { id: "citacao", title: "Citação", fields: [
    { key: "meio", label: "Meio da citação", type: "text", hint: "Ex.: carta com AR, mandado, domicílio eletrônico, comparecimento espontâneo" },
    { key: "data_ciencia", label: "Data do recebimento / juntada", type: "date", hint: "É a data que o prazo usa; confira no processo." },
    { key: "evento", label: "Evento / movimento", type: "text" },
    { key: "prazo_indicado", label: "Prazo indicado no ato", type: "text" },
    { key: "observacao", label: "Observações sobre a citação", type: "longtext", hint: "Ex.: citação eletrônica sem confirmação, erro no mandado, réu não citado" },
  ] },
  { id: "decisoes", title: "Decisões já proferidas", fields: [
    { key: "tutela", label: "Tutela de urgência", type: "enum", options: [["nao_ha", "Não houve pedido/decisão"], ["deferida", "Deferida"], ["parcial", "Deferida em parte"], ["indeferida", "Indeferida"]] },
    { key: "tutela_resumo", label: "O que foi decidido", type: "longtext" },
    { key: "multa", label: "Multa fixada", type: "text" },
    { key: "inversao_onus", label: "Inversão do ônus da prova", type: "enum", options: YES_NO },
    { key: "audiencia_dispensada", label: "Audiência de conciliação dispensada", type: "enum", options: YES_NO },
    { key: "data_decisao", label: "Data da decisão", type: "date" },
  ] },
  { id: "contrato", title: "Contrato", fields: [
    { key: "numero", label: "Número do contrato", type: "text" },
    { key: "data", label: "Data do contrato", type: "date" },
    { key: "quadra_lote", label: "Quadra e lote", type: "text" },
    { key: "area", label: "Área", type: "text" },
    { key: "valor_total", label: "Valor total", type: "money" },
    { key: "entrada", label: "Entrada / sinal", type: "money" },
    { key: "qtd_parcelas", label: "Número de parcelas", type: "int" },
    { key: "valor_parcela", label: "Valor da parcela", type: "money" },
    { key: "indice", label: "Índice de reajuste", type: "text" },
    { key: "juros", label: "Juros remuneratórios", type: "text" },
    { key: "clausula_retencao", label: "Cláusula de retenção / multa na rescisão", type: "longtext" },
    { key: "clausula_rescisao", label: "Cláusula de rescisão por inadimplemento", type: "longtext" },
    { key: "corretagem", label: "Corretagem (quem recebeu, termo assinado)", type: "longtext" },
    { key: "foro", label: "Foro de eleição", type: "text" },
  ] },
  { id: "financeiro", title: "Situação financeira (relatório do escritório/empresa)", fields: [
    { key: "parcelas_pagas", label: "Parcelas pagas", type: "int" },
    { key: "total_pago", label: "Total pago (entrada + parcelas)", type: "money" },
    { key: "ultimo_pagamento", label: "Data do último pagamento", type: "date" },
    { key: "primeiro_atraso", label: "Vencimento da primeira parcela em atraso", type: "date" },
    { key: "parcelas_abertas", label: "Parcelas em aberto", type: "int" },
    { key: "saldo_devedor", label: "Saldo devedor", type: "money" },
    { key: "encargos", label: "Encargos de mora", type: "money" },
  ] },
  { id: "mora", title: "Mora e rescisão", fields: [
    { key: "notificacoes", label: "Notificações enviadas (datas e meios)", type: "longtext" },
    { key: "comunicado_rescisao", label: "Comunicado de rescisão", type: "longtext" },
    { key: "data_rescisao", label: "Data do comunicado de rescisão", type: "date" },
  ] },
  { id: "sinais", title: "Pontos que dependem da leitura dos documentos", fields: [
    { key: "pericia", label: "A matéria exige perícia (complexidade)?", type: "enum", options: YES_NO, hint: "Só marque \"Sim\" se um documento mostrar a necessidade (ex.: cálculo técnico, vistoria)." },
    { key: "socio_polo_passivo", label: "Sócio pessoa física incluído no polo passivo?", type: "enum", options: YES_NO },
    { key: "polo_passivo_incompleto", label: "Empresa errada ou incompleta no polo passivo?", type: "enum", options: YES_NO },
    { key: "pedidos_inepcia", label: "Pedidos genéricos, ilíquidos, condicionais ou incompatíveis?", type: "enum", options: YES_NO },
    { key: "erro_dolo", label: "Autor alega erro ou dolo na contratação?", type: "enum", options: YES_NO },
    { key: "pedido_apensamento", label: "Há pedido de apensamento ou conexão com outra ação?", type: "enum", options: YES_NO },
    { key: "citacao_eletronica_nao_confirmada", label: "Citação eletrônica sem confirmação, seguida de citação por outro meio?", type: "enum", options: YES_NO },
    { key: "pedido_corretagem", label: "Autor pede a devolução da corretagem?", type: "enum", options: YES_NO },
  ] },
  { id: "fatos", title: "Fatos alegados pelo autor", fields: [
    { key: "fatos_alegados", label: "Resumo fiel do que o autor alega", type: "longtext", hint: "Sem juízo de valor." },
  ] },
];

export const FIELD_DEFS: FieldDef[] = SECTIONS.flatMap((section) => section.fields.map((field) => ({ ...field, key: `${section.id}.${field.key}` })));
const FIELD_BY_KEY = new Map(FIELD_DEFS.map((field) => [field.key, field]));
export const fieldDef = (key: string): FieldDef | undefined => FIELD_BY_KEY.get(key);

export const DOC_TYPES: Array<[string, string]> = [
  ["peticao_inicial", "Petição inicial"], ["decisao", "Decisão"], ["citacao", "Citação"], ["contrato", "Contrato"],
  ["relatorio_financeiro", "Relatório financeiro"], ["notificacao", "Notificação / comunicado"], ["outro", "Outro documento"],
];
/** Documentos sem os quais a contestação não pode ser montada. */
export const REQUIRED_DOCS = ["peticao_inicial", "citacao", "contrato", "relatorio_financeiro"];
export const docTypeLabel = (type: string | null): string => DOC_TYPES.find(([key]) => key === type)?.[1] ?? "Ainda não identificado";

export interface FieldSource { fileId: string | null; fileName: string | null; page: number | null }
export interface FieldValue { value: string | number | null; source: FieldSource | null; /** Editado por uma pessoa: o Claude não sobrescreve. */ manual?: boolean }
export interface PlaintiffRequest { text: string; valueCents: number | null; source: FieldSource | null }
/** Parâmetros do cálculo, preenchidos pelo advogado na tela. Percentuais em pontos-base (1500 = 15%), valores em centavos. */
export interface CalcInputs {
  deadline: { mode: StartMode; days: number; recess: boolean | null; extraDays: ExtraDay[] };
  minimumWageCents: number | null;
  referenceOn: string | null;
  restitution: { contractualBp: number | null; arbitratedBp: number | null; brokerageMode: BrokerageMode; brokerageCents: number | null; fruitionMonths: number | null; updatedContractValueCents: number | null; lateChargesCents: number | null; taxesCents: number | null };
  installments: number | null;
}
/** Escolhas do advogado na estratégia: ligar/desligar blocos sugeridos e a proposta de acordo (texto que ele mesmo escreve). */
export interface StrategyChoices { overrides: Record<string, "on" | "off">; settlement: string | null }
export interface ContestationData { fields: Record<string, FieldValue>; requests: PlaintiffRequest[]; pendencies: string[]; calc: CalcInputs; strategy: StrategyChoices; draft: DraftState }

export class ContestationDataError extends Error {
  constructor(message: string, readonly status = 422) { super(message); this.name = "ContestationDataError"; }
}

export const defaultCalcInputs = (): CalcInputs => ({
  deadline: { mode: "next_business_day", days: 15, recess: null, extraDays: [] },
  minimumWageCents: null, referenceOn: null,
  restitution: { contractualBp: null, arbitratedBp: null, brokerageMode: "none", brokerageCents: null, fruitionMonths: null, updatedContractValueCents: null, lateChargesCents: null, taxesCents: null },
  installments: null,
});
export const defaultStrategy = (): StrategyChoices => ({ overrides: {}, settlement: null });
export const emptyContestationData = (): ContestationData => ({ fields: {}, requests: [], pendencies: [], calc: defaultCalcInputs(), strategy: defaultStrategy(), draft: { claude: {}, edits: {}, reviewedBy: null, reviewedAt: null } });

/** Ids das partes que o Claude escreve (iguais a CLAUDE_SECTIONS em contestation-draft). */
const CLAUDE_IDS = ["enderecamento", "qualificacao_requerida", "tempestividade", "sintese_fatos", "realidade_dos_fatos", "conclusao_pedidos", "fecho_assinaturas"];
export const MAX_DRAFT_TEXT = 40_000;

export function normalizeDraft(input: unknown, strict: boolean): DraftState {
  const draft: DraftState = { claude: {}, edits: {}, reviewedBy: null, reviewedAt: null };
  if (!input || typeof input !== "object") return draft;
  const raw = input as Record<string, unknown>;
  const text = (value: unknown): string => typeof value === "string" ? value.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim().slice(0, MAX_DRAFT_TEXT) : "";
  const claude = raw.claude && typeof raw.claude === "object" ? raw.claude as Record<string, unknown> : {};
  for (const [id, value] of Object.entries(claude)) {
    if (!CLAUDE_IDS.includes(id)) { if (strict) throw new ContestationDataError(`Parte da minuta desconhecida: ${id.slice(0, 40)}.`); continue; }
    const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const body = text(item.text);
    if (!body) continue;
    const sources = (Array.isArray(item.sources) ? item.sources : []).slice(0, 30).map((entry) => normalizeSource(entry)).filter((entry): entry is FieldSource => entry !== null);
    draft.claude[id] = { text: body, sources, savedAt: typeof item.savedAt === "string" ? item.savedAt.slice(0, 40) : "" };
  }
  const edits = raw.edits && typeof raw.edits === "object" ? raw.edits as Record<string, unknown> : {};
  const editEntries = Object.entries(edits);
  if (editEntries.length > 80) throw new ContestationDataError("Edições demais na minuta.");
  for (const [id, value] of editEntries) {
    if (!/^(lib:[a-z][a-z0-9_]{1,59}|[a-z][a-z0-9_]{1,59})$/.test(id)) { if (strict) throw new ContestationDataError(`Seção da minuta inválida: ${id.slice(0, 40)}.`); continue; }
    if (typeof value === "string") draft.edits[id] = text(value);
  }
  draft.reviewedBy = typeof raw.reviewedBy === "string" && raw.reviewedBy ? raw.reviewedBy.slice(0, 120) : null;
  draft.reviewedAt = typeof raw.reviewedAt === "string" && raw.reviewedAt ? raw.reviewedAt.slice(0, 40) : null;
  return draft;
}

/** Chaves de bloco aceitas (as mesmas do catálogo de teses): letras minúsculas, números e "_". */
export function normalizeStrategy(input: unknown, strict: boolean): StrategyChoices {
  const strategy = defaultStrategy();
  if (!input || typeof input !== "object") return strategy;
  const raw = input as Record<string, unknown>;
  const overrides = raw.overrides && typeof raw.overrides === "object" ? raw.overrides as Record<string, unknown> : {};
  const entries = Object.entries(overrides);
  if (entries.length > 60) throw new ContestationDataError("Blocos demais na estratégia.");
  for (const [key, value] of entries) {
    if (!/^[a-z][a-z0-9_]{1,59}$/.test(key) || (value !== "on" && value !== "off")) { if (strict) throw new ContestationDataError(`Bloco inválido na estratégia: ${key.slice(0, 40)}.`); continue; }
    strategy.overrides[key] = value;
  }
  const settlement = clean(raw.settlement, 2_000);
  strategy.settlement = settlement || null;
  return strategy;
}

function optInt(value: unknown, label: string, min: number, max: number, strict: boolean): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) return value;
  if (strict) throw new ContestationDataError(`${label}: valor inválido.`);
  return null;
}

export function normalizeCalc(input: unknown, strict: boolean): CalcInputs {
  const calc = defaultCalcInputs();
  if (!input || typeof input !== "object") return calc;
  const raw = input as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const deadline = raw.deadline && typeof raw.deadline === "object" ? raw.deadline : {};
  if (deadline.mode === "inclusive" || deadline.mode === "next_business_day") calc.deadline.mode = deadline.mode;
  calc.deadline.days = optInt(deadline.days, "Dias do prazo", 1, 365, strict) ?? 15;
  calc.deadline.recess = typeof deadline.recess === "boolean" ? deadline.recess : null;
  const extra = Array.isArray(deadline.extraDays) ? deadline.extraDays : [];
  if (extra.length > 30) throw new ContestationDataError("No máximo 30 períodos sem expediente.");
  for (const item of extra) {
    const entry = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const from = entry.from, to = entry.to;
    if (!isIsoDateGuard(from) || !isIsoDateGuard(to) || to < from) { if (strict) throw new ContestationDataError("Período sem expediente com datas inválidas."); continue; }
    calc.deadline.extraDays.push({ from, to, reason: clean(entry.reason, 120), kind: entry.kind === "feriado" ? "feriado" : "suspensao" });
  }
  calc.minimumWageCents = optInt(raw.minimumWageCents, "Salário mínimo", 1, 10_000_000, strict);
  calc.referenceOn = isIsoDateGuard(raw.referenceOn) ? raw.referenceOn : null;
  const restitution = raw.restitution && typeof raw.restitution === "object" ? raw.restitution : {};
  calc.restitution.contractualBp = optInt(restitution.contractualBp, "Retenção contratual", 0, 10_000, strict);
  calc.restitution.arbitratedBp = optInt(restitution.arbitratedBp, "Percentual arbitrado", 0, 10_000, strict);
  calc.restitution.brokerageMode = ["none", "integrada_ao_preco", "paga_a_terceiro", "paga_a_requerida"].includes(restitution.brokerageMode) ? restitution.brokerageMode : "none";
  calc.restitution.brokerageCents = optInt(restitution.brokerageCents, "Corretagem", 0, 100_000_000_00, strict);
  calc.restitution.fruitionMonths = optInt(restitution.fruitionMonths, "Meses de posse", 0, 600, strict);
  calc.restitution.updatedContractValueCents = optInt(restitution.updatedContractValueCents, "Valor atualizado do contrato", 0, 100_000_000_00, strict);
  calc.restitution.lateChargesCents = optInt(restitution.lateChargesCents, "Encargos moratórios", 0, 100_000_000_00, strict);
  calc.restitution.taxesCents = optInt(restitution.taxesCents, "Tributos", 0, 100_000_000_00, strict);
  calc.installments = optInt(raw.installments, "Parcelas do acordo", 1, 240, strict);
  return calc;
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, max) : "";
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Valida o valor de um campo conforme o tipo. Devolve null para vazio; lança com o nome do campo para valor inválido. */
export function parseFieldValue(def: FieldDef, raw: unknown): string | number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  switch (def.type) {
    case "text": { const value = clean(raw, 300); return value || null; }
    case "longtext": { const value = clean(raw, 8_000); return value || null; }
    case "date": {
      const value = clean(raw, 10);
      if (!value) return null;
      if (!isIsoDate(value)) throw new ContestationDataError(`${def.label}: use a data no formato AAAA-MM-DD.`);
      return value;
    }
    case "money": {
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 100_000_000_00) throw new ContestationDataError(`${def.label}: valor em reais inválido.`);
      return raw;
    }
    case "int": {
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 100_000) throw new ContestationDataError(`${def.label}: informe um número inteiro.`);
      return raw;
    }
    case "enum": {
      const value = clean(raw, 40);
      if (!value) return null;
      if (!def.options?.some(([key]) => key === value)) throw new ContestationDataError(`${def.label}: opção inválida (${value}).`);
      return value;
    }
  }
}

export function normalizeSource(raw: unknown, fileName?: (id: string) => string | null): FieldSource | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const fileId = typeof item.fileId === "string" && item.fileId ? item.fileId.slice(0, 80) : null;
  const page = typeof item.page === "number" && Number.isInteger(item.page) && item.page >= 1 && item.page <= 10_000 ? item.page : null;
  if (!fileId && !page) return null;
  return { fileId, fileName: fileId ? (fileName?.(fileId) ?? (typeof item.fileName === "string" ? clean(item.fileName, 200) || null : null)) : null, page };
}

/**
 * Valida e normaliza os dados. strict=true (tela): valor inválido lança erro com o nome do campo.
 * strict=false (Claude): valor inválido vira pendência, para um campo ruim não derrubar o resto.
 */
export function normalizeContestationData(input: unknown, options: { strict?: boolean; fileName?: (id: string) => string | null } = {}): ContestationData {
  if (!input || typeof input !== "object") throw new ContestationDataError("Dados da contestação ausentes.");
  const raw = input as Record<string, unknown>;
  const strict = options.strict !== false;
  const data = emptyContestationData();
  data.calc = normalizeCalc(raw.calc, strict);
  data.strategy = normalizeStrategy(raw.strategy, strict);
  data.draft = normalizeDraft(raw.draft, strict);
  const rawFields = raw.fields && typeof raw.fields === "object" ? raw.fields as Record<string, unknown> : {};
  for (const [key, entry] of Object.entries(rawFields)) {
    const def = fieldDef(key);
    if (!def) { if (strict) throw new ContestationDataError(`Campo desconhecido: ${key}.`); continue; }
    const item = entry && typeof entry === "object" ? entry as Record<string, unknown> : { value: entry };
    try {
      const value = parseFieldValue(def, item.value);
      data.fields[key] = { value, source: value === null ? null : normalizeSource(item.source, options.fileName), ...(item.manual === true ? { manual: true } : {}) };
    } catch (reason) {
      if (strict || !(reason instanceof ContestationDataError)) throw reason;
      data.pendencies.push(`${reason.message} Confira no documento.`);
    }
  }
  const rawRequests = Array.isArray(raw.requests) ? raw.requests : [];
  if (rawRequests.length > 60) throw new ContestationDataError("No máximo 60 pedidos do autor.");
  for (const entry of rawRequests) {
    const item = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const text = clean(item.text, 600);
    if (!text) continue;
    let valueCents: number | null = null;
    if (item.valueCents !== null && item.valueCents !== undefined && item.valueCents !== "") {
      if (typeof item.valueCents === "number" && Number.isInteger(item.valueCents) && item.valueCents >= 0) valueCents = item.valueCents;
      else if (strict) throw new ContestationDataError(`Pedido "${text.slice(0, 40)}": valor inválido.`);
    }
    data.requests.push({ text, valueCents, source: normalizeSource(item.source, options.fileName) });
  }
  const pendencies = Array.isArray(raw.pendencies) ? raw.pendencies : [];
  for (const entry of pendencies.slice(0, 80)) { const text = clean(entry, 400); if (text) data.pendencies.push(text); }
  data.pendencies = [...new Set(data.pendencies)].slice(0, 80);
  return data;
}

/** Campos sem valor, na ordem da tela. */
export function missingFields(data: ContestationData): string[] {
  return FIELD_DEFS.filter((field) => data.fields[field.key]?.value == null).map((field) => field.key);
}

export function missingDocuments(docTypes: Array<string | null>): string[] {
  return REQUIRED_DOCS.filter((type) => !docTypes.includes(type));
}

/** Junta o que o Claude enviou aos dados atuais: campos editados por uma pessoa (manual) nunca são sobrescritos. */
export function mergeFromClaude(current: ContestationData, incoming: ContestationData, replaceRequests: boolean): ContestationData {
  const merged: ContestationData = { fields: { ...current.fields }, requests: replaceRequests ? incoming.requests : current.requests, pendencies: [], calc: current.calc, strategy: current.strategy, draft: current.draft };
  for (const [key, entry] of Object.entries(incoming.fields)) {
    if (current.fields[key]?.manual) continue;
    if (entry.value === null && current.fields[key]?.value != null) continue; // vazio do Claude não apaga um valor que já existia
    merged.fields[key] = entry;
  }
  merged.pendencies = [...new Set([...incoming.pendencies])].slice(0, 80);
  return merged;
}
