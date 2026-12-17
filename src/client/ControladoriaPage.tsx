import { AlertTriangle, CalendarCheck, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, FileText, Gavel, Hourglass, Inbox, Landmark, LayoutDashboard, ListTodo, LoaderCircle, RefreshCw, Repeat2, Scale, Search, ShieldAlert, Users } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { formatCnj, isoLabel, PAGE_SIZE, Pager } from "./controladoria-shared";
import { PhasesTab } from "./ControladoriaPhases";
import { StalledTab } from "./ControladoriaStalled";
import { BoxesTab, ChargeTab } from "./ControladoriaBoxes";
import { legalTextParagraphs } from "./legal-text";
import { ModalActions, ModalShell } from "./ui/ModalShell";
import { ConcludeProvidenceModal, type ProvidencePayload } from "./ProvidenceModal";
import "./controladoria.css";

interface Item {
  id: string; dueOn: string; businessDays: number; done: boolean; titulo: string; tipo: string;
  categoria: string | null; categoriaLabel: string | null; desfecho: string | null; desfechoLabel: string | null;
  cliente: string | null; contraparte: string | null; cnj: string | null; tribunal: string | null; responsavel: string | null;
  origem: "texto" | "regra"; baseLegal: string | null; processId: string | null; officialUrl: string | null; audiencia: string | null;
  advogados: string[];
  processCode: string | null; prazoDias: number | null; prazoMetodo: string | null; publicadaEm: string | null; copias: number; ids: string[];
  tarefa?: { id: string; status: string; origem: string | null; responsavel: string | null } | null;
  andamento?: { classe: string | null; assunto: string | null; ultima: string | null; aguardandoDesde: string | null; sentenca: string | null } | null;
  indicio?: { titulo: string; em: string; responsavel: string | null } | null;
}
interface Arrival extends Omit<Item, "dueOn" | "businessDays"> { dueOn: string | null; businessDays: number | null; capturadaEm: string; publicadaEm: string | null; orgao: string | null; classe: string | null; determinacao: string | null; providencia: string | null; atencao: string[] }
interface Slim { id: string; dueOn: string; businessDays: number; titulo: string; tipo: string; cliente: string | null; contraparte: string | null; cnj: string | null; origem: "texto" | "regra"; processCode: string | null; prazoDias: number | null; prazoMetodo: string | null; publicadaEm: string | null; copias: number }
interface Hearing { id: string; quando: string; titulo: string; cliente: string | null; contraparte: string | null; cnj: string | null; processCode: string | null; tribunal: string | null }
interface SlimTask { id: string; title: string; dueOn: string | null; status: string; processCode: string | null; client: string | null; priority: string }
interface Person {
  audienciasLista?: Hearing[];
  userId?: string | null; origem?: "advogado" | "equipe"; tarefas?: { abertas: number; vencidas: number; hoje: number; lista: SlimTask[] }; nome: string; abertos: number; hojeAmanha: number; perdidos: number; audiencias: number; tipos: Array<{ tipo: string; total: number }>; proximos: Slim[]; atrasados: Slim[] }
interface DatajudData {
  status: string; classe: string | null; assuntos: string[]; orgaoJulgador: string | null; sistema: string | null; dataAjuizamento: string | null; ultimaAtualizacao: string | null; totalMovimentos: number; fetchedAt: string | null; message: string | null;
  facts: { ultimaMovimentacao: { nome: string; data: string } | null; aguardandoConclusao: { desde: string } | null; sentenca: { tipo: string; data: string } | null; transitoEmJulgado: string | null; arquivadoEm: string | null; recursosInterpostos: number; audiencias: Array<{ nome: string; data: string }> } | null;
  movimentos: Array<{ codigo: number; nome: string; dataHora: string; complementos: string[] }>;
}
interface Overview {
  today: string;
  kpis: { intimacoesDoDia: number; venceHoje: number; venceAmanha: number; abertos: number; perdidos: number; audiencias7d: number; perdidosDetalhe?: { texto: number; regra: number; copiasReunidas: number } };
  month: { ref: string; total: number; days: Array<{ date: string; open: number; done: number }> };
  selectedDay: { date: string; items: Item[] };
  lost: { total: number; items: Item[]; comIndicio?: number; semIndicio?: number };
  responsaveis: Person[];
  chegadas: { dia: string; hoje: boolean; total: number; itens: Arrival[]; dias?: Array<{ dia: string; total: number }> };
  filtros: { tribunais: string[]; tipos: string[] };
  regras: { sugeridasNaoValidadas: number };
  agenda?: { total: number; itens: AgendaItem[] };
}
/** Ato que o tribunal já marcou (julgamento ou audiência), lido do texto da intimação. É previsão, não prazo. */
interface AgendaItem {
  tipo: "julgamento" | "audiência";
  data: string; dataFim: string | null; hora: string | null; especie: string | null;
  cnj: string | null; codigo: string | null; processId: string | null; cliente: string | null;
  tribunal: string | null; orgao: string | null;
  avisadoEm: string | null; diasAteOAto: number; diasDeAviso: number | null;
  publicationId: string;
  uf: string | null; estado: string | null; mesmoFusoDeManaus: boolean | null;
  dataManaus: string | null; horaManaus: string | null; mudouDeDia: boolean;
}
interface Filters { q: string; tribunal: string; tipo: string; desfecho: string }

type TabId = "prazos" | "fases" | "parados" | "caixas" | "painel" | "meus";
const TABS: Array<{ id: TabId; label: string; ready: boolean; icon: typeof Hourglass; title: string; text: string }> = [
  { id: "prazos", label: "Prazos e intimações", ready: true, icon: CalendarDays, title: "Prazos e intimações", text: "" },
  { id: "fases", label: "Fases dos clientes", ready: true, icon: LayoutDashboard, title: "Fases dos clientes", text: "" },
  { id: "parados", label: "Processos parados", ready: true, icon: Hourglass, title: "Processos parados", text: "Vai mostrar os processos que estão há muito tempo sem movimentação, para a equipe agir antes que algo se perca." },
  { id: "caixas", label: "Caixas", ready: true, icon: Inbox, title: "Caixas", text: "Vai organizar os processos em caixas por fase de trabalho, para cada setor ver o que está na sua fila." },
  { id: "painel", label: "Painel", ready: true, icon: LayoutDashboard, title: "Painel", text: "Vai reunir os números gerais da operação jurídica em um só lugar, com a visão da equipe inteira." },
  { id: "meus", label: "Meus prazos", ready: false, icon: CalendarCheck, title: "Meus prazos", text: "Vai listar só os prazos direcionados a você, com o que vence primeiro no topo." },
];
const TAB_KEY = "karrer.controladoria.tab";

