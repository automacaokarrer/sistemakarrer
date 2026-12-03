/** Fases do cliente: regra comum à tela e ao servidor. */
export type JourneyKey = "entry" | "service" | "documents" | "contract_sent" | "contract_signed" | "legal" | "filed" | "process";
/** done = já passou; current = onde está; next = próximo passo; pending = ainda falta. */
export type JourneyState = "done" | "current" | "next" | "pending";
export interface JourneyPhase { key: JourneyKey; label: string; at: string | null; state: JourneyState; fromChat?: boolean }

const PHASES: Array<{ key: JourneyKey; label: string }> = [
  { key: "entry", label: "Cliente entrou em contato" },
  { key: "service", label: "Em atendimento" },
  { key: "documents", label: "Documentação" },
  { key: "contract_sent", label: "Contrato enviado" },
  { key: "contract_signed", label: "Contrato assinado" },
  { key: "legal", label: "No Jurídico" },
  { key: "filed", label: "Processo protocolado" },
  { key: "process", label: "Processo em acompanhamento" },
];

export function arrangeJourney(dates: Partial<Record<JourneyKey, string | null>>): JourneyPhase[] {
  const reached = PHASES.reduce((last, phase, index) => (dates[phase.key] ? index : last), 0);
  return PHASES.map((phase, index) => ({
    ...phase,
    at: dates[phase.key] ?? null,
    state: index < reached ? "done" : index === reached ? "current" : index === reached + 1 ? "next" : "pending",
  }));
}

export type Origin = "traffic" | "karrer";
export interface ClientPhaseRow {
  conversationId: string; contactId: string; name: string; phone: string; origin: Origin; lost: boolean;
  phase: JourneyKey; since: string | null; dates: Partial<Record<JourneyKey, string | null>>;
  contracts: number; processes: number; attendant: string | null; filingOwner: string | null;
  fromChat?: JourneyKey[];
}

/**
 * Completa, com o que está no chat, só as etapas que ficaram para trás sem data (o cliente já passou delas).
 * Nunca faz o cliente "avançar": um documento recebido não empurra um lead novo para a fase de documentação.
 */
export function fillFromChat(dates: Partial<Record<JourneyKey, string | null>>, chat: Partial<Record<JourneyKey, string | null>>): JourneyKey[] {
  const used: JourneyKey[] = [];
  const time = (value: string) => Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59Z` : /[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`);
  for (const key of Object.keys(chat) as JourneyKey[]) {
    const found = chat[key];
    const index = PHASES.findIndex((phase) => phase.key === key);
    const later = PHASES.slice(index + 1).map((phase) => dates[phase.key]).filter((value): value is string => Boolean(value));
    if (!found || dates[key] || !later.length || time(found) > Math.min(...later.map(time))) continue;
    dates[key] = found;
    used.push(key);
  }
  return used;
}
