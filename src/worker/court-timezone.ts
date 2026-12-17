/**
 * Fuso do tribunal onde o ato acontece, para a equipe (que está em Manaus) nunca confundir o horário
 * publicado lá fora com o horário daqui. Funções puras: nada de banco, rede ou relógio do sistema.
 *
 * O Brasil tem quatro fusos e NÃO tem horário de verão desde 2019. Manaus é UTC-4; a maior parte do país
 * é UTC-3 (uma hora à frente de Manaus). A hora publicada numa intimação é a hora LOCAL do tribunal.
 *
 * Observação registrada de propósito: o extremo oeste do Amazonas é UTC-5 (America/Eirunepe), não UTC-4.
 * A divisa definida em lei é uma linha de Tabatinga (AM) a Porto Acre (AC), não uma lista de municípios;
 * por isso não há aqui nenhum palpite de comarca. Nenhuma intimação da base veio dessas comarcas (conferido
 * em 17/12/2026). Se aparecer, o fuso cai no caso "não identificado" e a tela pede conferência.
 */

export const MANAUS_ZONE = "America/Manaus";

/** Fuso de cada estado (IANA, que já carrega as regras da lei; nada de offset fixo no código). */
const UF_ZONE: Record<string, string> = {
  AC: "America/Rio_Branco", AL: "America/Maceio", AP: "America/Belem", AM: "America/Manaus",
  BA: "America/Bahia", CE: "America/Fortaleza", DF: "America/Sao_Paulo", ES: "America/Sao_Paulo",
  GO: "America/Sao_Paulo", MA: "America/Fortaleza", MT: "America/Cuiaba", MS: "America/Campo_Grande",
  MG: "America/Sao_Paulo", PA: "America/Belem", PB: "America/Fortaleza", PR: "America/Sao_Paulo",
  PE: "America/Recife", PI: "America/Fortaleza", RJ: "America/Sao_Paulo", RN: "America/Fortaleza",
  RS: "America/Sao_Paulo", RO: "America/Porto_Velho", RR: "America/Boa_Vista", SC: "America/Sao_Paulo",
  SP: "America/Sao_Paulo", SE: "America/Maceio", TO: "America/Araguaina",
};

const UF_NAME: Record<string, string> = {
  AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal",
  ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso", MS: "Mato Grosso do Sul",
  MG: "Minas Gerais", PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí",
  RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima",
  SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins",
};

/** TRTs cujo território inteiro tem UM fuso só. O TRT14 (RO + AC) fica de fora de propósito: RO é UTC-4 e AC é UTC-5. */
const TRT_UF: Record<string, string> = {
  "1": "RJ", "2": "SP", "3": "MG", "4": "RS", "5": "BA", "6": "PE", "7": "CE", "8": "PA", "9": "PR",
  "10": "DF", "11": "AM", "12": "SC", "13": "PB", "15": "SP", "16": "MA", "17": "ES", "18": "GO",
  "19": "AL", "20": "SE", "21": "RN", "22": "PI", "23": "MT", "24": "MS",
};

/** Tribunais com sede em Brasília: o ato é marcado no horário de lá. */
const BRASILIA_COURTS = new Set(["STF", "STJ", "TST", "TSE", "STM", "CNJ"]);

function plain(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
}

/** Estado do tribunal; null quando não dá para saber com segurança (aí a tela pede conferência). */
export function courtState(tribunal: string | null | undefined, courtBody?: string | null): string | null {
  const sigla = plain(String(tribunal ?? "").trim());
  const corpo = plain(String(courtBody ?? ""));
  if (sigla) {
    const tj = sigla.match(/^TJ([A-Z]{2})$/);
    if (tj && UF_ZONE[tj[1]]) return tj[1];
    const trt = sigla.match(/^TRT\s*0?(\d{1,2})$/);
    if (trt && TRT_UF[trt[1]]) return TRT_UF[trt[1]];
    if (BRASILIA_COURTS.has(sigla)) return "DF";
  }
  // Justiça Federal e tribunais de abrangência ampla: o estado aparece no nome do órgão ("Seção Judiciária do Amazonas").
  const secao = corpo.match(/SECAO JUDICIARIA (?:DO|DA|DE) ([A-Z\s]+?)(?:\s{2,}|$|[,-])/);
  if (secao) {
    const nome = secao[1].trim();
    const uf = Object.entries(UF_NAME).find(([, label]) => plain(label) === nome)?.[0];
    if (uf) return uf;
  }
  if (/\bSJAM\b/.test(corpo)) return "AM";
  return null;
}

export interface CourtZone { uf: string; estado: string; zone: string; mesmoFusoDeManaus: boolean }

/** Referência estável para comparar fusos: o Brasil não tem horário de verão desde 2019, então a diferença não muda no ano. */
const REFERENCIA = Date.UTC(2026, 6, 1, 15, 0);

export function courtZone(tribunal: string | null | undefined, courtBody?: string | null): CourtZone | null {
  const uf = courtState(tribunal, courtBody);
  if (!uf) return null;
  const zone = UF_ZONE[uf];
  if (!zone) return null;
  // Compara a HORA, não o nome: Porto Velho e Manaus são fusos diferentes com o mesmo relógio.
  let mesmoFusoDeManaus = zone === MANAUS_ZONE;
  try { mesmoFusoDeManaus = offsetMinutes(zone, REFERENCIA) === offsetMinutes(MANAUS_ZONE, REFERENCIA); } catch { /* ambiente sem o fuso: fica a comparação por nome */ }
  return { uf, estado: UF_NAME[uf], zone, mesmoFusoDeManaus };
}

/** Quantos minutos o fuso está à frente do UTC no instante dado. */
function offsetMinutes(zone: string, utcMillis: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMillis));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  const hour = get("hour") === 24 ? 0 : get("hour");
  return (Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second")) - utcMillis) / 60_000;
}

export interface LocalTime { data: string; hora: string; diferencaMinutos: number; mudouDeDia: boolean }

/**
 * Converte "dia + hora no tribunal" para o relógio de Manaus. Devolve null se o fuso não for reconhecido
 * pelo ambiente — nesse caso a tela mostra só o horário publicado, sem inventar conversão.
 */
export function toManaus(data: string, hora: string, zone: string): LocalTime | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{1,2}:\d{2}$/.test(hora)) return null;
  try {
    const [year, month, day] = data.split("-").map(Number);
    const [hh, mm] = hora.split(":").map(Number);
    const naive = Date.UTC(year, month - 1, day, hh, mm);
    // duas passadas: a primeira estima o instante, a segunda corrige se a estimativa caiu em outro offset
    let utc = naive - offsetMinutes(zone, naive) * 60_000;
    utc = naive - offsetMinutes(zone, utc) * 60_000;
    const manaus = offsetMinutes(MANAUS_ZONE, utc);
    const local = new Date(utc + manaus * 60_000);
    const pad = (value: number) => String(value).padStart(2, "0");
    const resultado = {
      data: `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`,
      hora: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
      diferencaMinutos: manaus - offsetMinutes(zone, utc),
      mudouDeDia: false,
    };
    resultado.mudouDeDia = resultado.data !== data;
    return resultado;
  } catch {
    return null;
  }
}
