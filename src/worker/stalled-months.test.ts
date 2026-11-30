import { describe, expect, it } from "vitest";
import { monthsAndDays, stalledText } from "./controladoria-stalled";

describe("tempo parado em meses e dias", () => {
  it("converte pelo calendário e escreve em português", () => {
    // O caso da tela: última movimentação 23/09/2020; hoje 30/11/2026 (2259 dias).
    expect(monthsAndDays("2020-09-23", "2026-11-30")).toEqual({ months: 74, days: 7 });
    expect(stalledText(74, 7)).toBe("74 meses e 7 dias");
    expect(monthsAndDays("2026-11-01", "2026-11-30")).toEqual({ months: 0, days: 29 });
    expect(stalledText(0, 29)).toBe("29 dias");
    expect(monthsAndDays("2026-10-30", "2026-11-30")).toEqual({ months: 1, days: 0 });
    expect(stalledText(1, 0)).toBe("1 mês");
    expect(stalledText(1, 1)).toBe("1 mês e 1 dia");
    expect(monthsAndDays("2026-01-31", "2026-03-01")).toEqual({ months: 1, days: 1 }); // fevereiro curto: marco em 28/02
    expect(monthsAndDays("2026-11-30", "2026-11-30")).toEqual({ months: 0, days: 0 });
  });
});
