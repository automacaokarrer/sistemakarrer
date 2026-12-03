import { Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { arrangeJourney, type ClientPhaseRow, type JourneyKey } from "../shared/journey";
import { api } from "./api";
import { ClientJourney } from "./ClientJourney";
import { Pager } from "./controladoria-shared";
import { ModalShell } from "./ui/ModalShell";
import "./legal-v2.css";

const PAGE = 20;
type Filter = JourneyKey | "all" | "lost";
const PHASES: Array<{ key: JourneyKey; label: string }> = arrangeJourney({}).map(({ key, label }) => ({ key, label }));
const LABEL = new Map(PHASES.map((phase) => [phase.key, phase.label]));

function daysSince(value: string | null): string {
  if (!value) return "sem registro da data";
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : /[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(time)) return "sem registro da data";
  const days = Math.max(0, Math.floor((Date.now() - time) / 86_400_000));
  return days === 0 ? "hoje" : days === 1 ? "há 1 dia" : `há ${days} dias`;
}

export function PhasesTab() {
  const [clients, setClients] = useState<ClientPhaseRow[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [origin, setOrigin] = useState<"all" | "traffic" | "karrer">("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<ClientPhaseRow | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<{ clients?: ClientPhaseRow[] }>("/api/controladoria/client-phases");
      setClients(Array.isArray(result?.clients) ? result.clients : []);
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar as fases."); setClients((current) => current ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const scoped = (clients ?? []).filter((client) => origin === "all" || client.origin === origin);
  const count = (key: Filter) => scoped.filter((client) => key === "lost" ? client.lost : key === "all" ? !client.lost : !client.lost && client.phase === key).length;
  const term = search.trim().toLowerCase();
  const visible = scoped.filter((client) => (filter === "lost" ? client.lost : !client.lost && (filter === "all" || client.phase === filter))
    && (!term || `${client.name} ${client.phone}`.toLowerCase().includes(term)));
  const current = Math.min(page, Math.max(0, Math.ceil(visible.length / PAGE) - 1));
  const choose = (key: Filter) => { setFilter(key); setPage(0); };

  return <div id="controladoria-panel" role="tabpanel" className="controladoria-tab-body phases" aria-label="Fases dos clientes">
    {error && <div className="client-notice error" role="alert">{error}</div>}
    <div className="phases-flow" aria-label="Filtrar por fase">
      {[{ key: "all" as Filter, label: "Todos no funil" }, ...PHASES, { key: "lost" as Filter, label: "Perdidos ou sem viabilidade" }].map((item) =>
        <button type="button" key={item.key} aria-pressed={filter === item.key} className={`phases-step${filter === item.key ? " active" : ""}${item.key === "lost" ? " lost" : ""}`} onClick={() => choose(item.key)}><strong>{count(item.key)}</strong><span>{item.label}</span></button>)}
    </div>
    <div className="phases-toolbar">
      <label className="phases-search"><Search size={15} /><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Buscar por nome ou telefone" aria-label="Buscar cliente" /></label>
      <select value={origin} onChange={(event) => { setOrigin(event.target.value as typeof origin); setPage(0); }} aria-label="Origem">
        <option value="all">Todas as origens</option><option value="traffic">Tráfego</option><option value="karrer">Karrer</option>
      </select>
      <span>{visible.length} {visible.length === 1 ? "cliente" : "clientes"}</span>
    </div>
    {clients === null ? <p className="phases-empty">Carregando as fases...</p> : visible.length === 0 ? <p className="phases-empty">Nenhum cliente nesta fase.</p> :
      <ul className="phases-list">{visible.slice(current * PAGE, (current + 1) * PAGE).map((client) => {
        const reached = PHASES.findIndex((phase) => phase.key === client.phase);
        return <li key={client.conversationId}><button type="button" onClick={() => setOpen(client)}>
          <span className="who"><strong>{client.name}</strong><small>{client.phone} · {client.origin === "traffic" ? "Tráfego" : "Karrer"}{client.contracts ? ` · ${client.contracts} ${client.contracts === 1 ? "contrato" : "contratos"}` : ""}</small></span>
          <span className="where"><b>{client.lost ? "Perdido ou sem viabilidade" : LABEL.get(client.phase)}</b><small>{daysSince(client.since)}</small>
            <i aria-hidden="true">{PHASES.map((phase, index) => <em key={phase.key} className={index < reached ? "done" : index === reached ? "current" : ""} />)}</i></span>
          <span className="owner"><small>Atendente: {client.attendant ?? "—"}</small>{client.filingOwner && <small>Ajuizamento: {client.filingOwner}</small>}</span>
        </button></li>;
      })}</ul>}
    <Pager page={current} total={visible.length} size={PAGE} onPage={setPage} />
    {open && <ModalShell title={open.name} subtitle={open.phone} onClose={() => setOpen(null)}><ClientJourney phases={arrangeJourney(open.dates)} /></ModalShell>}
  </div>;
}
