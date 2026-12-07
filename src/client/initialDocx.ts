/**
 * Word (.docx) da petição inicial no papel timbrado, gerado a partir do MESMO texto da pré-visualização (o DOM do InitialPetitionBody),
 * para o advogado editar no Word ou no Google Docs. Mantém negrito/itálico/sublinhado, títulos com faixa cinza, citações recuadas e os recortes dos contratos.
 */
import type { Letterhead } from "./contestation-export";

const FONT = "Times New Roman";
const SIZE = 24; // 12 pt

type Docx = typeof import("docx");
type Run = InstanceType<Docx["TextRun"]> | InstanceType<Docx["ImageRun"]>;

interface Style { bold?: boolean; italics?: boolean; underline?: boolean; size?: number }

function inlineRuns(docx: Docx, node: Node, style: Style, out: Run[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? "").replace(/\s+/g, " ");
    if (text) out.push(new docx.TextRun({ text, font: FONT, size: style.size ?? SIZE, bold: style.bold, italics: style.italics, underline: style.underline ? {} : undefined }));
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  const tag = node.tagName.toLowerCase();
  if (tag === "br") { out.push(new docx.TextRun({ break: 1 })); return; }
  const next: Style = { ...style, bold: style.bold || tag === "b" || tag === "strong", italics: style.italics || tag === "i" || tag === "em", underline: style.underline || tag === "u" };
  for (const child of Array.from(node.childNodes)) inlineRuns(docx, child, next, out);
}

function trimRuns(runs: Run[]): Run[] { return runs; }

async function imageRun(docx: Docx, img: HTMLImageElement): Promise<InstanceType<Docx["ImageRun"]> | null> {
  const src = img.currentSrc || img.src;
  if (!src.startsWith("data:image/")) return null;
  const [meta, base64] = src.split(",");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const natural = img.naturalWidth && img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : await new Promise<{ w: number; h: number }>((resolve) => { const probe = new Image(); probe.onload = () => resolve({ w: probe.naturalWidth, h: probe.naturalHeight }); probe.onerror = () => resolve({ w: 600, h: 400 }); probe.src = src; });
  const maxWidth = 590; // ~15,6 cm dentro das margens
  const width = Math.min(maxWidth, natural.w);
  const height = Math.round(natural.h * (width / Math.max(1, natural.w)));
  return new docx.ImageRun({ type: /png/i.test(meta) ? "png" : "jpg", data: bytes, transformation: { width, height } });
}

export async function buildInitialDocx(body: HTMLElement, title: string, letterhead: Letterhead | null): Promise<Blob> {
  const docx = await import("docx");
  const { Document, Packer, Paragraph, AlignmentType, Header, Footer, ImageRun, TextRun, PageNumber, HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom, ShadingType, BorderStyle } = docx;
  const children: InstanceType<typeof Paragraph>[] = [];
  const band = { shading: { type: ShadingType.CLEAR, color: "auto", fill: "D9D9D9" }, border: { top: { style: BorderStyle.SINGLE, size: 24, color: "000000", space: 4 } } };

  for (const element of Array.from(body.children) as HTMLElement[]) {
    const cls = element.classList;
    const tag = element.tagName.toLowerCase();
    if (tag === "figure") {
      const img = element.querySelector("img");
      const run = img ? await imageRun(docx, img) : null;
      children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 200 }, keepLines: true,
        children: run ? [run] : [new TextRun({ text: element.textContent?.trim() || "[Recorte do contrato pendente]", bold: true, color: "B00020", font: FONT, size: SIZE })] }));
      continue;
    }
    if (cls.contains("ip-sign")) {
      for (const line of Array.from(element.querySelectorAll("p")) as HTMLElement[]) {
        const runs: Run[] = [];
        inlineRuns(docx, line, {}, runs);
        children.push(new Paragraph({ children: trimRuns(runs), alignment: line.classList.contains("ip-lawyer") ? AlignmentType.CENTER : AlignmentType.LEFT, indent: line.classList.contains("ip-lawyer") ? undefined : { left: 3600 }, spacing: { before: 120, after: 200 } }));
      }
      continue;
    }
    const runs: Run[] = [];
    const heading = tag === "h2" || tag === "h3" || cls.contains("ip-title");
    const quote = cls.contains("ip-quote");
    const plain = cls.contains("ip-plain");
    inlineRuns(docx, element, { bold: heading || cls.contains("ip-court"), italics: quote, size: quote ? 21 : plain ? 22 : SIZE }, runs);
    if (!runs.length) continue;
    if (heading) {
      children.push(new Paragraph({ children: runs, ...band, alignment: cls.contains("ip-title") ? AlignmentType.CENTER : AlignmentType.LEFT, spacing: { before: 280, after: 200 }, keepNext: true }));
    } else if (quote) {
      children.push(new Paragraph({ children: runs, alignment: AlignmentType.JUSTIFIED, indent: { left: 2381 }, spacing: { after: 160, line: 300 } }));
    } else {
      children.push(new Paragraph({ children: runs, alignment: cls.contains("ip-court") ? AlignmentType.LEFT : AlignmentType.JUSTIFIED, spacing: { before: cls.contains("ip-intro") ? 480 : 0, after: 200, line: 360 },
        indent: cls.contains("ip-court") || cls.contains("ip-intro") || plain ? undefined : { firstLine: 709 } }));
    }
  }

  const header = letterhead ? [new Paragraph({ children: [new ImageRun({
    type: "jpg", data: letterhead.bytes, transformation: { width: 794, height: 1123 },
    floating: { horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 }, verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 }, behindDocument: true },
  })] })] : [new Paragraph({ children: [] })];

  return Packer.toBlob(new Document({
    creator: "Karrer & Silva Advocacia", title,
    styles: { default: { document: { run: { font: FONT, size: SIZE } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 2495, bottom: 1700, left: 1701, right: 1134, header: 0, footer: 700 } } },
      headers: { default: new Header({ children: header }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18 })] })] }) },
      children,
    }],
  }));
}
