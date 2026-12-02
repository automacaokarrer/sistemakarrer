import { describe, expect, it } from "vitest";
import { averageDaysToFile, averageLabel, dayLabel, daysToFile, manausDay, waitingDays, type TimingReferral } from "./legal-timing";

const filed = (createdAt: string, filedOn: string | null, filedAt: string | null = null): TimingReferral => ({ status: "filed", createdAt, filedOn, filedAt });

describe("tempo entre assinatura e protocolo", () => {
  it("usa o calendário de Manaus (UTC-4) e aceita carimbo do banco com ou sem Z", () => {
    expect(manausDay("2026-11-26T02:30:00.000Z")).toBe("2026-11-25"); // 22h30 de 25/11 em Manaus
    expect(manausDay("2026-11-26 14:00:00")).toBe("2026-11-26");
    expect(manausDay(null)).toBeNull();
    expect(manausDay("lixo")).toBeNull();
  });

  it("conta os dias da assinatura até o protocolo; protocolo antes da assinatura não vira número", () => {
    expect(daysToFile(filed("2026-11-24T15:00:00Z", "2026-11-27"))).toBe(3);
    expect(daysToFile(filed("2026-11-27T15:00:00Z", "2026-11-27"))).toBe(0);
    expect(daysToFile(filed("2026-11-28T15:00:00Z", "2026-11-27"))).toBeNull();
    expect(daysToFile(filed("2026-11-24T15:00:00Z", null, "2026-11-30T12:00:00Z"))).toBe(6); // sem a data informada usa o dia em que o status mudou
    expect(daysToFile({ status: "pending", createdAt: "2026-11-24T15:00:00Z", filedOn: null, filedAt: null })).toBeNull();
  });

  it("pendente: há quantos dias aguarda; média só dos protocolados válidos", () => {
    expect(waitingDays({ status: "pending", createdAt: "2026-11-24T15:00:00Z", filedOn: null, filedAt: null }, "2026-11-30")).toBe(6);
    expect(waitingDays(filed("2026-11-24T15:00:00Z", "2026-11-27"), "2026-11-30")).toBeNull();
    const avg = averageDaysToFile([filed("2026-11-24T15:00:00Z", "2026-11-27"), filed("2026-11-24T15:00:00Z", "2026-11-25"), filed("2026-11-30T15:00:00Z", "2026-11-27")]);
    expect(avg).toEqual({ average: 2, count: 2 });
    expect(averageDaysToFile([])).toBeNull();
    expect(dayLabel(0)).toBe("no mesmo dia"); expect(dayLabel(1)).toBe("1 dia"); expect(dayLabel(5)).toBe("5 dias");
    expect(averageLabel(2.25)).toBe("2,3 dias"); expect(averageLabel(1)).toBe("1 dia");
  });
});
