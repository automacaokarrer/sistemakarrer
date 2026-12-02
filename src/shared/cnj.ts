/** Número CNJ: NNNNNNN-DD.AAAA.J.TR.OOOO (20 dígitos). Usado no servidor e no modal de protocolo. */
export function cnjDigits(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

/** Confere o dígito verificador (módulo 97): um número digitado errado nunca é enviado ao cliente. */
export function isValidCnj(value: unknown): boolean {
  const digits = cnjDigits(value);
  if (digits.length !== 20) return false;
  const base = digits.slice(0, 7) + digits.slice(9);
  return checkDigits(base) === digits.slice(7, 9);
}

/** base = NNNNNNN + AAAA + J + TR + OOOO (18 dígitos). */
export function checkDigits(base: string): string {
  let rest = 0;
  for (const digit of base + "00") rest = (rest * 10 + Number(digit)) % 97;
  return String(98 - rest).padStart(2, "0");
}

export function maskCnj(value: string): string {
  const d = cnjDigits(value);
  return d.length === 20 ? `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}` : value.trim();
}
