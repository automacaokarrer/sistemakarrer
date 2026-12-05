// Exportação da minuta de contestação: Word editável (.docx) e PDF no papel timbrado, mais a memória de cálculo (anexo em PDF).
// Tudo montado no navegador a partir das seções já resolvidas (valores vindos dos campos conferidos e do cálculo).

import { jsPDF } from "jspdf";
import type { DraftSection, MemoBlock } from "../worker/contestation-draft";
import { pdfSafeText } from "./publication-report-pdf";

export interface Letterhead { bytes: Uint8Array; dataUrl: string }
export interface ExportInput { title: string; subtitle: string; sections: DraftSection[]; reviewedBy: string | null; letterhead: Letterhead | null; unchecked?: boolean }

const MARKER = /(\[(?:PREENCHER|RASCUNHO|SEM TEXTO|TEXTO-BASE)[^\]]*\])/;

/** Texto de aviso que abre uma seção que ainda não é "final". */
export function sectionNotice(section: DraftSection): string | null {
  if (section.state === "sem_texto") return `[SEM TEXTO — ${section.warning ?? "preencher esta parte"}]`;
  if (section.state === "rascunho") return section.block ? "[RASCUNHO — texto da biblioteca ainda NÃO revisado por advogado]" : "[TEXTO-BASE DO MODELO — conferir e ajustar ao caso]";
  return null;
}

/** Cabeçalho numerado: partes de forma (endereçamento, qualificação, fecho) não levam número. */
export function numberedHeadings(sections: DraftSection[]): Array<{ section: DraftSection; label: string | null }> {
  let counter = 0;
  return sections.map((section) => {
    if (!section.numbered) return { section, label: null };
    counter += 1;
    return { section, label: `${counter}. ${section.heading}` };
  });
}

export async function loadLetterhead(): Promise<Letterhead | null> {
  try {
    const response = await fetch("/timbrado-karrer-silva.jpg");
    if (!response.ok || !(response.headers.get("content-type") ?? "").startsWith("image/")) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { bytes, dataUrl: `data:image/jpeg;base64,${btoa(binary)}` };
  } catch { return null; }
}

const paragraphsOf = (text: string): string[] => text.split(/\n\s*\n/).map((block) => block.replace(/\n/g, " ").replace(/[ \t]+/g, " ").trim()).filter(Boolean);
const linesOf = (text: string): string[] => text.split("\n").map((line) => line.trim());

// ---------------------------------------------------------------- Word

export async function buildContestationDocx(input: ExportInput): Promise<Blob> {
  const docx = await import("docx");
  const { Document, Packer, Paragraph, TextRun, AlignmentType, Header, ImageRun, HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom, Footer, PageNumber } = docx;
  const FONT = "Times New Roman";
  const runs = (text: string, bold = false) => text.split(MARKER).filter((part) => part !== "").map((part) => MARKER.test(part)
    ? new TextRun({ text: part, bold: true, font: FONT, size: 24, highlight: "yellow" })
    : new TextRun({ text: part, bold, font: FONT, size: 24 }));
  const children: InstanceType<typeof Paragraph>[] = [];
  if (input.unchecked) children.push(new Paragraph({ children: runs("[RASCUNHO — dados não conferidos pelo advogado]", true), spacing: { after: 200 } }));
  for (const { section, label } of numberedHeadings(input.sections)) {
    if (label) children.push(new Paragraph({ children: [new TextRun({ text: label, bold: true, font: FONT, size: 24 })], spacing: { before: 280, after: 160 }, alignment: AlignmentType.LEFT, keepNext: true }));
    const notice = sectionNotice(section);
    if (notice) children.push(new Paragraph({ children: runs(notice), spacing: { after: 120 } }));
    if (section.state === "sem_texto") continue;
    if (!section.numbered) {
      // Endereçamento, qualificação e fecho: preserva as quebras de linha do texto.
      const blocks = section.text.split(/\n\s*\n/);
      for (const block of blocks) children.push(new Paragraph({ children: linesOf(block).flatMap((line, index) => [...(index ? [new TextRun({ break: 1, font: FONT, size: 24 })] : []), ...runs(line)]), alignment: section.id === "fecho_assinaturas" ? AlignmentType.LEFT : AlignmentType.JUSTIFIED, spacing: { after: 160, line: 360 } }));
    } else {
      for (const paragraph of paragraphsOf(section.text)) children.push(new Paragraph({ children: runs(paragraph), alignment: AlignmentType.JUSTIFIED, spacing: { after: 160, line: 360 }, indent: { firstLine: 709 } }));
    }
  }
  const headerChildren = input.letterhead ? [new Paragraph({ children: [new ImageRun({
    type: "jpg", data: input.letterhead.bytes, transformation: { width: 794, height: 1123 },
    floating: { horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 }, verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 }, behindDocument: true, allowOverlap: true },
  })] })] : [new Paragraph({ children: [] })];
  const document = new Document({
    creator: "Karrer & Silva Advocacia", title: input.title, description: input.subtitle,
    styles: { default: { document: { run: { font: FONT, size: 24 } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 2495, bottom: 1700, left: 1701, right: 1134, header: 0, footer: 700 } } },
      headers: { default: new Header({ children: headerChildren }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18 })] })] }) },
      children,
    }],
  });
  return Packer.toBlob(document);
}

