import { describe, expect, it } from "vitest";
import { buildOwnerMessage, isOwnerReportHour, monthStartOf, weekStartOf, type OwnerSnapshot } from "./owner-report";

/** Números reais de produção em 18/12/2026, conferidos no D1. */
const real: OwnerSnapshot = {
  reportDate: "2026-12-18",
  today: { from: "2026-12-18", to: "2026-12-18", byOrigin: [], clients: 0, contracts: 0 },
  week: { from: "2026-12-14", to: "2026-12-18", byOrigin: [{ label: "Tráfego", clients: 1, contracts: 1 }], clients: 1, contracts: 1 },
  month: { from: "2026-12-01", to: "2026-12-18", byOrigin: [{ label: "Tráfego", clients: 7, contracts: 12 }], clients: 7, contracts: 12 },
  legal: { publications: 100, deadlines: 395, dueSoon: 235, newProcesses: 9 },
  team: { created: 35, done: 51, overdue: 34 },
  service: { newLeads: 17, attended: 266, messages: 670, lost: 2 },
  pendingQuantity: [{ client: "HIORAN LINS DE JESUS", origin: "Numero do escritório- Karrer" }, { client: "ROBERTO DA SILVA COSTA", origin: "Tráfego" }],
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

  it("mostra hoje, a semana e o mês até agora, com a origem de cada contrato", () => {
    const message = buildOwnerMessage(real);
    expect(message).toContain("_no mês até agora (desde 01/12)_");
    expect(message).toContain("_na semana (14/12 a 18/12)_");
    expect(message).toContain("Tráfego             12");
    expect(message).toContain("Clientes             7");
    expect(message).toContain("Nenhum               0");
  });

  it("nenhuma linha passa de 32 caracteres (o celular quebraria)", () => {
    for (const line of buildOwnerMessage(real).split("\n")) expect([...line].length).toBeLessThanOrEqual(32);
  });

  it("lista quem está na etapa assinado sem quantidade e avisa que não entra na conta", () => {
    const message = buildOwnerMessage(real);
    expect(message).toContain("HIORAN LINS DE JESUS");
    expect(message).toContain("ROBERTO DA SILVA COSTA");
    expect(message).toContain("_Não entram na contagem._");
  });

  it("omite a seção que não teve movimento nenhum", () => {
    const quiet = buildOwnerMessage({ ...real, legal: { publications: 0, deadlines: 0, dueSoon: 0, newProcesses: 0 }, team: { created: 0, done: 0, overdue: 0 }, service: { newLeads: 0, attended: 0, messages: 0, lost: 0 }, pendingQuantity: [] });
    expect(quiet).not.toContain("JURÍDICO");
    expect(quiet).not.toContain("EQUIPE");
    expect(quiet).not.toContain("CONFERIR");
    expect(quiet).toContain("CONTRATOS ASSINADOS");
  });

  it("soma os números e mostra o total quando há mais de um número de origem", () => {
    const two = buildOwnerMessage({ ...real, month: { from: "2026-12-01", to: "2026-12-18", byOrigin: [{ label: "Tráfego", clients: 7, contracts: 12 }, { label: "Numero do escritório- Karrer", clients: 2, contracts: 3 }], clients: 9, contracts: 15 } });
    expect(two).toContain("Total               15");
    expect(two).toContain("Numero do escritó…   3");
  });

  it("MENSAGEM RENDERIZADA", () => {
    console.log("\n" + buildOwnerMessage(real) + "\n");
    expect(buildOwnerMessage(real)).toContain("PAINEL DO RESPONSÁVEL");
  });
});
