// Cálculos da contestação (Fase 3). Funções puras, sem acesso a banco e seguras para o navegador.
// O Claude NÃO faz conta: ele extrai valores e datas; os números da peça vêm daqui. Tudo é SUGESTÃO até o advogado validar.
// Valores em centavos (inteiros); percentuais em pontos-base (1500 = 15%).

import { brazilianAmazonasHolidays } from "./holidays";

// ---------------------------------------------------------------- datas

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function toDate(value: string): Date { return new Date(`${value}T00:00:00Z`); }
function toIso(date: Date): string { return date.toISOString().slice(0, 10); }
export function addDaysIso(value: string, delta: number): string { const date = toDate(value); date.setUTCDate(date.getUTCDate() + delta); return toIso(date); }
export function daysBetween(from: string, to: string): number { return Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000); }
function isWeekend(value: string): boolean { const day = toDate(value).getUTCDay(); return day === 0 || day === 6; }

export function formatIsoBr(value: string): string { return `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`; }

// ---------------------------------------------------------------- prazo

export type CountType = "uteis" | "corridos";
/** "next_business_day": a contagem começa no primeiro dia útil DEPOIS da data de referência (juntada do AR/mandado, comparecimento). "inclusive": a própria data de referência é o 1º dia da contagem (se for dia útil). */
export type StartMode = "next_business_day" | "inclusive";
export interface ExtraDay { from: string; to: string; reason: string; kind: "feriado" | "suspensao" }
export interface DeadlineInput { referenceDate: string; mode: StartMode; days: number; countType: CountType; recess: boolean; extraDays: ExtraDay[] }
export interface ExcludedDay { date: string; reason: string }
export interface DeadlineResult { start: string; due: string; counted: number; excluded: ExcludedDay[]; weekendDays: number; basis: string; warnings: string[] }

export class CalcError extends Error { constructor(message: string) { super(message); this.name = "CalcError"; } }

/** Recesso forense: de 20 de dezembro a 20 de janeiro, inclusive (art. 220 do CPC). */
export function isRecess(value: string): boolean {
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  return (month === 12 && day >= 20) || (month === 1 && day <= 20);
}

