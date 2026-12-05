/** Em que caixa o processo está, pelo fato mais recente do tribunal (código do DataJud ou comando lido no texto do DJEN). */
import { DiagnosisMovement, DiagnosisText, plain, readPublication } from "./process-diagnosis";

export interface BoxResult { box: string; confidence: "confirmado" | "provavel" | "nenhuma"; source: "DataJud" | "DJEN" | null; date: string | null; evidence: string | null }

const CODE_BOX: Record<number, string> = { 22: "arquivado", 246: "arquivado", 466: "acordo", 14099: "acordo", 219: "prazo_recurso", 220: "prazo_recurso", 221: "prazo_recurso", 454: "prazo_recurso", 459: "prazo_recurso", 461: "prazo_recurso", 237: "aguardando_transito", 238: "aguardando_transito", 239: "aguardando_transito", 417: "aguardando_acordao", 12749: "instrucao", 26: "ajuizado" };
const TRANSIT = 848;
const REOPEN = new Set([893, 849]);

/** Comandos no texto, do estágio mais adiantado para o mais inicial: um texto costuma citar fases anteriores. */
const TEXT_BOXES: Array<[string, RegExp]> = [
  ["alvara_expedido", /\b(alvara (eletronico |judicial )?(expedido|assinado)|expedido (o )?alvara|expeca-se (o )?alvara)\b(?![^.]{0,20}soltura)/],
  ["penhora", /\b(defiro|determino|proceda-se)[^.]{0,100}\b(penhora|sisbajud|bacenjud)\b/],
  ["impugnacao", /\b(intime-se|manifeste-se)[^.]{0,140}\bimpugnacao ao cumprimento\b/],
  ["cumprimento_protocolado", /\b(intime-se[^.]{0,120}(executad|devedor)[^.]{0,160}(pagar|pagamento|cumprir)|pagar voluntariamente)\b/],
  ["calculo", /\b(apresentar?|junte|juntar)[^.]{0,80}\b(planilha|memoria de calculo|calculos? atualizad)/],
  ["contrarrazoes", /\b(intime-se|intimad[oa])[^.]{0,200}\bcontrarrazoes\b/],
  ["aguardando_acordao", /\b(remetam-se|encaminhem-se|subam)[^.]{0,80}\b(egregio tribunal|tribunal de justica|turma recursal|instancia superior)\b/],
  ["instrucao", /\b(designo|designada)[^.]{0,60}\b(pericia|audiencia de instrucao)\b|\bnomeio[^.]{0,40}perit[oa]\b/],
  ["aguardando_sentenca", /\b(conclusos para (prolacao de )?sentenca|anuncio o julgamento antecipado|julgamento antecipado do (merito|pedido))\b/],
  ["replica", /\b(manifestar-se sobre a contestacao|apresentar replica|replica a contestacao)\b/],
  ["aguardando_citacao", /\b(cite-se|citem-se|determino a citacao)\b/],
];
const TITLE_BOXES: Array<[RegExp, string]> = [
  [/^(acordao|votos|ementa)/, "aguardando_transito"],
  [/^ata de sess/, "aguardando_acordao"],
  [/^(sentenca|com julgamento de merito|sem julgamento de merito|procedencia|improcedencia)/, "prazo_recurso"],
  [/^distribuic/, "ajuizado"],
];

/** "Havendo recurso, intime-se...", "após, conclusos para sentença": é o que fazer SE ou DEPOIS, não o que já aconteceu. */
const CONDITIONAL = /\b(havendo|caso|em caso|na hipotese|se houver|se interpost|sobrevindo|apos|decorrido|com o transito|transitad[oa]|transitando|certificado o transito|oportunamente)\b/;

/** Primeiro trecho em que o comando aparece sem condição na mesma frase. */
function firmMatch(body: string, pattern: RegExp): RegExpExecArray | null {
  for (const match of body.matchAll(new RegExp(pattern.source, "g"))) {
    const start = Math.max(body.lastIndexOf(". ", match.index), body.lastIndexOf("; ", match.index), match.index - 160);
    if (!CONDITIONAL.test(body.slice(Math.max(0, start), match.index + match[0].length))) return match as RegExpExecArray;
  }
  return null;
}

export function readBox(item: DiagnosisText): { box: string; evidence: string } | null {
  const body = plain(item.text);
  const basic = readPublication(item);
  if (basic && (basic.situation === "arquivado" || basic.situation === "acordo")) return { box: basic.situation, evidence: basic.evidence };
  for (const [box, pattern] of TEXT_BOXES) {
    const match = firmMatch(body, pattern);
    if (match) return { box, evidence: body.slice(Math.max(0, match.index - 80), match.index + 180).trim() };
  }
  const title = plain(item.title);
  const byTitle = TITLE_BOXES.find(([pattern]) => pattern.test(title));
  return byTitle ? { box: byTitle[1], evidence: item.title } : null;
}

/** Depois disso o prazo de recurso ou de contrarrazões (15 dias úteis, com folga) já passou; falta conferir se transitou ou se o recurso subiu. */
const APPEAL_WINDOW_DAYS = 45;

export function classifyBox(movements: DiagnosisMovement[], texts: DiagnosisText[], today = new Date().toISOString().slice(0, 10)): BoxResult {
  const result = latestBox(movements, texts);
  if ((result.box !== "prazo_recurso" && result.box !== "contrarrazoes") || !result.date) return result;
  const age = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${result.date}T00:00:00Z`)) / 86_400_000;
  return age > APPEAL_WINDOW_DAYS ? { ...result, box: "conferir_transito", confidence: "provavel" } : result;
}

function latestBox(movements: DiagnosisMovement[], texts: DiagnosisText[]): BoxResult {
  if (!movements.length && !texts.length) return { box: "sem_dados", confidence: "nenhuma", source: null, date: null, evidence: null };
  const sorted = [...movements].filter((move) => move.dataHora).sort((a, b) => b.dataHora.localeCompare(a.dataHora));
  let reopened = false;
  let fromCode: BoxResult | null = null;
  for (const move of sorted) {
    const code = Number(move.codigo);
    if (REOPEN.has(code)) { reopened = true; continue; }
    let box: string | undefined = CODE_BOX[code];
    let confidence: BoxResult["confidence"] = "confirmado";
    // Depois do trânsito: improcedente encerra; os demais seguem para o cálculo (a conferir, por isso "provável").
    if (code === TRANSIT) { box = sorted.some((other) => Number(other.codigo) === 220) ? "improcedente" : "calculo"; confidence = "provavel"; }
    if (!box || (reopened && box === "arquivado")) continue;
    fromCode = { box, confidence, source: "DataJud", date: move.dataHora.slice(0, 10), evidence: move.nome };
    break;
  }
  const fromText = texts.map((item): BoxResult | null => {
    const read = readBox(item);
    return read ? { box: read.box, confidence: "provavel", source: "DJEN", date: item.date.slice(0, 10), evidence: read.evidence } : null;
  }).filter((value): value is BoxResult => Boolean(value)).sort((a, b) => b.date!.localeCompare(a.date!))[0] ?? null;
  if (fromCode && (!fromText || fromCode.box === "arquivado" || fromText.date! <= fromCode.date! || fromText.box === "ajuizado")) return fromCode;
  if (fromText) return fromText;
  return { box: "nao_identificado", confidence: "nenhuma", source: null, date: sorted[0]?.dataHora.slice(0, 10) ?? null, evidence: sorted[0]?.nome ?? null };
}
