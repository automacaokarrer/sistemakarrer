import { describe, expect, it } from "vitest";
import { WEEKEND_AUTO_REPLY_TEXT, weekendKeyForManaus } from "./luna-weekend";

describe("resposta de fim de semana da Luna", () => {
  it("identifica sábado e domingo no horário de Manaus", () => {
    expect(weekendKeyForManaus(new Date("2026-10-17T15:00:00.000Z"))).toBe("2026-10-17");
    expect(weekendKeyForManaus(new Date("2026-10-18T15:00:00.000Z"))).toBe("2026-10-17");
    expect(weekendKeyForManaus(new Date("2026-10-19T15:00:00.000Z"))).toBeNull();
  });

  it("informa o horário de atendimento e pede a dúvida do cliente", () => {
    expect(WEEKEND_AUTO_REPLY_TEXT).toContain("segunda a sexta");
    expect(WEEKEND_AUTO_REPLY_TEXT).toContain("09h às 17h");
    expect(WEEKEND_AUTO_REPLY_TEXT.toLowerCase()).toContain("deixe sua dúvida");
  });
});