export function computeDeadline(input: DeadlineInput): DeadlineResult {
  if (!isIsoDate(input.referenceDate)) throw new CalcError("Data de referência inválida (use AAAA-MM-DD).");
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 365) throw new CalcError("O prazo deve ter entre 1 e 365 dias.");
  for (const extra of input.extraDays) {
    if (!isIsoDate(extra.from) || !isIsoDate(extra.to) || extra.to < extra.from) throw new CalcError(`Período inválido em "${extra.reason || "dia sem expediente"}": confira as datas.`);
  }
  const year = Number(input.referenceDate.slice(0, 4));
  const holidays = brazilianAmazonasHolidays(year, year + 2);
  const extraReason = (value: string): { reason: string; kind: ExtraDay["kind"] } | null => {
    for (const extra of input.extraDays) if (value >= extra.from && value <= extra.to) return { reason: extra.reason || (extra.kind === "feriado" ? "Feriado local" : "Suspensão do prazo"), kind: extra.kind };
    return null;
  };
  const excluded: ExcludedDay[] = [];
  let weekendDays = 0;
  let counted = 0;
  let start = "";
  let cursor = input.mode === "next_business_day" ? addDaysIso(input.referenceDate, 1) : input.referenceDate;

  // Reason por dia: null = dia contável.
  const nonWorking = (value: string): { reason: string; suspends: boolean } | null => {
    if (input.recess && isRecess(value)) return { reason: "Recesso forense (art. 220 do CPC)", suspends: true };
    const extra = extraReason(value);
    if (extra) return { reason: extra.reason, suspends: extra.kind === "suspensao" };
    if (isWeekend(value)) return { reason: "Fim de semana", suspends: false };
    if (holidays.has(value)) return { reason: "Feriado (nacional ou do Amazonas)", suspends: false };
    return null;
  };

  let due = "";
  for (let guard = 0; guard < 1500; guard += 1) {
    const skip = nonWorking(cursor);
    const weekend = skip?.reason === "Fim de semana";
    if (input.countType === "uteis") {
      if (skip) { if (weekend) weekendDays += 1; else excluded.push({ date: cursor, reason: skip.reason }); }
      else { counted += 1; if (counted === 1) start = cursor; if (counted === input.days) { due = cursor; break; } }
    } else {
      // Corridos: só as suspensões (recesso e suspensões do juízo) param a contagem; o vencimento em dia sem expediente passa para o próximo dia útil (art. 224, §1º).
      if (skip?.suspends) excluded.push({ date: cursor, reason: skip.reason });
      else { counted += 1; if (counted === 1) start = cursor; if (counted === input.days) { due = cursor; break; } }
    }
    cursor = addDaysIso(cursor, 1);
  }
  if (!due) throw new CalcError("Não foi possível calcular o prazo (verifique os períodos informados).");
  if (input.countType === "corridos") {
    while (nonWorking(due)) {
      const skip = nonWorking(due)!;
      excluded.push({ date: due, reason: `${skip.reason} (vencimento prorrogado)` });
      due = addDaysIso(due, 1);
    }
  }
  const warnings: string[] = ["Sugestão do sistema: confirme as datas no processo antes de usar na peça (o prazo só vale depois da validação do advogado)."];
  if (input.recess && excluded.some((day) => day.reason.startsWith("Recesso"))) warnings.push("O prazo atravessa o recesso forense (20/12 a 20/01): confirme se o juízo o aplica a este rito.");
  if (!input.recess && (input.referenceDate.slice(5) >= "12-01" || input.referenceDate.slice(5) <= "01-20")) warnings.push("O recesso forense (20/12 a 20/01) não foi aplicado: confirme se vale para este processo.");
  const basis = input.countType === "uteis" ? `${input.days} dias úteis, excluído o dia do começo e incluído o do vencimento (arts. 219 e 224 do CPC; art. 12-A da Lei 9.099/95 no Juizado)` : `${input.days} dias corridos (art. 224 do CPC)`;
  return { start, due, counted, excluded: excluded.sort((a, b) => a.date.localeCompare(b.date)), weekendDays, basis, warnings };
}

// ---------------------------------------------------------------- valor da causa e alçada do Juizado

export interface CauseValueInput { baseCents: number; subsidiaryBaseCents?: number | null; requestsCents: number[] }
export interface CauseValueResult { requestsTotalCents: number; principalCents: number; subsidiaryCents: number | null }

/** Art. 292, II, V e VI, do CPC: valor do ato (ou da parte controvertida) somado aos pedidos indenizatórios. */
export function correctedCauseValue(input: CauseValueInput): CauseValueResult {
  const total = input.requestsCents.reduce((sum, value) => sum + value, 0);
  return { requestsTotalCents: total, principalCents: input.baseCents + total, subsidiaryCents: input.subsidiaryBaseCents != null ? input.subsidiaryBaseCents + total : null };
}

export const JUIZADO_MINIMUM_WAGES = 40;
/** Salário mínimo usado nos modelos do escritório; o advogado confirma o vigente no passo Cálculo. */
export const DEFAULT_MINIMUM_WAGE_CENTS = 162_100;
export function juizadoCeilingCents(minimumWageCents: number): number { return JUIZADO_MINIMUM_WAGES * minimumWageCents; }
export function exceedsJuizado(valueCents: number, minimumWageCents: number): boolean { return valueCents > juizadoCeilingCents(minimumWageCents); }

// ---------------------------------------------------------------- quadro financeiro

export interface FinancialInput {
  downPaymentCents: number | null; totalPaidCents: number | null; paidInstallments: number | null; openInstallments: number | null; totalInstallments: number | null;
  balanceCents: number | null; lateChargesCents: number | null; firstOverdueOn: string | null; lastPaymentOn: string | null; referenceOn: string | null; resolutiveDays: number;
}
export interface FinancialSummary { totalPaidCents: number | null; balanceCents: number | null; installmentsAccounted: number | null; overdueDays: number | null; resolutiveClauseReached: boolean | null; lastPaymentToOverdueDays: number | null; warnings: string[] }

