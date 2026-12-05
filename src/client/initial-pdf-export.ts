// PDF da petição inicial como ARQUIVO (sem janela de impressão): lê a petição já montada na tela e desenha no papel timbrado.
import { jsPDF } from "jspdf";
import type { Letterhead } from "./contestation-export";
import { pdfSafeText } from "./publication-report-pdf";

const A4_W = 210, A4_H = 297, MARGIN = 20, TOP = 44, BOTTOM = A4_H - 30;
const WIDTH = A4_W - MARGIN * 2;
const PT = 0.3528;

export interface Run { text: string; bold: boolean; italic: boolean; underline: boolean }
interface Word { parts: Run[]; width: number; breakAfter?: boolean }
interface BlockStyle { size: number; indent?: number; align?: "justify" | "left" | "center"; italic?: boolean; bold?: boolean; leading?: number; boxed?: boolean; before?: number; after?: number; keepNext?: boolean }

/** Texto do elemento em trechos com negrito, itálico, sublinhado; <br> vira quebra de linha ("\n"). */
function runsOf(node: Node, style: Omit<Run, "text">, out: Run[] = []): Run[] {
  if (node.nodeType === Node.TEXT_NODE) { if (node.textContent) out.push({ ...style, text: node.textContent.replace(/\s+/g, " ") }); return out; }
  if (!(node instanceof HTMLElement)) return out;
  if (node.tagName === "BR") { out.push({ ...style, text: "\n" }); return out; }
  const next = { bold: style.bold || node.tagName === "B" || node.tagName === "STRONG", italic: style.italic || node.tagName === "I" || node.tagName === "EM", underline: style.underline || node.tagName === "U" };
  node.childNodes.forEach((child) => runsOf(child, next, out));
  return out;
}

