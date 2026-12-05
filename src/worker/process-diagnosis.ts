/**
 * Controladoria: "o que está acontecendo" em cada processo. Regras puras, sem chute: cada conclusão carrega a prova
 * (fonte, data e trecho). Código padronizado do DataJud (TPU) = confirmado; texto do DJEN = provável; sem regra = não identificado.
 */
export const SITUATIONS = {
  arquivado: "Arquivado",
  suspenso: "Suspenso / sobrestado",
  acordo: "Acordo homologado",
  pagamento: "Pagamento / alvará",
  transitado: "Transitado em julgado",
  julgado: "Julgado, aguardando recurso ou trânsito",
  concluso: "Aguardando o juiz",
  documento: "Pedido de documento",
  providencia: "Intimação com providência",
  nao_identificado: "Não identificado",
  sem_dados: "Sem dados do tribunal",
} as const;
export type Situation = keyof typeof SITUATIONS;
export type Confidence = "confirmado" | "provavel" | "nenhuma";

export interface DiagnosisMovement { codigo: number; nome: string; dataHora: string; complementos?: string[] }
export interface DiagnosisText { date: string; title: string; text: string }
export interface Diagnosis { situation: Situation; confidence: Confidence; source: "DataJud" | "DJEN" | null; date: string | null; evidence: string | null }

const ARCHIVE = new Set([22, 246]);
const REOPEN = new Set([893, 849]);
const SUSPEND = new Set([245, 272, 275, 898]);
const LIFT = new Set([12066]);
const AGREEMENT = new Set([466, 14099]);
const FINAL = new Set([848]);
const JUDGMENT = new Set([196, 219, 220, 221, 237, 238, 239, 454, 459, 461]);
const CONCLUSION = new Set([51]);
/** Decisões e despachos: o juiz já respondeu à conclusão anterior. */
const ANSWERED = new Set([11010, 12164, 12185, 785]);

export const plain = (value: string): string => value.replace(/<[^>]+>/g, " ").replace(/&([a-zA-Z])(?:acute|grave|circ|tilde|cedil|uml);/g, "$1").replace(/&nbsp;/g, " ").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

interface TextRule { situation: Situation; pattern: RegExp; unless?: RegExp }
/** Ordem importa: a primeira regra que casar no texto vence. Exigem o comando do juiz, não a simples menção. */
const TEXT_RULES: TextRule[] = [
  { situation: "arquivado", pattern: /\b(arquivem-se|arquive-se|determino o arquivamento|remetam-se (os autos )?ao arquivo)\b/, unless: /(sob pena|apos|certificad|havendo|transit|oportunamente|decorrido|nada (mais )?(sendo )?(requerido|havendo)|cumprid|caso |se nada|em nada)/ },
  { situation: "suspenso", pattern: /\b(suspendo (o (processo|feito|curso)|a tramitacao)|determino (a suspensao|o sobrestamento) d(o|a) (processo|feito|tramitacao|autos)|processo (suspenso|sobrestado)|autos (suspensos|sobrestados))\b/, unless: /(indefiro|rejeito)[^.]{0,60}(suspens|sobrest)/ },
  { situation: "acordo", pattern: /\bhomologo[^.]{0,80}\b(acordo|transacao)\b/, unless: /(deixo de homologar|nao homologo)/ },
  { situation: "pagamento", pattern: /\b(expeca-se (o )?alvara|alvara (de levantamento )?expedido|defiro (a expedicao d[eo] )?alvara)\b/, unless: /(alvara de soltura)/ },
  { situation: "documento", pattern: /\b(junt(e|ar)|apresent(e|ar)|comprov(e|ar)|emend(e|ar)|regulariz(e|ar))\b[^.]{0,90}\b(documentos?|comprovantes?|procuracao|inicial|declaracao|extratos?|representacao processual)\b/ },
  { situation: "providencia", pattern: /\b(intime-se|intimem-se|fica(m)? intimad[oa]s?)\b[^.]{0,200}\b(no prazo|para,? (querendo,? )?(se manifestar|manifestar|apresentar|requerer|recolher|pagar|cumprir|contrarrazoar|oferecer))\b/ },
];

const TITLE_RULES: Array<[RegExp, Situation]> = [
  [/^homologatoria de acordo/, "acordo"],
  [/^sentenca de arquivamento/, "julgado"],
  [/^(com julgamento de merito|sem julgamento de merito|sentenca|improcedencia|procedencia|acordao)\b/, "julgado"],
];

function sentenceAround(text: string, index: number): string {
  return text.slice(Math.max(0, index - 80), index + 180).trim();
}

/** "Havendo recurso, intime-se...", "após, conclusos": é o que fazer SE ou DEPOIS, não o que já aconteceu. */
const CONDITIONAL = /\b(havendo|caso|em caso|na hipotese|se houver|se interpost|sobrevindo|apos|decorrido|com o transito|transitad[oa]|transitando|certificado o transito|oportunamente)\b/;

