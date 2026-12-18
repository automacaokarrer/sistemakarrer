/**
 * Tempo de resposta contado SÓ no horário de atendimento do escritório.
 *
 * O cálculo anterior era diferença de relógio pura: um lead que chegava às 22h e era respondido às 9h da manhã
 * seguinte marcava 11 horas, sendo que não havia ninguém trabalhando nesse intervalo. Isso inflava a média de
 * todo mundo (era o caso do "24h 25min" na tela) e punia justamente quem atende o lead logo na abertura.
 *
 * A janela é segunda a sexta, das 9h às 17h de Manaus (sem horário de verão no Amazonas, por isso UTC-4 fixo).
 * Medido no banco: a equipe responde de segunda a sexta; no fim de semana houve 2 mensagens em dois meses.
 */

export const BUSINESS_START_HOUR = 9;
export const BUSINESS_END_HOUR = 17;
const MANAUS_OFFSET_MS = 4 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Trava de segurança: nenhum lead legítimo espera mais de um ano por resposta. */
const MAX_DAYS = 420;

/** Instante em Manaus, como se fosse UTC, para poder usar os getters UTC sem depender do fuso da máquina. */
const toManaus = (iso: string): number => new Date(iso).getTime() - MANAUS_OFFSET_MS;

function windowOf(dayStart: number): { from: number; to: number } | null {
  const weekday = new Date(dayStart).getUTCDay();
  if (weekday === 0 || weekday === 6) return null;
  return { from: dayStart + BUSINESS_START_HOUR * 3_600_000, to: dayStart + BUSINESS_END_HOUR * 3_600_000 };
}

/**
 * Minutos de expediente entre dois instantes. Devolve null quando falta um dos lados ou a ordem está invertida.
 * Chegada e resposta fora do expediente (fim de semana, de madrugada) somam zero, que é o correto: ninguém
 * ficou esperando durante um período em que o escritório estava fechado.
 */
export function businessMinutesBetween(fromIso: string | null | undefined, toIso: string | null | undefined): number | null {
  if (!fromIso || !toIso) return null;
  const from = toManaus(fromIso);
  const to = toManaus(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  if (to - from > MAX_DAYS * DAY_MS) return null;

  let total = 0;
  let dayStart = Math.floor(from / DAY_MS) * DAY_MS;
  const lastDay = Math.floor(to / DAY_MS) * DAY_MS;
  for (; dayStart <= lastDay; dayStart += DAY_MS) {
    const window = windowOf(dayStart);
    if (!window) continue;
    const start = Math.max(window.from, from);
    const end = Math.min(window.to, to);
    if (end > start) total += end - start;
  }
  return Math.round(total / 60_000 * 100) / 100;
}
