// Leitura estruturada do teor das intimações (DJEN): tipo do ato, dispositivo, trecho de ata de sessão, sigilo e limpeza de HTML.
// Funções PURAS (só recebem texto): nada aqui grava no banco nem altera o texto original; tudo gera campos derivados.

export type ActType = "ata_de_sessao" | "sentenca" | "acordao" | "decisao_monocratica" | "despacho" | "ato_ordinatorio" | "sigilo" | "intimacao";

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", ordf: "ª", ordm: "º", deg: "°", sect: "§", hellip: "…", ndash: "–", mdash: "—",
  laquo: "«", raquo: "»", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", bull: "•", middot: "·", copy: "©", euro: "€",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Agrave: "À", Egrave: "È", Acirc: "Â", Ecirc: "Ê", Ocirc: "Ô", Atilde: "Ã", Otilde: "Õ", Ccedil: "Ç", Uuml: "Ü", Ntilde: "Ñ",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", agrave: "à", egrave: "è", acirc: "â", ecirc: "ê", ocirc: "ô", atilde: "ã", otilde: "õ", ccedil: "ç", uuml: "ü", ntilde: "ñ",
};

/** Decodifica entidades HTML (nomeadas e numéricas). Só para exibição/derivados; o texto original gravado nunca é alterado. */
export function decodeHtmlEntities(value: string): string {
  if (!value || !value.includes("&")) return value;
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const code = entity[1].toLowerCase() === "x" ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity] ?? NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function plain(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const CNJ_PATTERN = "\\d{7}-\\d{2}\\.\\d{4}\\.\\d\\.\\d{2}\\.\\d{4}";

function distinctCnjCount(text: string): number {
  return new Set(text.match(new RegExp(CNJ_PATTERN, "g")) ?? []).size;
}

/** Aviso padrão de segredo de justiça: não há conteúdo a resumir. */
export function isSigiloso(text: string): boolean {
  const normalized = plain(text);
  return normalized.length < 700 && /sigilo|segredo de justica/.test(normalized) && /acesse o sistema|acesse o sistema projudi|consulte (o|os) autos?|para ter acesso/.test(normalized);
}

/** Primeiro "ato" identificável no começo do texto (cabeçalhos do tribunal vêm antes). */
export function detectActType(text: string): ActType {
  if (isSigiloso(text)) return "sigilo";
  const normalized = plain(text);
  const head = normalized.slice(0, 900);
  if (/ata (da|de|do) (\d+\S* )?(sessao|julgamento)|pauta de julgamento|resultado do julgamento|sessao (ordinaria|extraordinaria|virtual)/.test(head) && distinctCnjCount(text) >= 3) return "ata_de_sessao";
  if (distinctCnjCount(text) >= 8 && /relator:/.test(normalized) && /decisao principal:|magistrado\(s\)/.test(normalized)) return "ata_de_sessao";
  if (/\bato ordinatorio\b/.test(head) || /\bde ordem d[oa] (meritissim|juiz|excelentissim)/.test(normalized.slice(0, 1500))) return "ato_ordinatorio";
  if (/\bsentenca\b/.test(head) && /dispositivo|julgo|extingo|homologo|ante o exposto|diante do exposto/.test(normalized)) return "sentenca";
  // Sentença sem o título "SENTENÇA" no começo (comum nos Juizados): relatório dispensado/dispositivo com "julgo extinta/procedente...".
  if (/dispensado (o )?relatorio/.test(normalized) && /\bjulgo\b|extingo|homologo/.test(normalized) && /ante o exposto|diante do exposto|pelo exposto|isto posto/.test(normalized)) return "sentenca";
  if (/\bjulgo\s+(extint|procedente|improcedente|parcialmente)/.test(normalized) && /ante o exposto|diante do exposto|pelo exposto|isto posto/.test(normalized) && distinctCnjCount(text) < 3) return "sentenca";
  // Decisão sem título (interlocutória ou em recurso): marcador de dispositivo + verbo de decisão, em texto curto e sem lista de processos.
  if (normalized.length < 12_000 && distinctCnjCount(text) < 3 && /ante o exposto|diante do exposto|pelo exposto|isto posto|pelas razoes/.test(normalized) && /\b(homologo|defiro|indefiro|determino|rejeito|acolho|nego provimento|dou provimento|nao conheco|conheco e (nego|dou))\b/.test(normalized)) return /acordao|por unanimidade|\bturma\b|\bcamara\b/.test(normalized) ? "acordao" : "decisao_monocratica";
  if (/\bacordao\b|\bementa\b/.test(head) && /nego provimento|dou provimento|conheco d[oe]|negaram provimento|deram provimento|por unanimidade/.test(normalized)) return "acordao";
  if (/\bdecisao monocratica\b/.test(head) || (/\bdecisao\b/.test(head) && /\b(defiro|indefiro|decido|determino|nego seguimento|nao conheco)\b/.test(normalized))) return "decisao_monocratica";
  if (/\bdespacho\b/.test(head)) return "despacho";
  if (/\bato ordinatorio\b/.test(normalized.slice(0, 2500))) return "ato_ordinatorio";
  return "intimacao";
}

export function actTypeLabel(type: ActType): string {
  return ({
    ata_de_sessao: "Ata de sessão de julgamento", sentenca: "Sentença", acordao: "Acórdão", decisao_monocratica: "Decisão monocrática",
    despacho: "Despacho", ato_ordinatorio: "Ato ordinatório", sigilo: "Intimação sob sigilo", intimacao: "Intimação",
  } as Record<ActType, string>)[type];
}

// ---------------------------------------------------------------- limpeza de cabeçalho e assinatura

const SIGNATURE = /(documento assinado|assinado (digital|eletronicamente)|assinatura eletr[oô]nica|observa[cç][aã]o:\s*(a presente|esta|o presente)|esta intima[cç][aã]o foi|para acessar o teor|este documento foi|c[oó]digo de verifica[cç][aã]o)/i;

export function cutSignature(text: string): string {
  const match = SIGNATURE.exec(text);
  return match && match.index > 120 ? text.slice(0, match.index).trim() : text.trim();
}

const HEADER_SENTENCE = /^(poder judici[aá]rio|tribunal\b|ju[ií]zo\b|vara\b|comarca\b|turma recursal|estado d[oa]\b|processo\s*(n[ºo°.]|:)|autos n|n[ºo°.]\s*do processo|advogad[oa]s?\s*(\(s\))?:|oab\b|requerente:|requerid[oa]:|autor:|r[eé]u:|recorrente:|recorrid[oa]:|exequente:|executad[oa]:|partes?:|classe:|assunto:|intimad[oa]s?:|destinat[aá]rios?:)/i;

function sentences(text: string): string[] {
  // Abreviações ("art.", "inc.", "fls.", "mov.") não terminam frase: protege o ponto antes de dividir.
  const protectedText = text.replace(/\b(arts?|inc|al|par|fls?|mov|cf|dr|dra|sr|sra|proc|ref|obs|esp|n|p|pp|v|vs)\.(?=\s)/gi, "$1\u0001");
  return protectedText.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÀÂÊÔÃÕÇ0-9“"(])/u).map((part) => part.replace(/\u0001/g, ".").trim()).filter(Boolean);
}

/** Primeira frase com conteúdo: pula cabeçalho do tribunal, lista de advogados e identificação das partes. */
/** Depois do título do ato em maiúsculas (SENTENÇA, ATO ORDINATÓRIO...), fica só o corpo; antes dele só há cabeçalho do tribunal. */
export function bodyAfterHeader(text: string): string {
  const marker = /\b(ATO ORDINAT[ÓO]RIO|SENTEN[ÇC]A|DESPACHO|DECIS[ÃA]O MONOCR[ÁA]TICA|DECIS[ÃA]O|AC[ÓO]RD[ÃA]O)\b/.exec(text.slice(0, 1_500));
  return marker ? text.slice(marker.index + marker[0].length).trim() : text;
}

export function firstContentSentence(text: string, fallback = ""): string {
  const body = bodyAfterHeader(cutSignature(text));
  for (const part of sentences(body)) {
    if (part.length < 25) continue;
    if (HEADER_SENTENCE.test(part)) continue;
    const letters = part.replace(/[^A-Za-zÀ-ú]/g, "");
    const upper = part.replace(/[^A-ZÀ-Ú]/g, "");
    if (letters.length > 20 && upper.length / letters.length > 0.85 && part.length < 160) continue;
    return part.slice(0, 500);
  }
  return (fallback || body).slice(0, 500);
}

const STRONG_MARKER = /(\bdispositivo\b(?!s)\s*[:\-–]?|ante o exposto|diante do exposto|pelo exposto|isto posto|pelas raz[oõ]es)/;

const DISPOSITIVE = /(\bdispositivo\b(?!s)\s*[:\-–]?|ante o exposto|diante do exposto|pelo exposto|isto posto|pelas raz[oõ]es|julgo\s|conhe[cç]o d[oe]|nego provimento|dou provimento|nego seguimento|defiro|indefiro|homologo|declaro extint[ao]|extingo|julgo extint[ao]|determino\s)/i;

/** Trecho do dispositivo/decisão (o que foi efetivamente decidido), sem cabeçalho nem assinatura. */
export function extractDispositivo(text: string): string | null {
  const body = cutSignature(text);
  // O dispositivo fica no FIM da decisão: entre os marcadores fortes vale o ÚLTIMO ("defiro" solto na fundamentação não conta).
  const strong = new RegExp(STRONG_MARKER.source, "gi");
  let match: RegExpExecArray | null = null;
  for (let found = strong.exec(body); found; found = strong.exec(body)) match = found;
  match ??= DISPOSITIVE.exec(body);
  if (!match) return null;
  let start = match.index;
  if (/^dispositivo/i.test(match[0])) start = match.index + match[0].length;
  // Ementa de acórdão: "IV. DISPOSITIVO E TESE 7. Recurso conhecido…" — tira o rótulo e o número e corta antes das listas que a ementa traz depois.
  const excerpt = body.slice(start).replace(/^[\s:\-–]+/, "").replace(/^e\s+tese\b[\s:.\-–]*(?:\d+\s*[.)]\s*)?/i, "").split(/\s*_{4,}|\s*dispositivos\s+relevantes\s+citados|\s*jurisprud[êe]ncia\s+relevante\s+citada/i)[0].trim();
  return excerpt ? excerpt.slice(0, 700) : null;
}

