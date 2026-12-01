// Dados da petição inicial de venda casada + validação. Módulo PURO (sem D1/R2), usado pelo Worker e pela tela de revisão.

// Sem importar o Worker (http.ts): este módulo também roda no navegador. O Worker converte PetitionDataError em HttpError 422.
export class PetitionDataError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

export interface PetitionCrop { x: number; y: number; w: number; h: number }

export interface PetitionContract {
  contractNumber: string;
  proposalNumber: string | null;
  /** Valor do seguro (ou produto) cobrado no contrato, em centavos. */
  insuranceCents: number;
  /** Arquivo/página do caso onde está o quadro do contrato (para o recorte do print). */
  fileId: string | null;
  page: number | null;
  /** Retângulo do quadro a recortar e a linha a destacar, em frações (0 a 1) da página. */
  crop: PetitionCrop | null;
  highlight: PetitionCrop | null;
}

export interface PetitionData {
  /** Comarca no formato "SANTA CECÍLIA/SC". */
  court: string;
  author: {
    name: string; cpf: string; rg: string; gender: "F" | "M"; maritalStatus: string; profession: string;
    street: string; district: string; zip: string; city: string; state: string;
  };
  bank: { name: string; companyType: string; cnpj: string; address: string };
  /** Nome do produto cobrado, como aparece no contrato (ex.: "Seguro Prestamista"). */
  product: string;
  contracts: PetitionContract[];
}

const MAX_CONTRACTS = 20;

function text(value: unknown, max: number, label: string, required = true): string {
  const clean = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (required && !clean) throw new PetitionDataError(`${label}: informe o valor.`, 422);
  if (clean.length > max) throw new PetitionDataError(`${label}: texto longo demais (máximo ${max}).`, 422);
  return clean;
}

function fraction(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : null;
}

function crop(value: unknown): PetitionCrop | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const [x, y, w, h] = [fraction(raw.x), fraction(raw.y), fraction(raw.w), fraction(raw.h)];
  if (x === null || y === null || w === null || h === null || w < 0.01 || h < 0.01) return null;
  return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
}

/** Valida e normaliza os dados (vindos da leitura do Claude ou da edição na tela). Lança HttpError 422 com a mensagem do campo. */
export function normalizePetitionData(input: unknown): PetitionData {
  if (!input || typeof input !== "object") throw new PetitionDataError("Dados da petição ausentes.", 422);
  const raw = input as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const author = raw.author ?? {};
  const bank = raw.bank ?? {};
  const contractsRaw = Array.isArray(raw.contracts) ? raw.contracts : [];
  if (!contractsRaw.length) throw new PetitionDataError("Informe ao menos um contrato.", 422);
  if (contractsRaw.length > MAX_CONTRACTS) throw new PetitionDataError(`No máximo ${MAX_CONTRACTS} contratos por petição.`, 422);
  const contracts: PetitionContract[] = contractsRaw.map((item: Record<string, any>, index: number) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const cents = typeof item?.insuranceCents === "number" && Number.isInteger(item.insuranceCents) ? item.insuranceCents : NaN;
    if (!Number.isFinite(cents) || cents <= 0 || cents > 100_000_000) throw new PetitionDataError(`Contrato ${index + 1}: valor do seguro inválido.`, 422);
    const page = typeof item.page === "number" && Number.isInteger(item.page) && item.page >= 1 ? item.page : null;
    return {
      contractNumber: text(item.contractNumber, 60, `Contrato ${index + 1}: número do contrato`),
      proposalNumber: text(item.proposalNumber, 60, "Número da proposta", false) || null,
      insuranceCents: cents,
      fileId: typeof item.fileId === "string" && item.fileId ? item.fileId.slice(0, 80) : null,
      page,
      crop: crop(item.crop),
      highlight: crop(item.highlight),
    };
  });
  const gender = raw.author?.gender === "M" ? "M" : "F";
  return {
    court: text(raw.court, 80, "Comarca").toUpperCase(),
    author: {
      name: text(author.name, 120, "Nome da autora/autor"),
      cpf: text(author.cpf, 20, "CPF"),
      rg: text(author.rg, 40, "RG", false),
      gender,
      maritalStatus: text(author.maritalStatus, 40, "Estado civil", false),
      profession: text(author.profession, 80, "Profissão", false),
      street: text(author.street, 160, "Endereço"),
      district: text(author.district, 80, "Bairro", false),
      zip: text(author.zip, 12, "CEP", false),
      city: text(author.city, 80, "Cidade"),
      state: text(author.state, 2, "UF").toUpperCase(),
    },
    bank: {
      name: text(bank.name, 160, "Razão social do banco"),
      companyType: text(bank.companyType, 80, "Tipo de sociedade", false),
      cnpj: text(bank.cnpj, 24, "CNPJ do banco"),
      address: text(bank.address, 240, "Endereço do banco", false),
    },
    product: text(raw.product, 80, "Produto cobrado", false) || "Seguro Prestamista",
    contracts,
  };
}

export function sumInsuranceCents(data: PetitionData): number {
  return data.contracts.reduce((total, contract) => total + contract.insuranceCents, 0);
}

export function formatBRL(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  const reais = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}R$ ${reais},${String(abs % 100).padStart(2, "0")}`;
}

const UNITS = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const HUNDREDS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];

function below1000(value: number): string {
  if (value === 0) return "";
  if (value === 100) return "cem";
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(HUNDREDS[hundreds]);
  if (rest) parts.push(rest < 20 ? UNITS[rest] : `${TENS[Math.floor(rest / 10)]}${rest % 10 ? ` e ${UNITS[rest % 10]}` : ""}`);
  return parts.join(" e ");
}

/** Número inteiro (0 a 999.999.999) por extenso, no estilo das petições ("vinte mil, duzentos e onze"). */
export function integerInWords(value: number): string {
  if (!Number.isInteger(value) || value < 0 || value > 999_999_999) throw new PetitionDataError("Valor fora do limite para escrever por extenso.", 422);
  if (value === 0) return "zero";
  const millions = Math.floor(value / 1_000_000);
  const thousands = Math.floor((value % 1_000_000) / 1000);
  const rest = value % 1000;
  const groups: Array<{ text: string; value: number }> = [];
  if (millions) groups.push({ text: millions === 1 ? "um milhão" : `${below1000(millions)} milhões`, value: millions });
  if (thousands) groups.push({ text: thousands === 1 ? "mil" : `${below1000(thousands)} mil`, value: thousands });
  if (rest) groups.push({ text: below1000(rest), value: rest });
  let out = groups[0].text;
  for (let index = 1; index < groups.length; index += 1) {
    const { text, value } = groups[index];
    const joinWithE = index === groups.length - 1 && (value < 100 || value % 100 === 0);
    out += joinWithE ? ` e ${text}` : `, ${text}`;
  }
  return out;
}

/** "R$ 211,68" -> "duzentos e onze reais, e sessenta e oito centavos". */
export function reaisInWords(cents: number): string {
  const reais = Math.floor(Math.abs(cents) / 100);
  const centavos = Math.abs(cents) % 100;
  const reaisText = reais ? `${integerInWords(reais)} ${reais === 1 ? "real" : "reais"}` : "";
  const centsText = centavos ? `${integerInWords(centavos)} ${centavos === 1 ? "centavo" : "centavos"}` : "";
  if (reaisText && centsText) return `${reaisText}, e ${centsText}`;
  return reaisText || centsText || "zero reais";
}

/** "R$ 95,13 (noventa e cinco reais, e treze centavos)". */
export function moneyWithWords(cents: number): string {
  return `${formatBRL(cents)} (${reaisInWords(cents)})`;
}
