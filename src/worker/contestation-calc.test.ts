import { describe, expect, it } from "vitest";
import {
  CalcError, computeDeadline, correctedCauseValue, daysBetween, exceedsJuizado, financialSummary, isRecess, juizadoCeilingCents, percentOf, restitutionScenarios, splitInstallments,
  type RestitutionInput,
} from "./contestation-calc";

const base = { mode: "next_business_day" as const, days: 15, countType: "uteis" as const, recess: false, extraDays: [] };

describe("prazo da contestação", () => {
  it("conta 15 dias úteis a partir do dia útil seguinte à juntada, pulando feriado nacional (7/9)", () => {
    const result = computeDeadline({ ...base, referenceDate: "2026-09-02" });
    expect(result.start).toBe("2026-09-03");
    expect(result.due).toBe("2026-09-24");
    expect(result.counted).toBe(15);
    expect(result.excluded).toContainEqual({ date: "2026-09-07", reason: "Feriado (nacional ou do Amazonas)" });
  });

  it("modo 'inclusive' começa na própria data e respeita suspensão do juízo e o feriado de 20/11", () => {
    const result = computeDeadline({ ...base, mode: "inclusive", referenceDate: "2026-11-09", extraDays: [{ from: "2026-11-03", to: "2026-11-06", reason: "Semana da conciliação", kind: "suspensao" }] });
    expect(result.start).toBe("2026-11-09");
    expect(result.due).toBe("2026-11-30");
    expect(result.excluded.map((day) => day.date)).toContain("2026-11-20");
  });

  it("feriado local informado pelo advogado também não conta", () => {
    const without = computeDeadline({ ...base, referenceDate: "2026-10-19" });
    const withLocal = computeDeadline({ ...base, referenceDate: "2026-10-19", extraDays: [{ from: "2026-10-21", to: "2026-10-21", reason: "Feriado local do juízo", kind: "feriado" }] });
    expect(daysBetween(without.due, withLocal.due)).toBeGreaterThanOrEqual(1);
    expect(withLocal.excluded).toContainEqual({ date: "2026-10-21", reason: "Feriado local do juízo" });
  });

  it("recesso forense (20/12 a 20/01) suspende a contagem quando ligado", () => {
    expect(isRecess("2026-12-19")).toBe(false);
    expect(isRecess("2026-12-20")).toBe(true);
    expect(isRecess("2027-01-20")).toBe(true);
    expect(isRecess("2027-01-21")).toBe(false);
    const result = computeDeadline({ ...base, referenceDate: "2026-12-15", recess: true });
    expect(result.due).toBe("2027-02-05");
    expect(result.warnings.join(" ")).toMatch(/recesso/i);
    const ignored = computeDeadline({ ...base, referenceDate: "2026-12-15", recess: false });
    expect(ignored.due < result.due).toBe(true);
    expect(ignored.warnings.join(" ")).toMatch(/não foi aplicado/);
  });

  it("dias corridos: o vencimento em fim de semana ou feriado passa para o próximo dia útil", () => {
    const result = computeDeadline({ ...base, countType: "corridos", days: 10, referenceDate: "2026-10-01" });
    expect(result.start).toBe("2026-10-02");
    expect(result.due).toBe("2026-10-13"); // 11/10 domingo, 12/10 feriado nacional
    expect(result.excluded.map((day) => day.reason).join(" ")).toMatch(/prorrogado/);
  });

  it("valida a entrada", () => {
    expect(() => computeDeadline({ ...base, referenceDate: "02/09/2026" })).toThrow(CalcError);
    expect(() => computeDeadline({ ...base, referenceDate: "2026-09-02", days: 0 })).toThrow(/entre 1 e 365/);
    expect(() => computeDeadline({ ...base, referenceDate: "2026-09-02", extraDays: [{ from: "2026-09-10", to: "2026-09-01", reason: "x", kind: "feriado" }] })).toThrow(/Período inválido/);
  });
});

describe("valor da causa e alçada do Juizado", () => {
  it("soma o valor do ato (ou o saldo devedor) aos pedidos indenizatórios, com a versão subsidiária", () => {
    expect(correctedCauseValue({ baseCents: 4_110_747, subsidiaryBaseCents: 5_199_300, requestsCents: [1_000_000, 2_000_000] })).toEqual({ requestsTotalCents: 3_000_000, principalCents: 7_110_747, subsidiaryCents: 8_199_300 });
    expect(correctedCauseValue({ baseCents: 6_840_300, requestsCents: [1_000_000] }).subsidiaryCents).toBeNull();
  });

  it("alçada: 40 salários mínimos", () => {
    expect(juizadoCeilingCents(162_100)).toBe(6_484_000);
    expect(exceedsJuizado(7_110_747, 162_100)).toBe(true);
    expect(exceedsJuizado(6_484_000, 162_100)).toBe(false);
  });
});