function readStoredTab(): TabId {
  try { const value = sessionStorage.getItem(TAB_KEY); if (TABS.some((tab) => tab.id === value)) return value as TabId; } catch { /* sem sessionStorage */ }
  return "prazos";
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const OUTCOME_FILTERS: Array<[string, string]> = [["", "Todas"], ["procedente", "Procedente"], ["parcialmente_procedente", "Procedente em parte"], ["improcedente", "Improcedente"], ["extinto", "Extinto"], ["homologado", "Homologado"], ["desprovido", "Recurso desprovido"], ["provido", "Recurso provido"]];

function shortLabel(value: string): string { const [, month, day] = value.split("-"); return `${day}/${month}`; }
function longDay(value: string): string {
  const date = new Date(`${value}T12:00:00Z`);
  return `${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCDate()} de ${MONTHS[date.getUTCMonth()]}`;
}
function shiftMonth(ref: string, delta: number): string {
  const [year, month] = ref.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
function dueLabel(item: { businessDays: number }): string {
  const days = Math.abs(item.businessDays);
  if (item.businessDays === 0) return "hoje";
  if (item.businessDays > 0) return `${days} ${days === 1 ? "dia út." : "dias út."}`;
  return `venceu há ${days} ${days === 1 ? "dia út." : "dias út."}`;
}

export function ControladoriaPage({ onOpenPublications, onOpenProcess, canRunHistory, renderProcessModal }: { onOpenPublications: () => void; onOpenProcess?: (processId: string) => void; canRunHistory?: boolean; renderProcessModal?: (processId: string, onClose: () => void) => React.ReactNode }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState("");
  const [day, setDay] = useState("");
  const [lostPage, setLostPage] = useState(0);
  const [lostEvidence, setLostEvidence] = useState<"" | "com" | "sem">("");
  const [arrivalDay, setArrivalDay] = useState("");
  const [dayPage, setDayPage] = useState(0);
  const [filters, setFilters] = useState<Filters>({ q: "", tribunal: "", tipo: "", desfecho: "" });
  const [appliedQuery, setAppliedQuery] = useState("");
  const [textItem, setTextItem] = useState<(Omit<Item, "dueOn" | "businessDays"> & { dueOn: string | null; businessDays: number | null }) | null>(null);
  const [doneItem, setDoneItem] = useState<Item | null>(null);
  const [redistributionItem, setRedistributionItem] = useState<Item | null>(null);
  const [andamentoItem, setAndamentoItem] = useState<Item | null>(null);
  const [creating, setCreating] = useState(false);
  const [modalProcessId, setModalProcessId] = useState<string | null>(null);
  const [processReload, setProcessReload] = useState(0);
  const [tab, setTabState] = useState<TabId>(readStoredTab);
  const setTab = (next: TabId) => { setTabState(next); try { sessionStorage.setItem(TAB_KEY, next); } catch { /* ignore */ } };
  const [createFor, setCreateFor] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const sequence = useRef(0);

  useEffect(() => { const timer = window.setTimeout(() => setAppliedQuery(filters.q.trim()), 350); return () => window.clearTimeout(timer); }, [filters.q]);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (month) params.set("month", month);
      if (day) params.set("day", day);
      if (appliedQuery) params.set("q", appliedQuery);
      if (filters.tribunal) params.set("tribunal", filters.tribunal);
      if (filters.tipo) params.set("tipo", filters.tipo);
      if (filters.desfecho) params.set("desfecho", filters.desfecho);
      params.set("lostOffset", String(lostPage * PAGE_SIZE));
      if (lostEvidence) params.set("lostEvidence", lostEvidence);
      if (arrivalDay) params.set("arrivalDay", arrivalDay);
      const data = await api<Overview>(`/api/controladoria/overview?${params.toString()}`);
      if (current !== sequence.current) return;
      if (!data || typeof data !== "object" || !data.kpis || !data.month || !data.selectedDay) throw new Error("Resposta inesperada da Controladoria.");
      setOverview(data);
    } catch (reason) {
      if (current === sequence.current) setError(reason instanceof Error ? reason.message : "Não foi possível carregar a Controladoria.");
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [month, day, appliedQuery, filters.tribunal, filters.tipo, filters.desfecho, lostPage, lostEvidence, arrivalDay]);

  // Mudou filtro/mês/dia: volta para a primeira página; mudou só a página dos perdidos: recarrega.
  useEffect(() => { setLostPage(0); setDayPage(0); }, [month, day, appliedQuery, filters.tribunal, filters.tipo, filters.desfecho]);
  useEffect(() => { void load(); }, [load]);

  const createTasks = async (ids: string[]) => {
    if (!ids.length || creating) return;
    setCreating(true);
    try {
      const result = await api<{ created?: number; existing?: number; skipped?: number }>("/api/controladoria/tasks", { method: "POST", body: JSON.stringify({ publicationIds: ids }) });
      if (!result || typeof result.created !== "number") throw new Error("Resposta inesperada ao criar a tarefa.");
      const parts = [result.created ? `${result.created} ${result.created === 1 ? "tarefa criada" : "tarefas criadas"}` : "", result.existing ? `${result.existing} já ${result.existing === 1 ? "tinha" : "tinham"} tarefa` : "", result.skipped ? `${result.skipped} ${result.skipped === 1 ? "ignorada" : "ignoradas"}` : ""].filter(Boolean);
      setNotice({ message: `${parts.join(" · ") || "Nada a criar."}. As tarefas aparecem em Tarefas e na aba de tarefas do processo, em azul, para revisão.`, tone: "success" });
      await load();
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível criar a tarefa.", tone: "error" }); } finally { setCreating(false); }
  };

  const knownItem = (id: string) => {
    const pools: Array<Array<{ id: string; titulo: string; cliente: string | null; contraparte: string | null; cnj: string | null; dueOn: string | null }>> = [overview?.selectedDay.items ?? [], overview?.lost.items ?? [], overview?.chegadas.itens ?? []];
    for (const pool of pools) { const found = pool.find((entry) => entry.id === id); if (found) return found; }
    return { id, titulo: "Prazo", cliente: null, contraparte: null, cnj: null, dueOn: null };
  };
  const openCreate = (ids: string[]) => { if (ids.length === 1) setCreateFor(ids[0]); else void createTasks(ids); };

  const undoTask = async (id: string) => {
    if (creating) return;
    setCreating(true);
    try {
      const result = await api<{ undone?: boolean }>("/api/controladoria/tasks/undo", { method: "POST", body: JSON.stringify({ publicationId: id }) });
      if (!result || result.undone !== true) throw new Error("Resposta inesperada ao desfazer a tarefa.");
      setNotice({ message: "Tarefa desfeita. O prazo voltou a ficar pendente: clique em Criar tarefa quando quiser gerar de novo.", tone: "success" });
      await load();
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível desfazer a tarefa.", tone: "error" }); } finally { setCreating(false); }
  };

  const monthRef = month || overview?.month.ref || "";
  const calendar = useMemo(() => {
    if (!monthRef) return [] as Array<{ date: string | null; open: number; done: number }>;
    const [year, mon] = monthRef.split("-").map(Number);
    const first = new Date(Date.UTC(year, mon - 1, 1));
    const total = new Date(Date.UTC(year, mon, 0)).getUTCDate();
    const counts = new Map((overview?.month.days ?? []).map((entry) => [entry.date, entry]));
    const cells: Array<{ date: string | null; open: number; done: number }> = Array.from({ length: first.getUTCDay() }, () => ({ date: null, open: 0, done: 0 }));
    for (let number = 1; number <= total; number += 1) {
      const date = `${monthRef}-${String(number).padStart(2, "0")}`;
      cells.push({ date, open: counts.get(date)?.open ?? 0, done: counts.get(date)?.done ?? 0 });
    }
    return cells;
  }, [monthRef, overview]);

  const kpis = overview?.kpis;
  const selected = overview?.selectedDay;
  const filtersActive = Boolean(filters.q || filters.tribunal || filters.tipo || filters.desfecho);

  return <section className="page controladoria-page">
    <header className="controladoria-hero">
      <div className="controladoria-hero-main"><span className="controladoria-hero-icon"><Scale size={26} /></span>
        <div><span className="eyebrow">Operação jurídica</span><h1>Controladoria</h1>
          <p>Prazos e intimações do DJEN tratados automaticamente: tipo do ato, partes, prazo do texto e resultado da decisão. Quando o texto não traz prazo, aparece o prazo padrão <b>sugerido</b>, sempre marcado para conferência.</p></div></div>
      <div className="controladoria-hero-actions"><button className="outline" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""} /> Atualizar</button><button className="outline" onClick={onOpenPublications}><Gavel size={15} /> Central de Intimações</button></div>
    </header>
    <div className="controladoria-disclaimer"><ShieldAlert size={17} /><span><strong>Ferramenta auxiliar:</strong> a Controladoria pode não captar todas as intimações nem acertar todos os prazos. Confira sempre no DJEN, no sistema do tribunal e no Domicílio Judicial Eletrônico.</span></div>

    {notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}
    {error && <div className="client-notice error" role="alert">{error}</div>}

    <nav className="controladoria-tabs" role="tablist" aria-label="Seções da Controladoria" onKeyDown={(event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      const index = TABS.findIndex((item) => item.id === tab);
      const next = TABS[(index + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
      setTab(next.id);
      window.requestAnimationFrame(() => document.getElementById(`controladoria-tab-${next.id}`)?.focus());
    }}>
      {TABS.map((item) => <button key={item.id} id={`controladoria-tab-${item.id}`} type="button" role="tab" aria-selected={tab === item.id} aria-controls="controladoria-panel" tabIndex={tab === item.id ? 0 : -1} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)}>{item.label}{!item.ready && <em>em breve</em>}</button>)}
    </nav>

    {tab === "parados" && <StalledTab onOpenProcess={renderProcessModal ? setModalProcessId : onOpenProcess} canRunHistory={canRunHistory} reloadKey={processReload} />}
    {modalProcessId && renderProcessModal?.(modalProcessId, () => { setModalProcessId(null); setProcessReload((value) => value + 1); })}

    {tab === "fases" && <PhasesTab />}
    {tab === "caixas" && <BoxesTab onOpenProcess={renderProcessModal ? setModalProcessId : onOpenProcess} reloadKey={processReload} />}
    {tab === "painel" && <ChargeTab canToggle={canRunHistory} />}

    {tab === "meus" && (() => {
      const current = TABS.find((item) => item.id === tab) ?? TABS[2];
      const Icon = current.icon;
      return <section id="controladoria-panel" role="tabpanel" className="card controladoria-soon" aria-label={current.title}>
        <span className="controladoria-soon-icon"><Icon size={28} /></span>
        <span className="eyebrow">Controladoria</span>
        <h2>{current.title}</h2>
        <p>{current.text}</p>
        <b>Disponível em breve</b>
        <small>Estamos construindo cada seção por vez, com dados reais do sistema. Por enquanto, use <button type="button" onClick={() => setTab("prazos")}>Prazos e intimações</button>.</small>
      </section>;
    })()}

    {tab === "prazos" && <div id="controladoria-panel" role="tabpanel" className="controladoria-tab-body">
    <div className="controladoria-kpis" aria-label="Indicadores">
      <Kpi label="Intimações do dia" value={kpis?.intimacoesDoDia} hint="capturadas hoje" />
      <Kpi label="Vencem hoje · amanhã" value={kpis ? `${kpis.venceHoje} · ${kpis.venceAmanha}` : undefined} tone={kpis && kpis.venceHoje > 0 ? "warn" : undefined} hint="prazos em aberto" />
      <Kpi label="Prazos em aberto" value={kpis?.abertos} hint="a vencer" />
      <Kpi label="Vencidos sem baixa" value={kpis?.perdidos} tone={kpis && kpis.perdidos > 0 ? "danger" : undefined} hint="conferir se já foram cumpridos" />
      <Kpi label="Audiências · 7 dias" value={kpis?.audiencias7d} hint="data informada no texto" />
    </div>

    <AgendaBlock data={overview?.agenda} loading={loading && !overview} />

    <ResponsiblesBlock people={overview?.responsaveis ?? []} loading={loading && !overview} today={overview?.today ?? ""} onText={setTextItem} />
    <ArrivalsBlock data={overview?.chegadas} loading={loading && !overview} creating={creating} today={overview?.today ?? ""} canResend={canRunHistory} onDay={setArrivalDay} onText={(item) => setTextItem(item as Item)} onCreate={openCreate} onUndo={(id) => void undoTask(id)} onOpenPublications={onOpenPublications} />

    <div className="card controladoria-filters" role="search" aria-label="Filtros">
      <label className="controladoria-filter-wide"><span>Nº do processo ou parte</span><div className="controladoria-search"><Search size={15} /><input value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Número do processo, cliente ou parte contrária" /></div></label>
      <label><span>Tribunal</span><select value={filters.tribunal} onChange={(event) => setFilters({ ...filters, tribunal: event.target.value })}><option value="">Todos</option>{overview?.filtros.tribunais.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      <label><span>Tipo de ato</span><select value={filters.tipo} onChange={(event) => setFilters({ ...filters, tipo: event.target.value })}><option value="">Todos</option>{overview?.filtros.tipos.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      <label><span>Resultado</span><select value={filters.desfecho} onChange={(event) => setFilters({ ...filters, desfecho: event.target.value })}>{OUTCOME_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {filtersActive && <button type="button" className="outline controladoria-filter-clear" onClick={() => setFilters({ q: "", tribunal: "", tipo: "", desfecho: "" })}>Limpar filtros</button>}
    </div>

    <div className="card controladoria-block">
      <header className="controladoria-block-head"><div><h2>Prazos em aberto <b>{kpis?.abertos ?? 0}</b></h2><small>Calendário do mês e prazos do dia escolhido.</small></div></header>
      <div className="controladoria-calendar-head">
        <button type="button" className="icon-button" onClick={() => setMonth(shiftMonth(monthRef, -1))} aria-label="Mês anterior"><ChevronLeft size={16} /></button>
        <strong>{monthRef ? `${MONTHS[Number(monthRef.slice(5)) - 1].replace(/^./, (letter) => letter.toUpperCase())} de ${monthRef.slice(0, 4)}` : "…"}</strong><span>{overview?.month.total ?? 0} {overview?.month.total === 1 ? "prazo" : "prazos"} no mês</span>
        <button type="button" className="icon-button" onClick={() => setMonth(shiftMonth(monthRef, 1))} aria-label="Próximo mês"><ChevronRight size={16} /></button>
        {(month || day) && <button type="button" className="outline controladoria-today" onClick={() => { setMonth(""); setDay(""); }}>Hoje</button>}
      </div>
      <div className="controladoria-calendar" role="grid" aria-label="Calendário de prazos">
        {WEEKDAYS.map((name) => <span key={name} className="controladoria-weekday">{name}</span>)}
        {calendar.map((cell, index) => cell.date ? <button type="button" key={cell.date} className={`controladoria-day${cell.date === selected?.date ? " selected" : ""}${cell.date === overview?.today ? " today" : ""}${cell.open ? " has-open" : ""}`} onClick={() => setDay(cell.date as string)} aria-label={`${isoLabel(cell.date)}: ${cell.open} em aberto, ${cell.done} cumpridos`}><b>{Number(cell.date.slice(8))}</b>{cell.open > 0 && <small className="open">{cell.open} {cell.open === 1 ? "prazo" : "prazos"}</small>}{cell.done > 0 && <small className="done">{cell.done} {cell.done === 1 ? "cumprido" : "cumpridos"}</small>}</button> : <span key={`empty-${index}`} className="controladoria-day empty" />)}
      </div>
      {selected && <><div className="controladoria-day-title"><span>{longDay(selected.date)}</span><b>{selected.items.length} {selected.items.length === 1 ? "prazo" : "prazos"}</b>{selected.items.some((item) => !item.tarefa) && <button type="button" className="controladoria-batch" disabled={creating} onClick={() => void createTasks(selected.items.filter((item) => !item.tarefa).map((item) => item.id))}><ListTodo size={13} /> {creating ? "Criando..." : `Criar tarefas do dia (${selected.items.filter((item) => !item.tarefa).length})`}</button>}</div>
        {selected.items.length ? <><div className="controladoria-list">{selected.items.slice(dayPage * PAGE_SIZE, (dayPage + 1) * PAGE_SIZE).map((item) => <DeadlineRow key={item.id} item={item} onText={setTextItem} onDone={setDoneItem} onRedistribute={setRedistributionItem} onAndamento={setAndamentoItem} onCreate={openCreate} onUndo={(id) => void undoTask(id)} creating={creating} />)}</div><Pager page={dayPage} total={selected.items.length} onPage={setDayPage} /></> : <p className="controladoria-empty">Nenhum prazo em aberto neste dia{filtersActive ? " com os filtros atuais" : ""}.</p>}</>}
    </div>

    <div className="card controladoria-block">
      <header className="controladoria-block-head"><div><h2>Vencidos sem baixa <b className="danger">{overview ? (overview.lost.comIndicio === undefined ? overview.lost.total : overview.lost.comIndicio + (overview.lost.semIndicio ?? 0)) : 0}</b></h2><small>Passaram da data e ninguém marcou como cumpridos: isso não prova que o prazo foi perdido. Confira e marque "Cumprido" quando a providência já foi tomada.</small>{overview?.kpis.perdidosDetalhe && <details className="controladoria-howto"><summary>De onde vem este número?</summary><p>São prazos que já passaram da data e cuja intimação ainda <b>não foi baixada como cumprida</b> no sistema. Hoje: <b>{overview.kpis.perdidosDetalhe.texto}</b> lidos do texto da intimação (ex.: “prazo de 15 dias úteis”, contados a partir da publicação) e <b>{overview.kpis.perdidosDetalhe.regra}</b> prazos padrão <i>sugeridos</i> pela regra do sistema (sentença/acórdão sem prazo escrito). {overview.kpis.perdidosDetalhe.copiasReunidas > 0 ? <>O PJe manda uma intimação por parte para o mesmo ato; <b>{overview.kpis.perdidosDetalhe.copiasReunidas}</b> cópias iguais foram reunidas e contam como um prazo só. </> : null}Nenhum foi validado por advogado: pode já ter sido cumprido fora do sistema e faltar só a baixa. Confira cada um no processo.</p></details>}</div></header>
      {overview && typeof overview.lost.comIndicio === "number" && <div className="controladoria-evidence" role="group" aria-label="Filtrar vencidos por indício de cumprimento">
        {([["", "Todos", overview.lost.comIndicio + (overview.lost.semIndicio ?? 0)], ["com", "Com indício de cumprimento", overview.lost.comIndicio], ["sem", "Sem indício", overview.lost.semIndicio ?? 0]] as const).map(([value, label, total]) =>
          <button type="button" key={value} aria-pressed={lostEvidence === value} className={lostEvidence === value ? "active" : ""} onClick={() => { setLostEvidence(value); setLostPage(0); }}>{label} <b>{total}</b></button>)}
        <small>Indício = há tarefa concluída no mesmo processo depois da publicação. Nada é baixado sozinho.</small>
      </div>}
      {overview?.lost.items.length ? <><div className="controladoria-list">{overview.lost.items.map((item) => <DeadlineRow key={item.id} item={item} lost onText={setTextItem} onDone={setDoneItem} onRedistribute={setRedistributionItem} onAndamento={setAndamentoItem} onCreate={openCreate} onUndo={(id) => void undoTask(id)} creating={creating} />)}</div><Pager page={lostPage} total={overview.lost.total} onPage={setLostPage} /></> : <p className="controladoria-empty">{loading ? "Carregando..." : "Nenhum prazo vencido sem baixa."}</p>}

    </div>

    </div>}

    {textItem && <TextModal item={textItem} creating={creating} onClose={() => setTextItem(null)} onCreate={(ids) => { setTextItem(null); openCreate(ids); }} onDone={(target) => { setTextItem(null); setDoneItem(target); }} onAndamento={(target) => { setTextItem(null); setAndamentoItem(target); }} />}
    {doneItem && <DoneModal item={doneItem} onClose={() => setDoneItem(null)} onDone={async () => { setDoneItem(null); setNotice({ message: "Prazo baixado como cumprido.", tone: "success" }); await load(); }} />}
    {createFor && <CreateTaskModal item={knownItem(createFor)} onClose={() => setCreateFor(null)} onCreated={async (result) => { setCreateFor(null); setNotice({ message: `Tarefa criada${result.assigneeName ? ` para ${result.assigneeName}` : " (sem responsável)"}. Ela aparece em Tarefas e no processo, em azul, como tarefa da Controladoria.`, tone: "success" }); await load(); }} />}
    {andamentoItem && <AndamentoModal item={andamentoItem} onClose={() => setAndamentoItem(null)} />}
    {redistributionItem && <RedistributionModal item={redistributionItem} onClose={() => setRedistributionItem(null)} onSent={() => { setRedistributionItem(null); setNotice({ message: "Pedido enviado à equipe no chat interno.", tone: "success" }); }} />}
  </section>;
}

const AGENDA_PAGE = 8;
const longDate = (day: string): string => { const [year, month, date] = day.split("-"); return `${date} de ${MONTHS[Number(month) - 1]} de ${year}`; };

/**
 * "O que o tribunal já marcou": julgamento e audiência com data definida, lidos do texto das intimações.
 * É PREVISÃO de ato — o prazo continua nascendo da intimação do resultado. Serve para o advogado se preparar antes.
 */
function AgendaBlock({ data, loading }: { data: Overview["agenda"]; loading: boolean }) {
  const [aberto, setAberto] = useState(false);
  const itens = data?.itens ?? [];
  const julgamentos = itens.filter((item) => item.tipo === "julgamento").length;
  const audiencias = itens.length - julgamentos;
  const visiveis = aberto ? itens : itens.slice(0, AGENDA_PAGE);
  if (loading) return <div className="card controladoria-block controladoria-agenda"><header className="controladoria-block-head"><div><h2>O que o tribunal já marcou</h2><small>Carregando…</small></div></header></div>;
  if (!itens.length) return null;
  return <div className="card controladoria-block controladoria-agenda">
    <header className="controladoria-block-head">
      <div>
        <h2>O que o tribunal já marcou <b>{data?.total ?? itens.length}</b></h2>
        <small>{julgamentos} {julgamentos === 1 ? "julgamento" : "julgamentos"} e {audiencias} {audiencias === 1 ? "audiência" : "audiências"} com data definida. É previsão do ato, não prazo: o prazo nasce da intimação do resultado.</small>
      </div>
    </header>
    <ul className="controladoria-agenda-list">
      {visiveis.map((item) => {
        const urgente = item.diasAteOAto <= 7;
        return <li key={`${item.publicationId}-${item.tipo}-${item.data}`} className={`controladoria-agenda-item${urgente ? " urgente" : ""}`}>
          <div className={`controladoria-agenda-icone ${item.tipo === "julgamento" ? "julgamento" : "audiencia"}`} aria-hidden="true">
            {item.tipo === "julgamento" ? <Gavel size={17} /> : <CalendarCheck size={17} />}
          </div>
          <div className="controladoria-agenda-quando">
            <strong>{longDate(item.data)}{item.dataFim ? ` a ${shortLabel(item.dataFim)}` : ""}{item.hora ? ` às ${item.hora}` : ""}</strong>
            <span>{item.diasAteOAto === 0 ? "é hoje" : item.diasAteOAto === 1 ? "falta 1 dia" : `faltam ${item.diasAteOAto} dias`}</span>
            {item.hora && item.horaManaus && <em className="controladoria-agenda-fuso">
              {item.hora} em {item.estado ?? "outro estado"} · <b>{item.horaManaus} em Manaus</b>{item.mudouDeDia && item.dataManaus ? ` (${shortLabel(item.dataManaus)})` : ""}
            </em>}
            {item.hora && !item.horaManaus && item.mesmoFusoDeManaus === null && <em className="controladoria-agenda-fuso conferir">
              horário do tribunal — conferir o fuso
            </em>}
          </div>
          <div className="controladoria-agenda-oque">
            <span className="controladoria-agenda-tipo">
              {item.tipo === "julgamento" ? "Julgamento" : `Audiência${item.especie ? ` de ${item.especie}` : ""}`}
              {item.uf && item.uf !== "AM" && <b className="controladoria-agenda-uf" title={`Ato fora do Amazonas — ${item.estado}`}>fora do estado · {item.uf}</b>}
            </span>
            <strong>{item.cliente ?? item.codigo ?? "Processo sem cliente identificado"}</strong>
            <small>{[item.codigo, item.cnj, item.orgao].filter(Boolean).join(" · ")}</small>
          </div>
          {item.avisadoEm && <div className="controladoria-agenda-aviso">
            <span>avisado em {shortLabel(item.avisadoEm)}</span>
            {item.diasDeAviso !== null && <small>{item.diasDeAviso} dias de antecedência</small>}
          </div>}
        </li>;
      })}
    </ul>
    {itens.length > AGENDA_PAGE && <button type="button" className="outline controladoria-agenda-mais" onClick={() => setAberto(!aberto)}>
      {aberto ? "Mostrar menos" : `Ver todos os ${itens.length}`}
    </button>}
  </div>;
}

function Kpi({ label, value, hint, tone }: { label: string; value: string | number | undefined; hint: string; tone?: "warn" | "danger" }) {
  return <div className={`controladoria-kpi${tone ? ` ${tone}` : ""}`}><span>{label}</span><strong>{value ?? <LoaderCircle className="spin" size={22} />}</strong><small>{hint}</small></div>;
}

const TASK_STATUS: Record<string, string> = { todo: "a fazer", in_progress: "em andamento", done: "concluída" };

function initials(name: string): string {
  const parts = name.replace(/^(dr\.?|dra\.?)\s+/i, "").split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
function captureTime(value: string): string {
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("pt-BR", { timeZone: "America/Manaus", hour: "2-digit", minute: "2-digit" });
}

/** Mostra a tarefa já criada para a intimação (quem é o responsável e em que pé está) ou o botão para criá-la. */
function TaskControl({ item, creating, onCreate, onUndo }: { item: { id: string; dueOn: string | null; done: boolean; tarefa?: Item["tarefa"] }; creating: boolean; onCreate: (ids: string[]) => void; onUndo?: (id: string) => void }) {
  if (item.tarefa && item.tarefa.origem === "controladoria" && item.tarefa.status === "todo" && onUndo) {
    return <button type="button" className="controladoria-task-chip from-controladoria undoable" disabled={creating} title="Clique para desfazer a tarefa: o prazo volta a ficar pendente para criação" onClick={() => onUndo(item.id)}>
      <ListTodo size={12} /> Tarefa {TASK_STATUS[item.tarefa.status] ?? item.tarefa.status} · {item.tarefa.responsavel ?? "sem responsável"} <span className="undo-hint">· desfazer</span></button>;
  }
  if (item.tarefa) {
    return <span className={`controladoria-task-chip${item.tarefa.origem === "controladoria" ? " from-controladoria" : ""}`} title={item.tarefa.origem === "controladoria" ? "Criada pela Controladoria" : "Tarefa criada manualmente"}>
      <ListTodo size={12} /> Tarefa {TASK_STATUS[item.tarefa.status] ?? item.tarefa.status} · {item.tarefa.responsavel ?? "sem responsável"}</span>;
  }
  if (!item.dueOn || item.done) return null;
  return <button type="button" className="controladoria-create-task" disabled={creating} onClick={() => onCreate([item.id])}><ListTodo size={13} /> Criar tarefa</button>;
}

const PERSON_PAGE = 50;

function slimToItem(entry: Slim): Item {
  return { ...entry, ids: [entry.id], done: false, categoria: null, categoriaLabel: null, desfecho: null, desfechoLabel: null, tribunal: null, responsavel: null, baseLegal: null, processId: null, officialUrl: null, audiencia: null, advogados: [] };
}

function initialTab(person: Person): "abertos" | "vencidos" | "tarefas" {
  if (person.abertos > 0) return "abertos";
  if (person.perdidos > 0) return "vencidos";
  return person.tarefas && person.tarefas.abertas > 0 ? "tarefas" : "abertos";
}

function taskDueLabel(task: SlimTask, today: string): { text: string; tone: "danger" | "warn" | "" } {
  if (!task.dueOn) return { text: "sem prazo", tone: "" };
  const days = Math.round((Date.parse(`${task.dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { text: `venceu há ${-days} ${-days === 1 ? "dia" : "dias"}`, tone: "danger" };
  if (days === 0) return { text: "hoje", tone: "warn" };
  return { text: `em ${days} ${days === 1 ? "dia" : "dias"}`, tone: days <= 1 ? "warn" : "" };
}

function PersonCard({ person, today, onText }: { person: Person; today: string; onText: (item: Item) => void }) {
  const [tab, setTab] = useState<"abertos" | "vencidos" | "tarefas">(() => initialTab(person));
  const [page, setPage] = useState(0);
  const tasks = person.tarefas;
  const taskList = tasks?.lista ?? [];
  const list = tab === "abertos" ? person.proximos : person.atrasados;
  const total = tab === "abertos" ? person.abertos : person.perdidos;
  const listLength = tab === "tarefas" ? taskList.length : list.length;
  const shown = list.slice(page * PERSON_PAGE, (page + 1) * PERSON_PAGE);
  const shownTasks = taskList.slice(page * PERSON_PAGE, (page + 1) * PERSON_PAGE);
  const select = (next: "abertos" | "vencidos" | "tarefas") => { setTab(next); setPage(0); };
  const totalDeadlines = person.abertos + person.perdidos;
  return <article className={`person-card ${person.perdidos > 0 ? "has-lost" : ""}${person.origem === "equipe" ? " is-team" : ""}`}>
    <header><span className="controladoria-avatar" aria-hidden="true">{initials(person.nome)}</span><div><strong title={person.nome}>{person.nome}</strong><small>{person.origem === "equipe" ? "Equipe · " : ""}{totalDeadlines} {totalDeadlines === 1 ? "prazo de intimação" : "prazos de intimação"}{tasks ? ` · ${tasks.abertas} ${tasks.abertas === 1 ? "tarefa" : "tarefas"}` : ""}</small></div></header>
    <dl>
      <div><dd>{person.abertos}</dd><dt>em aberto</dt></div>
      <div><dd className={person.hojeAmanha ? "warn" : ""}>{person.hojeAmanha}</dd><dt>hoje/amanhã</dt></div>
      <div><dd className={person.perdidos ? "danger" : ""}>{person.perdidos}</dd><dt>sem baixa</dt></div>
      {person.origem === "equipe" && tasks ? <div><dd className={tasks.vencidas ? "danger" : ""}>{tasks.abertas}</dd><dt>tarefas abertas</dt></div> : <div><dd>{person.audiencias}</dd><dt>audiências 7d</dt></div>}
    </dl>
    <div className="controladoria-person-types controladoria-person-slot">{person.tipos.map((entry) => <span key={entry.tipo}>{entry.tipo} <b>{entry.total}</b></span>)}</div>
    <div className="controladoria-person-slot controladoria-person-hearings-slot">{person.audienciasLista && person.audienciasLista.length > 0 && <div className="controladoria-person-hearings" aria-label="Próximas audiências"><h4><CalendarDays size={12} /> Próximas audiências <b>{person.audienciasLista.length}</b></h4><ul>{person.audienciasLista.slice(0, 3).map((hearing) => <li key={hearing.id}><b>{isoLabel(hearing.quando.slice(0, 10)).slice(0, 5)}{hearing.quando.length > 10 ? ` ${hearing.quando.slice(11)}` : ""}</b><span><strong>{hearing.cliente ?? hearing.titulo}</strong><small>{formatCnj(hearing.cnj)}{hearing.processCode ? ` · ${hearing.processCode}` : ""}</small></span></li>)}</ul>{person.audienciasLista.length > 3 && <small className="controladoria-more-note">+ {person.audienciasLista.length - 3} audiências</small>}</div>}</div>
    <div className={`controladoria-person-tabs${tasks ? " three" : ""}`} role="tablist" aria-label={`Prazos de ${person.nome}`}>
      <button type="button" role="tab" aria-selected={tab === "abertos"} className={tab === "abertos" ? "active" : ""} onClick={() => select("abertos")}>Em aberto <b>{person.abertos}</b></button>
      <button type="button" role="tab" aria-selected={tab === "vencidos"} className={`${tab === "vencidos" ? "active " : ""}danger`} onClick={() => select("vencidos")}>Vencidos <b>{person.perdidos}</b></button>
      {tasks && <button type="button" role="tab" aria-selected={tab === "tarefas"} className={`${tab === "tarefas" ? "active " : ""}tasks`} onClick={() => select("tarefas")}>Tarefas <b>{tasks.abertas}</b></button>}
    </div>
    {tab === "tarefas"
      ? shownTasks.length ? <div className="controladoria-person-scroll" tabIndex={0} aria-label="Tarefas abertas (role para ver todas)"><ul>{shownTasks.map((task) => { const due = taskDueLabel(task, today); return <li key={task.id}><div className="controladoria-task-row">
          <b>{task.dueOn ? shortLabel(task.dueOn) : "—"}</b><span><strong>{task.title}</strong><small>{[task.processCode, task.client].filter(Boolean).join(" · ") || "Sem processo vinculado"}</small></span><em className={due.tone}>{due.text}</em></div></li>; })}</ul></div>
        : <p className="controladoria-empty controladoria-person-empty">Nenhuma tarefa aberta.</p>
      : shown.length ? <div className="controladoria-person-scroll" tabIndex={0} aria-label="Lista de prazos (role para ver todos)"><ul>{shown.map((item) => <li key={item.id}><button type="button" onClick={() => onText(slimToItem(item))} title="Abrir o inteiro teor">
        <b>{shortLabel(item.dueOn)}</b><span className="deadline-info"><strong>{item.titulo}</strong><small className="prazo">{isoLabel(item.dueOn)}{item.prazoDias ? ` · prazo de ${item.prazoDias} ${item.prazoMetodo === "calendar" ? "dias corridos" : "dias úteis"}` : ""}{item.copias > 1 ? ` · ${item.copias} intimações iguais` : ""}</small><small>{item.cliente ?? "Parte não identificada"}{item.contraparte ? ` × ${item.contraparte}` : ""}</small><small className="proc">{formatCnj(item.cnj)}{item.processCode ? ` · ${item.processCode}` : ""}</small></span><em className={item.businessDays < 0 ? "danger" : ""}>{dueLabel(item)}</em></button></li>)}</ul></div>
        : <p className="controladoria-empty controladoria-person-empty">{tab === "abertos" ? (person.origem === "equipe" ? "Nenhuma intimação com prazo nos processos dele(a)." : "Nenhum prazo em aberto.") : "Nenhum prazo vencido."}</p>}
    <div className="controladoria-person-foot">
    <Pager page={page} total={listLength} size={PERSON_PAGE} onPage={setPage} compact />
    {tab !== "tarefas" && total > list.length && <small className="controladoria-more-note">Mostrando os {list.length} mais {tab === "abertos" ? "próximos" : "antigos"} de {total}. Use os filtros da página para ver os demais.</small>}
    {person.origem === "equipe" && tab !== "tarefas" && <small className="controladoria-more-note">Prazos das intimações dos processos em que {person.nome.split(" ")[0]} é o responsável. As tarefas dele(a) ficam na aba Tarefas.</small>}
    </div>
  </article>;
}

/** Cartão-resumo da equipe: tudo calculado das listas reais dos advogados (nada estimado). */
function TeamSummary({ people }: { people: Person[] }) {
  const team = people.filter((person) => person.nome !== "Sem responsável");
  if (!team.length) return null;
  const byLost = [...team].sort((a, b) => b.perdidos - a.perdidos || b.abertos - a.abertos);
  const maxLost = Math.max(1, ...team.map((person) => person.perdidos));
  const onTime = team.filter((person) => person.perdidos === 0);
  const upcoming = new Map<string, { entry: Slim; who: string[] }>();
  const overdue = new Map<string, { entry: Slim; who: string[] }>();
  for (const person of team) {
    for (const entry of person.proximos.slice(0, 5)) { const known = upcoming.get(entry.id); if (known) known.who.push(person.nome); else upcoming.set(entry.id, { entry, who: [person.nome] }); }
    for (const entry of person.atrasados.slice(0, 5)) { const known = overdue.get(entry.id); if (known) known.who.push(person.nome); else overdue.set(entry.id, { entry, who: [person.nome] }); }
  }
  const hearingMap = new Map<string, Hearing & { who: string[] }>();
  for (const person of team) for (const hearing of person.audienciasLista ?? []) { const known = hearingMap.get(hearing.id); if (known) known.who.push(person.nome); else hearingMap.set(hearing.id, { ...hearing, who: [person.nome] }); }
  const hearings = [...hearingMap.values()].sort((a, b) => a.quando.localeCompare(b.quando)).slice(0, 5);
  const nextUp = [...upcoming.values()].sort((a, b) => a.entry.dueOn.localeCompare(b.entry.dueOn)).slice(0, 4);
  const oldest = [...overdue.values()].sort((a, b) => a.entry.dueOn.localeCompare(b.entry.dueOn)).slice(0, 3);
  const first = (name: string) => name.replace(/^(dr\.?|dra\.?)\s+/i, "").split(/\s+/)[0];
  return <article className="controladoria-summary">
    <header><span className="controladoria-avatar" aria-hidden="true"><Users size={18} /></span><div><strong>Panorama da equipe</strong><small>{team.length} {team.length === 1 ? "advogado monitorado" : "advogados monitorados"}</small></div></header>
    <div className="controladoria-summary-cols">
      <section>
    <h3 className="danger">Quem tem mais prazos vencidos</h3>
    <ol className="controladoria-ranking">{byLost.map((person) => <li key={person.nome}><span title={person.nome}>{first(person.nome)}</span><div className="bar"><i style={{ width: `${Math.round((person.perdidos / maxLost) * 100)}%` }} /></div><b className={person.perdidos ? "danger" : ""}>{person.perdidos}</b></li>)}</ol>
    <h3>Em dia (sem prazo vencido)</h3>
    <p className="controladoria-summary-text">{onTime.length ? onTime.map((person) => `${first(person.nome)} (${person.abertos} em aberto)`).join(" · ") : "Nenhum advogado está sem prazo vencido."}</p>
      </section>
      {nextUp.length > 0 && <section><><h3>Próximos prazos da equipe</h3><ul className="controladoria-summary-list">{nextUp.map(({ entry, who }) => <li key={entry.id}><b>{shortLabel(entry.dueOn)}</b><span><strong>{entry.titulo}</strong><small className="prazo">{isoLabel(entry.dueOn)}{entry.prazoDias ? ` · ${entry.prazoDias} ${entry.prazoMetodo === "calendar" ? "dias corridos" : "dias úteis"}` : ""} · {who.map(first).join(", ")}</small><small>{entry.cliente ?? "Parte não identificada"}</small><small className="proc">{formatCnj(entry.cnj)}{entry.processCode ? ` · ${entry.processCode}` : ""}</small></span></li>)}</ul></></section>}
      {hearings.length > 0 && <section><h3>Próximas audiências da equipe</h3><ul className="controladoria-summary-list">{hearings.map((hearing) => <li key={hearing.id}><b>{isoLabel(hearing.quando.slice(0, 10)).slice(0, 5)}</b><span><strong>{hearing.cliente ?? hearing.titulo}{hearing.quando.length > 10 ? ` · ${hearing.quando.slice(11)}` : ""}</strong><small className="prazo">{hearing.who.map(first).join(", ")}</small><small className="proc">{formatCnj(hearing.cnj)}{hearing.processCode ? ` · ${hearing.processCode}` : ""}</small></span></li>)}</ul></section>}
      {oldest.length > 0 && <section><><h3 className="danger">Mais antigos sem baixa</h3><ul className="controladoria-summary-list">{oldest.map(({ entry, who }) => <li key={entry.id}><b>{shortLabel(entry.dueOn)}</b><span><strong>{entry.titulo}</strong><small className="prazo danger">{isoLabel(entry.dueOn)} · {dueLabel(entry)} · {who.map(first).join(", ")}</small><small>{entry.cliente ?? "Parte não identificada"}</small><small className="proc">{formatCnj(entry.cnj)}{entry.processCode ? ` · ${entry.processCode}` : ""}</small></span></li>)}</ul></></section>}
    </div>
    <small className="controladoria-more-note">Prazos vencidos = prazo calculado a partir do texto da intimação que ainda não foi baixado como cumprido.</small>
  </article>;
}

function ResponsiblesBlock({ people, loading, today, onText }: { people: Person[]; loading: boolean; today: string; onText: (item: Item) => void }) {
  return <div className="card controladoria-block">
    <header className="controladoria-block-head"><div><h2>Por responsável <b>{people.length}</b></h2><small>Prazos reais de cada advogado monitorado. Uma intimação dirigida a dois advogados conta para os dois.</small></div><Users size={19} /></header>
    {people.length ? <div className="controladoria-people">{people.map((person) => <PersonCard key={`${person.origem ?? "a"}:${person.nome}`} person={person} today={today} onText={onText} />)}<TeamSummary people={people} /></div> : <p className="controladoria-empty">{loading ? "Carregando..." : "Nenhum prazo em aberto para distribuir."}</p>}
  </div>;
}

function ArrivalCard({ item, creating, onText, onCreate, onUndo }: { item: Arrival; creating: boolean; onText: (item: Arrival) => void; onCreate: (ids: string[]) => void; onUndo: (id: string) => void }) {
  const urgency = item.businessDays === null ? "none" : item.businessDays < 0 ? "lost" : item.businessDays <= 1 ? "hot" : item.businessDays <= 5 ? "soon" : "calm";
  const open = () => onText(item);
  return <article className={`controladoria-arrival controladoria-arrival-card urgency-${urgency}`} role="button" tabIndex={0} onMouseEnter={() => prefetchPublication(item.id)} onFocus={() => prefetchPublication(item.id)} aria-label={`Ler a intimação: ${item.titulo}`} onClick={open} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); open(); } }}>
    <header>
      <span className="controladoria-arrival-time">{captureTime(item.capturadaEm) || "—"}<small>captura</small></span>
      <span className="controladoria-arrival-kind">{item.tipo}</span>
      {item.categoriaLabel && <em className={`badge-${item.categoria}`}>{item.categoriaLabel}</em>}
      {item.desfechoLabel && <em className="badge-outcome">{item.desfechoLabel}</em>}
      <span className={`controladoria-arrival-due ${urgency}`}>{item.dueOn && item.businessDays !== null ? <><CalendarDays size={13} /> {isoLabel(item.dueOn)} · {dueLabel({ businessDays: item.businessDays })}</> : "Sem prazo identificado"}</span>
    </header>
    <h3>{item.titulo}</h3>
    <p className="controladoria-arrival-parties"><b>{item.cliente ?? "Parte não identificada"}</b>{item.contraparte ? <> × {item.contraparte}</> : <span className="muted"> × parte contrária não informada no DJEN</span>}</p>
    <p className="controladoria-arrival-meta">{formatCnj(item.cnj)}{item.processCode ? ` · ${item.processCode}` : ""}{item.tribunal ? ` · ${item.tribunal}` : ""}{item.orgao ? ` · ${item.orgao}` : ""}{item.classe ? ` · ${item.classe}` : ""}</p>
    {item.determinacao ? <div className="controladoria-arrival-about"><b>Do que se trata</b><p>{item.determinacao}</p></div> : <div className="controladoria-arrival-about muted"><b>Do que se trata</b><p>Abra a intimação para ler o texto completo.</p></div>}
    {item.providencia && <div className="controladoria-arrival-about accent"><b>Providência sugerida</b><p>{item.providencia}</p></div>}
    {item.atencao.length > 0 && <ul className="controladoria-arrival-attention">{item.atencao.map((point, index) => <li key={index}><AlertTriangle size={12} /> {point}</li>)}</ul>}
    {item.audiencia && <p className="controladoria-hearing"><CalendarDays size={13} /> Audiência em {isoLabel(item.audiencia.slice(0, 10))}{item.audiencia.length > 10 ? ` às ${item.audiencia.slice(11)}` : ""}</p>}
    <footer onClick={(event) => event.stopPropagation()}>
      <span className="controladoria-owner">{item.responsavel ?? "Sem responsável"}</span>
      {item.publicadaEm && <small>publicada em {isoLabel(item.publicadaEm)}</small>}
      <div className="controladoria-row-actions"><TaskControl item={item} creating={creating} onCreate={onCreate} onUndo={onUndo} /><button type="button" onClick={open}><FileText size={13} /> Ler intimação</button></div>
    </footer>
  </article>;
}

type ArrivalFilter = "todas" | "prazo" | "sem-prazo" | "urgentes" | "sem-tarefa";
const ARRIVAL_PAGE = 6;

/** Administrador: reenvia HOJE o relatório das 8h (intimações que chegaram) para quem deve recebê-lo. Dois passos, para não mandar sem querer. */
function ResendMorningReport() {
  const [step, setStep] = useState<"idle" | "confirm" | "busy" | "done">("idle");
  const [message, setMessage] = useState("");
  async function resend(missingOnly = false) {
    setStep("busy"); setMessage("");
    try {
      const result = await api<{ queued?: boolean; released?: number }>("/api/reports/morning/resend", { method: "POST", body: JSON.stringify({ missingOnly }) });
      if (!result?.queued) throw new Error("Resposta inesperada ao reenviar.");
      setMessage("Reenvio iniciado em segundo plano: as mensagens saem com pausa entre elas, em 1 a 2 minutos.");
      setStep("done");
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível reenviar."); setStep("idle"); }
  }
  return <div className="controladoria-resend">
    {step === "confirm" ? <><span>Relatório das 8h de hoje: enviar só para quem ainda não recebeu, ou reenviar para a Dra. Kariny, o Dr. Alysson e o administrador?</span><button type="button" className="primary" onClick={() => void resend(true)}>Só quem falta</button><button type="button" className="outline" onClick={() => void resend(false)}>Reenviar para todos</button><button type="button" className="outline" onClick={() => setStep("idle")}>Cancelar</button></>
      : <button type="button" className="outline" disabled={step === "busy"} onClick={() => { setMessage(""); setStep("confirm"); }}><RefreshCw size={13} className={step === "busy" ? "spin" : ""} /> {step === "busy" ? "Reenviando..." : "Reenviar relatório das 8h"}</button>}
    {message && <small role="status">{message}</small>}
  </div>;
}

function ArrivalsBlock({ data, loading, creating, today, canResend, onDay, onText, onCreate, onUndo, onOpenPublications }: { canResend?: boolean; data: Overview["chegadas"] | undefined; loading: boolean; creating: boolean; today: string; onDay: (day: string) => void; onText: (item: Arrival) => void; onCreate: (ids: string[]) => void; onUndo: (id: string) => void; onOpenPublications: () => void }) {
  const [filter, setFilter] = useState<ArrivalFilter>("todas");
  const [page, setPage] = useState(0);
  const items = data?.itens ?? [];
  const sorted = useMemo(() => [...items].sort((a, b) => (a.dueOn && b.dueOn ? a.dueOn.localeCompare(b.dueOn) : a.dueOn ? -1 : b.dueOn ? 1 : a.capturadaEm.localeCompare(b.capturadaEm))), [items]);
  const counts = useMemo(() => ({
    todas: sorted.length,
    prazo: sorted.filter((item) => item.dueOn).length,
    "sem-prazo": sorted.filter((item) => !item.dueOn).length,
    urgentes: sorted.filter((item) => item.businessDays !== null && item.businessDays <= 3).length,
    "sem-tarefa": sorted.filter((item) => !item.tarefa && item.dueOn && !item.done).length,
  }), [sorted]);
  const visible = sorted.filter((item) => filter === "todas" ? true : filter === "prazo" ? Boolean(item.dueOn) : filter === "sem-prazo" ? !item.dueOn : filter === "urgentes" ? item.businessDays !== null && item.businessDays <= 3 : !item.tarefa && Boolean(item.dueOn) && !item.done);
  useEffect(() => { setPage(0); }, [filter, data?.dia]);
  const shown = visible.slice(page * ARRIVAL_PAGE, (page + 1) * ARRIVAL_PAGE);
  const chips: Array<[ArrivalFilter, string]> = [["todas", "Todas"], ["prazo", "Com prazo"], ["sem-prazo", "Sem prazo"], ["urgentes", "Urgentes ≤ 3 dias úteis"], ["sem-tarefa", "Sem tarefa criada"]];
  const weekdayOf = (day: string): string => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short" }).format(new Date(`${day}T12:00:00Z`)).replace(".", "");
  const tiles = data?.dias ? (data.dias.some((entry) => entry.dia === today) ? data.dias : [{ dia: today, total: 0 }, ...data.dias]).slice().sort((x, y) => y.dia.localeCompare(x.dia)) : [];
  return <div className="card controladoria-block controladoria-arrivals">
    <header className="controladoria-arrival-head">
      <div className="title"><h2>Intimações do dia <b>{data?.total ?? 0}</b></h2>
        <small>{!data ? "Carregando..." : data.hoje ? "Capturadas hoje, já com prazo e responsável. Clique para ler." : items.length ? `Capturadas em ${isoLabel(data.dia)}. Clique para ler.` : `Nada capturado em ${isoLabel(data.dia)}.`}</small></div>
      {items.length > 0 && <div className="controladoria-arrival-filters" role="group" aria-label="Filtrar intimações">
        {chips.map(([value, label]) => <button key={value} type="button" className={filter === value ? "active" : ""} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}<b>{counts[value]}</b></button>)}
        {counts["sem-tarefa"] > 0 && <button type="button" className="batch" disabled={creating} onClick={() => onCreate(sorted.filter((item) => !item.tarefa && item.dueOn && !item.done).map((item) => item.id).slice(0, 40))}><ListTodo size={13} /> {creating ? "Criando..." : `Criar tarefas das ${counts["sem-tarefa"]} com prazo`}</button>}
      </div>}
      <button type="button" className="outline controladoria-central" onClick={onOpenPublications}><Gavel size={14} /> Central de Intimações</button>
      {canResend && <ResendMorningReport />}
    </header>
    {tiles.length > 0 && <div className="controladoria-day-strip" role="tablist" aria-label="Dia de captura">
      {tiles.map((entry) => <button key={entry.dia} type="button" role="tab" aria-selected={entry.dia === data?.dia} className={`${entry.dia === data?.dia ? "active" : ""}${entry.total === 0 ? " empty" : ""}`} onClick={() => onDay(entry.dia)}>
        <span className="dow">{entry.dia === today ? "Hoje" : weekdayOf(entry.dia)}</span><strong>{isoLabel(entry.dia).slice(0, 5)}</strong><b>{entry.total}</b></button>)}
    </div>}
    {shown.length ? <div className="controladoria-arrival-grid">{shown.map((item) => <ArrivalCard key={item.id} item={item} creating={creating} onText={onText} onCreate={onCreate} onUndo={onUndo} />)}</div> : <p className="controladoria-empty">{loading ? "Carregando..." : items.length ? "Nenhuma intimação neste filtro." : "Nenhuma intimação capturada neste dia."}</p>}
    <Pager page={page} total={visible.length} size={ARRIVAL_PAGE} onPage={setPage} />
  </div>;
}

function DeadlineRow({ item, lost, onText, onDone, onRedistribute, onAndamento, onCreate, onUndo, creating }: { item: Item; lost?: boolean; onText: (item: Item) => void; onDone: (item: Item) => void; onRedistribute: (item: Item) => void; onAndamento: (item: Item) => void; onCreate: (ids: string[]) => void; onUndo: (id: string) => void; creating: boolean }) {
  return <article className={`controladoria-row${lost ? " lost" : ""}${item.desfecho && /procedente|provido/.test(item.desfecho) && !/^im|^des/.test(item.desfecho) ? " favorable" : ""}`}>
    <div className="controladoria-row-date"><strong>{shortLabel(item.dueOn)}</strong><small className={lost ? "danger" : ""}>{dueLabel(item)}</small></div>
    <div className="controladoria-row-body">
      <div className="controladoria-row-title"><strong>{item.titulo}</strong><span>· {item.tipo}</span>{item.categoriaLabel && <em className={`badge-${item.categoria}`}>{item.categoriaLabel}</em>}{item.desfechoLabel && <em className="badge-outcome">{item.desfechoLabel}</em>}{item.origem === "regra" && <em className="badge-rule" title={item.baseLegal ?? ""}>Prazo sugerido · conferir</em>}</div>
      <p><b>{item.cliente ?? "Parte não identificada"}</b>{item.contraparte ? <> × {item.contraparte}</> : <span className="muted"> × parte contrária não informada no DJEN</span>} · {formatCnj(item.cnj)}{item.tribunal ? ` · ${item.tribunal}` : ""}</p>
      <p className="controladoria-prazo-origin"><b>Prazo:</b> {isoLabel(item.dueOn)}{item.prazoDias ? ` · ${item.prazoDias} ${item.prazoMetodo === "calendar" ? "dias corridos" : "dias úteis"}${item.publicadaEm ? ` a partir da publicação de ${isoLabel(item.publicadaEm.slice(0, 10))}` : ""}` : ""} · {item.origem === "regra" ? "prazo padrão sugerido (não validado)" : "lido do texto da intimação (não validado por advogado)"}{item.processCode ? <> · processo <b>{item.processCode}</b></> : null}{item.copias > 1 ? <span className="copies" title="O PJe manda uma intimação por parte/advogado para o mesmo ato: aqui elas contam como um prazo só."> · {item.copias} intimações iguais reunidas</span> : null}</p>
      {item.audiencia && <p className="controladoria-hearing"><CalendarDays size={13} /> Audiência em {isoLabel(item.audiencia.slice(0, 10))}{item.audiencia.length > 10 ? ` às ${item.audiencia.slice(11)}` : ""}</p>}
      {item.andamento && <p className="controladoria-andamento"><Landmark size={12} /> <b>Andamento (CNJ):</b> {[item.andamento.classe, item.andamento.assunto, item.andamento.ultima ? `última movimentação: ${item.andamento.ultima}` : null].filter(Boolean).join(" · ")}</p>}
      {item.baseLegal && <p className="muted"><AlertTriangle size={12} /> {item.baseLegal}</p>}
      {lost && item.indicio && <p className="controladoria-indicio"><CheckCircle2 size={13} /> <span><b>Pode já ter sido cumprido:</b> tarefa “{item.indicio.titulo}” concluída em {isoLabel(item.indicio.em)}{item.indicio.responsavel ? ` por ${item.indicio.responsavel}` : ""}. Confira antes de dar baixa.</span></p>}
    </div>
    <div className="controladoria-row-side"><span className="controladoria-owner">{item.responsavel ?? "Sem responsável"}</span>
      <div className="controladoria-row-actions"><button type="button" onMouseEnter={() => prefetchPublication(item.id)} onFocus={() => prefetchPublication(item.id)} onClick={() => onText(item)}><FileText size={13} /> Inteiro teor</button><button type="button" onClick={() => onAndamento(item)}><Landmark size={13} /> Andamento</button><button type="button" onClick={() => onDone(item)}><CheckCircle2 size={13} /> Cumprido</button><button type="button" onClick={() => onRedistribute(item)}><Repeat2 size={13} /> Pedir redistribuição</button><TaskControl item={item} creating={creating} onCreate={onCreate} onUndo={onUndo} /></div></div>
  </article>;
}

function AndamentoModal({ item, onClose }: { item: Item; onClose: () => void }) {
  const [view, setView] = useState<DatajudData | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [info, setInfo] = useState("");
  const timers = useRef<number[]>([]);
  const load = useCallback(async () => {
    try {
      const data = await api<{ datajud?: DatajudData | null }>(`/api/controladoria/datajud?publicationId=${encodeURIComponent(item.id)}`);
      setView(data && typeof data === "object" && data.datajud ? data.datajud : null);
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível abrir o andamento."); setView(null); }
  }, [item.id]);
  useEffect(() => { void load(); const pending = timers.current; return () => pending.forEach((timer) => window.clearTimeout(timer)); }, [load]);
  async function refresh() {
    setAsking(true); setInfo("");
    try {
      const result = await api<{ queued?: boolean; reason?: string }>("/api/controladoria/datajud/refresh", { method: "POST", body: JSON.stringify({ publicationId: item.id }) });
      setInfo(result?.queued ? "Consulta ao CNJ iniciada. O CNJ costuma demorar de 1 a 3 minutos; esta janela atualiza sozinha." : "O andamento foi consultado há poucos minutos. Tente de novo mais tarde.");
      if (result?.queued) timers.current.push(window.setTimeout(() => void load(), 40_000), window.setTimeout(() => void load(), 100_000), window.setTimeout(() => void load(), 180_000));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível pedir a atualização."); } finally { setAsking(false); }
  }
  const stamp = (value: string | null) => value ? new Date(value).toLocaleString("pt-BR", { timeZone: "America/Manaus", dateStyle: "short", timeStyle: "short" }) : null;
  const when = (value: string) => isoLabel(value.slice(0, 10));
  return <ModalShell eyebrow="Andamento do processo · DataJud (CNJ)" title={formatCnj(item.cnj)} subtitle={`${item.cliente ?? "Parte não identificada"}${item.contraparte ? ` × ${item.contraparte}` : ""}`} icon={<Landmark size={20} />} className="controladoria-text-modal" onClose={onClose}>
    {error && <p className="form-error" role="alert">{error}</p>}
    {view === undefined ? <p className="controladoria-empty"><LoaderCircle className="spin" size={16} /> Carregando...</p>
      : view === null ? <p className="controladoria-empty">Este processo ainda não foi consultado no DataJud. Use “Atualizar andamento” — a consulta ao CNJ é feita em segundo plano.</p>
      : view.status === "ok" ? <div className="controladoria-andamento-view">
        <dl>
          {view.classe && <div><dt>Classe</dt><dd>{view.classe}</dd></div>}
          {view.assuntos.length > 0 && <div><dt>Assunto</dt><dd>{view.assuntos.join(", ")}</dd></div>}
          {view.orgaoJulgador && <div><dt>Órgão julgador</dt><dd>{view.orgaoJulgador}</dd></div>}
          {view.dataAjuizamento && <div><dt>Ajuizamento</dt><dd>{when(view.dataAjuizamento)}</dd></div>}
          {view.facts?.sentenca && <div><dt>Sentença</dt><dd>{view.facts.sentenca.tipo} em {when(view.facts.sentenca.data)}</dd></div>}
          {view.facts?.aguardandoConclusao && <div><dt>Aguardando conclusão</dt><dd>desde {when(view.facts.aguardandoConclusao.desde)}</dd></div>}
          {view.facts?.transitoEmJulgado && <div><dt>Trânsito em julgado</dt><dd>{when(view.facts.transitoEmJulgado)}</dd></div>}
          {view.facts?.arquivadoEm && <div><dt>Arquivado</dt><dd>{when(view.facts.arquivadoEm)}</dd></div>}
          {view.facts && view.facts.recursosInterpostos > 0 && <div><dt>Recursos</dt><dd>{view.facts.recursosInterpostos} registrado(s)</dd></div>}
          <div><dt>Movimentos no CNJ</dt><dd>{view.totalMovimentos}</dd></div>
        </dl>
        <h3>Últimas movimentações</h3>
        <ul>{view.movimentos.slice(0, 15).map((move, index) => <li key={`${move.codigo}-${index}`}><b>{when(move.dataHora)}</b><span>{move.nome}{move.complementos.length ? <small> — {move.complementos.join("; ")}</small> : null}</span></li>)}</ul>
        <p className="controladoria-empty">Dados do DataJud (CNJ), consultados em {stamp(view.fetchedAt) ?? "—"}. A API pública pode estar atrasada em relação ao tribunal: confira no sistema do tribunal.</p>
      </div>
      : <p className="controladoria-empty">{view.status === "not_found" ? "O DataJud não encontrou este processo (pode estar em segredo de justiça ou ainda não ter sido enviado ao CNJ)." : view.status === "unsupported" ? "Este tribunal não está disponível na API pública do DataJud." : `A última consulta ao CNJ falhou${view.message ? `: ${view.message}` : "."} O sistema tenta de novo sozinho.`}</p>}
    {info && <p className="controladoria-empty" role="status">{info}</p>}
    <ModalActions><button type="button" className="outline" onClick={() => void refresh()} disabled={asking}><RefreshCw size={14} className={asking ? "spin" : ""} /> Atualizar andamento</button><button type="button" className="primary" onClick={onClose}>Fechar</button></ModalActions>
  </ModalShell>;
}



interface PublicationDetail {
  originalText?: string; truncated?: boolean; textLength?: number; officialUrl?: string | null; courtBody?: string | null; proceduralClass?: string | null; communicationType?: string | null;
  publishedOn?: string | null; availableOn?: string | null; lawyers?: string[];
  deadlines?: { ideal: string | null; critical: string | null; legal: string | null; legalStatus: string | null };
  insights?: { determination: string | null; suggestedAction: string | null; attention: string[]; parties: { ativo: string[]; passivo: string[] } | null; outcomeLabel: string | null } | null;
}
type TextItem = Omit<Item, "dueOn" | "businessDays"> & { dueOn: string | null; businessDays: number | null };

/** Leitura rápida (uma consulta enxuta) com cache: abrir de novo é instantâneo e passar o mouse no cartão já adianta a busca. */
const detailCache = new Map<string, PublicationDetail>();
const detailInflight = new Map<string, Promise<PublicationDetail | null>>();
function loadPublication(id: string): Promise<PublicationDetail | null> {
  const cached = detailCache.get(id);
  if (cached) return Promise.resolve(cached);
  const pending = detailInflight.get(id);
  if (pending) return pending;
  const request = api<{ publication?: PublicationDetail }>(`/api/controladoria/publication?id=${encodeURIComponent(id)}`)
    .then((data) => { const detail = data?.publication ?? null; if (detail) { detailCache.set(id, detail); if (detailCache.size > 60) detailCache.delete(detailCache.keys().next().value as string); } return detail; })
    .finally(() => detailInflight.delete(id));
  detailInflight.set(id, request);
  return request;
}
function prefetchPublication(id: string): void { if (!detailCache.has(id) && !detailInflight.has(id)) void loadPublication(id).catch(() => undefined); }

function copyToClipboard(value: string): Promise<boolean> {
  return (navigator.clipboard?.writeText(value) ?? Promise.reject(new Error("sem acesso"))).then(() => true, () => false);
}

/** Modal da intimação: abre NA HORA com o que o cartão já sabe; o resumo e o texto entram assim que a leitura rápida chega. */
function TextModal({ item, onClose, onDone, onAndamento, onCreate, creating }: { item: TextItem; onClose: () => void; onDone: (item: Item) => void; onAndamento: (item: Item) => void; onCreate: (ids: string[]) => void; creating: boolean }) {
  const [detail, setDetail] = useState<PublicationDetail | null>(() => detailCache.get(item.id) ?? null);
  const [tab, setTab] = useState<"resumo" | "texto">("resumo");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => {
    let cancelled = false;
    if (detailCache.has(item.id)) { setDetail(detailCache.get(item.id) ?? null); return; }
    void loadPublication(item.id).then((data) => { if (!cancelled) setDetail(data); }).catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Não foi possível abrir o texto."); });
    return () => { cancelled = true; };
  }, [item.id]);
  const paragraphs = useMemo(() => detail ? legalTextParagraphs(detail.originalText) : null, [detail]);
  const officialUrl = detail?.officialUrl ?? item.officialUrl;
  const insights = detail?.insights ?? null;
  const flash = (label: string, ok: boolean) => { setCopied(ok ? label : "Não foi possível copiar"); window.setTimeout(() => setCopied(""), 2200); };
  const asItem = item as unknown as Item;
  const urgency = item.businessDays === null ? "none" : item.businessDays < 0 ? "lost" : item.businessDays <= 1 ? "hot" : item.businessDays <= 5 ? "soon" : "calm";
  const facts: Array<[string, string]> = [
    ["Origem do prazo", item.dueOn ? (item.origem === "regra" ? "Prazo padrão sugerido (não validado)" : "Lido do texto da intimação (não validado)") : "—"],
    ["Tribunal / órgão", [item.tribunal, detail?.courtBody].filter(Boolean).join(" · ") || "—"],
    ["Classe", detail?.proceduralClass ?? "—"],
    ["Disponibilizada / publicada", [detail?.availableOn, detail?.publishedOn ?? item.publicadaEm].filter(Boolean).map((value) => isoLabel(String(value).slice(0, 10))).join(" / ") || "—"],
    ["Processo", [formatCnj(item.cnj), item.processCode].filter(Boolean).join(" · ")],
    ["Advogados", item.advogados.length ? item.advogados.join(", ") : "Não identificado"],
    ["Tarefa", item.tarefa ? `${TASK_STATUS[item.tarefa.status] ?? item.tarefa.status} · ${item.tarefa.responsavel ?? "sem responsável"}` : "Nenhuma criada"],
  ];
  if (item.audiencia) facts.splice(1, 0, ["Audiência", `${isoLabel(item.audiencia.slice(0, 10))}${item.audiencia.length > 10 ? ` às ${item.audiencia.slice(11)}` : ""}`]);
  const steps = detail?.deadlines && [["Ideal", detail.deadlines.ideal], ["Crítico", detail.deadlines.critical], ["Legal", detail.deadlines.legal]].filter((entry): entry is [string, string] => Boolean(entry[1]));
  const loadingBlock = !detail && !error;
  return <ModalShell eyebrow="Intimação" title={item.titulo} subtitle={`${item.cliente ?? "Parte não identificada"}${item.contraparte ? ` × ${item.contraparte}` : ""} · ${formatCnj(item.cnj)}`} icon={<FileText size={20} />} className="controladoria-text-modal controladoria-detail-modal" onClose={onClose}>
    <div className="controladoria-detail-pills" aria-label="Situação da intimação">
      <span className="kind">{item.tipo}</span>
      {item.categoriaLabel && <span className="cat">{item.categoriaLabel}</span>}
      {item.desfechoLabel && <span className="out">{item.desfechoLabel}</span>}
      <span className={`due ${urgency}`}>{item.dueOn && item.businessDays !== null ? <><CalendarDays size={13} /> Prazo {isoLabel(item.dueOn)} · {dueLabel({ businessDays: item.businessDays })}</> : "Sem prazo identificado"}</span>
      {item.copias > 1 && <span className="copies">{item.copias} intimações iguais reunidas</span>}
    </div>
    <div className="controladoria-detail-tabs" role="tablist" aria-label="Seções da intimação">
      <button type="button" role="tab" aria-selected={tab === "resumo"} className={tab === "resumo" ? "active" : ""} onClick={() => setTab("resumo")}>Resumo</button>
      <button type="button" role="tab" aria-selected={tab === "texto"} className={tab === "texto" ? "active" : ""} onClick={() => setTab("texto")}>Inteiro teor{detail?.textLength ? <small>{detail.textLength.toLocaleString("pt-BR")} caracteres</small> : null}</button>
    </div>
    <div className="controladoria-detail" role="tabpanel">
      {tab === "resumo" ? <>
        {item.audiencia && <p className="controladoria-hearing"><CalendarDays size={13} /> Audiência em {isoLabel(item.audiencia.slice(0, 10))}{item.audiencia.length > 10 ? ` às ${item.audiencia.slice(11)}` : ""}</p>}
        {loadingBlock && <div className="controladoria-skeleton" aria-busy="true" aria-label="Carregando o resumo"><i /><i /><i className="short" /></div>}
        {insights?.determination && <section className="controladoria-detail-card"><h3>O que o tribunal determinou</h3><p>{insights.determination}</p></section>}
        {insights?.suggestedAction && <section className="controladoria-detail-card accent"><h3>Providência sugerida</h3><p>{insights.suggestedAction}</p></section>}
        {insights && insights.attention.length > 0 && <section className="controladoria-detail-card warn"><h3>Pontos de atenção</h3><ul>{insights.attention.map((point, index) => <li key={index}>{point}</li>)}</ul></section>}
        {detail && !insights?.determination && !insights?.suggestedAction && <p className="controladoria-empty">O sistema não conseguiu resumir esta intimação com segurança. Abra a aba “Inteiro teor”.</p>}
        <dl className="controladoria-detail-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {steps && steps.length > 0 && <div className="controladoria-detail-steps" aria-label="Prazos escalonados">{steps.map(([label, value]) => <span key={label}><b>{label}</b>{isoLabel(value.slice(0, 10))}</span>)}</div>}
        {insights?.parties && (insights.parties.ativo.length > 0 || insights.parties.passivo.length > 0) && <section className="controladoria-detail-card"><h3>Partes</h3><p><b>Polo ativo:</b> {insights.parties.ativo.join("; ") || "—"}</p><p><b>Polo passivo:</b> {insights.parties.passivo.join("; ") || "—"}</p></section>}
        {error && <p className="controladoria-empty" role="alert">{error}</p>}
      </> : <section className="controladoria-detail-text">
        {error ? <p className="controladoria-empty" role="alert">{error}</p> : paragraphs === null ? <div className="controladoria-skeleton" aria-busy="true" aria-label="Carregando o texto"><i /><i /><i /><i className="short" /></div> : paragraphs.length ? <div className="controladoria-text">{paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div> : <p className="controladoria-empty">Esta intimação não trouxe texto. Abra a fonte oficial.</p>}
        {detail?.truncated && <p className="controladoria-empty">Texto muito extenso: mostrando os primeiros 150.000 caracteres de {(detail.textLength ?? 0).toLocaleString("pt-BR")}. Abra a fonte oficial para ler o restante.</p>}
      </section>}
    </div>
    <ModalActions>
      {copied && <span className="controladoria-copied" role="status">{copied}</span>}
      <button type="button" className="outline" onClick={() => void copyToClipboard(formatCnj(item.cnj)).then((ok) => flash("Número do processo copiado", ok))}>Copiar nº do processo</button>
      <button type="button" className="outline" disabled={!paragraphs?.length} onClick={() => void copyToClipboard((paragraphs ?? []).join("\n\n")).then((ok) => flash("Texto copiado", ok))}>Copiar texto</button>
      {officialUrl && <a className="outline" href={officialUrl} target="_blank" rel="noreferrer">Fonte oficial</a>}
      <button type="button" className="outline" onClick={() => onAndamento(asItem)}><Landmark size={14} /> Andamento</button>
      {!item.tarefa && item.dueOn && !item.done && <button type="button" className="outline" disabled={creating} onClick={() => onCreate([item.id])}><ListTodo size={14} /> Criar tarefa</button>}
      {item.dueOn && !item.done && <button type="button" className="outline" onClick={() => onDone(asItem)}><CheckCircle2 size={14} /> Cumprido</button>}
      <button type="button" className="primary" onClick={onClose}>Fechar</button>
    </ModalActions>
  </ModalShell>;
}

interface AssigneeOptions { suggestedId: string | null; users: Array<{ id: string; name: string; lawyer: boolean }> }

/** "Criar tarefa": escolher o advogado responsável e deixar uma observação; a tarefa nasce azul (Controladoria) para a pessoa escolhida. */
function CreateTaskModal({ item, onClose, onCreated }: { item: { id: string; titulo: string; cliente: string | null; contraparte: string | null; cnj: string | null; dueOn: string | null }; onClose: () => void; onCreated: (result: { created: number; assigneeName: string | null }) => Promise<void> }) {
  const [options, setOptions] = useState<AssigneeOptions | null>(null);
  const [assignee, setAssignee] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    void api<AssigneeOptions>(`/api/controladoria/assignees?publicationId=${encodeURIComponent(item.id)}`)
      .then((data) => { if (cancelled) return; if (!data || !Array.isArray(data.users)) throw new Error("Resposta inesperada."); setOptions(data); setAssignee(data.suggestedId ?? ""); })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Não foi possível carregar os responsáveis."); });
    return () => { cancelled = true; };
  }, [item.id]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const result = await api<{ created?: number; existing?: number; results?: Array<{ assigneeName?: string | null }> }>("/api/controladoria/tasks", { method: "POST", body: JSON.stringify({ publicationIds: [item.id], assigneeId: assignee || undefined, note: note.trim() || undefined }) });
      if (!result || typeof result.created !== "number") throw new Error("Resposta inesperada ao criar a tarefa.");
      if (!result.created) throw new Error("Esta intimação já tem uma tarefa.");
      await onCreated({ created: result.created, assigneeName: result.results?.[0]?.assigneeName ?? null });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível criar a tarefa."); } finally { setBusy(false); }
  }
  const lawyers = options?.users.filter((entry) => entry.lawyer) ?? [];
  const others = options?.users.filter((entry) => !entry.lawyer) ?? [];
  return <ModalShell eyebrow="Controladoria" title="Criar tarefa do prazo" subtitle={`${item.titulo} · ${item.cliente ?? "Parte não identificada"}${item.contraparte ? ` × ${item.contraparte}` : ""} · ${formatCnj(item.cnj)}${item.dueOn ? ` · vence ${isoLabel(item.dueOn)}` : ""}`} icon={<ListTodo size={20} />} className="controladoria-create-modal" onClose={() => !busy && onClose()}>
    <form className="modal-form" onSubmit={(event) => void submit(event)}>
      <label>Responsável pela tarefa
        <select value={assignee} onChange={(event) => setAssignee(event.target.value)} disabled={busy || !options}>
          <option value="">{options ? "Sem responsável (definir depois)" : "Carregando..."}</option>
          {lawyers.length > 0 && <optgroup label="Advogados">{lawyers.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</optgroup>}
          {others.length > 0 && <optgroup label="Equipe">{others.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</optgroup>}
        </select>
      </label>
      {options && !options.suggestedId && <p className="controladoria-empty">Nenhum advogado desta intimação está ligado a um usuário do sistema; escolha quem vai cuidar do prazo.</p>}
      <label>Observação para o responsável (opcional)<textarea value={note} onChange={(event) => setNote(event.target.value.slice(0, 1000))} rows={4} placeholder="Ex.: priorizar, conferir a contagem com o cliente, minutar o recurso até quinta." disabled={busy} /></label>
      <p className="controladoria-empty">A tarefa aparece em Tarefas e na aba de tarefas do processo, em azul, como “Controladoria · revisar”. Só o responsável escolhido e os administradores conseguem vê-la. O prazo, o ato, as partes e a providência sugerida vão preenchidos na descrição.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <ModalActions><button type="button" className="outline" onClick={onClose} disabled={busy}>Cancelar</button><button type="submit" className="primary" disabled={busy || !options}>{busy ? "Criando..." : "Criar tarefa"}</button></ModalActions>
    </form>
  </ModalShell>;
}

function DoneModal({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(payload: ProvidencePayload) {
    setBusy(true); setError("");
    try {
      const body = JSON.stringify({ ...payload, resolved: payload.situation === "completed" });
      // Intimações iguais reunidas neste prazo: a baixa vale para todas (senão as cópias continuariam aparecendo como perdidas).
      for (const publicationId of item.ids && item.ids.length ? item.ids : [item.id]) await api(`/api/publications/${encodeURIComponent(publicationId)}/complete`, { method: "POST", body });
      await onDone();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível baixar o prazo."); } finally { setBusy(false); }
  }
  const copies = item.copias > 1 ? ` · reúne ${item.copias} intimações iguais, a baixa vale para todas` : "";
  return <ConcludeProvidenceModal title="Marcar como cumprido" submitLabel="Marcar como cumprido" subtitle={`${item.titulo} · ${formatCnj(item.cnj)}${copies}`} cnj={formatCnj(item.cnj)} busy={busy} error={error} onClose={onClose} onSubmit={(payload) => void submit(payload)} />;
}

function RedistributionModal({ item, onClose, onSent }: { item: Item; onClose: () => void; onSent: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      await api("/api/controladoria/redistribution", { method: "POST", body: JSON.stringify({ publicationId: item.id, reason: String(form.get("reason") ?? "").trim() }) });
      onSent();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível enviar o pedido."); } finally { setBusy(false); }
  }
  return <ModalShell eyebrow="Redistribuição" title="Pedir redistribuição do prazo" subtitle={`${item.titulo} · ${formatCnj(item.cnj)}`} icon={<Repeat2 size={20} />} onClose={() => !busy && onClose()}>
    <form className="modal-form" onSubmit={(event) => void submit(event)}>
      <p className="controladoria-empty">A equipe e a Dra. Kariny recebem um aviso no chat interno com este processo e o motivo.</p>
      <label>Motivo (opcional)<textarea name="reason" rows={3} placeholder="Ex.: estarei em audiência no dia do prazo." disabled={busy} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <ModalActions><button type="button" className="outline" onClick={onClose} disabled={busy}>Cancelar</button><button type="submit" className="primary" disabled={busy}>{busy ? "Enviando..." : "Enviar pedido"}</button></ModalActions>
    </form>
  </ModalShell>;
}
