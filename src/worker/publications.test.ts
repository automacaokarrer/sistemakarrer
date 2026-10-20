import { describe, expect, it } from "vitest";
import { addCountedDays, calculateInternalDeadlines, classifyPublicationText, djenItemText, extractDeadline, formatCnj, isBusinessDay, nextBusinessDay, normalizeCnj, publicationSubject } from "./publications";

describe("normalização das publicações judiciais", () => {
  it("normaliza e formata número CNJ", () => {
    const raw = "0001234-56.2026.8.04.0001";
    expect(normalizeCnj(raw)).toBe("00012345620268040001");
    expect(formatCnj("00012345620268040001")).toBe(raw);
  });

  it("recusa identificador que não tem 20 dígitos", () => {
    expect(normalizeCnj("123")).toBeNull();
    expect(formatCnj("123")).toBe("123");
  });

  it("identifica prazo expresso sem confirmar a validade jurídica", () => {
    expect(extractDeadline("Intime-se a parte para manifestação no prazo de 10 dias úteis.")).toMatchObject({ days: 10, method: "business" });
    expect(extractDeadline("O pagamento deverá ocorrer em 5 dias corridos.")).toMatchObject({ days: 5, method: "calendar" });
    expect(extractDeadline("A parte deverá se manifestar em 15 (quinze) dias úteis.")).toMatchObject({ days: 15, method: "business" });
    expect(extractDeadline("Cumpra-se em 1 dia útil.")).toMatchObject({ days: 1, method: "business" });
    expect(extractDeadline("Texto sem prazo")).toBeNull();
  });

  it("lê o campo de teor usado pela resposta real do DJEN", () => {
    expect(djenItemText({ texto: "<p>Intimação&nbsp;para manifestação.</p>" })).toBe("Intimação para manifestação.");
  });

  it("classifica o assunto jurídico em vez de deixar tudo como publicação genérica", () => {
    expect(classifyPublicationText("Ficam apresentadas contrarrazões no prazo legal.")).toBe("Contrarrazões");
    expect(classifyPublicationText("O pagamento deverá ser comprovado nos autos.")).toBe("Pagamento");
    expect(classifyPublicationText("Designada audiência de conciliação.")).toBe("Audiência");
    expect(publicationSubject("Outra publicação", "Intimação para manifestação", "Intimação")).toBe("Manifestação");
  });
});

describe("motor operacional de datas", () => {
  it("pula fim de semana e feriado informado", () => {
    expect(isBusinessDay("2026-10-17")).toBe(false);
    expect(nextBusinessDay("2026-10-16")).toBe("2026-10-19");
    expect(nextBusinessDay("2026-10-19", new Set(["2026-10-20"]))).toBe("2026-10-21");
  });

  it("conta dias úteis e corridos a partir do primeiro dia contado", () => {
    expect(addCountedDays("2026-10-19", 5, "business")).toBe("2026-10-23");
    expect(addCountedDays("2026-10-19", 5, "calendar")).toBe("2026-10-23");
    expect(addCountedDays("2026-10-19", 5, "business", new Set(["2026-10-21"]))).toBe("2026-10-26");
  });

  it("calcula metas internas separadas do vencimento legal sugerido", () => {
    expect(calculateInternalDeadlines("2026-10-19", 10, "business")).toEqual({ ideal: "2026-10-21", critical: "2026-10-28", legal: "2026-10-30" });
  });

  it("mantém o prazo ideal pelo menos 5 dias úteis antes do fatal", () => {
    expect(calculateInternalDeadlines("2026-10-16", 5, "business")).toEqual({ ideal: "2026-10-13", critical: "2026-10-20", legal: "2026-10-22" });
  });
});