export function financialSummary(input: FinancialInput): FinancialSummary {
  const warnings: string[] = [];
  if (input.paidInstallments != null && input.openInstallments != null && input.totalInstallments != null) {
    const sum = input.paidInstallments + input.openInstallments;
    if (sum !== input.totalInstallments) warnings.push(`Parcelas pagas (${input.paidInstallments}) + em aberto (${input.openInstallments}) = ${sum}, mas o contrato tem ${input.totalInstallments}: confira o relatório financeiro.`);
  }
  if (input.totalPaidCents != null && input.downPaymentCents != null && input.totalPaidCents < input.downPaymentCents) warnings.push("O total pago é menor que a entrada: confira os valores.");
  let overdueDays: number | null = null;
  if (input.firstOverdueOn && input.referenceOn) {
    if (!isIsoDate(input.firstOverdueOn) || !isIsoDate(input.referenceOn)) throw new CalcError("Datas inválidas no quadro financeiro.");
    overdueDays = daysBetween(input.firstOverdueOn, input.referenceOn);
    if (overdueDays < 0) { warnings.push("A data de referência é anterior ao primeiro vencimento em atraso."); overdueDays = null; }
  }
  return {
    totalPaidCents: input.totalPaidCents, balanceCents: input.balanceCents,
    installmentsAccounted: input.paidInstallments != null && input.openInstallments != null ? input.paidInstallments + input.openInstallments : null,
    overdueDays, resolutiveClauseReached: overdueDays == null ? null : overdueDays > input.resolutiveDays,
    lastPaymentToOverdueDays: input.lastPaymentOn && input.firstOverdueOn && isIsoDate(input.lastPaymentOn) && isIsoDate(input.firstOverdueOn) ? daysBetween(input.lastPaymentOn, input.firstOverdueOn) : null,
    warnings,
  };
}

// ---------------------------------------------------------------- restituição

export type BrokerageMode = "none" | "integrada_ao_preco" | "paga_a_terceiro" | "paga_a_requerida";
export interface RestitutionInput {
  paidCents: number; contractValueCents: number | null; updatedContractValueCents: number | null;
  contractualRetentionBp: number | null; arbitratedRetentionBp: number | null;
  brokerageMode: BrokerageMode; brokerageCents: number | null; fruitionMonths: number | null; lateChargesCents: number | null; taxesCents: number | null;
}
export interface Deduction { label: string; cents: number; basis: string }
export interface Scenario { id: "contratual" | "art_32a" | "arbitrado"; title: string; available: boolean; reason?: string; deductions: Deduction[]; deductedCents: number; refundCents: number; pending: string[] }

/** Arredondamento do centavo: metade para cima (igual ao que as contestações do escritório usam). */
export function percentOf(cents: number, basisPoints: number): number { return Math.round((cents * basisPoints) / 10_000); }

function finish(id: Scenario["id"], title: string, paidCents: number, deductions: Deduction[], pending: string[]): Scenario {
  const deducted = deductions.reduce((sum, item) => sum + item.cents, 0);
  return { id, title, available: true, deductions, deductedCents: deducted, refundCents: Math.max(0, paidCents - deducted), pending };
}

function unavailable(id: Scenario["id"], title: string, reason: string): Scenario {
  return { id, title, available: false, reason, deductions: [], deductedCents: 0, refundCents: 0, pending: [] };
}

function brokerageDeduction(input: RestitutionInput, scenario: Scenario["id"]): Deduction[] {
  const cents = input.brokerageCents ?? 0;
  if (!cents) return [];
  if (input.brokerageMode === "paga_a_terceiro") return [{ label: "Corretagem paga a terceiro", cents, basis: "Valor recebido pelo corretor, não pela requerida; não integra a restituição (Tema 938/STJ; art. 67-A, I, da Lei 13.786/2018). Confirme o termo de corretagem assinado." }];
  if (input.brokerageMode === "integrada_ao_preco" && scenario === "art_32a") return [{ label: "Comissão de corretagem integrada ao preço", cents, basis: "Art. 32-A, V, da Lei 6.766/79 (só se a corretagem estiver integrada ao preço do lote)." }];
  return [];
}

