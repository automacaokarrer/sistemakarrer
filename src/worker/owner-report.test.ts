import { describe, expect, it } from "vitest";
import { buildOwnerMessage, isOwnerReportHour, monthStartOf, weekStartOf, type OwnerSnapshot } from "./owner-report";

/** Números reais de produção em 18/12/2026, conferidos um a um no D1. */
const real: OwnerSnapshot = {
  reportDate: "2026-12-18",
  today: { from: "2026-12-18", to: "2026-12-18", byOrigin: [], clients: 0, contracts: 0, pending: 0 },
  week: { from: "2026-12-14", to: "2026-12-18", byOrigin: [{ label: "Tráfego", clients: 1, contracts: 1, pending: 0 }], clients: 1, contracts: 1, pending: 0 },
  month: { from: "2026-12-01", to: "2026-12-18", byOrigin: [{ label: "Tráfego", clients: 7, contracts: 12, pending: 0 }], clients: 7, contracts: 12, pending: 0 },
  allTime: { from: "2020-01-01", to: "2026-12-18", byOrigin: [{ label: "Tráfego", clients: 47, contracts: 60, pending: 1 }], clients: 47, contracts: 60, pending: 1 },
  legal: { publications: 100, deadlines: 395, dueSoon: 235, newProcesses: 9 },
  team: { created: 35, done: 51, overdue: 34 },
  service: { newLeads: 17, attended: 266, messages: 670, lost: 2 },
  pendingQuantity: [{ client: "ROBERTO DA SILVA COSTA", origin: "Tráfego", day: "2026-10-16" }],
};

describe("painel do responsável", () => {
  it("dispara às 18h de Manaus e em nenhuma outra hora", () => {
    expect(isOwnerReportHour(new Date("2026-12-18T22:00:00.000Z"))).toBe(true);
    expect(isOwnerReportHour(new Date("2026-12-18T21:00:00.000Z"))).toBe(false);
    expect(isOwnerReportHour(new Date("2026-12-18T23:00:00.000Z"))).toBe(false);
  });

  it("começa a semana na segunda e o mês no dia 1", () => {
    expect(weekStartOf("2026-12-18")).toBe("2026-12-14");
    expect(weekStartOf("2026-12-14")).toBe("2026-12-14");
    expect(monthStartOf("2026-12-18")).toBe("2026-12-01");
  });

  it("mostra hoje, a semana, o mês e o total desde o início", () => {
    const message = buildOwnerMessage(real);
    expect(message).toContain("_na semana (14/12 a 18/12)_");
    expect(message).toContain("_no mês até agora (desde 01/12)_");
    expect(message).toContain("_desde o início do sistema_");
    expect(message).toContain("Tráfego             12");
    expect(message).toContain("Tráfego             60");
    expect(message).toContain("Nenhum               0");
  });

  it("DOIS VALORES: mostra o confirmado e o mínimo real quando falta quantidade", () => {
    const message = buildOwnerMessage(real);
    expect(message).toContain("Sem quantidade      +1");
    expect(message).toContain("Mínimo real         61");
    // No mês não falta ninguém, então não inventa as linhas lá.
    expect(message.split("_no mês até agora")[1].split("_desde o início")[0]).not.toContain("Mínimo real");
  });

  it("não mostra o mínimo quando toda quantidade foi informada", () => {
    const completo = buildOwnerMessage({ ...real, allTime: { ...real.allTime, pending: 0 }, pendingQuantity: [] });
    expect(completo).not.toContain("Sem quantidade");
    expect(completo).not.toContain("Mínimo real");
    expect(completo).not.toContain("FALTA A QUANTIDADE");
  });

  it("nenhuma linha passa de 32 caracteres (o celular quebraria)", () => {
    for (const line of buildOwnerMessage(real).split("\n")) expect([...line].length).toBeLessThanOrEqual(32);
  });

  it("diz quem está sem quantidade e avisa que contou 1 para cada", () => {
    const message = buildOwnerMessage(real);
    expect(message).toContain("ROBERTO DA SILVA COSTA");
    expect(message).toContain("_Contei 1 para cada. Pode ser_");
  });

  it("omite a seção que não teve movimento nenhum", () => {
    const quiet = buildOwnerMessage({ ...real, legal: { publications: 0, deadlines: 0, dueSoon: 0, newProcesses: 0 }, team: { created: 0, done: 0, overdue: 0 }, service: { newLeads: 0, attended: 0, messages: 0, lost: 0 }, pendingQuantity: [] });
    expect(quiet).not.toContain("JURÍDICO");
    expect(quiet).not.toContain("EQUIPE");
    expect(quiet).toContain("CONTRATOS ASSINADOS");
  });

  it("soma e rotula o confirmado quando há mais de um número de origem", () => {
    const two = buildOwnerMessage({ ...real, month: { from: "2026-12-01", to: "2026-12-18", byOrigin: [{ label: "Tráfego", clients: 7, contracts: 12, pending: 0 }, { label: "Numero do escritório- Karrer", clients: 2, contracts: 3, pending: 0 }], clients: 9, contracts: 15, pending: 0 } });
    expect(two).toContain("Confirmado          15");
    expect(two).toContain("Numero do escritó…   3");
  });

  it("MENSAGEM RENDERIZADA", () => {
    console.log("\n" + buildOwnerMessage(real) + "\n");
    expect(buildOwnerMessage(real)).toContain("PAINEL DO RESPONSÁVEL");
  });
});
