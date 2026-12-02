import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildContestationDocx, buildContestationPdf, buildMemoPdf, numberedHeadings, sectionNotice, type ExportInput } from "./contestation-export";
import { assembleDraft, calcMemo } from "../worker/contestation-draft";
import { emptyContestationData } from "../worker/contestation-data";
import type { ThesisRow } from "../worker/contestation-theses-core";
import type { StyleExample } from "../worker/contestation-style-examples";

/** Caso FICTÍCIO completo, para conferir a peça de ponta a ponta. */
function fixture(): ExportInput {
  const data = emptyContestationData();
  const fields: Record<string, string | number> = {
    "processo.rito": "comum", "processo.cnj": "0000000-00.2026.8.04.0001", "processo.juizo": "Vara Cível Teste", "processo.comarca": "Manaus", "processo.gratuidade": "pedida",
    "partes.autor_nome": "Fulano de Tal", "partes.reus": "Empresa Teste Ltda.", "partes.empreendimento": "Loteamento Teste", "citacao.data_ciencia": "2026-09-02",
    "contrato.data": "2020-01-10", "contrato.numero": "123/2020", "contrato.valor_total": 5_000_000, "financeiro.saldo_devedor": 4_000_000, "financeiro.total_pago": 1_200_000,
  };
  for (const [key, value] of Object.entries(fields)) data.fields[key] = { value, source: null };
  data.requests = [{ text: "Danos morais", valueCents: 1_000_000, source: null }];
  data.calc.restitution.contractualBp = 1500;
  data.strategy.settlement = "Proposta fictícia escrita pelo advogado.";
  data.draft.claude = {
    tempestividade: { text: "A contestação é apresentada dentro do prazo de {{calc.prazo_inicio}} a {{calc.prazo_final}}, na forma do art. 231 do CPC.", sources: [], savedAt: "" },
    sintese_fatos: { text: "O autor {{partes.autor_nome}} afirma ter firmado o contrato nº {{contrato.numero}}, com valor de {{contrato.valor_total}}.\n\nPede a rescisão e danos morais.", sources: [{ fileId: "f1", fileName: "inicial.pdf", page: 2 }], savedAt: "" },
    conclusao_pedidos: { text: "Diante do exposto, requer-se:\n\na) a improcedência dos pedidos;\n\nb) a restituição limitada a {{calc.restituicao_contratual}} (“cláusula contratual”) – nos termos do contrato.", sources: [], savedAt: "" },
  };
  const thesis = (key: string, title: string, body: string, status: ThesisRow["status"]): ThesisRow => ({ id: key, key, scopeRito: "any", scopeEmpreendimento: null, title, body, status, version: 2, reviewedBy: null, reviewedAt: null, source: "manual", updatedAt: "" });
  const theses = [thesis("impugnacao_gratuidade", "Da impugnação à gratuidade", "Impugna-se a gratuidade pedida por {{partes.autor_nome}}, que não comprovou a hipossuficiência.\n\nFaltou [PREENCHER: prova de renda].", "reviewed"), thesis("danos_morais", "Da inexistência de danos morais", "Não há dano moral a indenizar.", "draft")];
  const styles: StyleExample[] = [{ model: 1, rito: "comum", empreendimento: "Loteamento Teste", sections: { enderecamento: "EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO DA {{processo.juizo}}\n\nProcesso n° {{processo.cnj}}", fecho_assinaturas: "Nestes termos,\npede deferimento.\n\n{{processo.comarca}}, [PREENCHER: data da petição]." } }];
  const assembled = assembleDraft({ data, theses, styles });
  return { title: "Contestação — Caso Fictício", subtitle: "teste", sections: assembled.sections, reviewedBy: null, letterhead: null };
}

