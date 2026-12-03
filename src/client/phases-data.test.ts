import { describe, expect, it } from "vitest";
import { fillFromChat, type ClientPhaseRow } from "../shared/journey";
import { matchesClient, movedIn, series, totals } from "./phases-data";

const client = (name: string, origin: "karrer" | "traffic", dates: ClientPhaseRow["dates"], contracts = 0): ClientPhaseRow => ({ conversationId: name, contactId: name, name, phone: "5592991234567", origin, lost: false, phase: "entry", since: null, dates, contracts, processes: 0, attendant: "Ana", filingOwner: null });
const list = [client("João da Conceição", "karrer", { entry: "2026-11-05T14:00:00Z", contract_signed: "2026-12-01T14:00:00Z" }, 3), client("Maria", "traffic", { entry: "2026-12-02T02:00:00Z" })];

describe("fases dos clientes: busca, período e gráficos", () => {
  it("busca sem acento, em qualquer ordem e por telefone com máscara", () => {
    expect(matchesClient(list[0], "conceicao joao")).toBe(true);
    expect(matchesClient(list[0], "(92) 99123-4567")).toBe(true);
    expect(matchesClient(list[0], "pedro")).toBe(false);
  });
  it("conta no dia de Manaus, soma contratos e separa por origem", () => {
    expect(movedIn(list[1], { year: "2026", month: "12", day: "01" })).toBe(true); // 02:00 UTC = dia 1 em Manaus
    expect(totals(list, "karrer", { year: "2026", month: "12", day: "" })).toEqual({ leads: 0, signedClients: 1, contracts: 3, fromPeriodLeadsSigned: 0 });
    expect(series(list, "contracts", { year: "", month: "", day: "" })).toEqual([{ key: "2026-12", label: "dez/26", traffic: 0, karrer: 3 }]);
  });
  it("chat só preenche etapa que ficou para trás; nunca avança o cliente", () => {
    const signed: ClientPhaseRow["dates"] = { entry: "2026-12-01T10:00:00Z", contract_signed: "2026-12-02T17:00:00Z" };
    expect(fillFromChat(signed, { contract_sent: "2026-12-02T16:25:00Z", documents: "2026-12-01T13:21:00Z" }).sort()).toEqual(["contract_sent", "documents"]);
    const fresh: ClientPhaseRow["dates"] = { entry: "2026-12-01T10:00:00Z" };
    expect(fillFromChat(fresh, { documents: "2026-12-01T13:21:00Z" })).toEqual([]);
  });
});