export function buildInitialPdf(body: HTMLElement, letterhead: Letterhead | null, title: string): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: pdfSafeText(title), author: "Karrer & Silva Advocacia" });
  const paint = () => { if (letterhead) doc.addImage(letterhead.dataUrl, "JPEG", 0, 0, A4_W, A4_H, "timbrado", "FAST"); };
  paint();
  let y = TOP;
  const newPage = () => { doc.addPage(); paint(); y = TOP; };
  const ensure = (height: number) => { if (y + height > BOTTOM && y > TOP) newPage(); };
  const font = (run: Pick<Run, "bold" | "italic">) => doc.setFont("times", run.bold && run.italic ? "bolditalic" : run.bold ? "bold" : run.italic ? "italic" : "normal");

  const block = (runs: Run[], style: BlockStyle) => {
    const indent = style.indent ?? 0;
    const padding = style.boxed ? 4 : 0;
    const width = WIDTH - indent - padding * 2;
    const leading = style.size * PT * (style.leading ?? 1.45);
    doc.setFontSize(style.size);
    // Palavras: um trecho em negrito pode terminar no meio de uma "palavra" (ex.: nome seguido de vírgula).
    const words: Word[] = [];
    let current: Word = { parts: [], width: 0 };
    const flush = () => { if (current.parts.length) { words.push(current); current = { parts: [], width: 0 }; } };
    for (const run of runs) {
      const styled = { ...run, bold: run.bold || Boolean(style.bold), italic: run.italic || Boolean(style.italic) };
      for (const piece of styled.text.split(/(\n| )/)) {
        if (piece === " ") flush();
        else if (piece === "\n") { flush(); if (words.length) words[words.length - 1].breakAfter = true; }
        else if (piece) { const text = pdfSafeText(piece); font(styled); current.parts.push({ ...styled, text }); current.width += doc.getTextWidth(text); }
      }
    }
    flush();
    if (!words.length) return;
    doc.setFont("times", "normal");
    const space = doc.getTextWidth(" ");
    const lines: Array<{ words: Word[]; width: number; last: boolean }> = [];
    let line: Word[] = [];
    let used = 0;
    for (const word of words) {
      if (line.length && used + space + word.width > width) { lines.push({ words: line, width: used, last: false }); line = []; used = 0; }
      used += (line.length ? space : 0) + word.width;
      line.push(word);
      if (word.breakAfter) { lines.push({ words: line, width: used, last: true }); line = []; used = 0; }
    }
    if (line.length) lines.push({ words: line, width: used, last: true });

    y += style.before ?? 0;
    const height = lines.length * leading + padding * 2;
    // Título não fica sozinho no pé da folha.
    ensure(style.boxed ? height + (style.keepNext ? 18 : 0) : leading * Math.min(2, lines.length));
    if (style.boxed) {
      doc.setFillColor(217, 217, 217); doc.rect(MARGIN, y, WIDTH, height, "F");
      doc.setFillColor(0, 0, 0); doc.rect(MARGIN, y, WIDTH, 1.2, "F");
      y += padding;
    }
    for (const entry of lines) {
      if (!style.boxed) ensure(leading);
      const gaps = entry.words.length - 1;
      const gap = style.align === "justify" && !entry.last && gaps ? space + (width - entry.width) / gaps : space;
      let x = MARGIN + indent + padding + (style.align === "center" ? (width - entry.width) / 2 : 0);
      const baseline = y + style.size * PT;
      for (const word of entry.words) {
        for (const part of word.parts) {
          font(part); doc.setTextColor(17, 17, 17); doc.text(part.text, x, baseline);
          const partWidth = doc.getTextWidth(part.text);
          if (part.underline) { doc.setDrawColor(17, 17, 17); doc.setLineWidth(0.25); doc.line(x, baseline + 0.8, x + partWidth, baseline + 0.8); }
          x += partWidth;
        }
        x += gap;
      }
      y += leading;
    }
    y += (style.boxed ? padding : 0) + (style.after ?? 3.5);
  };

  const plainRuns = (element: Element): Run[] => runsOf(element, { bold: false, italic: false, underline: false });
  for (const element of Array.from(body.children)) {
    const has = (name: string) => element.classList.contains(name);
    if (element.tagName === "FIGURE") {
      const image = element.querySelector("img");
      if (!image) continue;
      const properties = doc.getImageProperties(image.src);
      let width = Math.min(WIDTH, properties.width * 0.2646);
      let height = width * (properties.height / properties.width);
      const maxHeight = BOTTOM - TOP;
      if (height > maxHeight) { width *= maxHeight / height; height = maxHeight; }
      ensure(height);
      doc.addImage(image.src, "JPEG", MARGIN + (WIDTH - width) / 2, y, width, height, undefined, "FAST");
      y += height + 5;
    } else if (has("ip-sign")) {
      ensure(48); y += 6;
      for (const paragraph of Array.from(element.children)) {
        if (paragraph.classList.contains("ip-lawyer")) block(plainRuns(paragraph), { size: 12, align: "center" });
        else block(plainRuns(paragraph), { size: 12, indent: WIDTH * 0.4, align: "left", after: 6 });
      }
    } else if (has("ip-title")) block(plainRuns(element), { size: 12, bold: true, align: "center", boxed: true, before: 2, after: 5, keepNext: true });
    else if (has("ip-h1") || has("ip-h2")) block(plainRuns(element), { size: 12, bold: true, align: "left", boxed: true, before: 2, after: 5, keepNext: true });
    else if (has("ip-quote")) block(plainRuns(element), { size: 10.5, italic: true, indent: 42, align: "justify", leading: 1.35 });
    else if (has("ip-plain")) block(plainRuns(element), { size: 11, align: "justify" });
    else if (has("ip-court")) block(plainRuns(element), { size: 12, bold: true, align: "justify", after: 14 });
    else block(plainRuns(element), { size: 12, align: "justify" });
  }
  return doc;
}

export const initialPdfName = (author: string, bank: string): string => `Inicial - ${author} - ${bank}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) + ".pdf";
