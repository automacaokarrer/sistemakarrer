import { describe, expect, it } from "vitest";
import { legalTextParagraphs } from "./legal-text";

describe("texto da intimação formatado", () => {
  it("decodifica entidades HTML e repara acentos", () => {
    expect(legalTextParagraphs("PODER JUDICI&Aacute;RIO &ordf; sess&atilde;o &ndash; Distribui&ccedil;&atilde;o")).toEqual(["PODER JUDICIÁRIO ª sessão – Distribuição"]);
  });

  it("recupera letras perdidas (léxico geral) e marca só o que não conhece, sem símbolos estranhos", () => {
    const text = legalTextParagraphs("A Secretaria de Distribuiï¿½ï¿½o do Tribunal de Justiï¿½a informa; ï¿½nico; cï¿½digo; xï¿½yzw")[0];
    expect(text).toContain("Distribuição");
    expect(text).toContain("Justiça");
    expect(text).toContain("único");
    expect(text).toContain("código");
    expect(text).toContain("x[?]yzw"); // fora do léxico: não inventa letra
    expect(text).not.toMatch(/ï¿½|�/);
  });

  it("remove o CSS que vem antes do texto e normaliza espaços e quebras de linha", () => {
    const raw = "body{ padding: 10px; font-family: Times New Roman; font-size:13pt }; #divHeader{ line-height:25px }\r\nPROCEDIMENTO  DO JUIZADO\r\n\r\n\r\n\r\nAUTOR : MARIA   SILVA";
    expect(legalTextParagraphs(raw)).toEqual(["PROCEDIMENTO DO JUIZADO", "AUTOR : MARIA SILVA"]);
  });

  it("separa em parágrafos o texto corrido de uma linha só", () => {
    const raw = "SENTENÇA Trata-se de ação de indenização. " + "Relatório curto da causa. ".repeat(20) + "Ante o exposto, JULGO PROCEDENTE o pedido. Publique-se. Intime-se.";
    const paragraphs = legalTextParagraphs(raw);
    expect(paragraphs.length).toBeGreaterThanOrEqual(3);
    expect(paragraphs.some((paragraph) => paragraph.startsWith("Ante o exposto"))).toBe(true);
    expect(paragraphs.some((paragraph) => paragraph.startsWith("Publique-se"))).toBe(true);
  });

  it("não devolve nada para texto vazio", () => {
    expect(legalTextParagraphs("")).toEqual([]);
    expect(legalTextParagraphs(null)).toEqual([]);
    expect(legalTextParagraphs("   \n  ")).toEqual([]);
  });
});