const ORDER_SENTENCE = /(ato ordinat[oó]rio|intime-se|intimem-se|fica[m]?\s+.{0,80}(intimad|ciente|cientificad)|d[eê]-se vista|manifeste-se|manifestem-se|no prazo de|pelo prazo de|dou vista|vista obrigat[oó]ria|apresente|cumpra-se|aguarde-se)/i;

/** O que a intimação determina: dispositivo (sentença/acórdão/decisão) ou o comando do ato ordinatório/despacho. */
export function extractDetermination(text: string, type: ActType): string | null {
  const body = bodyAfterHeader(cutSignature(text));
  if (type === "sentenca" || type === "acordao" || type === "decisao_monocratica") return extractDispositivo(body);
  const order = sentences(body).find((part) => ORDER_SENTENCE.test(part) && !HEADER_SENTENCE.test(part));
  return order ? order.slice(0, 700) : null;
}

// ---------------------------------------------------------------- atas de sessão (Turmas Recursais)

export interface ProcessSection {
  texto: string;
  classe: string | null;
  relator: string | null;
  recorrente: string | null;
  recorrido: string | null;
  decisao: string | null;
  votacao: string | null;
  magistrados: string | null;
  situacao: "julgado" | "julgamento_cancelado" | "retirado_de_pauta" | "pedido_de_vista" | "adiado" | "sem_decisao_identificada";
}

