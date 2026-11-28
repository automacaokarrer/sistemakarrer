import { describe, expect, it } from "vitest";
import { regimeOf, suggestRecursalDeadlines } from "./recursal-rules";

const keys = (list: ReturnType<typeof suggestRecursalDeadlines>) => list.map((item) => `${item.key}:${item.days}${item.method === "business" ? "u" : "c"}`);

describe("prazos recursais padrão (sugestão)", () => {
  it("cível: sentença → embargos 5 + apelação 15; acórdão → embargos 5 + REsp/RE 15; monocrática → embargos + agravo interno", () => {
    const civil = { tribunal: "TJAM", classe: "PROCEDIMENTO COMUM CíVEL", courtBody: "5ª Vara Cível" };
    expect(keys(suggestRecursalDeadlines({ ...civil, docKind: "sentenca" }))).toEqual(["embargos_declaracao:5u", "apelacao:15u"]);
    expect(keys(suggestRecursalDeadlines({ ...civil, docKind: "acordao" }))).toEqual(["embargos_declaracao:5u", "recurso_especial:15u"]);
    expect(keys(suggestRecursalDeadlines({ ...civil, docKind: "decisao_monocratica" }))).toEqual(["embargos_declaracao:5u", "agravo_interno:15u"]);
    expect(keys(suggestRecursalDeadlines({ ...civil, docKind: "decisao" }))).toEqual(["embargos_declaracao:5u", "agravo_instrumento:15u"]);
  });

  it("juizado especial usa a Lei 9.099 (recurso inominado 10) e não tem agravo", () => {
    const jec = { tribunal: "TJAM", classe: "PROCEDIMENTO DO JUIZADO ESPECIAL CíVEL", courtBody: "6º Juizado Especial Cível" };
    expect(regimeOf({ ...jec, docKind: "sentenca" })).toBe("juizado");
    expect(keys(suggestRecursalDeadlines({ ...jec, docKind: "sentenca" }))).toEqual(["embargos_declaracao:5u", "recurso_inominado:10u"]);
    expect(keys(suggestRecursalDeadlines({ ...jec, docKind: "decisao" }))).toEqual(["embargos_declaracao:5u"]);
    expect(regimeOf({ docKind: "sentenca", classe: "RECURSO INOMINADO CíVEL", courtBody: "1ª Turma Recursal" })).toBe("juizado");
  });

  it("trabalhista usa a CLT; criminal e atos sem conteúdo decisório não sugerem nada", () => {
    const trt = { tribunal: "TRT11", classe: "AçãO TRABALHISTA - RITO ORDINáRIO", courtBody: "1ª Vara do Trabalho de Manaus" };
    expect(keys(suggestRecursalDeadlines({ ...trt, docKind: "sentenca" }))).toEqual(["embargos_declaracao:5u", "recurso_ordinario:8u"]);
    expect(suggestRecursalDeadlines({ tribunal: "TJAM", classe: "AçãO PENAL DE COMPETêNCIA DO JúRI", docKind: "sentenca" })).toEqual([]);
    expect(suggestRecursalDeadlines({ tribunal: "TJAM", classe: "HABEAS CORPUS CRIMINAL", docKind: "acordao" })).toEqual([]);
    for (const docKind of ["despacho", "ato_ordinatorio", "intimacao", "notificacao", "distribuicao", "ata", "outros"] as const) {
      expect(suggestRecursalDeadlines({ tribunal: "TJAM", classe: "APELAçãO CíVEL", docKind })).toEqual([]);
    }
  });

  it("toda sugestão traz base legal e nasce não validada", () => {
    for (const item of suggestRecursalDeadlines({ tribunal: "TJAM", classe: "PROCEDIMENTO COMUM CíVEL", docKind: "sentenca" })) {
      expect(item.validated).toBe(false);
      expect(item.basis).toMatch(/CPC|CLT|Lei/);
    }
  });
});
