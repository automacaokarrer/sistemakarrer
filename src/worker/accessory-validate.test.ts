import { describe, expect, it } from "vitest";
import { isValidCnj, isValidCnpj, isValidCpf, isValidIsoDate, validateExtraction } from "./accessory-validate";

describe("validações da extração da Assessoria", () => {
  it("valida CPF e CNPJ pelos dígitos verificadores", () => {
    expect(isValidCpf("111.444.777-35")).toBe(true);
    expect(isValidCpf("111.444.777-36")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11.222.333/0001-82")).toBe(false);
  });

  it("valida o número CNJ pelo módulo 97", () => {
    // 0001234-55.2020.8.04.0001: DD calculado = 98 - (000123420208040001 00 mod 97)
    const base = "00012342020804" + "0001" + "00";
    let rest = 0;
    for (const c of `0001234${"2020"}${"804"}${"0001"}00`) rest = (rest * 10 + Number(c)) % 97;
    const dd = String(98 - rest).padStart(2, "0");
    const cnj = `0001234-${dd}.2020.8.04.0001`;
    expect(base.length).toBeGreaterThan(0);
    expect(isValidCnj(cnj)).toBe(true);
    expect(isValidCnj(`0001234-${dd === "10" ? "11" : "10"}.2020.8.04.0001`)).toBe(false);
    expect(isValidCnj("123")).toBe(false);
  });

  it("valida datas reais", () => {
    expect(isValidIsoDate("2026-02-28")).toBe(true);
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("1900-01-01")).toBe(false);
  });

  it("rebaixa a confiança dos campos reprovados e lista os alertas", () => {
    const payload = { cnjNumber: "0001234-00.2020.8.04.0001", cnjConfianca: "high", parte: { cpfCnpj: "11144477736" }, parteConfianca: "high", valor: -5, valorConfianca: "high", dataVencimento: "2026-13-01" };
    const issues = validateExtraction(payload);
    expect(issues.map((issue) => issue.field).sort()).toEqual(["cnj_number", "cpf_cnpj", "data_vencimento", "valor"]);
    expect(payload).toMatchObject({ cnjConfianca: "low", parteConfianca: "low", valorConfianca: "low" });
  });
});
