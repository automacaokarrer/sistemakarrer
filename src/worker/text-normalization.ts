import { ACCENT_LEXICON } from "./accent-lexicon";

const WINDOWS_1252_REVERSE: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x2c6: 0x88,
  0x2030: 0x89,
  0x160: 0x8a,
  0x2039: 0x8b,
  0x152: 0x8c,
  0x17d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x2dc: 0x98,
  0x2122: 0x99,
  0x161: 0x9a,
  0x203a: 0x9b,
  0x153: 0x9c,
  0x17e: 0x9e,
  0x178: 0x9f,
};

const MOJIBAKE_MARKERS = /[ÃÂâð�]/g;
const MOJIBAKE_SEQUENCE = /(?:Ã|Â|â|ð)(?:[\u0080-\u00ff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018\u2019\u201c\u201d\u2020\u2021\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]){1,3}/gu;

const REPLACEMENT_MARKER = "\uFFFD";
const REPLACEMENT_MOJIBAKE = /\u00ef\u00bf(?:\u00bd|\uFFFD)/gu;
const REPLACEMENT_CORRUPTION_FIXES: Array<[RegExp, string]> = [
  [new RegExp(`distribui${REPLACEMENT_MARKER}{2}o`, "giu"), "distribui\u00e7\u00e3o"],
  [new RegExp(`distribui${REPLACEMENT_MARKER}{2}do`, "giu"), "distribu\u00eddo"],
  // O tribunal \u00e0s vezes manda s\u00f3 UM marcador no lugar da vogal acentuada: a palavra \u00e9 inequ\u00edvoca, ent\u00e3o a letra volta.
  [new RegExp(`distribu${REPLACEMENT_MARKER}(do|da|dos|das)\\b`, "giu"), "distribu\u00ed$1"],
  [new RegExp(`c${REPLACEMENT_MARKER}vel`, "giu"), "c\u00edvel"],
  [new RegExp(`n${REPLACEMENT_MARKER}mero`, "giu"), "n\u00famero"],
  [new RegExp(`ju${REPLACEMENT_MARKER}zo`, "giu"), "ju\u00edzo"],
  [new RegExp(`p${REPLACEMENT_MARKER}blic(o|a|os|as)\\b`, "giu"), "p\u00fablic$1"],
  [new RegExp(`${REPLACEMENT_MARKER}ltim(o|a|os|as)\\b`, "giu"), "\u00faltim$1"],
  [new RegExp(`justi${REPLACEMENT_MARKER}a`, "giu"), "justi\u00e7a"],
  [new RegExp(`par${REPLACEMENT_MARKER}grafo`, "giu"), "par\u00e1grafo"],
  [new RegExp(`${REPLACEMENT_MARKER}nico`, "giu"), "\u00fanico"],
  [new RegExp(`vincula${REPLACEMENT_MARKER}{2}o`, "giu"), "vincula\u00e7\u00e3o"],
  [new RegExp(`publica${REPLACEMENT_MARKER}{2}o`, "giu"), "publica\u00e7\u00e3o"],
  [new RegExp(`informa${REPLACEMENT_MARKER}{2}o`, "giu"), "informa\u00e7\u00e3o"],
  [new RegExp(`comunica${REPLACEMENT_MARKER}{2}o`, "giu"), "comunica\u00e7\u00e3o"],
  [new RegExp(`intima${REPLACEMENT_MARKER}{2}o`, "giu"), "intima\u00e7\u00e3o"],
];

const LEXICON_RANK = new Map<string, number>(ACCENT_LEXICON.split(" ").map((word, index) => [word, index]));
const CANDIDATE_LETTERS = ["á", "é", "í", "ó", "ú", "â", "ê", "ô", "ã", "õ", "à", "ç", "ü"];
const LETTER = "A-Za-zÀ-ÖØ-öø-ÿ";
const TOKEN_WITH_MARKER = new RegExp(`[${LETTER}\uFFFD]*\uFFFD[${LETTER}\uFFFD]*`, "gu");

