import { describe, expect, it } from "vitest";
import { businessMinutesBetween } from "./business-hours";

/** 2026-12-16 é uma quarta-feira. Horários em UTC: 13:00Z = 09h de Manaus, 21:00Z = 17h. */
describe("tempo de resposta em horário de atendimento", () => {
  it("conta normalmente dentro do expediente", () => {
    expect(businessMinutesBetween("2026-12-16T13:00:00Z", "2026-12-16T14:30:00Z")).toBe(90);
  });

  it("NÃO conta a madrugada: era o erro que inflava a média", () => {
    // Lead chega 22h de terça, respondido 9h30 de quarta: antes dava 11h30, agora dá 30 min de espera real.
    expect(businessMinutesBetween("2026-12-16T02:00:00Z", "2026-12-16T13:30:00Z")).toBe(30);
  });

  it("não conta o tempo depois das 17h nem antes das 9h", () => {
    // 16h30 de quarta até 9h30 de quinta: 30 min no fim do dia + 30 min na abertura.
    expect(businessMinutesBetween("2026-12-16T20:30:00Z", "2026-12-17T13:30:00Z")).toBe(60);
  });

  it("pula o fim de semana inteiro", () => {
    // Sexta 16h30 até segunda 9h30: só os 30 min da sexta e os 30 da segunda.
    expect(businessMinutesBetween("2026-12-18T20:30:00Z", "2026-12-21T13:30:00Z")).toBe(60);
  });

  it("um dia útil fechado vale 8 horas", () => {
    // Quarta 9h até quinta 9h: um expediente inteiro.
    expect(businessMinutesBetween("2026-12-16T13:00:00Z", "2026-12-17T13:00:00Z")).toBe(480);
  });

  it("chegada e resposta fora do expediente dão zero, não um número inventado", () => {
    expect(businessMinutesBetween("2026-12-19T22:00:00Z", "2026-12-20T02:00:00Z")).toBe(0);
  });

  it("devolve null quando falta um lado, a ordem inverte ou o intervalo é absurdo", () => {
    expect(businessMinutesBetween(null, "2026-12-16T13:00:00Z")).toBeNull();
    expect(businessMinutesBetween("2026-12-16T13:00:00Z", null)).toBeNull();
    expect(businessMinutesBetween("2026-12-16T14:00:00Z", "2026-12-16T13:00:00Z")).toBeNull();
    expect(businessMinutesBetween("2020-01-01T13:00:00Z", "2026-12-16T13:00:00Z")).toBeNull();
  });

  it("responder na mesma hora dá zero, não negativo", () => {
    expect(businessMinutesBetween("2026-12-16T14:00:00Z", "2026-12-16T14:00:00Z")).toBe(0);
  });
});
