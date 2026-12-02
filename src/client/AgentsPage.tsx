import { Bot, CalendarClock, FileText, Scale } from "lucide-react";
import { useState } from "react";
import { ContestationAgentPage } from "./ContestationAgentPage";
import { InitialAgentPage } from "./InitialAgentPage";

type AgentId = "initial" | "contestation" | "deadlines";

const AGENTS: Array<{ id: AgentId; label: string; description: string; icon: typeof FileText; soon?: boolean }> = [
  { id: "initial", label: "Inicial de venda casada", description: "Lê os documentos do cliente e monta a petição inicial", icon: FileText },
  { id: "contestation", label: "Contestação e cálculo", description: "Lê os documentos do processo e organiza os dados da contestação", icon: Scale },
  { id: "deadlines", label: "Prazos", description: "Calcula e sugere os prazos das intimações", icon: CalendarClock, soon: true },
];

const IDS = AGENTS.map((agent) => agent.id);

function storedAgent(): AgentId {
  try { const value = localStorage.getItem("karrer.agents-tab"); return IDS.includes(value as AgentId) ? value as AgentId : "initial"; } catch { return "initial"; }
}

/** Página Agentes: cada agente é uma aba. O Claude faz o trabalho pelo conector; o sistema guarda os documentos e mostra o resultado. */
export function AgentsPage() {
  const [active, setActive] = useState<AgentId>(storedAgent);
  const choose = (id: AgentId) => {
    setActive(id);
    try { localStorage.setItem("karrer.agents-tab", id); } catch { /* sem armazenamento: segue sem lembrar */ }
  };
  return <section className="page ia-page">
    <header className="ia-hero">
      <div className="ia-hero-icon"><Bot size={30} /></div>
      <div><span className="eyebrow">Claude + CRM</span><h1>Agentes</h1><p>Cada agente é uma tarefa que o Claude executa por você, lendo e gravando dados no sistema pelo conector.</p></div>
    </header>
    <div className="ag-tabs" role="tablist" aria-label="Agentes">
      {AGENTS.map((agent) => <button key={agent.id} type="button" role="tab" id={`agent-tab-${agent.id}`} aria-selected={agent.id === active} aria-controls={`agent-panel-${agent.id}`} className={agent.id === active ? "active" : ""} onClick={() => choose(agent.id)}>
        <span className="ag-tab-icon"><agent.icon size={18} /></span>
        <span className="ag-tab-text"><strong>{agent.label}</strong><small>{agent.description}</small></span>
        {agent.soon && <em>Em breve</em>}
      </button>)}
    </div>
    <div role="tabpanel" id={`agent-panel-${active}`} aria-labelledby={`agent-tab-${active}`} className="ag-panel">
      {active === "initial" ? <InitialAgentPage /> : active === "contestation" ? <ContestationAgentPage /> : <div className="ia-empty"><CalendarClock size={30} /><h2>Agente de prazos</h2><p>Em breve: ele lê a intimação, identifica a decisão e propõe os prazos para o advogado validar.</p></div>}
    </div>
  </section>;
}