/** Escolhe a combinação de letras que forma uma palavra conhecida do léxico (a mais frequente vence). */
function bestWord(pattern: string): string | null {
  const positions: number[] = [];
  for (let index = 0; index < pattern.length; index += 1) if (pattern[index] === REPLACEMENT_MARKER) positions.push(index);
  if (!positions.length || positions.length > 3) return null;
  let best: { word: string; rank: number } | null = null;
  const chars = pattern.split("");
  const walk = (position: number) => {
    if (position === positions.length) {
      const word = chars.join("");
      const rank = LEXICON_RANK.get(word);
      if (rank !== undefined && (!best || rank < best.rank)) best = { word, rank };
      return;
    }
    for (const letter of CANDIDATE_LETTERS) { chars[positions[position]] = letter; walk(position + 1); }
    chars[positions[position]] = REPLACEMENT_MARKER;
  };
  walk(0);
  return best ? (best as { word: string }).word : null;
}

/** Recupera a letra acentuada perdida em QUALQUER palavra do léxico, sem lista fixa de casos; o ordinal depois de número vira º. */
function repairLooseMarkers(value: string): string {
  let current = value
    .replace(new RegExp(`\\b([Nn])${REPLACEMENT_MARKER}(?=\\s?\\d)`, "gu"), "$1º")
    .replace(new RegExp(`(\\d)${REPLACEMENT_MARKER}(?=[${LETTER}])`, "gu"), "$1º ")
    .replace(new RegExp(`(\\d)${REPLACEMENT_MARKER}`, "gu"), "$1º");
  if (!current.includes(REPLACEMENT_MARKER)) return current;
  current = current.replace(TOKEN_WITH_MARKER, (token) => {
    if (token.length > 32) return token;
    const found = bestWord(token.toLowerCase());
    if (!found) return token;
    const lettersOnly = token.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
    const allUpper = lettersOnly.length > 2 && lettersOnly === lettersOnly.toUpperCase();
    return found.split("").map((char, index) => {
      const original = token[index];
      const upper = original === REPLACEMENT_MARKER ? allUpper : original !== original.toLowerCase();
      return upper ? char.toUpperCase() : char;
    }).join("");
  });
  return current;
}

function repairReplacementCorruption(value: string): string {
  let current = value.replace(REPLACEMENT_MOJIBAKE, REPLACEMENT_MARKER);
  for (const [pattern, replacement] of REPLACEMENT_CORRUPTION_FIXES) {
    current = current.replace(pattern, (match) => {
      const letters = match.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
      const fixed = match.replace(pattern, replacement);
      if (letters.length > 2 && letters === letters.toUpperCase()) return fixed.toUpperCase();
      const firstLetter = match.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/)?.[0];
      if (firstLetter && firstLetter === firstLetter.toUpperCase()) return fixed[0].toUpperCase() + fixed.slice(1);
      return fixed;
    });
  }
  return repairLooseMarkers(current);
}

function mojibakeScore(value: string): number {
  return value.match(MOJIBAKE_MARKERS)?.length ?? 0;
}

function decodeOnce(value: string): string | null {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    const codePoint = value.charCodeAt(index);
    const byte = codePoint <= 0xff ? codePoint : WINDOWS_1252_REVERSE[codePoint];
    if (byte === undefined) return null;
    bytes[index] = byte;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

function repairSequences(value: string): string {
  return value.replace(MOJIBAKE_SEQUENCE, (sequence) => decodeOnce(sequence) ?? sequence);
}

/** Corrige texto UTF-8 que foi interpretado como Windows-1252/Latin-1. */
export function repairMojibake(value: string): string {
  let current = repairReplacementCorruption(value);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (mojibakeScore(current) === 0) break;
    const candidate = decodeOnce(current) ?? repairSequences(current);
    if (!candidate || mojibakeScore(candidate) >= mojibakeScore(current)) break;
    current = repairReplacementCorruption(candidate);
  }
  return repairReplacementCorruption(current);
}

export function repairMojibakeJson(value: string | null | undefined): string | null | undefined {
  if (value === null || value === undefined) return value;
  const repaired = repairMojibake(value);
  try {
    return JSON.stringify(JSON.parse(repaired));
  } catch {
    return repaired;
  }
}
