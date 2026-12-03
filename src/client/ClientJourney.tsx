import { ArrowDown, Check, Hourglass, MapPin } from "lucide-react";
import type { JourneyPhase } from "./types";

const NEXT_STEP: Record<string, string> = {
  service: "Iniciar o atendimento",
  documents: "Receber a documentação",
  contract_sent: "Enviar o contrato",
  contract_signed: "Colher a assinatura do contrato",
  legal: "Encaminhar ao Jurídico",
  filed: "Protocolar o processo",
  process: "Cadastrar o processo no sistema",
};

function day(value: string): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : /[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Manaus", day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

function caption(phase: JourneyPhase): string {
  if (phase.state === "next") return "Pendente · próximo passo";
  if (phase.state === "pending") return "Pendente";
  const when = phase.at ? day(phase.at) : "sem registro da data";
  return phase.state === "current" ? `Está aqui · desde ${when}` : phase.fromChat ? `${when} · identificado no chat` : when;
}

/** Linha das fases do cliente, de cima para baixo, com setas. */
export function ClientJourney({ phases }: { phases: JourneyPhase[] }) {
  const current = phases.find((phase) => phase.state === "current");
  const next = phases.find((phase) => phase.state === "next");
  return <section className="lgl-journey" aria-label="Fase do cliente">
    <header>
      <div><span>Fase atual</span><strong>{current?.label ?? "—"}</strong></div>
      {next && <div className="next"><span>Falta</span><strong>{NEXT_STEP[next.key] ?? next.label}</strong></div>}
    </header>
    <ol>
      {phases.map((phase, index) => <li key={phase.key} className={phase.state}>
        <span className="dot">{phase.state === "done" ? <Check size={14} /> : phase.state === "current" ? <MapPin size={14} /> : phase.state === "next" ? <Hourglass size={13} /> : index + 1}</span>
        <div><strong>{phase.label}</strong><small>{caption(phase)}</small></div>
        {index < phases.length - 1 && <ArrowDown className="arrow" size={14} aria-hidden="true" />}
      </li>)}
    </ol>
  </section>;
}
