import { describe, expect, it } from "vitest";
import { matchesSearch } from "./search";

describe("busca por nome/telefone (Chat, Leads, Clientes, Documentos)", () => {
  it("ignora acento e caixa no nome", () => {
    expect(matchesSearch("José da Silva 5592999990000", "jose")).toBe(true);
    expect(matchesSearch("José da Silva 5592999990000", "SILVA")).toBe(true);
    expect(matchesSearch("Conceição Araújo 5592999990000", "conceicao araujo")).toBe(true);
  });

  it("acha telefone mesmo quando a busca tem traço, parênteses ou espaço que o telefone salvo não tem", () => {
    expect(matchesSearch("Maria Souza 5592999990000", "99999-0000")).toBe(true);
    expect(matchesSearch("Maria Souza 5592999990000", "(92) 99999-0000")).toBe(true);
    expect(matchesSearch("Maria Souza 5592999990000", "92 99999 0000")).toBe(true);
  });

  it("string vazia ou só espaços não filtra nada", () => {
    expect(matchesSearch("Maria Souza 5592999990000", "")).toBe(true);
    expect(matchesSearch("Maria Souza 5592999990000", "   ")).toBe(true);
  });

  it("não acha quando realmente não corresponde", () => {
    expect(matchesSearch("Maria Souza 5592999990000", "joao")).toBe(false);
    expect(matchesSearch("Maria Souza 5592999990000", "11111")).toBe(false);
  });
});