function between(section: string, label: string, stops: string[]): string | null {
  const start = new RegExp(`${label}\\s*:?\\s*`, "i").exec(section);
  if (!start) return null;
  const rest = section.slice(start.index + start[0].length);
  let end = rest.length;
  for (const stop of stops) {
    const found = new RegExp(`\\s${stop}\\s*:`, "i").exec(rest);
    if (found && found.index < end) end = found.index;
  }
  let value = rest.slice(0, end).replace(/[\s;]+$/g, "").trim();
  if (value.endsWith(".") && !/\b[A-Z]\.[A-Z]\.$/.test(value)) value = value.slice(0, -1).trim();
  return value ? value.slice(0, 400) : null;
}

/** Localiza, dentro da ata inteira, o item numerado do CNJ informado. Roda sobre o texto completo (antes de qualquer corte). */
export function extractProcessSection(fullText: string, cnj: string | null | undefined): ProcessSection | null {
  const digits = (cnj ?? "").replace(/\D/g, "");
  if (digits.length !== 20) return null;
  const masked = `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16)}`;
  const text = decodeHtmlEntities(fullText).replace(/\s+/g, " ");
  const item = new RegExp(`(?:^|[\\s])(\\d{1,4})\\.\\s+(${CNJ_PATTERN})\\s+-\\s+`, "g");
  const starts: Array<{ index: number; cnj: string }> = [];
  for (let match = item.exec(text); match; match = item.exec(text)) starts.push({ index: match.index + (match[0].startsWith(" ") ? 1 : 0), cnj: match[2] });
  const position = starts.findIndex((entry) => entry.cnj === masked);
  let section: string;
  if (position >= 0) {
    section = text.slice(starts[position].index, starts[position + 1]?.index ?? Math.min(text.length, starts[position].index + 3_000)).trim();
  } else {
    const at = text.indexOf(masked);
    if (at < 0) return null;
    section = text.slice(Math.max(0, at - 20), Math.min(text.length, at + 900)).trim();
  }
  const head = section.replace(new RegExp(`^\\d{1,4}\\.\\s+${CNJ_PATTERN}\\s+-\\s+`), "");
  const classe = /^(.*?)(?:\s+-\s+\d+[ªaº]?\s*Turma|\.\s*Relator|\s+Relator\s*:)/i.exec(head)?.[1]?.trim() ?? null;
  const relator = between(section, "Relator", ["Recorrente", "Recorrido", "Apelante", "Apelado", "Impedimentos?", "Suspei[cç][aã]o", "Decis[aã]o principal", "Magistrado"]);
  const recorrente = between(section, "(?:Recorrente|Apelante|Agravante|Embargante)", ["Recorrido", "Apelado", "Agravado", "Embargado", "Decis[aã]o principal", "Magistrado"]);
  const recorrido = between(section, "(?:Recorrido|Apelado|Agravado|Embargado)", ["Decis[aã]o principal", "Magistrado", "Recorrente"]);
  const decisionRaw = between(section, "Decis[aã]o principal", ["Magistrado\\(s\\)", "Magistrados?"]);
  const magistrados = between(section, "Magistrado\\(s\\) que votaram", ["Observa"]);
  const normalized = plain(section);
  let situacao: ProcessSection["situacao"] = decisionRaw ? "julgado" : "sem_decisao_identificada";
  if (/julgamento cancelado/.test(normalized)) situacao = "julgamento_cancelado";
  else if (/retirad[oa] de pauta/.test(normalized)) situacao = "retirado_de_pauta";
  else if (/pedido de vista|vista ao/.test(normalized)) situacao = "pedido_de_vista";
  else if (/adiad[oa]|sobrestad/.test(normalized)) situacao = "adiado";
  const vote = /\b(un[aâ]nime|por maioria|maioria)\b/i.exec(decisionRaw ?? section)?.[1] ?? null;
  return { texto: section.slice(0, 3_000), classe, relator, recorrente, recorrido, decisao: decisionRaw, votacao: vote ? vote.toLowerCase().replace("unânime", "unânime") : null, magistrados, situacao };
}