/** Primeiro trecho em que o comando aparece sem condição na mesma frase. */
export function firmMatch(body: string, pattern: RegExp): RegExpExecArray | null {
  for (const match of body.matchAll(new RegExp(pattern.source, "g"))) {
    const start = Math.max(body.lastIndexOf(". ", match.index), body.lastIndexOf("; ", match.index), match.index - 160);
    if (!CONDITIONAL.test(body.slice(Math.max(0, start), match.index + match[0].length))) return match as RegExpExecArray;
  }
  return null;
}

/** Atos que mostram o processo andando: depois de um arquivamento, contradizem o "arquivado". */
export const ACTIVITY = new Set([51, 11010, 12164, 12185, 14739, 12749, 219, 220, 221, 237, 238, 239]);

/** Lê um texto do DJEN; nulo quando nenhuma regra permite concluir. */
export function readPublication(item: DiagnosisText): { situation: Situation; evidence: string } | null {
  const body = plain(item.text);
  for (const rule of TEXT_RULES) {
    const match = firmMatch(body, rule.pattern);
    if (!match) continue;
    const around = body.slice(Math.max(0, match.index - 160), match.index + match[0].length + 120);
    if (rule.unless?.test(around)) continue;
    return { situation: rule.situation, evidence: sentenceAround(body, match.index) };
  }
  const title = plain(item.title);
  const byTitle = TITLE_RULES.find(([pattern]) => pattern.test(title));
  return byTitle ? { situation: byTitle[1], evidence: item.title } : null;
}

interface Signal { date: string; order: number; result: Diagnosis | null }

/**
 * Do mais novo para o mais antigo, vence o primeiro fato que define a situação. Juntadas, petições e publicações não definem nada.
 * Desarquivamento e fim de suspensão cancelam o arquivamento/suspensão anteriores.
 */
export function diagnose(movements: DiagnosisMovement[], texts: DiagnosisText[]): Diagnosis {
  if (!movements.length && !texts.length) return { situation: "sem_dados", confidence: "nenhuma", source: null, date: null, evidence: null };
  const sorted = [...movements].filter((move) => move.dataHora).sort((a, b) => b.dataHora.localeCompare(a.dataHora));
  let reopened = false;
  let lifted = false;
  let answered = false;
  let activity = false;
  let fromCodes: Diagnosis | null = null;
  for (const move of sorted) {
    const code = Number(move.codigo);
    const found = (situation: Situation): Diagnosis => ({ situation, confidence: "confirmado", source: "DataJud", date: move.dataHora.slice(0, 10), evidence: [move.nome, ...(move.complementos ?? [])].filter(Boolean).join(" · ") });
    if (REOPEN.has(code)) { reopened = true; continue; }
    if (LIFT.has(code)) { lifted = true; continue; }
    if (ARCHIVE.has(code)) {
      if (reopened) continue;
      if (activity) return { situation: "nao_identificado", confidence: "nenhuma", source: "DataJud", date: move.dataHora.slice(0, 10), evidence: "Há arquivamento seguido de novos atos no processo: conferir no tribunal." };
      fromCodes = found("arquivado"); break;
    }
    if (ACTIVITY.has(code) && !JUDGMENT.has(code) && !CONCLUSION.has(code)) activity = true;
    if (SUSPEND.has(code)) { if (lifted || reopened) continue; fromCodes = found("suspenso"); break; }
    if (AGREEMENT.has(code)) { fromCodes = found("acordo"); break; }
    if (FINAL.has(code)) { fromCodes = found("transitado"); break; }
    if (JUDGMENT.has(code)) { fromCodes = found("julgado"); break; }
    if (CONCLUSION.has(code)) { if (answered) { activity = true; continue; } fromCodes = found("concluso"); break; }
    if (ANSWERED.has(code)) answered = true;
  }
  const signals: Signal[] = texts.map((item) => {
    const read = readPublication(item);
    return { date: item.date.slice(0, 10), order: 0, result: read ? { situation: read.situation, confidence: "provavel" as const, source: "DJEN" as const, date: item.date.slice(0, 10), evidence: read.evidence } : null };
  }).filter((signal) => signal.result).sort((a, b) => b.date.localeCompare(a.date));
  const fromText = signals[0]?.result ?? null;
  // O texto só passa na frente do código quando é de data POSTERIOR; arquivamento confirmado não é desfeito por texto.
  if (fromCodes && (!fromText || fromCodes.situation === "arquivado" || fromText.date! <= fromCodes.date!)) return fromCodes;
  if (fromText) return fromText;
  const lastDate = sorted[0]?.dataHora.slice(0, 10) ?? [...texts].map((item) => item.date.slice(0, 10)).sort().at(-1) ?? null;
  return { situation: "nao_identificado", confidence: "nenhuma", source: null, date: lastDate, evidence: sorted[0]?.nome ?? null };
}
