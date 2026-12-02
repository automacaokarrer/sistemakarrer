import { jsPDF } from "jspdf";

/** Dados já prontos (texto puro) para montar o PDF do relatório de intimações. Não depende de React nem do DOM. */
export interface ReportPdfItem {
  index: number;
  title: string;
  criminal: boolean;
  fields: Array<[string, string]>;
  determination?: string | null;
  suggestedAction?: string | null;
  paragraphs: string[];
  textNote?: string | null;
}

export interface ReportPdfInput {
  title: string;
  period: string;
  filters: string;
  kpis: Array<[string, string]>;
  tables: Array<{ title: string; rows: Array<[string, number]> }>;
  items: ReportPdfItem[] | null;
  itemsTitle?: string;
  note?: string | null;
  footer: string;
  logo?: { dataUrl: string; width: number; height: number } | null;
}

const PAGE_W = 210;
const PAGE_H = 297;
const M = 14;
const CONTENT_W = PAGE_W - M * 2;
const BOTTOM = PAGE_H - 16;

const DARK: [number, number, number] = [33, 26, 20];
const GOLD: [number, number, number] = [201, 151, 47];
const INK: [number, number, number] = [43, 33, 24];
const MUTED: [number, number, number] = [108, 98, 86];
const SOFT: [number, number, number] = [247, 241, 228];
const RED: [number, number, number] = [162, 67, 43];

const REPLACEMENTS: Record<string, string> = {
  "‘": "'", "’": "'", "‚": ",", "“": '"', "”": '"', "„": '"',
  "–": "-", "—": "-", "−": "-", "•": "-", "·": "·", "…": "...",
  " ": " ", " ": " ", " ": " ", "​": "", "﻿": "", "­": "",
  "→": "->", "←": "<-", "×": "x", "✓": "", "✔": "",
};

/** As fontes padrão do PDF só têm o alfabeto latino (Latin-1): troca pontuação tipográfica e tira o que não cabe. */
export function pdfSafeText(value: string): string {
  let out = "";
  for (const char of String(value ?? "").normalize("NFC")) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\n" || char === "\t") { out += char === "\t" ? " " : "\n"; continue; }
    if (code < 32 || (code >= 127 && code < 160)) continue;
    const replacement = REPLACEMENTS[char];
    if (replacement !== undefined) { out += replacement; continue; }
    if (code <= 255) { out += char; continue; }
    // Letra acentuada fora do Latin-1 (ex.: ń, ő): fica sem o acento.
    const base = char.normalize("NFD").replace(/[̀-ͯ]/g, "");
    out += base.length === 1 && base.charCodeAt(0) < 128 ? base : "";
  }
  return out;
}