describe("quadro financeiro", () => {
  const input = { downPaymentCents: 180_000, totalPaidCents: 3_327_162, paidInstallments: 88, openInstallments: 81, totalInstallments: 169, balanceCents: 4_110_747, lateChargesCents: null, firstOverdueOn: "2026-02-10", lastPaymentOn: "2026-01-12", referenceOn: "2026-04-13", resolutiveDays: 60 };

  it("dias em atraso e cláusula resolutiva (60 dias)", () => {
    const summary = financialSummary(input);
    expect(summary.overdueDays).toBe(62);
    expect(summary.resolutiveClauseReached).toBe(true);
    expect(summary.installmentsAccounted).toBe(169);
    expect(summary.warnings).toEqual([]);
    expect(financialSummary({ ...input, referenceOn: "2026-03-20" }).resolutiveClauseReached).toBe(false);
  });

  it("avisa quando as parcelas não fecham com o contrato", () => {
    expect(financialSummary({ ...input, openInstallments: 80 }).warnings.join(" ")).toMatch(/168.*169|169/);
    expect(financialSummary({ ...input, referenceOn: "2026-01-01" }).overdueDays).toBeNull();
  });
});

describe("restituição", () => {
  const scenario = (over: Partial<RestitutionInput>) => restitutionScenarios({
    paidCents: 2_465_725, contractValueCents: 5_556_335, updatedContractValueCents: null, contractualRetentionBp: 1500, arbitratedRetentionBp: 2500,
    brokerageMode: "none", brokerageCents: null, fruitionMonths: null, lateChargesCents: null, taxesCents: null, ...over,
  });

  it("retenção percentual com arredondamento de centavo para cima", () => {
    expect(percentOf(2_465_725, 1500)).toBe(369_859);
    const [contratual] = scenario({});
    expect(contratual.refundCents).toBe(2_095_866); // R$ 20.958,66
    expect(scenario({ paidCents: 4_108_525, contractualRetentionBp: 1000 })[0].refundCents).toBe(3_697_672);
    expect(scenario({ paidCents: 3_493_877 })[0].refundCents).toBe(2_969_795);
  });

  it("parcelas iguais com a diferença de centavos na última", () => {
    const list = splitInstallments(2_095_866, 15);
    expect(list.slice(0, 14).every((value) => value === 139_724)).toBe(true);
    expect(list[14]).toBe(139_730);
    expect(list.reduce((sum, value) => sum + value, 0)).toBe(2_095_866);
    expect(() => splitInstallments(100, 0)).toThrow(CalcError);
  });

  it("cenários sem dado necessário ficam indisponíveis com o motivo", () => {
    const [contratual, art32, arbitrado] = scenario({ contractualRetentionBp: null, arbitratedRetentionBp: null, contractValueCents: null });
    expect(contratual.available).toBe(false);
    expect(contratual.reason).toMatch(/cláusula/);
    expect(art32.available).toBe(false);
    expect(arbitrado.available).toBe(false);
  });

  it("art. 32-A: limite de 10%, fruição, encargos, tributos e corretagem integrada ao preço", () => {
    const [, art32] = scenario({ fruitionMonths: 20, lateChargesCents: 10_000, taxesCents: 5_000, brokerageMode: "integrada_ao_preco", brokerageCents: 400_000, contractualRetentionBp: null });
    const cents = Object.fromEntries(art32.deductions.map((item) => [item.label.split(" (")[0], item.cents]));
    expect(cents["Cláusula penal e despesas administrativas"]).toBe(555_634); // 10% de R$ 55.563,35
    expect(cents["Fruição do imóvel"]).toBe(833_450); // 0,75% x 20 meses
    expect(art32.deductedCents).toBe(555_634 + 833_450 + 10_000 + 5_000 + 400_000);
    expect(art32.refundCents).toBe(Math.max(0, 2_465_725 - art32.deductedCents));
    expect(art32.pending).toEqual([]);
  });

  it("art. 32-A: sem os meses de posse a fruição fica pendente (não é chutada)", () => {
    const [, art32] = scenario({});
    expect(art32.pending.join(" ")).toMatch(/Fruição/);
    expect(art32.deductions.some((item) => item.label.startsWith("Fruição"))).toBe(false);
    // Retenção contratual menor que o limite de 10%: usa a menor.
    const lower = scenario({ contractualRetentionBp: 500 })[1];
    expect(lower.deductions[0].cents).toBe(percentOf(2_465_725, 500));
  });

  it("corretagem paga a terceiro sai da restituição; paga à requerida não", () => {
    const withThird = scenario({ brokerageMode: "paga_a_terceiro", brokerageCents: 400_000 })[2];
    expect(withThird.deductions.map((item) => item.cents)).toEqual([percentOf(2_465_725, 2500), 400_000]);
    const own = scenario({ brokerageMode: "paga_a_requerida", brokerageCents: 400_000 })[2];
    expect(own.deductions).toHaveLength(1);
  });

  it("a restituição nunca fica negativa", () => {
    const [contratual] = scenario({ paidCents: 100, brokerageMode: "paga_a_terceiro", brokerageCents: 500 });
    expect(contratual.refundCents).toBe(0);
  });
});