/** Word da peça inteira escrita pelo Claude: títulos em negrito, parágrafos justificados, papel timbrado em todas as folhas. */
export async function buildPieceDocx(title: string, sections: Array<{ titulo: string; texto: string }>, letterhead: Letterhead | null): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, AlignmentType, Header, ImageRun, HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom, Footer, PageNumber } = await import("docx");
  const FONT = "Times New Roman";
  const run = (text: string, bold = false) => new TextRun({ text: text.replace(/\*\*/g, ""), bold, font: FONT, size: 24 });
  const children: InstanceType<typeof Paragraph>[] = [];
  for (const section of sections) {
    if (section.titulo) children.push(new Paragraph({ children: [run(section.titulo, true)], spacing: { before: 280, after: 160 }, keepNext: true }));
    for (const block of section.texto.split(/\n\s*\n/)) {
      const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
      if (!lines.length) continue;
      // Citação longa começa com ">": recuada, em itálico. Blocos com várias linhas curtas (endereçamento, fecho) mantêm as quebras.
      if (lines[0].startsWith(">")) { children.push(new Paragraph({ children: [new TextRun({ text: lines.map((line) => line.replace(/^>\s?/, "")).join(" "), italics: true, font: FONT, size: 21 })], alignment: AlignmentType.JUSTIFIED, indent: { left: 2268 }, spacing: { after: 160 } })); continue; }
      const short = lines.length > 1 && lines.every((line) => line.length < 90);
      children.push(new Paragraph({
        children: short ? lines.flatMap((line, index) => [...(index ? [new TextRun({ break: 1 })] : []), run(line)]) : [run(lines.join(" "))],
        alignment: short ? AlignmentType.LEFT : AlignmentType.JUSTIFIED, spacing: { after: 160, line: 360 }, indent: short || !section.titulo ? undefined : { firstLine: 709 },
      }));
    }
  }
  const header = letterhead ? [new Paragraph({ children: [new ImageRun({
    type: "jpg", data: letterhead.bytes, transformation: { width: 794, height: 1123 },
    floating: { horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 }, verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 }, behindDocument: true, allowOverlap: true },
  })] })] : [new Paragraph({ children: [] })];
  return Packer.toBlob(new Document({
    creator: "Karrer & Silva Advocacia", title,
    styles: { default: { document: { run: { font: FONT, size: 24 } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 2495, bottom: 1700, left: 1701, right: 1134, header: 0, footer: 700 } } },
      headers: { default: new Header({ children: header }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18 })] })] }) },
      children,
    }],
  }));
}

// ---------------------------------------------------------------- PDF (timbrado)

const A4_W = 210, A4_H = 297;
const MARGIN_L = 30, MARGIN_R = 18, TOP = 46, BOTTOM_LIMIT = A4_H - 34;

