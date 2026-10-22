// Feriados nacionais e do Amazonas usados no cálculo de prazo em dias úteis
// da Central de Intimações. Datas móveis (Carnaval/Sexta-feira Santa/Corpus Christi)
// são calculadas pelo algoritmo de Gauss/Meeus para a Páscoa, não ficam presas a
// uma tabela fixa com data de validade.

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDays(year: number, month: number, day: number, delta: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + delta);
  return dateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

const fixedNationalHolidays: Array<[number, number]> = [
  [1, 1],   // Confraternização Universal
  [4, 21],  // Tiradentes
  [5, 1],   // Dia do Trabalho
  [9, 7],   // Independência do Brasil
  [10, 12], // Nossa Senhora Aparecida
  [11, 2],  // Finados
  [11, 15], // Proclamação da República
  [11, 20], // Dia Nacional de Zumbi e da Consciência Negra (nacional desde a Lei 14.759/2023)
  [12, 25], // Natal
];

const fixedAmazonasHolidays: Array<[number, number]> = [
  [9, 5],  // Elevação do Amazonas à categoria de província
  [12, 8], // Nossa Senhora da Conceição, padroeira de Manaus
];

/** Feriados nacionais e do Amazonas para um ano específico, incluindo os móveis calculados pela Páscoa. */
export function holidaysForYear(year: number): string[] {
  const easter = easterSunday(year);
  const movable = [
    addDays(year, easter.month, easter.day, -48), // segunda-feira de Carnaval
    addDays(year, easter.month, easter.day, -47), // terça-feira de Carnaval
    addDays(year, easter.month, easter.day, -2),  // sexta-feira santa
    addDays(year, easter.month, easter.day, 60),  // Corpus Christi
  ];
  const fixed = [...fixedNationalHolidays, ...fixedAmazonasHolidays].map(([month, day]) => dateKey(year, month, day));
  return [...fixed, ...movable];
}

/** Conjunto de feriados nacionais e do Amazonas cobrindo o intervalo de anos informado (inclusive). */
export function brazilianAmazonasHolidays(fromYear: number, toYear: number): Set<string> {
  const holidays = new Set<string>();
  for (let year = fromYear; year <= toYear; year += 1) {
    for (const holiday of holidaysForYear(year)) holidays.add(holiday);
  }
  return holidays;
}

/** Feriados cobrindo o ano de uma data "YYYY-MM-DD" e os dois anos seguintes, margem suficiente para prazos de intimações. */
export function holidaysFromDate(value: string): Set<string> {
  const year = Number(value.slice(0, 4)) || new Date().getUTCFullYear();
  return brazilianAmazonasHolidays(year, year + 2);
}