// ---------------------------------------------------------------- resumo coerente

export interface ActSummary {
  tipo: ActType;
  tipoRotulo: string;
  whatHappened: string;
  determination: string | null;
  sigiloso: boolean;
  trechoDoProcesso: ProcessSection | null;
}

/** Resumo derivado do ato (nunca do cabeçalho). `cnj` ajuda a localizar o item em atas de sessão. */
export function summarizeAct(fullText: string, cnj?: string | null): ActSummary {
  const text = decodeHtmlEntities(fullText);
  const tipo = detectActType(text);
  if (tipo === "sigilo") return { tipo, tipoRotulo: actTypeLabel(tipo), whatHappened: "Intimação sob sigilo: o teor só pode ser lido no sistema do tribunal.", determination: null, sigiloso: true, trechoDoProcesso: null };
  if (tipo === "ata_de_sessao") {
    const section = extractProcessSection(text, cnj);
    if (section) {
      const parts = [section.classe, section.relator ? `Relator: ${section.relator}` : null, section.decisao ? `Decisão: ${section.decisao}` : `Situação: ${section.situacao.replace(/_/g, " ")}`].filter(Boolean);
      return { tipo, tipoRotulo: actTypeLabel(tipo), whatHappened: parts.join(" · ").slice(0, 600), determination: section.decisao, sigiloso: false, trechoDoProcesso: section };
    }
    return { tipo, tipoRotulo: actTypeLabel(tipo), whatHappened: "Ata de sessão de julgamento com vários processos; o item deste processo não foi localizado no texto recebido.", determination: null, sigiloso: false, trechoDoProcesso: null };
  }
  const determination = extractDetermination(text, tipo);
  const lead = determination ?? firstContentSentence(text, "A fonte oficial não forneceu um resumo estruturado.");
  return { tipo, tipoRotulo: actTypeLabel(tipo), whatHappened: lead.slice(0, 600), determination, sigiloso: false, trechoDoProcesso: null };
}