describe("exportação da minuta", () => {
  it("numera as partes de conteúdo e deixa endereçamento/qualificação/fecho sem número", () => {
    const labels = numberedHeadings(fixture().sections).map((item) => item.label);
    expect(labels[0]).toBeNull();
    expect(labels.filter(Boolean)[0]).toBe("1. DA TEMPESTIVIDADE");
    expect(labels[labels.length - 1]).toBeNull();
    expect(labels.some((label) => label?.includes("IMPUGNAÇÃO À GRATUIDADE"))).toBe(true);
  });

  it("Word: abre como docx válido e traz o texto com os valores do sistema e as marcações", async () => {
    const blob = await buildContestationDocx(fixture());
    const zip = await JSZip.loadAsync(Buffer.from(await blob.arrayBuffer()));
    const xml = await zip.file("word/document.xml")!.async("string");
    const text = xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("1. DA TEMPESTIVIDADE");
    expect(text).toContain("03/09/2026 a 24/09/2026");
    expect(text).toContain("contrato nº 123/2020");
    expect(text).toContain("R$ 50.000,00");
    expect(text).toContain("R$ 10.200,00");
    expect(text).toContain("Fulano de Tal");
    expect(text).toContain("[RASCUNHO — texto da biblioteca ainda NÃO revisado por advogado]"); // danos morais em rascunho
    expect(text).toContain("[PREENCHER: prova de renda]");
    expect(text).toContain("[SEM TEXTO"); // realidade dos fatos ainda não escrita
    expect(xml).toContain("w:highlight"); // pendências em destaque no Word
    expect(Object.keys(zip.files)).toContain("word/header1.xml");
  });

  it("PDF: gera páginas, mantém as marcações e o texto inteiro, sem caractere fora do alfabeto latino", async () => {
    const pdf = buildContestationPdf(fixture());
    const bytes = new Uint8Array(pdf.output("arraybuffer"));
    expect(Buffer.from(bytes.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise;
    let text = "";
    for (let n = 1; n <= doc.numPages; n += 1) text += (await (await doc.getPage(n)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ") + " ";
    text = text.replace(/\s+/g, " ");
    for (const expected of ["DA TEMPESTIVIDADE", "03/09/2026", "R$ 50.000,00", "R$ 10.200,00", "Fulano de Tal", "[RASCUNHO", "PREENCHER: prova de renda", "Proposta fictícia escrita pelo advogado"]) expect(text, expected).toContain(expected);
    mkdirSync("tmp", { recursive: true });
    writeFileSync("tmp/minuta-teste.pdf", bytes);
  });

  it("PDF com o timbrado do escritório e texto longo quebra em várias páginas", async () => {
    const input = fixture();
    const jpg = readFileSync("public/timbrado-karrer-silva.jpg");
    const long = "Parágrafo de teste com texto bem longo para forçar a quebra de página. ".repeat(60);
    input.sections = input.sections.map((section) => section.id === "sintese_fatos" ? { ...section, text: Array.from({ length: 12 }, () => long).join("\n\n") } : section);
    const pdf = buildContestationPdf({ ...input, letterhead: { bytes: new Uint8Array(jpg), dataUrl: `data:image/jpeg;base64,${jpg.toString("base64")}` } });
    expect(pdf.getNumberOfPages()).toBeGreaterThan(5);
    writeFileSync("tmp/minuta-timbrada-teste.pdf", Buffer.from(pdf.output("arraybuffer")));
  });

  it("memória de cálculo em PDF e avisos de seção", () => {
    const data = fixture();
    const memo = calcMemo({ ...emptyContestationData(), fields: { "financeiro.saldo_devedor": { value: 100_000, source: null } } });
    const pdf = buildMemoPdf("Memória de cálculo — Teste", "sub", memo);
    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(sectionNotice(data.sections.find((section) => section.state === "sem_texto")!)).toMatch(/^\[SEM TEXTO/);
    expect(sectionNotice(data.sections.find((section) => section.state === "ok" || section.state === "pendente")!)).toBeNull();
    writeFileSync("tmp/memoria-teste.pdf", Buffer.from(pdf.output("arraybuffer")));
  });
});