export function buildPublicationReportPdf(input: ReportPdfInput): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: pdfSafeText(input.title), author: "Karrer & Advogados", subject: pdfSafeText(input.period) });
  let y = M;

  const color = (rgb: [number, number, number]) => doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  const fill = (rgb: [number, number, number]) => doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  const draw = (rgb: [number, number, number]) => doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  const wrap = (text: string, width: number): string[] => doc.splitTextToSize(pdfSafeText(text), width) as string[];
  const ensure = (height: number) => { if (y + height > BOTTOM) { doc.addPage(); y = M; } };

  // ── Faixa de título ──────────────────────────────────────────────
  const bandH = 30;
  fill(DARK); doc.roundedRect(M, y, CONTENT_W, bandH, 2, 2, "F");
  fill(GOLD); doc.rect(M, y + bandH - 1.4, CONTENT_W, 1.4, "F");
  let textX = M + 8;
  if (input.logo && input.logo.width > 0 && input.logo.height > 0) {
    const logoW = 42;
    const logoH = Math.min(bandH - 8, (logoW * input.logo.height) / input.logo.width);
    const realW = (logoH * input.logo.width) / input.logo.height;
    try { doc.addImage(input.logo.dataUrl, "PNG", M + 6, y + (bandH - 1.4 - logoH) / 2, realW, logoH, undefined, "FAST"); textX = M + 6 + realW + 8; } catch { /* sem logo, segue o relatório */ }
  }
  doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(217, 180, 90);
  doc.text("CENTRAL DE INTIMAÇÕES", textX, y + 9, { charSpace: 0.4 });
  doc.setFontSize(17); doc.setTextColor(255, 243, 214);
  doc.text(pdfSafeText(input.title), textX, y + 17.5);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(230, 211, 166);
  doc.text(pdfSafeText(input.period), textX, y + 23.5);
  y += bandH + 5;

  // ── Filtros ──────────────────────────────────────────────────────
  doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  const filterLines = wrap(input.filters, CONTENT_W - 8);
  const filterH = filterLines.length * 3.8 + 4;
  fill(SOFT); doc.rect(M, y, CONTENT_W, filterH, "F");
  fill(GOLD); doc.rect(M, y, 1.2, filterH, "F");
  color([81, 71, 60]); doc.text(filterLines, M + 4, y + 4.6, { lineHeightFactor: 1.35 });
  y += filterH + 5;

  // ── KPIs ─────────────────────────────────────────────────────────
  const kpiW = (CONTENT_W - 3 * 3) / 4;
  input.kpis.slice(0, 4).forEach(([label, value], position) => {
    const x = M + position * (kpiW + 3);
    fill([255, 250, 240]); draw([228, 211, 168]); doc.setLineWidth(0.25);
    doc.rect(x, y, kpiW, 17, "FD");
    fill(GOLD); doc.rect(x, y, kpiW, 1, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(16); color(INK);
    doc.text(pdfSafeText(value), x + 4, y + 9.5);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); color(MUTED);
    doc.text(pdfSafeText(label), x + 4, y + 14.2);
  });
  y += 17 + 7;

  // ── Tabelas de resumo ────────────────────────────────────────────
  for (const table of input.tables) {
    ensure(18);
    doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); color(INK);
    doc.text(pdfSafeText(table.title), M, y + 3);
    draw(GOLD); doc.setLineWidth(0.5); doc.line(M, y + 4.6, M + CONTENT_W, y + 4.6);
    y += 8.5;
    if (table.rows.length === 0) {
      doc.setFont("helvetica", "italic"); doc.setFontSize(8.5); color(MUTED);
      doc.text("Sem dados no período.", M, y + 2); y += 6;
    }
    for (const [label, total] of table.rows) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(9);
      const lines = wrap(label, CONTENT_W - 24);
      const rowH = lines.length * 4 + 1.6;
      ensure(rowH);
      color(INK); doc.text(lines, M + 1, y + 3);
      doc.setFont("helvetica", "bold"); doc.text(String(total), M + CONTENT_W - 1, y + 3, { align: "right" });
      draw([234, 226, 207]); doc.setLineWidth(0.15); doc.line(M, y + rowH, M + CONTENT_W, y + rowH);
      y += rowH;
    }
    y += 5;
  }

  // ── Intimações ───────────────────────────────────────────────────
  if (input.items) {
    ensure(24);
    fill(DARK); doc.roundedRect(M, y, CONTENT_W, 9, 1.5, 1.5, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); doc.setTextColor(244, 230, 196);
    doc.text(pdfSafeText(input.itemsTitle ?? "Intimações do período"), M + 4, y + 6);
    y += 13;
    if (input.note) {
      doc.setFont("helvetica", "italic"); doc.setFontSize(8.5); color(MUTED);
      const lines = wrap(input.note, CONTENT_W);
      ensure(lines.length * 4 + 2);
      doc.text(lines, M, y + 2.5); y += lines.length * 4 + 3;
    }
    if (input.items.length === 0) {
      doc.setFont("helvetica", "italic"); doc.setFontSize(9); color(MUTED);
      doc.text("Nenhuma intimação encontrada com estes filtros.", M, y + 3); y += 8;
    }
    for (const item of input.items) renderItem(item);
  }

  function renderItem(item: ReportPdfItem) {
    const labelW = 46;
    const valueW = CONTENT_W - 8 - labelW;
    doc.setFont("helvetica", "bold"); doc.setFontSize(10.5);
    const titleLines = wrap(item.title, CONTENT_W - 30);
    const headH = Math.max(8, titleLines.length * 4.6 + 3.4);
    // Cabeçalho + 1º campo ficam juntos na mesma página.
    ensure(headH + 14);
    fill(SOFT); draw([228, 211, 168]); doc.setLineWidth(0.25);
    doc.rect(M, y, CONTENT_W, headH, "FD");
    fill(GOLD); doc.circle(M + 6, y + headH / 2, 3, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(255, 255, 255);
    doc.text(String(item.index), M + 6, y + headH / 2 + 1, { align: "center" });
    doc.setFontSize(10.5); color(INK);
    doc.text(titleLines, M + 12, y + 5.4);
    if (item.criminal) {
      doc.setFontSize(7.5); const badgeW = doc.getTextWidth("CRIMINAL") + 5;
      fill(RED); doc.roundedRect(M + CONTENT_W - badgeW - 2.5, y + headH / 2 - 2.6, badgeW, 5.2, 1.2, 1.2, "F");
      doc.setTextColor(255, 255, 255); doc.text("CRIMINAL", M + CONTENT_W - badgeW / 2 - 2.5, y + headH / 2 + 1, { align: "center" });
    }
    y += headH + 2.2;

    doc.setFontSize(8.5);
    for (const [label, value] of item.fields) {
      doc.setFont("helvetica", "normal");
      const lines = wrap(value || "-", valueW);
      doc.setFont("helvetica", "bold"); doc.setFontSize(7.5);
      const labelLines = doc.splitTextToSize(pdfSafeText(label).toUpperCase(), labelW - 3) as string[];
      doc.setFontSize(8.5); doc.setFont("helvetica", "normal");
      const rowH = Math.max(4.2, lines.length * 3.9 + 0.6, labelLines.length * 3.3 + 0.9);
      ensure(rowH);
      doc.setFont("helvetica", "bold"); color(MUTED); doc.setFontSize(7.5);
      doc.text(labelLines, M + 4, y + 3.1, { lineHeightFactor: 1.2 });
      doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); color(INK);
      doc.text(lines, M + 4 + labelW, y + 3.1, { lineHeightFactor: 1.3 });
      y += rowH;
    }
    y += 1.5;

    const about = (label: string, text: string | null | undefined) => {
      if (!text) return;
      doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
      const lines = wrap(text, CONTENT_W - 8);
      ensure(10);
      doc.setFont("helvetica", "bold"); doc.setFontSize(8); color(INK); doc.text(pdfSafeText(label), M + 4, y + 3);
      y += 5;
      doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
      writeLines(lines, M + 4, 4);
      y += 1.5;
    };
    about("Do que se trata", item.determination);
    about("Providência sugerida", item.suggestedAction);

    ensure(10);
    doc.setFont("helvetica", "bold"); doc.setFontSize(8); color(INK);
    doc.text("Texto da intimação", M + 4, y + 3); y += 5.2;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
    if (item.paragraphs.length) {
      for (const paragraph of item.paragraphs) { writeLines(wrap(paragraph, CONTENT_W - 8), M + 4, 3.9); y += 1.2; }
    } else {
      doc.setFont("helvetica", "italic"); color(MUTED);
      writeLines(wrap(item.textNote ?? "Esta intimação não trouxe texto.", CONTENT_W - 8), M + 4, 3.9); y += 1.2;
    }
    if (item.paragraphs.length && item.textNote) {
      doc.setFont("helvetica", "italic"); color(MUTED);
      writeLines(wrap(item.textNote, CONTENT_W - 8), M + 4, 3.9); y += 1.2;
    }
    doc.setFont("helvetica", "normal");
    y += 3;
    draw([226, 216, 190]); doc.setLineWidth(0.2); doc.line(M, y - 1.5, M + CONTENT_W, y - 1.5);
    y += 2.5;
  }

  /** Escreve linha a linha, quebrando de página no meio do texto quando preciso. */
  function writeLines(lines: string[], x: number, lineH: number) {
    for (const line of lines) {
      ensure(lineH + 0.6);
      color(INK);
      doc.text(line, x, y + 3);
      y += lineH;
    }
  }

  // ── Rodapé e numeração em todas as páginas ───────────────────────
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    draw([226, 216, 190]); doc.setLineWidth(0.2); doc.line(M, PAGE_H - 12, M + CONTENT_W, PAGE_H - 12);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7); color(MUTED);
    doc.text(wrap(input.footer, CONTENT_W - 24), M, PAGE_H - 8.6, { lineHeightFactor: 1.25 });
    doc.text(`Página ${page} de ${pages}`, M + CONTENT_W, PAGE_H - 8.6, { align: "right" });
  }
  return doc;
}
