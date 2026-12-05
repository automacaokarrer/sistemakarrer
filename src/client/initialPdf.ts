// Leitura de documentos no navegador para o agente de petição inicial: texto e imagem de cada página (PDF) ou a imagem reduzida (foto).
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PetitionCrop } from "../worker/initial-petition-data";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const TARGET_WIDTH = 1500;
const MAX_IMAGE_BYTES = 1_900_000;

export interface PreparedPage { number: number; text: string; image: Blob | null }
export interface OpenedDocument { pages: number; page: (number: number) => Promise<PreparedPage>; close: () => void }

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((first) => {
      if (first && first.size <= MAX_IMAGE_BYTES) return resolve(first);
      canvas.toBlob((second) => resolve(second), "image/jpeg", 0.6);
    }, "image/jpeg", 0.8);
  });
}

/** Página com bastante texto digital não precisa de imagem grande: o texto vai junto e a imagem serve só para conferir. */
const SMALL_WIDTH = 1000;
const TEXT_ENOUGH = 600;

async function openPdf(file: File, smallerTextPages: boolean): Promise<OpenedDocument> {
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  return {
    pages: pdf.numPages,
    close: () => { void task.destroy(); },
    page: async (number) => {
      const page = await pdf.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const text = content.items.map((item) => ("str" in item ? item.str + ("hasEOL" in item && item.hasEOL ? "\n" : " ") : "")).join("").replace(/[ \t]+/g, " ").trim();
      const width = smallerTextPages && text.length >= TEXT_ENOUGH ? SMALL_WIDTH : TARGET_WIDTH;
      const viewport = page.getViewport({ scale: Math.min(2.5, width / base.width) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) return { number, text: "", image: null };
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      const image = await canvasToJpeg(canvas);
      page.cleanup();
      return { number, text, image };
    },
  };
}

async function openImage(file: File): Promise<OpenedDocument> {
  const bitmap = await createImageBitmap(file);
  return {
    pages: 1,
    close: () => bitmap.close(),
    page: async (number) => {
      const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const context = canvas.getContext("2d");
      if (!context) return { number, text: "", image: null };
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return { number, text: "", image: await canvasToJpeg(canvas) };
    },
  };
}

/** Word e texto: páginas só de texto. O leitor é carregado apenas quando necessário. */
async function openText(file: File, kind: "txt" | "docx"): Promise<OpenedDocument> {
  const { readTextDocument } = await import("./text-documents");
  const pages = await readTextDocument(await file.arrayBuffer(), kind);
  return { pages: pages.length, close: () => undefined, page: async (number) => ({ number, text: pages[number - 1] ?? "", image: null }) };
}

export function openDocument(file: File, options: { smallerTextPages?: boolean } = {}): Promise<OpenedDocument> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".docx")) return openText(file, "docx");
  if (name.endsWith(".txt") || file.type === "text/plain") return openText(file, "txt");
  return file.type === "application/pdf" || name.endsWith(".pdf") ? openPdf(file, Boolean(options.smallerTextPages)) : openImage(file);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Não foi possível carregar a imagem da página."));
    image.src = url;
  });
}

/** Recorta o quadro do contrato da imagem da página e destaca a linha do produto cobrado (amarelo translúcido, sem esconder o texto). */
export async function cropPageImage(imageUrl: string, crop: PetitionCrop, highlight: PetitionCrop | null): Promise<string> {
  const image = await loadImage(imageUrl);
  const sx = Math.round(crop.x * image.naturalWidth);
  const sy = Math.round(crop.y * image.naturalHeight);
  const sw = Math.max(1, Math.round(crop.w * image.naturalWidth));
  const sh = Math.max(1, Math.round(crop.h * image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas indisponível.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, sw, sh);
  context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
  if (highlight) {
    context.globalCompositeOperation = "multiply";
    context.fillStyle = "#fff200";
    context.fillRect(Math.round(highlight.x * image.naturalWidth) - sx, Math.round(highlight.y * image.naturalHeight) - sy, Math.round(highlight.w * image.naturalWidth), Math.round(highlight.h * image.naturalHeight));
  }
  return canvas.toDataURL("image/jpeg", 0.92);
}

/** "20.190,26" ou "20190,26" -> centavos; null se inválido. */
export function parseMoneyToCents(value: string): number | null {
  const clean = value.replace(/[R$\s]/g, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(clean)) return null;
  const [reais, cents = ""] = clean.replace(/\./g, "").split(",");
  const total = Number(reais) * 100 + Number(cents.padEnd(2, "0"));
  return Number.isFinite(total) && total > 0 ? total : null;
}

export function centsToInput(cents: number | null): string {
  return cents ? `${Math.floor(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${String(cents % 100).padStart(2, "0")}` : "";
}
