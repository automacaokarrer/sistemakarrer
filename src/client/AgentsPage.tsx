import { Bot, CalendarClock, FileText, Scale } from "lucide-react";
import { useState } from "react";
import { InitialAgentPage } from "./InitialAgentPage";

type AgentId = "initial" | "contestation" | "deadlines";

const AGENTS: Array<{ id: AgentId; label: string; description: string; icon: typeof FileText; soon?: boolean }> = [
  { id: "initial", label: "Inicial de venda casada", description: "Lê os documentos do cliente e monta a petição inicial", icon: FileText },
  { id: "contestation", label: "Contestação e cálculo", description: "Minuta de contestação no padrão do escritório e memória de cálculo", icon: Scale, soon: true },
  { id: "deadlines", label: "Prazos", description: "Calcula e sugere os prazos das intimações", icon: CalendarClock, soon: true },
];

const IDS = AGENTS.map((agent) => agent.id);

function storedAgent(): AgentId {
  try { const value = localStorage.getItem("karrer.agents-tab"); return IDS.includes(value as AgentId) ? value as AgentId : "initial"; } catch { return "initial"; }
}

const CONTESTATION_STEPS = [
  ["Documentos", "Petição inicial, decisões, citação, contrato e relatório financeiro."],
  ["Dados extraídos", "O Claude lê tudo e você confere cada dado, com a página de origem."],
  ["Estratégia", "O sistema sugere as preliminares e teses e mostra o motivo de cada uma."],
  ["Cálculo", "Prazo, valor da causa, saldo devedor e cenários de restituição."],
  ["Minuta", "Contestação no timbrado, para você revisar e baixar."],
];

function ContestationPlaceholder() {
  return <div className="ia-empty">
    <Scale size={30} />
    <h2>Agente de contestação e cálculo</h2>
    <p>Em construção. Ele vai ler os documentos do caso e entregar a minuta da contestação no modelo do escritório, junto com a memória de cálculo.</p>
    <ol className="ia-empty-steps">{CONTESTATION_STEPS.map(([title, text]) => <li key={title}><strong>{title}</strong><span>{text}</span></li>)}</ol>
  </div>;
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
      {active === "initial" ? <InitialAgentPage /> : active === "contestation" ? <ContestationPlaceholder /> : <div className="ia-empty"><CalendarClock size={30} /><h2>Agente de prazos</h2><p>Em breve: ele lê a intimação, identifica a decisão e propõe os prazos para o advogado validar.</p></div>}
    </div>
  </section>;
}
