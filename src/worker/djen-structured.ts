/**
 * Leitura dos dados que o DJEN já entrega estruturados (partes com polo, tipo do documento) e do formato fixo das
 * intimações curtas do PJe. Funções puras: nada aqui acessa banco, rede ou relógio.
 */

export type PartyPole = "A" | "P" | "T" | "D";

export interface PartiesSummary {
  /** Polo ativo (autor, requerente, exequente, apelante...). */
  ativo: string[];
  /** Polo passivo (réu, requerido, executado, apelado...). */
  passivo: string[];
  /** Terceiros (T) e demais polos informados (D). */
  terceiros: string[];
  total: number;
  /** O DJEN mascara as partes de processos sigilosos com "SIGILO". */
  sigiloso: boolean;
}

function cleanName(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function nameKey(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Aceita o array de `destinatarios` do DJEN (ou o JSON dele gravado) e devolve as partes sem repetição, por polo. */
export function summarizeParties(raw: unknown): PartiesSummary {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try { list = JSON.parse(raw); } catch { list = []; }
  }
  const summary: PartiesSummary = { ativo: [], passivo: [], terceiros: [], total: 0, sigiloso: false };
  if (!Array.isArray(list)) return summary;
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const name = cleanName(record.nome ?? record.name);
    if (!name) continue;
    const pole = String(record.polo ?? record.pole ?? "").trim().toUpperCase();
    const key = `${pole}|${nameKey(name)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (nameKey(name) === "sigilo") summary.sigiloso = true;
    if (pole === "A") summary.ativo.push(name);
    else if (pole === "P") summary.passivo.push(name);
    else summary.terceiros.push(name);
    summary.total += 1;
  }
  return summary;
}

export type DocumentKind = "sentenca" | "acordao" | "decisao_monocratica" | "decisao" | "despacho" | "ato_ordinatorio" | "notificacao" | "intimacao" | "distribuicao" | "ata" | "outros";

function plain(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Agrupa os muitos `tipoDocumento` do DJEN (Sentença, COM JULGAMENTO DE MÉRITO, Votos cíveis...) em poucas famílias. */
export function documentKind(tipoDocumento: string | null | undefined): DocumentKind {
  const value = plain(tipoDocumento ?? "");
  if (!value) return "outros";
  if (/^ata\b|\bata de sess/.test(value)) return "ata";
  if (/distribuicao|distribuic/.test(value)) return "distribuicao";
  if (/sentenca|julgamento de merito|homologa/.test(value)) return "sentenca";
  if (/votos?\b|acordao|ementa/.test(value)) return "acordao";
  if (/decisao monocratica/.test(value)) return "decisao_monocratica";
  if (/ato ordinatorio/.test(value)) return "ato_ordinatorio";
  if (/despacho\/decisao|decisao|saneador/.test(value)) return "decisao";
  if (/despacho/.test(value)) return "despacho";
  if (/notificacao/.test(value)) return "notificacao";
  if (/intimacao/.test(value)) return "intimacao";
  return "outros";
}

export interface StubInfo {
  /** Parte que a intimação diz representar ("Para advogados/curador/defensor de X"). */
  cliente: string;
  /** Prazo em dias quando o texto diz "com prazo de N dias úteis|corridos". */
  dias: number | null;
  metodo: "business" | "calendar" | null;
  /** Prazo informado como data ("com prazo de 4 de Novembro de 2026"), em AAAA-MM-DD. */
  prazoData: string | null;
  /** Nome do evento do processo ("JUNTADA DE ACÓRDÃO"). */
  evento: string;
  /** Data do EVENTO (não da intimação), em AAAA-MM-DD. */
  eventoEm: string | null;
  /** Para "INCLUSÃO ... SESSÃO VIRTUAL DE dd/mm/aaaa hh:mm ATÉ dd/mm/aaaa hh:mm": período da sessão. */
  sessaoVirtual: { de: string; ate: string } | null;
}

const MONTHS: Record<string, string> = { janeiro: "01", fevereiro: "02", marco: "03", abril: "04", maio: "05", junho: "06", julho: "07", agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12" };

function brToIso(value: string): string | null {
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function longDateToIso(value: string): string | null {
  const match = value.match(/^(\d{1,2}) de ([A-Za-zçÇ]+) de (\d{4})$/);
  if (!match) return null;
  const month = MONTHS[plain(match[2])];
  return month ? `${match[3]}-${month}-${match[1].padStart(2, "0")}` : null;
}

/** Intimação curta do PJe: "Para advogados/curador/defensor de X [com prazo de N dias úteis] - Referente ao evento Y (dd/mm/aaaa)." */
export function parseStub(text: string): StubInfo | null {
  const body = text.replace(/\s+/g, " ").trim();
  const match = body.match(/^Para advogados(?:\/curador\/defensor)? de (.+?)(?: com prazo de (\d{1,3}) dias? (úteis|útil|uteis|util|corridos)| com prazo de (\d{1,2} de [A-Za-zçÇ]+ de \d{4}))? - Referente ao evento (.+?)\.?$/i);
  if (!match) return null;
  let evento = match[5].trim();
  let eventoEm: string | null = null;
  const tail = evento.match(/^(.*?)\s*\((\d{2}\/\d{2}\/\d{4})\)$/);
  if (tail) { evento = tail[1].trim(); eventoEm = brToIso(tail[2]); }
  // Duas formas de pauta no TJAM: a sessão virtual tem intervalo ("DE x ATÉ y") e a
  // presencial/videoconferência tem um dia só ("DE x 09:00"). Sem a segunda, perdíamos ~10% dos
  // avisos de julgamento — justamente os de maior antecedência.
  const session = evento.match(/SESS[ÃA]O[A-Za-zÇÃÕÉÊÍÓÚçãõéêíóú/\s]*?DE (\d{2}\/\d{2}\/\d{4})(?:\s+\d{2}:\d{2})?(?:\s+AT[ÉE]\s+(\d{2}\/\d{2}\/\d{4}))?/i);
  const sessionFrom = session ? brToIso(session[1]) ?? session[1] : null;
  const sessionTo = session ? (session[2] ? brToIso(session[2]) ?? session[2] : sessionFrom) : null;
  return {
    cliente: match[1].trim(),
    dias: match[2] ? Number(match[2]) : null,
    metodo: match[3] ? (/corridos/i.test(match[3]) ? "calendar" : "business") : null,
    prazoData: match[4] ? longDateToIso(match[4]) : null,
    evento,
    eventoEm,
    sessaoVirtual: sessionFrom && sessionTo ? { de: sessionFrom, ate: sessionTo } : null,
  };
}

/** Parte contrária ao cliente informado, quando o DJEN trouxe os dois polos; null se não der para saber com segurança. */
export function counterpartyOf(parties: PartiesSummary, cliente: string | null | undefined): string | null {
  const client = cliente ? nameKey(cleanName(cliente)) : "";
  if (!client) return null;
  const inActive = parties.ativo.some((name) => nameKey(name) === client);
  const inPassive = parties.passivo.some((name) => nameKey(name) === client);
  if (inActive === inPassive) return null;
  const opposite = inActive ? parties.passivo : parties.ativo;
  return opposite.length ? opposite.join(" e ") : null;
}