export function buildContestationPdf(input: ExportInput): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: pdfSafeText(input.title), author: "Karrer & Silva Advocacia", subject: pdfSafeText(input.subtitle) });
  const width = A4_W - MARGIN_L - MARGIN_R;
  const paint = () => { if (input.letterhead) { try { doc.addImage(input.letterhead.dataUrl, "JPEG", 0, 0, A4_W, A4_H, undefined, "FAST"); } catch { /* sem timbrado, segue */ } } };
  paint();
  let y = TOP;
  let inMarker = false;
  const ensure = (height: number) => { if (y + height > BOTTOM_LIMIT) { doc.addPage(); paint(); y = TOP; } };
  const LINE = 5.6;

  /** Escreve uma linha com os marcadores ([PREENCHER...], [RASCUNHO...]) em negrito vermelho, mesmo quando o marcador quebra de linha. */
  const writeLine = (line: string, x: number) => {
    let cursor = x;
    for (const part of line.split(/(\[(?:PREENCHER|RASCUNHO|SEM TEXTO|TEXTO-BASE)|\])/)) {
      if (part === "") continue;
      if (/^\[(?:PREENCHER|RASCUNHO|SEM TEXTO|TEXTO-BASE)/.test(part)) inMarker = true;
      doc.setFont("times", inMarker ? "bold" : "normal");
      if (inMarker) doc.setTextColor(170, 50, 30); else doc.setTextColor(30, 30, 30);
      doc.text(part, cursor, y); cursor += doc.getTextWidth(part);
      if (part === "]") inMarker = false;
    }
  };

  const writeBlock = (text: string, options: { x?: number; indent?: number; bold?: boolean; gapAfter?: number } = {}) => {
    const x = options.x ?? MARGIN_L;
    doc.setFont("times", options.bold ? "bold" : "normal"); doc.setFontSize(11.5);
    const lines = doc.splitTextToSize(pdfSafeText(text), width - (x - MARGIN_L)) as string[];
    lines.forEach((line, index) => {
      ensure(LINE);
      if (options.bold) { doc.setFont("times", "bold"); doc.setTextColor(30, 30, 30); doc.text(line, x, y); } else writeLine(line, x + (index === 0 ? options.indent ?? 0 : 0));
      y += LINE;
    });
    y += options.gapAfter ?? 2;
  };

  doc.setFontSize(11.5);
  for (const { section, label } of numberedHeadings(input.sections)) {
    if (label) { ensure(LINE * 3); y += 3; writeBlock(label, { bold: true, gapAfter: 1 }); }
    const notice = sectionNotice(section);
    if (notice) { inMarker = false; writeBlock(notice, { gapAfter: 1 }); }
    if (section.state === "sem_texto") continue;
    if (!section.numbered) for (const block of section.text.split(/\n\s*\n/)) { for (const line of linesOf(block)) { if (line) writeBlock(line, { gapAfter: 0 }); } y += 3; }
    else for (const paragraph of paragraphsOf(section.text)) { inMarker = false; writeBlock(paragraph, { indent: 12, gapAfter: 3 }); }
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page); doc.setFont("times", "normal"); doc.setFontSize(8.5); doc.setTextColor(90, 90, 90);
    doc.text(`${page} / ${pages}`, A4_W / 2, A4_H - 33, { align: "center" });
  }
  return doc;
}

// ---------------------------------------------------------------- Memória de cálculo (anexo, sem timbrado)

export function buildMemoPdf(title: string, subtitle: string, blocks: MemoBlock[]): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: pdfSafeText(title), author: "Karrer & Silva Advocacia" });
  const M = 16, W = A4_W - M * 2;
  let y = 18;
  const ensure = (h: number) => { if (y + h > A4_H - 16) { doc.addPage(); y = 18; } };
  doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.setTextColor(33, 26, 20); doc.text(pdfSafeText(title), M, y); y += 6;
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(100, 90, 80); doc.text(doc.splitTextToSize(pdfSafeText(subtitle), W) as string[], M, y); y += 9;
  for (const block of blocks) {
    ensure(14);
    doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(33, 26, 20); doc.text(pdfSafeText(block.heading), M, y);
    doc.setDrawColor(201, 151, 47); doc.setLineWidth(0.5); doc.line(M, y + 1.8, M + W, y + 1.8); y += 7;
    for (const [label, value] of block.rows) {
      doc.setFontSize(9.5);
      const labelLines = doc.splitTextToSize(pdfSafeText(label), W * 0.52) as string[];
      const valueLines = doc.splitTextToSize(pdfSafeText(value), W * 0.46) as string[];
      const height = Math.max(labelLines.length, valueLines.length) * 4.4 + 1.2;
      ensure(height);
      doc.setFont("helvetica", value ? "normal" : "bold"); doc.setTextColor(60, 50, 40); doc.text(labelLines, M, y + 3);
      doc.setFont("helvetica", "bold"); doc.setTextColor(33, 26, 20); doc.text(valueLines, M + W, y + 3, { align: "right" });
      y += height;
    }
    for (const note of block.notes) {
      doc.setFont("helvetica", "italic"); doc.setFontSize(8.5); doc.setTextColor(120, 70, 20);
      const lines = doc.splitTextToSize(pdfSafeText(note), W) as string[];
      ensure(lines.length * 4 + 1);
      doc.text(lines, M, y + 3); y += lines.length * 4 + 1.5;
    }
    y += 5;
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) { doc.setPage(page); doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(120, 110, 100); doc.text(`Memória de cálculo · valores sugeridos pelo sistema até a validação do advogado · página ${page} de ${pages}`, M, A4_H - 8); }
  return doc;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
