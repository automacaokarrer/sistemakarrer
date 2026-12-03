/** Contas da aba "Fases dos clientes": busca, período e séries dos gráficos. Sem React, para testar. */
import type { ClientPhaseRow, Origin } from "../shared/journey";
import { matchesSearch } from "./search";

export interface Period { year: string; month: string; day: string }

/** Dia (AAAA-MM-DD) em Manaus de uma data do banco; datas sem hora já são o próprio dia. */
export function manausDay(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const time = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(time) ? "" : new Date(time - 4 * 3_600_000).toISOString().slice(0, 10);
}

export function inPeriod(day: string, period: Period): boolean {
  if (!day) return false;
  if (period.year && day.slice(0, 4) !== period.year) return false;
  if (period.month && day.slice(5, 7) !== period.month) return false;
  return !period.day || day.slice(8, 10) === period.day;
}

export const hasPeriod = (period: Period) => Boolean(period.year || period.month || period.day);

/** Houve alguma movimentação do cliente no período? */
export function movedIn(client: ClientPhaseRow, period: Period): boolean {
  return !hasPeriod(period) || Object.values(client.dates).some((value) => Boolean(value) && inPeriod(manausDay(value as string), period));
}

/** Nome (sem acento, em qualquer ordem) ou telefone (com ou sem máscara). */
export function matchesClient(client: ClientPhaseRow, query: string): boolean {
  const digits = query.replace(/\D/g, "");
  if (digits.length >= 4 && !/[a-zA-ZÀ-ÿ]/.test(query)) return client.phone.replace(/\D/g, "").includes(digits.replace(/^55/, ""));
  const text = [client.name, client.phone, client.attendant, client.filingOwner].filter(Boolean).join(" ");
  return query.trim().split(" ").filter(Boolean).every((word) => matchesSearch(text, word));
}

export interface Totals { leads: number; signedClients: number; contracts: number; fromPeriodLeadsSigned: number }

export function totals(clients: ClientPhaseRow[], origin: Origin, period: Period): Totals {
  const mine = clients.filter((client) => client.origin === origin);
  const entered = mine.filter((client) => client.dates.entry && inPeriod(manausDay(client.dates.entry), period));
  const signed = mine.filter((client) => client.dates.contract_signed && inPeriod(manausDay(client.dates.contract_signed), period));
  return {
    leads: entered.length,
    signedClients: signed.length,
    contracts: signed.reduce((sum, client) => sum + (client.contracts || 1), 0),
    fromPeriodLeadsSigned: entered.filter((client) => client.dates.contract_signed).length,
  };
}

export interface Bucket { key: string; label: string; traffic: number; karrer: number }

/** Por dia quando um mês está escolhido; senão por mês (os últimos 12 com algum dado). */
export function series(clients: ClientPhaseRow[], what: "leads" | "contracts", period: Period): Bucket[] {
  const byDay = Boolean(period.month);
  const map = new Map<string, Bucket>();
  const monthNames = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  for (const client of clients) {
    const date = what === "leads" ? client.dates.entry : client.dates.contract_signed;
    if (!date) continue;
    const day = manausDay(date);
    if (!inPeriod(day, { ...period, day: "" })) continue;
    const key = byDay ? day : day.slice(0, 7);
    const bucket = map.get(key) ?? { key, label: byDay ? `${day.slice(8, 10)}/${day.slice(5, 7)}` : `${monthNames[Number(day.slice(5, 7)) - 1]}/${day.slice(2, 4)}`, traffic: 0, karrer: 0 };
    bucket[client.origin] += what === "leads" ? 1 : client.contracts || 1;
    map.set(key, bucket);
  }
  const ordered = [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
  return byDay ? ordered : ordered.slice(-12);
}
