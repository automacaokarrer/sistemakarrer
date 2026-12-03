import { Search, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { arrangeJourney, type ClientPhaseRow, type JourneyKey, type Origin } from "../shared/journey";
import { api, initials } from "./api";
import { ClientJourney } from "./ClientJourney";
import { Pager } from "./controladoria-shared";
import { hasPeriod, manausDay, matchesClient, movedIn, series, totals, type Bucket, type Period } from "./phases-data";
import { ModalShell } from "./ui/ModalShell";
import "./legal-v2.css";

const PAGE = 8;
type Filter = JourneyKey | "all" | "lost";
const PHASES: Array<{ key: JourneyKey; label: string }> = arrangeJourney({}).map(({ key, label }) => ({ key, label }));
const LABEL = new Map(PHASES.map((phase) => [phase.key, phase.label]));
const ORIGINS: Array<{ key: Origin; label: string }> = [{ key: "karrer", label: "Karrer" }, { key: "traffic", label: "Tráfego" }];
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const NO_PERIOD: Period = { year: "", month: "", day: "" };

function daysSince(value: string | null): string {
  if (!value) return "sem registro da data";
  const days = Math.max(0, Math.round((Date.parse(manausDay(new Date().toISOString())) - Date.parse(manausDay(value))) / 86_400_000));
  return days === 0 ? "desde hoje" : days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** Barras lado a lado (Karrer e Tráfego), uma escala só; o valor aparece ao passar o mouse ou focar, e há tabela. */
function Chart({ title, data }: { title: string; data: Bucket[] }) {
  const [active, setActive] = useState<Bucket | null>(null);
  const max = Math.max(1, ...data.flatMap((item) => [item.karrer, item.traffic]));
  const every = Math.max(1, Math.ceil(data.length / 8));
  return <figure className="phases-chart">
    <figcaption><strong>{title}</strong><span aria-live="polite">{active ? `${active.label}: Karrer ${active.karrer} · Tráfego ${active.traffic}` : `maior barra: ${max}`}</span></figcaption>
    <div className="phases-legend">{ORIGINS.map((origin) => <span key={origin.key} className={origin.key}><i />{origin.label}</span>)}</div>
    {data.length === 0 ? <p className="phases-empty">Sem dados no período.</p> : <div className="phases-bars">
      {data.map((item, index) => <button type="button" key={item.key} className="phases-col" aria-label={`${item.label}: Karrer ${item.karrer}, Tráfego ${item.traffic}`} onMouseEnter={() => setActive(item)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(item)} onBlur={() => setActive(null)}>
        <span><i className="karrer" style={{ height: `${(item.karrer / max) * 100}%` }} /><i className="traffic" style={{ height: `${(item.traffic / max) * 100}%` }} /></span>
        <small>{index % every === 0 ? item.label : ""}</small>
      </button>)}
    </div>}
    <details><summary>Ver em tabela</summary><table><thead><tr><th>Período</th><th>Karrer</th><th>Tráfego</th></tr></thead><tbody>{data.map((item) => <tr key={item.key}><td>{item.label}</td><td>{item.karrer}</td><td>{item.traffic}</td></tr>)}</tbody></table></details>
  </figure>;
}

function Column({ origin, label, clients, onOpen }: { origin: Origin; label: string; clients: ClientPhaseRow[]; onOpen: (client: ClientPhaseRow) => void }) {
  const [page, setPage] = useState(0);
  const current = Math.min(page, Math.max(0, Math.ceil(clients.length / PAGE) - 1));
  return <section className={`phases-column ${origin}`} aria-label={`Clientes ${label}`}>
    <header><i /><h3>{label}</h3><b>{clients.length}</b></header>
    {clients.length === 0 ? <p className="phases-empty">Nenhum cliente aqui.</p> : <ul className="phases-list">{clients.slice(current * PAGE, (current + 1) * PAGE).map((client) => {
      const reached = PHASES.findIndex((phase) => phase.key === client.phase);
      return <li key={client.conversationId}><button type="button" onClick={() => onOpen(client)}>
        <span className="phases-card-head"><span className="phases-avatar" aria-hidden="true">{initials(client.name)}</span>
          <span className="who"><strong>{client.name}</strong><small>{client.phone}</small></span>
          {client.contracts > 0 && <em>{client.contracts} {client.contracts === 1 ? "contrato" : "contratos"}</em>}</span>
        <span className="phases-card-phase"><b className={client.lost ? "lost" : ""}>{client.lost ? "Perdido ou sem viabilidade" : LABEL.get(client.phase)}</b><small>{daysSince(client.since)}</small></span>
        <span className="phases-track" aria-label={`Etapa ${reached + 1} de ${PHASES.length}`}>{PHASES.map((phase, index) => <i key={phase.key} className={index < reached ? "done" : index === reached ? "current" : ""} />)}</span>
        <span className="phases-card-foot"><small>Atendente: {client.attendant ?? "sem atendente"}</small>{client.filingOwner && <small>Ajuizamento: {client.filingOwner}</small>}</span>
      </button></li>;
    })}</ul>}
    <Pager page={current} total={clients.length} size={PAGE} onPage={setPage} compact />
  </section>;
}

export function PhasesTab() {
  const [clients, setClients] = useState<ClientPhaseRow[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState<Period>(NO_PERIOD);
  const [open, setOpen] = useState<ClientPhaseRow | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<{ clients?: ClientPhaseRow[] }>("/api/controladoria/client-phases");
      setClients(Array.isArray(result?.clients) ? result.clients : []);
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar as fases."); setClients((current) => current ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const all = clients ?? [];
  const term = search.trim();
  const inTime = all.filter((client) => movedIn(client, period));
  // A busca procura em TODOS os clientes (inclusive perdidos e fora do período): nenhum outro filtro esconde o resultado.
  const visible = term ? all.filter((client) => matchesClient(client, term))
    : inTime.filter((client) => filter === "lost" ? client.lost : !client.lost && (filter === "all" || client.phase === filter));
  const count = (key: Filter) => inTime.filter((client) => key === "lost" ? client.lost : !client.lost && (key === "all" || client.phase === key)).length;
  const years = [...new Set(all.flatMap((client) => client.dates.entry ? [manausDay(client.dates.entry).slice(0, 4)] : []))].sort().reverse();
  const set = (patch: Partial<Period>) => setPeriod((current) => ({ ...current, ...patch }));

  return <div id="controladoria-panel" role="tabpanel" className="controladoria-tab-body phases" aria-label="Fases dos clientes">
    {error && <div className="client-notice error" role="alert">{error}</div>}

    <div className="phases-period" role="group" aria-label="Período">
      <label><span>Ano</span><select value={period.year} onChange={(event) => set({ year: event.target.value })} aria-label="Ano"><option value="">Todos</option>{years.map((year) => <option key={year} value={year}>{year}</option>)}</select></label>
      <label><span>Mês</span><select value={period.month} onChange={(event) => set({ month: event.target.value, ...(event.target.value ? {} : { day: "" }) })} aria-label="Mês"><option value="">Todos</option>{MONTHS.map((name, index) => <option key={name} value={String(index + 1).padStart(2, "0")}>{name}</option>)}</select></label>
      <label><span>Dia</span><select value={period.day} onChange={(event) => set({ day: event.target.value })} disabled={!period.month} aria-label="Dia"><option value="">Todos</option>{Array.from({ length: 31 }, (_, index) => String(index + 1).padStart(2, "0")).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      {hasPeriod(period) && <button type="button" className="outline" onClick={() => setPeriod(NO_PERIOD)}><X size={13} /> Limpar período</button>}
    </div>

    <div className="phases-summary">{ORIGINS.map((origin) => {
      const numbers = totals(all, origin.key, period);
      return <section key={origin.key} className={origin.key} aria-label={`Desempenho ${origin.label}`}>
        <h3><i />{origin.label}</h3>
        <div><span><strong>{numbers.leads}</strong>leads novos</span><span><strong>{numbers.contracts}</strong>contratos assinados</span><span><strong>{numbers.signedClients}</strong>clientes que assinaram</span><span><strong>{numbers.leads ? `${((numbers.fromPeriodLeadsSigned / numbers.leads) * 100).toFixed(1).replace(".", ",")}%` : "—"}</strong>dos novos já assinaram</span></div>
      </section>;
    })}</div>
    <div className="phases-charts">
      <Chart title={`Leads novos por ${period.month ? "dia" : "mês"}`} data={series(all, "leads", period)} />
      <Chart title={`Contratos assinados por ${period.month ? "dia" : "mês"}`} data={series(all, "contracts", period)} />
    </div>

    <div className="phases-toolbar">
      <label className="phases-search"><Search size={15} /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nome, telefone ou responsável" aria-label="Buscar cliente" /></label>
      <span role="status">{visible.length} {visible.length === 1 ? "cliente" : "clientes"}{term ? " · busca em todos os clientes" : hasPeriod(period) ? " com movimentação no período" : ""}</span>
    </div>
    <div className={`phases-flow${term ? " muted" : ""}`} aria-label="Filtrar por fase">
      {[{ key: "all" as Filter, label: "Todos no funil" }, ...PHASES, { key: "lost" as Filter, label: "Perdidos ou sem viabilidade" }].map((item) =>
        <button type="button" key={item.key} aria-pressed={filter === item.key} className={`phases-step${filter === item.key ? " active" : ""}${item.key === "lost" ? " lost" : ""}`} onClick={() => { setFilter(item.key); setSearch(""); }}><strong>{count(item.key)}</strong><span>{item.label}</span></button>)}
    </div>

    {clients === null ? <p className="phases-empty">Carregando as fases...</p>
      : <div className="phases-columns">{ORIGINS.map((origin) => <Column key={`${origin.key}-${filter}-${term}-${period.year}${period.month}${period.day}`} origin={origin.key} label={origin.label} clients={visible.filter((client) => client.origin === origin.key)} onOpen={setOpen} />)}</div>}
    {open && <ModalShell title={open.name} subtitle={open.phone} icon={<strong>{initials(open.name)}</strong>} onClose={() => setOpen(null)}><ClientJourney phases={arrangeJourney(open.dates).map((phase) => open.fromChat?.includes(phase.key) ? { ...phase, fromChat: true } : phase)} /></ModalShell>}
  </div>;
}
