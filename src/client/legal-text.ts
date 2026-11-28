import { repairMojibake } from "../worker/text-normalization";
import { decodeHtmlEntities } from "../worker/intimacao-analysis";

/** Letras que se perderam quando o DJEN (ou o tribunal) gravou o texto com a codificação errada. Só os casos inequívocos. */
const LOST_LETTERS: Array<[RegExp, string]> = [
  [/(?:ï¿½|�){2}o\b/g, "ção"],
  [/(?:ï¿½|�){2}es\b/g, "ções"],
  [/i(?:ï¿½|�)a\b/g, "iça"],
  [/(?:ï¿½|�)nico\b/g, "único"],
];

/** Início de bloco que merece parágrafo próprio quando o texto veio numa linha só. */
const PARAGRAPH_MARKERS = /\s+(?=(?:Ante o exposto|Diante do exposto|Pelo exposto|Isto posto|ISTO POSTO|Posto isso|POSTO ISSO|Intime-se|INTIME-SE|Intimem-se|Cumpra-se|Publique-se|Registre-se|Vistos[ .,]|DISPOSITIVO|RELATÓRIO|FUNDAMENTAÇÃO|VOTO|EMENTA|Ementa:|ACÓRDÃO|DECISÃO|SENTENÇA|DESPACHO|Manaus[,/ ]|Publicado e registrado)\b)/g;

/**
 * Texto da intimação pronto para leitura: entidades HTML decodificadas, acentos reparados, CSS/ruído removido e
 * parágrafos separados. Devolve a lista de parágrafos (cada um com quebras de linha internas preservadas).
 */
export function legalTextParagraphs(raw: string | null | undefined): string[] {
  let text = decodeHtmlEntities(raw ?? "");
  text = repairMojibake(text);
  for (const [pattern, replacement] of LOST_LETTERS) text = text.replace(pattern, replacement);
  text = text
    .replace(/(?:ï¿½|�)+/g, "[?]")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f​­]/g, "")
    .replace(/ /g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
  // CSS de impressão que alguns tribunais mandam antes do texto ("body{ padding: 10px; ... }; #divHeader{ ... }"): tira os blocos do começo.
  for (let guard = 0; guard < 12; guard += 1) {
    const stripped = text.replace(/^\s*[#.\w-]+(?:\s*,\s*[#.\w-]+)*\s*\{[^}]*\}\s*;?\s*/, "");
    if (stripped === text) break;
    text = stripped;
  }
  if (!text) return [];
  // Texto corrido numa linha só: quebra nos marcadores de bloco e, se ainda ficar gigante, depois de ponto final seguido de maiúscula.
  if (!/\n/.test(text) && text.length > 400) {
    text = text.replace(PARAGRAPH_MARKERS, "\n\n");
  }
  const paragraphs = text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const output: string[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length <= 900 || /\n/.test(paragraph)) { output.push(paragraph); continue; }
    // Parágrafo muito longo sem quebras: agrupa de 3 em 3 frases para não virar um paredão.
    const sentences = paragraph.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÀÂÊÔÃÕÇ(“"])/u);
    for (let index = 0; index < sentences.length; index += 3) output.push(sentences.slice(index, index + 3).join(" "));
  }
  return output;
}
