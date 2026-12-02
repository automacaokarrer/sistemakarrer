// Tempo entre a assinatura do contrato e o protocolo do processo (Jurídico). Datas contadas no calendário de Manaus.

const MANAUS = "America/Manaus";

/** Dia (AAAA-MM-DD, Manaus) de um carimbo do banco ("2026-11-26T10:00:00Z" ou "2026-11-26 10:00:00", sempre em UTC). */
export function manausDay(timestamp: string | null | undefined): string | null {
  if (!timestamp) return null;
  const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(timestamp) ? timestamp : `${timestamp.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: MANAUS, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function daysBetweenDays(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000);
}

export interface TimingReferral { status: "pending" | "filed"; createdAt: string; filedOn?: string | null; filedAt?: string | null }

/** Dias entre a assinatura (entrada no Jurídico) e o protocolo. Null se ainda não protocolado ou se as datas não fecham (protocolo antes da assinatura). */
export function daysToFile(referral: TimingReferral): number | null {
  if (referral.status !== "filed") return null;
  const signed = manausDay(referral.createdAt);
  const filed = referral.filedOn ?? manausDay(referral.filedAt);
  if (!signed || !filed) return null;
  const days = daysBetweenDays(signed, filed);
  return days >= 0 ? days : null;
}

/** Há quantos dias o contrato foi assinado e o processo ainda não foi protocolado. */
export function waitingDays(referral: TimingReferral, today: string): number | null {
  if (referral.status !== "pending") return null;
  const signed = manausDay(referral.createdAt);
  if (!signed) return null;
  return Math.max(0, daysBetweenDays(signed, today));
}

export function averageDaysToFile(referrals: TimingReferral[]): { average: number; count: number } | null {
  const values = referrals.map(daysToFile).filter((value): value is number => value !== null);
  if (!values.length) return null;
  return { average: values.reduce((sum, value) => sum + value, 0) / values.length, count: values.length };
}

export function dayLabel(days: number): string {
  return days === 0 ? "no mesmo dia" : days === 1 ? "1 dia" : `${days} dias`;
}

export function averageLabel(average: number): string {
  return `${average.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 1 })} ${average === 1 ? "dia" : "dias"}`;
}
