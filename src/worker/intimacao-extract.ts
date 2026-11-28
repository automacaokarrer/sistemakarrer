/**
 * Fatos extraídos por regex do que o DJEN entrega (texto + tipo do documento) para a Controladoria.
 * Função pura e determinística: sem banco, sem rede, sem relógio. Nada aqui afirma prazo legal; tudo é "sugerido".
 */
import { documentKind, parseStub, type DocumentKind, type StubInfo } from "./djen-structured";

export type OutcomeKind =
  | "procedente" | "parcialmente_procedente" | "improcedente" | "extinto" | "homologado"
  | "provido" | "parcialmente_provido" | "desprovido" | "nao_conhecido";

export interface Outcome { tipo: OutcomeKind; trecho: string }
export interface ExtractedDeadline {
  dias: number | null;
  metodo: "business" | "calendar" | null;
  /** true quando o texto diz "úteis"/"corridos"; false quando assumimos a regra geral do CPC. */
  metodoExplicito: boolean;
  /** Prazo dado como data ("com prazo de 4 de Novembro de 2026"), AAAA-MM-DD. */
  data: string | null;
  /** "legal" quando o texto só diz "no prazo legal" (sem número). */
  generico: boolean;
  origem: "stub" | "texto";
  trecho: string;
}
export interface Hearing { data: string; hora: string | null; tipo: string | null }
export type Category = "recurso" | "diligencia" | "custas" | "defesa" | "audiencia" | "ciencia";

export interface ExtractedFacts {
  docKind: DocumentKind;
  stub: StubInfo | null;
  evento: string | null;
  prazo: ExtractedDeadline | null;
  desfecho: Outcome | null;
  movimento: string | null;
  valores: number[];
  audiencia: Hearing | null;
  categoria: Category | null;
}

