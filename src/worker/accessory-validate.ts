// Validações determinísticas (custo zero) sobre os campos extraídos por IA na Assessoria.
// A IA lê; estas regras conferem dígitos verificadores e coerência. Falhou = confiança "low" + alerta para o revisor.

export function onlyDigits(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

export function isValidCpf(value: unknown): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  for (const length of [9, 10]) {
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(cpf[index]) * (length + 1 - index);
    const digit = ((sum * 10) % 11) % 10;
    if (digit !== Number(cpf[length])) return false;
  }
  return true;
}

export function isValidCnpj(value: unknown): boolean {
  const cnpj = onlyDigits(value);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  for (const length of [12, 13]) {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(cnpj[index]) * weights[index];
    const rest = sum % 11;
    if ((rest < 2 ? 0 : 11 - rest) !== Number(cnpj[length])) return false;
  }
  return true;
}

/** CNJ (Resolução 65): NNNNNNN-DD.AAAA.J.TR.OOOO; DD = 98 - ((NNNNNNN AAAA J TR OOOO 00) mod 97). */
export function isValidCnj(value: unknown): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 20) return false;
  const base = `${digits.slice(0, 7)}${digits.slice(9)}00`;
  let remainder = 0;
  for (const char of base) remainder = (remainder * 10 + Number(char)) % 97;
  return 98 - remainder === Number(digits.slice(7, 9));
}

export function isValidIsoDate(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1950 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export type ValidationIssue = { field: string; reason: string };

type ValidatablePayload = {
  cnjNumber?: string | null; cnjConfianca?: string;
  parte?: { cpfCnpj?: string | null }; parteConfianca?: string;
  contraparte?: { cpfCnpj?: string | null }; contraparteConfianca?: string;
  valor?: number | null; valorConfianca?: string;
  dataVencimento?: string | null; dataPagamento?: string | null;
};

/** Confere o payload; devolve os alertas e rebaixa para "low" a confiança dos campos reprovados (muta o payload). */
export function validateExtraction(payload: ValidatablePayload): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (payload.cnjNumber && !isValidCnj(payload.cnjNumber)) {
    issues.push({ field: "cnj_number", reason: "Dígito verificador do CNJ não confere (possível erro de leitura)." });
    payload.cnjConfianca = "low";
  }
  for (const [key, party, confidenceKey] of [["cpf_cnpj", payload.parte, "parteConfianca"], ["contraparte_cpf_cnpj", payload.contraparte, "contraparteConfianca"]] as const) {
    const digits = onlyDigits(party?.cpfCnpj);
    if (!digits) continue;
    const valid = digits.length === 11 ? isValidCpf(digits) : digits.length === 14 ? isValidCnpj(digits) : false;
    if (!valid) {
      issues.push({ field: key, reason: digits.length === 11 || digits.length === 14 ? "CPF/CNPJ com dígito verificador inválido." : "CPF/CNPJ com quantidade de dígitos inválida." });
      payload[confidenceKey] = "low";
    }
  }
  if (payload.valor != null && (typeof payload.valor !== "number" || !Number.isFinite(payload.valor) || payload.valor < 0 || payload.valor > 1_000_000_000)) {
    issues.push({ field: "valor", reason: "Valor fora do intervalo plausível." });
    payload.valorConfianca = "low";
  }
  for (const [key, value] of [["data_vencimento", payload.dataVencimento], ["data_pagamento", payload.dataPagamento]] as const) {
    if (value && !isValidIsoDate(value)) issues.push({ field: key, reason: "Data inválida ou fora do intervalo plausível." });
  }
  return issues;
}
