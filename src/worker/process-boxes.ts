/** Em que caixa o processo está, pelo fato mais recente do tribunal (código do DataJud ou comando lido no texto do DJEN). */
import { ACTIVITY, DiagnosisMovement, DiagnosisText, firmMatch, plain, readPublication } from "./process-diagnosis";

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

/** Fases anteriores ao cumprimento: se o tribunal já reclassificou o processo como cumprimento/execução, ele passou delas. */
const BEFORE_ENFORCEMENT = new Set(["ajuizado", "calculo", "conferir_transito", "aguardando_transito", "prazo_recurso", "nao_identificado"]);

export function classifyBox(movements: DiagnosisMovement[], texts: DiagnosisText[], today = new Date().toISOString().slice(0, 10), classe: string | null = null): BoxResult {
  const result = latestBox(movements, texts);
  if (classe && BEFORE_ENFORCEMENT.has(result.box) && /^(cumprimento de sentenca|cumprimento provisorio|execucao)/.test(plain(classe))) {
    return { box: "cumprimento_protocolado", confidence: "confirmado", source: "DataJud", date: result.date, evidence: `Classe do processo no DataJud: ${classe}` };
  }
  if ((result.box !== "prazo_recurso" && result.box !== "contrarrazoes") || !result.date) return result;
  const age = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${result.date}T00:00:00Z`)) / 86_400_000;
  return age > APPEAL_WINDOW_DAYS ? { ...result, box: "conferir_transito", confidence: "provavel" } : result;
}

function latestBox(movements: DiagnosisMovement[], texts: DiagnosisText[]): BoxResult {
  if (!movements.length && !texts.length) return { box: "sem_dados", confidence: "nenhuma", source: null, date: null, evidence: null };
  const sorted = [...movements].filter((move) => move.dataHora).sort((a, b) => b.dataHora.localeCompare(a.dataHora));
  let reopened = false;
  let fromCode: BoxResult | null = null;
  let activity = false;
  for (const move of sorted) {
    const code = Number(move.codigo);
    if (REOPEN.has(code)) { reopened = true; continue; }
    let box: string | undefined = CODE_BOX[code];
    let confidence: BoxResult["confidence"] = "confirmado";
    // Depois do trânsito: só vai para o cálculo com resultado favorável registrado; sem prova do resultado, fica para conferir.
    if (code === TRANSIT) {
      const has = (...codes: number[]) => sorted.some((other) => codes.includes(Number(other.codigo)));
      // Resultados opostos no mesmo processo (improcedência e procedência/provimento): só a leitura dos autos resolve.
      const favorable = has(219, 221, 237, 238);
      box = favorable && !has(220) ? "calculo" : has(220) && !favorable ? "improcedente" : "conferir_transito";
      confidence = "provavel";
    }
    if (!box && ACTIVITY.has(code)) activity = true;
    if (!box || (reopened && box === "arquivado")) continue;
    if (box === "arquivado" && (activity || sorted.some((other) => other.dataHora > move.dataHora && ACTIVITY.has(Number(other.codigo))))) {
      return { box: "nao_identificado", confidence: "nenhuma", source: "DataJud", date: move.dataHora.slice(0, 10), evidence: "Há arquivamento seguido de novos atos no processo: conferir no tribunal." };
    }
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