const WORD_NUMBERS: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, quinze: 15,
  vinte: 20, "vinte e quatro": 24, trinta: 30, "quarenta e cinco": 45, sessenta: 60, noventa: 90,
};
const WORD_PATTERN = Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).join("|");
const MONTHS: Record<string, string> = { janeiro: "01", fevereiro: "02", marco: "03", abril: "04", maio: "05", junho: "06", julho: "07", agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12" };

function plain(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function squash(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function brToIso(value: string): string | null {
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return match ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}` : null;
}

function method(raw: string | undefined): { metodo: "business" | "calendar"; explicito: boolean } {
  if (!raw) return { metodo: "business", explicito: false };
  return { metodo: /corrid/i.test(raw) ? "calendar" : "business", explicito: true };
}

/** Prazo escrito no texto: "15 dias úteis", "prazo de 15 (quinze) dias", "prazo comum de cinco dias", "prazo legal", "prazo de 4 de Novembro de 2026". */
export function extractDeadlineFromText(text: string): ExtractedDeadline | null {
  const body = squash(text);
  const ascii = plain(body);

  const dated = body.match(/\bprazo de (\d{1,2}) de ([A-Za-zçÇ]+) de (\d{4})\b/i);
  if (dated) {
    const month = MONTHS[plain(dated[2])];
    if (month) return { dias: null, metodo: null, metodoExplicito: false, data: `${dated[3]}-${month}-${dated[1].padStart(2, "0")}`, generico: false, origem: "texto", trecho: dated[0] };
  }

  const numeric = body.match(/\b(\d{1,3})(?:\s*\([^)]{1,60}\))?\s+dias?\s+(úteis|útil|uteis|util|corridos?)\b/i);
  if (numeric) {
    const dias = Number(numeric[1]);
    if (dias >= 1 && dias <= 999) { const m = method(numeric[2]); return { dias, metodo: m.metodo, metodoExplicito: true, data: null, generico: false, origem: "texto", trecho: numeric[0] }; }
  }

  const bare = body.match(/\bprazo\s+(?:comum\s+|sucessivo\s+|legal\s+)?de\s+(\d{1,3})(?:\s*\([^)]{1,60}\))?\s+dias?(?:\s+(úteis|útil|uteis|util|corridos?))?/i);
  if (bare) {
    const dias = Number(bare[1]);
    if (dias >= 1 && dias <= 999) { const m = method(bare[2]); return { dias, metodo: m.metodo, metodoExplicito: m.explicito, data: null, generico: false, origem: "texto", trecho: bare[0] }; }
  }

  const words = ascii.match(new RegExp(`\\b(?:prazo|em|no prazo)\\s+(?:comum\\s+|sucessivo\\s+)?(?:de\\s+)?(${WORD_PATTERN})\\s+dias?(?:\\s+(uteis|util|corridos?))?`));
  if (words && /prazo/.test(ascii.slice(Math.max(0, (words.index ?? 0) - 40), (words.index ?? 0) + words[0].length))) {
    const dias = WORD_NUMBERS[words[1]];
    if (dias) { const m = method(words[2]); return { dias, metodo: m.metodo, metodoExplicito: m.explicito, data: null, generico: false, origem: "texto", trecho: words[0] }; }
  }

  if (/\b(no )?prazo legal\b|\bno prazo da lei\b/.test(ascii)) {
    return { dias: null, metodo: null, metodoExplicito: false, data: null, generico: true, origem: "texto", trecho: "prazo legal" };
  }
  return null;
}

interface OutcomeRule { tipo: OutcomeKind; pattern: RegExp; /** vale também no nome do evento do PJe (ex.: "JULGADA PROCEDENTE EM PARTE A AÇÃO") */ evento?: RegExp }

// Só voz ativa do magistrado ("JULGO...", "NEGO PROVIMENTO") ou ementa ("RECURSO DESPROVIDO"): narrativa como
// "sentença que julgou improcedente" não decide nada e não entra.
const OUTCOME_RULES: OutcomeRule[] = [
  { tipo: "parcialmente_procedente", pattern: /\bjulgo\s+(?:total(?:mente)?\s+|parcial(?:mente)?\s+)?parcialmente\s+procedentes?|\bjulgo\s+procedentes?\s+em\s+parte|\bjulgo\s+parcial\w*\s+procedentes?|\bparcialmente\s+procedentes?\b/, evento: /procedente em parte|parcialmente procedente/ },
  { tipo: "improcedente", pattern: /\bjulgo\s+(?:(?:total|integral)(?:mente)?\s+)?improcedentes?/, evento: /julgada improcedente|improcedente/ },
  { tipo: "procedente", pattern: /\bjulgo\s+(?:(?:total|integral)(?:mente)?\s+)?procedentes?/, evento: /julgada procedente/ },
  { tipo: "extinto", pattern: /\bextingo\b|\bjulgo\s+extint[oa]|\bjulgo\s+prejudicad|\bdeclaro\s+extint[oa]/, evento: /extinta a (execucao|acao|punibilidade)|extinto o (processo|cumprimento)/ },
  { tipo: "homologado", pattern: /\bhomologo\b/, evento: /homologa(ta|cao|da)/ },
  { tipo: "parcialmente_provido", pattern: /\bdou\s+parcial\s+provimento|\bparcialmente\s+provid[oa]|\bdar\s+parcial\s+provimento|deram\s+parcial\s+provimento/, evento: /parcialmente provid|de parte e provido/ },
  { tipo: "desprovido", pattern: /\bnego(?:-lhes?)?\s+provimento|\bdesprovid[oa]|negaram\s+provimento|\bnegar\s+provimento|\bnao\s+provid[oa]|nao-provid[oa]|improvido/, evento: /nao-?provido|desprovid|negado provimento/ },
  { tipo: "provido", pattern: /\bdou\s+provimento|\brecurso\s+provido|deram\s+provimento|\bdar\s+provimento/, evento: /\brecurso provido|dado provimento|\b(?<!nao[ -])provido\b/ },
  { tipo: "nao_conhecido", pattern: /\bnao\s+conheco\b|\bnao\s+conhecido|\bnao\s+conheceram|\bnegado\s+seguimento|\bnego\s+seguimento/, evento: /nao conhecido|nao-conhecido/ },
];

function lastIndexOf(rule: RegExp, ascii: string): number {
  const regex = new RegExp(rule.source, "g");
  let last = -1;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(ascii))) {
    last = match.index;
    if (match[0].length === 0) regex.lastIndex += 1;
  }
  return last;
}

/**
 * Desfecho da decisão (sentença/acórdão/monocrática), combinando o texto e o nome do evento do PJe.
 * Mérito: "parcialmente procedente" vence; procedente + improcedente no mesmo dispositivo = parcialmente procedente.
 * Recurso: provido + desprovido = parcialmente provido. Extinção/homologação só valem sem mérito/recurso.
 */
export function extractOutcome(text: string, evento?: string | null): Outcome | null {
  const ascii = plain(text);
  const eventAscii = evento ? plain(evento) : "";
  const found = new Map<OutcomeKind, number>();
  for (const rule of OUTCOME_RULES) {
    const inText = ascii ? lastIndexOf(rule.pattern, ascii) : -1;
    if (inText >= 0) found.set(rule.tipo, inText);
    else if (eventAscii && rule.evento && rule.evento.test(eventAscii)) found.set(rule.tipo, -2);
  }
  if (!found.size) return null;
  const has = (tipo: OutcomeKind) => found.has(tipo);
  let tipo: OutcomeKind | null = null;
  if (has("parcialmente_procedente") || (has("procedente") && has("improcedente"))) tipo = "parcialmente_procedente";
  else if (has("improcedente")) tipo = "improcedente";
  else if (has("procedente")) tipo = "procedente";
  else if (has("parcialmente_provido") || (has("provido") && has("desprovido"))) tipo = "parcialmente_provido";
  else if (has("desprovido")) tipo = "desprovido";
  else if (has("provido")) tipo = "provido";
  else if (has("nao_conhecido")) tipo = "nao_conhecido";
  else {
    // Extinção e homologação: vence a que aparece por último (o dispositivo fecha o texto).
    const last = [...found.entries()].filter(([key]) => key === "extinto" || key === "homologado").sort((a, b) => b[1] - a[1])[0];
    tipo = last ? last[0] : null;
  }
  if (!tipo) return null;
  const position = found.get(tipo) ?? -2;
  const trecho = position >= 0 ? squash(text).slice(mapIndex(text, position), mapIndex(text, position) + 160) : (evento ?? "");
  return { tipo, trecho };
}

// O texto sem acento tem o mesmo comprimento do original em quase todos os casos (NFD só decompõe e removemos as marcas);
// quando difere, devolvemos o índice proporcional para o trecho de apoio ficar próximo do ponto certo.
function mapIndex(original: string, asciiIndex: number): number {
  const squashed = squash(original);
  const asciiLength = plain(original).length;
  return asciiLength === squashed.length ? asciiIndex : Math.round((asciiIndex / Math.max(asciiLength, 1)) * squashed.length);
}

export function extractMovement(text: string): string | null {
  const match = text.match(/\bmov(?:imento)?s?\.?\s*(\d+(?:\.\d+)?)/i);
  return match ? match[1] : null;
}

export function extractAmounts(text: string): number[] {
  const values: number[] = [];
  for (const match of text.matchAll(/R\$\s*([\d]{1,3}(?:\.\d{3})*,\d{2})/g)) {
    const value = Number(match[1].replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(value) && !values.includes(value)) values.push(value);
    if (values.length >= 8) break;
  }
  return values;
}

/** Data e hora de audiência designada no texto (poucas intimações trazem). */
export function extractHearing(text: string): Hearing | null {
  const body = squash(text);
  const tipo = (value: string): string | null => {
    const kind = plain(value).match(/audiencia (?:de |do |da )?(conciliacao|instrucao(?: e julgamento)?|julgamento|justificacao|custodia|mediacao|saneamento|una)/);
    return kind ? kind[1] : null;
  };
  const forward = body.match(/audi[eê]ncia([^.]{0,200}?)(\d{1,2}\/\d{1,2}\/\d{4})[^.]{0,40}?(?:[àa]s\s*)?(\d{1,2})\s*(?:[:h]\s*(\d{2})?)/i);
  if (forward) {
    const data = brToIso(forward[2]);
    if (data) return { data, hora: `${forward[3].padStart(2, "0")}:${(forward[4] ?? "00").padStart(2, "0")}`, tipo: tipo(`audiencia ${forward[1]}`) };
  }
  const reverse = body.match(/(\d{1,2}\/\d{1,2}\/\d{4})[^.]{0,40}?(?:[àa]s\s*)?(\d{1,2})\s*[:h]\s*(\d{2})?[^.]{0,200}?audi[eê]ncia/i);
  if (reverse) {
    const data = brToIso(reverse[1]);
    if (data) return { data, hora: `${reverse[2].padStart(2, "0")}:${(reverse[3] ?? "00").padStart(2, "0")}`, tipo: tipo(body.slice(reverse.index ?? 0, (reverse.index ?? 0) + reverse[0].length + 50)) };
  }
  const longForm = body.match(/audi[eê]ncia[^.]{0,200}?dia\s+(\d{1,2})\s+de\s+([A-Za-zçÇ]+)\s+de\s+(\d{4})(?:[^.]{0,30}?(\d{1,2})\s*[:h]\s*(\d{2})?)?/i);
  if (longForm) {
    const month = MONTHS[plain(longForm[2])];
    if (month) return { data: `${longForm[3]}-${month}-${longForm[1].padStart(2, "0")}`, hora: longForm[4] ? `${longForm[4].padStart(2, "0")}:${(longForm[5] ?? "00").padStart(2, "0")}` : null, tipo: tipo(longForm[0]) };
  }
  return null;
}

const ACTION_VERBS = /\b(manifest|apresent|junt|emend|cumpr|compro|regulariz|esclare|informe|indique|especifi|promov|recolh|retir|compare|justifi|requeir|diga)\w*/;

function categorize(kind: DocumentKind, text: string, evento: string | null, prazo: ExtractedDeadline | null, desfecho: Outcome | null, hearing: Hearing | null): Category | null {
  const ascii = plain(`${evento ?? ""} ${text}`);
  const head = ascii.slice(0, 1500);
  if (hearing || /audiencia (de )?\w*\s*(designada|redesignada)|\bevento audiencia/.test(plain(evento ?? ""))) return "audiencia";
  const judgment = ["sentenca", "acordao", "decisao_monocratica"].includes(kind);
  // Custas/preparo: só quando alguma frase PEDE o recolhimento (condenar "ao pagamento das custas" ou acolher comprovação não é providência).
  const asksCosts = ascii.split(".").some((sentence) => /\b(custas|preparo|taxa judiciaria)\b/.test(sentence)
    && /\b(recolh(?:a|am|er|erem|a-se)|providencie|comprove|efetue|complemente|devera(?:o)? (?:recolher|pagar)|intimad[oa]s?|no prazo)\b/.test(sentence)
    && !/\b(condeno|condenar|condenado|arcara|arcar|honorarios|acolho|afasto|comprovou|comprovado|recolhid[oa]s?|isento|gratuidade)\b/.test(sentence));
  if (asksCosts && !judgment) return "custas";
  // Defesa: citação para contestar (não "citada para contrarrazoar", nem contestação já apresentada, nem distribuição/atas).
  if (!judgment && kind !== "distribuicao" && /cite-se[^.]{0,200}(?:contest|defesa)|citacao[^.]{0,120}para (?:apresentar )?(?:contest|defesa)|para (?:apresentar |oferecer )?(?:a )?contest|\bapresente\w* (?:a )?contestacao|\boferec\w+ (?:a )?contestacao|prazo para (?:a )?contestacao/.test(head)) return "defesa";
  if (desfecho && ["sentenca", "acordao", "decisao_monocratica", "decisao"].includes(kind)) return "recurso";
  // Intimação curta sobre o resultado de um julgamento: o evento diz o que saiu.
  if (/juntada de acordao|^julgada|conhecido o recurso|decisao interlocutoria|sentenca|extinta a (execucao|acao)/.test(plain(evento ?? ""))) return "recurso";
  if (["sentenca", "acordao", "decisao_monocratica"].includes(kind)) return "recurso";
  if (prazo || ACTION_VERBS.test(head)) return "diligencia";
  // Pauta de julgamento e distribuição: só ciência, sem providência.
  if (/inclusao do processo para julgamento|sessao virtual/.test(plain(evento ?? "")) || kind === "distribuicao") return "ciencia";
  return null;
}

export function extractFacts(input: { text: string; tipoDocumento?: string | null }): ExtractedFacts {
  const kind = documentKind(input.tipoDocumento);
  // Atas de sessão listam dezenas de processos (centenas de milhares de caracteres): não há fato único a extrair.
  if (kind === "ata") return { docKind: kind, stub: null, evento: null, prazo: null, desfecho: null, movimento: null, valores: [], audiencia: null, categoria: null };
  const text = (input.text ?? "").slice(0, 60_000);
  const stub = parseStub(text);
  const evento = stub?.evento ?? null;

  let prazo: ExtractedDeadline | null = null;
  if (stub && (stub.dias !== null || stub.prazoData)) {
    prazo = stub.dias !== null
      ? { dias: stub.dias, metodo: stub.metodo, metodoExplicito: stub.metodo !== null, data: null, generico: false, origem: "stub", trecho: `${stub.dias} dias ${stub.metodo === "calendar" ? "corridos" : "úteis"}` }
      : { dias: null, metodo: null, metodoExplicito: false, data: stub.prazoData, generico: false, origem: "stub", trecho: `prazo de ${stub.prazoData}` };
  } else if (!stub) {
    prazo = extractDeadlineFromText(text);
  }

  const desfecho = extractOutcome(stub ? "" : text, evento);
  const audiencia = stub ? null : extractHearing(text);
  return {
    docKind: kind,
    stub,
    evento,
    prazo,
    desfecho,
    movimento: extractMovement(text),
    valores: extractAmounts(text),
    audiencia,
    categoria: categorize(kind, stub ? "" : text, evento, prazo, desfecho, audiencia),
  };
}
