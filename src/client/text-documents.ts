// Word (.docx) e texto (.txt, ex.: conversa do WhatsApp) viram páginas de texto no navegador; o Claude lê o texto.
import JSZip from "jszip";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const ACCEPTED_MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain", DOCX_MIME];
export const ACCEPT_ATTRIBUTE = `${ACCEPTED_MIMES.join(",")},.docx,.txt`;
export const UNSUPPORTED_MESSAGE = "Use PDF, Word (.docx), texto (.txt) ou imagem (JPG, PNG, WEBP). Word antigo (.doc): salve como .docx.";
const PAGE_CHARS = 3_500;

/** Corta em páginas sem partir linhas (linha gigante é partida). */
export function splitTextPages(text: string, size = PAGE_CHARS): string[] {
  const pages: string[] = [];
  let current = "";
  for (let line of text.replace(/\r\n?/g, "\n").split("\n")) {
    while (line.length > size) { if (current) { pages.push(current); current = ""; } pages.push(line.slice(0, size)); line = line.slice(size); }
    if (current && current.length + line.length + 1 > size) { pages.push(current); current = line; }
    else current = current ? `${current}\n${line}` : line;
  }
  if (current.trim()) pages.push(current);
  return pages.map((page) => page.trim()).filter(Boolean);
}

/** UTF-8; se vier com caracteres quebrados (arquivo antigo do Windows), lê como Windows-1252. */
export function decodeText(bytes: ArrayBuffer): string {
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}

const entities: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&apos;": "'", "&amp;": "&" };

/** Texto do corpo do Word, um parágrafo por linha. */
export function docxXmlToText(xml: string): string {
  return xml
    .replace(/<w:tab\b[^>]*\/>/g, "<w:t>\t</w:t>")
    .replace(/<w:(br|cr)\b[^>]*\/>/g, "<w:t>\n</w:t>")
    .split(/<\/w:p>/)
    .map((paragraph) => [...paragraph.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((match) => match[1]).join(""))
    .join("\n")
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&(lt|gt|quot|apos|amp);/g, (entity) => entities[entity])
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function readTextDocument(bytes: ArrayBuffer, kind: "txt" | "docx"): Promise<string[]> {
  let text: string;
  if (kind === "txt") text = decodeText(bytes);
  else {
    const entry = (await JSZip.loadAsync(bytes).catch(() => null))?.file("word/document.xml");
    if (!entry) throw new Error("Este arquivo não é um Word (.docx) válido.");
    text = docxXmlToText(await entry.async("string"));
  }
  const pages = splitTextPages(text);
  if (!pages.length) throw new Error("O arquivo não tem texto. Se for só imagem, envie como PDF ou foto.");
  return pages;
}