export function restitutionScenarios(input: RestitutionInput): Scenario[] {
  const paid = input.paidCents;
  // 1) Retenção prevista no contrato.
  let contratual: Scenario;
  if (input.contractualRetentionBp == null) contratual = unavailable("contratual", "Retenção da cláusula contratual", "Informe o percentual de retenção que está na cláusula do contrato.");
  else contratual = finish("contratual", "Retenção da cláusula contratual", paid, [
    { label: `Retenção de ${bpLabel(input.contractualRetentionBp)}`, cents: percentOf(paid, input.contractualRetentionBp), basis: "Percentual da cláusula sobre os valores pagos (confira na cláusula se a base é o valor pago ou o valor do contrato)." },
    ...brokerageDeduction(input, "contratual"),
  ], []);

  // 2) Art. 32-A da Lei 6.766/79 (contratos posteriores à Lei 13.786/2018).
  const updated = input.updatedContractValueCents ?? input.contractValueCents;
  let art32: Scenario;
  if (updated == null) art32 = unavailable("art_32a", "Art. 32-A da Lei 6.766/79", "Informe o valor total (ou atualizado) do contrato.");
  else {
    const pending: string[] = [];
    const deductions: Deduction[] = [];
    const cap = percentOf(updated, 1000);
    const contractualAmount = input.contractualRetentionBp != null ? percentOf(paid, input.contractualRetentionBp) : null;
    deductions.push({
      label: contractualAmount != null && contractualAmount < cap ? "Cláusula penal e despesas administrativas" : "Cláusula penal e despesas administrativas (limite de 10%)",
      cents: contractualAmount != null ? Math.min(cap, contractualAmount) : cap,
      basis: "Art. 32-A, II: limitado a 10% do valor atualizado do contrato" + (contractualAmount == null ? " (aqui lançado o limite máximo)." : "."),
    });
    if (input.fruitionMonths != null) deductions.push({ label: `Fruição do imóvel (${input.fruitionMonths} meses)`, cents: Math.round((updated * 75 * input.fruitionMonths) / 10_000), basis: "Art. 32-A, I: até 0,75% ao mês sobre o valor atualizado do contrato, da transmissão da posse até a restituição." });
    else pending.push("Fruição (art. 32-A, I): informe há quantos meses o autor está na posse.");
    if (input.lateChargesCents) deductions.push({ label: "Encargos moratórios", cents: input.lateChargesCents, basis: "Art. 32-A, III: encargos das prestações pagas em atraso." });
    if (input.taxesCents) deductions.push({ label: "Tributos, contribuições e tarifas do lote", cents: input.taxesCents, basis: "Art. 32-A, IV (IPTU, tarifas e custas incidentes)." });
    deductions.push(...brokerageDeduction(input, "art_32a"));
    art32 = finish("art_32a", "Art. 32-A da Lei 6.766/79", paid, deductions, pending);
  }

  // 3) Percentual arbitrado pelo advogado.
  const arbitrado = input.arbitratedRetentionBp == null
    ? unavailable("arbitrado", "Percentual arbitrado", "Informe o percentual de retenção que o escritório vai pedir (ex.: 25%).")
    : finish("arbitrado", "Percentual arbitrado", paid, [{ label: `Retenção de ${bpLabel(input.arbitratedRetentionBp)}`, cents: percentOf(paid, input.arbitratedRetentionBp), basis: "Percentual definido pelo advogado sobre os valores pagos." }, ...brokerageDeduction(input, "arbitrado")], []);
  return [contratual, art32, arbitrado];
}

export function bpLabel(basisPoints: number): string { return `${(basisPoints / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`; }

/** Divide em parcelas iguais; a diferença de centavos vai para a última parcela. */
export function splitInstallments(totalCents: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > 240) throw new CalcError("Número de parcelas inválido.");
  const base = Math.floor(totalCents / count);
  const list = Array.from({ length: count }, () => base);
  list[count - 1] += totalCents - base * count;
  return list;
}
