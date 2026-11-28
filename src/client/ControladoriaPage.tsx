import { AlertTriangle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, FileText, Gavel, Landmark, ListTodo, LoaderCircle, RefreshCw, Repeat2, Scale, Search, ShieldAlert, Users } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { legalTextParagraphs } from "./legal-text";
import { ModalActions, ModalShell } from "./ui/ModalShell";
import "./controladoria.css";

interface Item {
  id: string; dueOn: string; businessDays: number; done: boolean; titulo: string; tipo: string;
  categoria: string | null; categoriaLabel: string | null; desfecho: string | null; desfechoLabel: string | null;
  cliente: string | null; contraparte: string | null; cnj: string | null; tribunal: string | null; responsavel: string | null;
  origem: "texto" | "regra"; baseLegal: string | null; processId: string | null; officialUrl: string | null; audiencia: string | null;
  advogados: string[];
  tarefa?: { id: string; status: string; origem: string | null; responsavel: string | null } | null;
  andamento?: { classe: string | null; assunto: string | null; ultima: string | null; aguardandoDesde: string | null; sentenca: string | null } | null;
}
interface Arrival extends Omit<Item, "dueOn" | "businessDays"> { dueOn: string | null; businessDays: number | null; capturadaEm: string; publicadaEm: string | null; orgao: string | null; classe: string | null }
interface Person { nome: string; abertos: number; hojeAmanha: number; perdidos: number; audiencias: number; tipos: Array<{ tipo: string; total: number }>; proximos: Item[]; atrasados: Item[] }
interface DatajudData {
  status: string; classe: string | null; assuntos: string[]; orgaoJulgador: string | null; sistema: string | null; dataAjuizamento: string | null; ultimaAtualizacao: string | null; totalMovimentos: number; fetchedAt: string | null; message: string | null;
  facts: { ultimaMovimentacao: { nome: string; data: string } | null; aguardandoConclusao: { desde: string } | null; sentenca: { tipo: string; data: string } | null; transitoEmJulgado: string | null; arquivadoEm: string | null; recursosInterpostos: number; audiencias: Array<{ nome: string; data: string }> } | null;
  movimentos: Array<{ codigo: number; nome: string; dataHora: string; complementos: string[] }>;
}
interface Overview {
  today: string;
  kpis: { intimacoesDoDia: number; venceHoje: number; venceAmanha: number; abertos: number; perdidos: number; audiencias7d: number };
  month: { ref: string; total: number; days: Array<{ date: string; open: number; done: number }> };
  selectedDay: { date: string; items: Item[] };
  lost: { total: number; items: Item[] };
  responsaveis: Person[];
  chegadas: { dia: string; hoje: boolean; total: number; itens: Arrival[] };
  filtros: { tribunais: string[]; tipos: string[] };
  regras: { sugeridasNaoValidadas: number };
}
interface Filters { q: string; tribunal: string; tipo: string; desfecho: string }

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const OUTCOME_FILTERS: Array<[string, string]> = [["", "Todas"], ["procedente", "Procedente"], ["parcialmente_procedente", "Procedente em parte"], ["improcedente", "Improcedente"], ["extinto", "Extinto"], ["homologado", "Homologado"], ["desprovido", "Recurso desprovido"], ["provido", "Recurso provido"]];

function isoLabel(value: string): string { const [year, month, day] = value.split("-"); return `${day}/${month}/${year}`; }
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
function formatCnj(value: string | null): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 20 ? `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16)}` : value ?? "Processo sem número";
}

export function ControladoriaPage({ onOpenPublications }: { onOpenPublications: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState("");
  const [day, setDay] = useState("");
  const [lostOffset, setLostOffset] = useState(0);
  const [filters, setFilters] = useState<Filters>({ q: "", tribunal: "", tipo: "", desfecho: "" });
  const [appliedQuery, setAppliedQuery] = useState("");
  const [lostItems, setLostItems] = useState<Item[]>([]);
  const [textItem, setTextItem] = useState<Item | null>(null);
  const [doneItem, setDoneItem] = useState<Item | null>(null);
  const [redistributionItem, setRedistributionItem] = useState<Item | null>(null);
  const [andamentoItem, setAndamentoItem] = useState<Item | null>(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const sequence = useRef(0);

  useEffect(() => { const timer = window.setTimeout(() => setAppliedQuery(filters.q.trim()), 350); return () => window.clearTimeout(timer); }, [filters.q]);

  const load = useCallback(async (reset: boolean) => {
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
      params.set("lostOffset", String(reset ? 0 : lostOffset));
      const data = await api<Overview>(`/api/controladoria/overview?${params.toString()}`);
      if (current !== sequence.current) return;
      if (!data || typeof data !== "object" || !data.kpis || !data.month || !data.selectedDay) throw new Error("Resposta inesperada da Controladoria.");
      setOverview(data);
      setLostItems((previous) => reset ? data.lost.items : [...previous, ...data.lost.items.filter((item) => !previous.some((known) => known.id === item.id))]);
    } catch (reason) {
      if (current === sequence.current) setError(reason instanceof Error ? reason.message : "Não foi possível carregar a Controladoria.");
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [month, day, appliedQuery, filters.tribunal, filters.tipo, filters.desfecho, lostOffset]);

  // Qualquer mudança de filtro/mês/dia recarrega do começo; "mostrar mais" só avança o deslocamento dos perdidos.
  const firstLoad = useRef(true);
  useEffect(() => {
    if (firstLoad.current) { firstLoad.current = false; void load(true); return; }
    setLostOffset(0);
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, day, appliedQuery, filters.tribunal, filters.tipo, filters.desfecho]);
  const loadMoreLost = () => { const next = lostItems.length; setLostOffset(next); void (async () => {
    const current = ++sequence.current;
    try {
      const params = new URLSearchParams({ lostOffset: String(next) });
      if (month) params.set("month", month);
      if (day) params.set("day", day);
      if (appliedQuery) params.set("q", appliedQuery);
      if (filters.tribunal) params.set("tribunal", filters.tribunal);
      if (filters.tipo) params.set("tipo", filters.tipo);
      if (filters.desfecho) params.set("desfecho", filters.desfecho);
      const data = await api<Overview>(`/api/controladoria/overview?${params.toString()}`);
      if (current !== sequence.current) return;
      setLostItems((previous) => [...previous, ...data.lost.items.filter((item) => !previous.some((known) => known.id === item.id))]);
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar mais.", tone: "error" }); }
  })(); };

  const createTasks = async (ids: string[]) => {
    if (!ids.length || creating) return;
    setCreating(true);
    try {
      const result = await api<{ created?: number; existing?: number; skipped?: number }>("/api/controladoria/tasks", { method: "POST", body: JSON.stringify({ publicationIds: ids }) });
      if (!result || typeof result.created !== "number") throw new Error("Resposta inesperada ao criar a tarefa.");
      const parts = [result.created ? `${result.created} ${result.created === 1 ? "tarefa criada" : "tarefas criadas"}` : "", result.existing ? `${result.existing} já ${result.existing === 1 ? "tinha" : "tinham"} tarefa` : "", result.skipped ? `${result.skipped} ${result.skipped === 1 ? "ignorada" : "ignoradas"}` : ""].filter(Boolean);
      setNotice({ message: `${parts.join(" · ") || "Nada a criar."}. As tarefas aparecem em Tarefas e na aba de tarefas do processo, em azul, para revisão.`, tone: "success" });
      await load(true);
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível criar a tarefa.", tone: "error" }); } finally { setCreating(false); }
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
      <div className="controladoria-hero-actions"><button className="outline" onClick={() => void load(true)} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""} /> Atualizar</button><button className="outline" onClick={onOpenPublications}><Gavel size={15} /> Central de Intimações</button></div>
    </header>
    <div className="controladoria-disclaimer"><ShieldAlert size={17} /><span><strong>Ferramenta auxiliar:</strong> a Controladoria pode não captar todas as intimações nem acertar todos os prazos. Confira sempre no DJEN, no sistema do tribunal e no Domicílio Judicial Eletrônico.</span></div>

    {notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}
    {error && <div className="client-notice error" role="alert">{error}</div>}

    <div className="controladoria-kpis" aria-label="Indicadores">
      <Kpi label="Intimações do dia" value={kpis?.intimacoesDoDia} hint="capturadas hoje" />
      <Kpi label="Vencem hoje · amanhã" value={kpis ? `${kpis.venceHoje} · ${kpis.venceAmanha}` : undefined} tone={kpis && kpis.venceHoje > 0 ? "warn" : undefined} hint="prazos em aberto" />
      <Kpi label="Prazos em aberto" value={kpis?.abertos} hint="a vencer" />
      <Kpi label="Prazos perdidos" value={kpis?.perdidos} tone={kpis && kpis.perdidos > 0 ? "danger" : undefined} hint="sem baixa" />
      <Kpi label="Audiências · 7 dias" value={kpis?.audiencias7d} hint="data informada no texto" />
    </div>

    <ResponsiblesBlock people={overview?.responsaveis ?? []} loading={loading && !overview} onText={setTextItem} />
    <ArrivalsBlock data={overview?.chegadas} loading={loading && !overview} creating={creating} onText={(item) => setTextItem(item as Item)} onCreate={(ids) => void createTasks(ids)} onOpenPublications={onOpenPublications} />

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
        {selected.items.length ? <div className="controladoria-list">{selected.items.map((item) => <DeadlineRow key={item.id} item={item} onText={setTextItem} onDone={setDoneItem} onRedistribute={setRedistributionItem} onAndamento={setAndamentoItem} onCreate={(ids) => void createTasks(ids)} creating={creating} />)}</div> : <p className="controladoria-empty">Nenhum prazo em aberto neste dia{filtersActive ? " com os filtros atuais" : ""}.</p>}</>}
    </div>

    <div className="card controladoria-block">
      <header className="controladoria-block-head"><div><h2>Prazos perdidos <b className="danger">{overview?.lost.total ?? 0}</b></h2><small>Prazos vencidos sem baixa. Marque "Cumprido" quando a providência já foi tomada.</small></div></header>
      {lostItems.length ? <div className="controladoria-list">{lostItems.map((item) => <DeadlineRow key={item.id} item={item} lost onText={setTextItem} onDone={setDoneItem} onRedistribute={setRedistributionItem} onAndamento={setAndamentoItem} onCreate={(ids) => void createTasks(ids)} creating={creating} />)}</div> : <p className="controladoria-empty">{loading ? "Carregando..." : "Nenhum prazo perdido."}</p>}
      {overview && lostItems.length < overview.lost.total && <button type="button" className="outline controladoria-more" onClick={loadMoreLost}>Mostrar mais {Math.min(25, overview.lost.total - lostItems.length)} (faltam {overview.lost.total - lostItems.length})</button>}
    </div>

    {textItem && <TextModal item={textItem} onClose={() => setTextItem(null)} />}
    {doneItem && <DoneModal item={doneItem} onClose={() => setDoneItem(null)} onDone={async () => { setDoneItem(null); setNotice({ message: "Prazo baixado como cumprido.", tone: "success" }); await load(true); }} />}
    {andamentoItem && <AndamentoModal item={andamentoItem} onClose={() => setAndamentoItem(null)} />}
    {redistributionItem && <RedistributionModal item={redistributionItem} onClose={() => setRedistributionItem(null)} onSent={() => { setRedistributionItem(null); setNotice({ message: "Pedido enviado à equipe no chat interno.", tone: "success" }); }} />}
  </section>;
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
function TaskControl({ item, creating, onCreate }: { item: { id: string; dueOn: string | null; done: boolean; tarefa?: Item["tarefa"] }; creating: boolean; onCreate: (ids: string[]) => void }) {
  if (item.tarefa) {
    return <span className={`controladoria-task-chip${item.tarefa.origem === "controladoria" ? " from-controladoria" : ""}`} title={item.tarefa.origem === "controladoria" ? "Criada pela Controladoria" : "Tarefa criada manualmente"}>
      <ListTodo size={12} /> Tarefa {TASK_STATUS[item.tarefa.status] ?? item.tarefa.status} · {item.tarefa.responsavel ?? "sem responsável"}</span>;
  }
  if (!item.dueOn || item.done) return null;
  return <button type="button" className="controladoria-create-task" disabled={creating} onClick={() => onCreate([item.id])}><ListTodo size={13} /> Criar tarefa</button>;
}

function ResponsiblesBlock({ people, loading, onText }: { people: Person[]; loading: boolean; onText: (item: Item) => void }) {
  return <div className="card controladoria-block">
    <header className="controladoria-block-head"><div><h2>Por responsável <b>{people.length}</b></h2><small>Prazos reais de cada advogado monitorado. Uma intimação dirigida a dois advogados conta para os dois.</small></div><Users size={19} /></header>
    {people.length ? <div className="controladoria-people">{people.map((person) => <article key={person.nome} className={person.perdidos > 0 ? "has-lost" : ""}>
      <header><span className="controladoria-avatar" aria-hidden="true">{initials(person.nome)}</span><div><strong title={person.nome}>{person.nome}</strong><small>{person.abertos + person.perdidos} {person.abertos + person.perdidos === 1 ? "prazo no total" : "prazos no total"}</small></div></header>
      <dl>
        <div><dd>{person.abertos}</dd><dt>em aberto</dt></div>
        <div><dd className={person.hojeAmanha ? "warn" : ""}>{person.hojeAmanha}</dd><dt>hoje/amanhã</dt></div>
        <div><dd className={person.perdidos ? "danger" : ""}>{person.perdidos}</dd><dt>perdidos</dt></div>
        <div><dd>{person.audiencias}</dd><dt>audiências 7d</dt></div>
      </dl>
      {person.tipos.length > 0 && <div className="controladoria-person-types">{person.tipos.map((entry) => <span key={entry.tipo}>{entry.tipo} <b>{entry.total}</b></span>)}</div>}
      {person.proximos.length > 0 && <><h3>Próximos prazos</h3><ul>{person.proximos.map((item) => <li key={item.id}><button type="button" onClick={() => onText(item)} title="Abrir o inteiro teor">
        <b>{shortLabel(item.dueOn)}</b><span><strong>{item.titulo}</strong><small>{item.cliente ?? "Parte não identificada"} · {formatCnj(item.cnj)}</small></span><em>{dueLabel(item)}{item.tarefa && <ListTodo size={12} className="has-task" aria-label="Já tem tarefa" />}</em></button></li>)}</ul>
        {person.abertos > person.proximos.length && <small className="controladoria-more-note">+ {person.abertos - person.proximos.length} {person.abertos - person.proximos.length === 1 ? "outro prazo" : "outros prazos"} em aberto</small>}</>}
      {person.atrasados.length > 0 && <><h3 className="danger">Vencidos sem baixa</h3><ul>{person.atrasados.map((item) => <li key={item.id}><button type="button" onClick={() => onText(item)} title="Abrir o inteiro teor">
        <b>{shortLabel(item.dueOn)}</b><span><strong>{item.titulo}</strong><small>{item.cliente ?? "Parte não identificada"} · {formatCnj(item.cnj)}</small></span><em className="danger">{dueLabel(item)}</em></button></li>)}</ul>
        {person.perdidos > person.atrasados.length && <small className="controladoria-more-note">+ {person.perdidos - person.atrasados.length} vencidos (veja em Prazos perdidos)</small>}</>}
      {person.proximos.length === 0 && person.atrasados.length === 0 && <p className="controladoria-empty">Nenhum prazo em aberto.</p>}
    </article>)}</div> : <p className="controladoria-empty">{loading ? "Carregando..." : "Nenhum prazo em aberto para distribuir."}</p>}
  </div>;
}

function ArrivalsBlock({ data, loading, creating, onText, onCreate, onOpenPublications }: { data: Overview["chegadas"] | undefined; loading: boolean; creating: boolean; onText: (item: Arrival) => void; onCreate: (ids: string[]) => void; onOpenPublications: () => void }) {
  const items = data?.itens ?? [];
  return <div className="card controladoria-block">
    <header className="controladoria-block-head"><div><h2>Intimações do dia <b>{data?.total ?? 0}</b></h2>
      <small>{!data ? "Carregando..." : data.hoje ? "Capturadas hoje na Central de Intimações, já com o prazo e o responsável identificados." : items.length ? `Nenhuma intimação capturada hoje ainda. Mostrando as do último dia com captura: ${isoLabel(data.dia)}.` : "Nenhuma intimação capturada ainda."}</small></div>
      <button type="button" className="outline" onClick={onOpenPublications}><Gavel size={14} /> Central de Intimações</button></header>
    {items.length ? <div className="controladoria-list">{items.map((item) => <article key={item.id} className="controladoria-row controladoria-arrival">
      <div className="controladoria-row-date"><strong>{captureTime(item.capturadaEm) || "—"}</strong><small>captura</small></div>
      <div className="controladoria-row-body">
        <div className="controladoria-row-title"><strong>{item.titulo}</strong><span>· {item.tipo}</span>{item.categoriaLabel && <em className={`badge-${item.categoria}`}>{item.categoriaLabel}</em>}{item.desfechoLabel && <em className="badge-outcome">{item.desfechoLabel}</em>}{item.origem === "regra" && item.dueOn && <em className="badge-rule" title={item.baseLegal ?? ""}>Prazo sugerido · conferir</em>}</div>
        <p><b>{item.cliente ?? "Parte não identificada"}</b>{item.contraparte ? <> × {item.contraparte}</> : <span className="muted"> × parte contrária não informada no DJEN</span>}</p>
        <p>{formatCnj(item.cnj)}{item.tribunal ? ` · ${item.tribunal}` : ""}{item.orgao ? ` · ${item.orgao}` : ""}{item.classe ? ` · ${item.classe}` : ""}</p>
        <p className={item.dueOn ? "controladoria-arrival-deadline" : "muted"}>{item.dueOn && item.businessDays !== null ? <><CalendarDays size={13} /> Prazo até <b>{isoLabel(item.dueOn)}</b> ({dueLabel({ businessDays: item.businessDays })})</> : "Sem prazo identificado no texto desta intimação."}{item.publicadaEm ? <span className="muted"> · publicada em {isoLabel(item.publicadaEm)}</span> : null}</p>
        {item.audiencia && <p className="controladoria-hearing"><CalendarDays size={13} /> Audiência em {isoLabel(item.audiencia.slice(0, 10))}{item.audiencia.length > 10 ? ` às ${item.audiencia.slice(11)}` : ""}</p>}
      </div>
      <div className="controladoria-row-side"><span className="controladoria-owner">{item.responsavel ?? "Sem responsável"}</span>
        <div className="controladoria-row-actions"><button type="button" onClick={() => onText(item)}><FileText size={13} /> Inteiro teor</button><TaskControl item={item} creating={creating} onCreate={onCreate} /></div></div>
    </article>)}</div> : <p className="controladoria-empty">{loading ? "Carregando..." : "Nenhuma intimação capturada ainda."}</p>}
  </div>;
}

function DeadlineRow({ item, lost, onText, onDone, onRedistribute, onAndamento, onCreate, creating }: { item: Item; lost?: boolean; onText: (item: Item) => void; onDone: (item: Item) => void; onRedistribute: (item: Item) => void; onAndamento: (item: Item) => void; onCreate: (ids: string[]) => void; creating: boolean }) {
  return <article className={`controladoria-row${lost ? " lost" : ""}${item.desfecho && /procedente|provido/.test(item.desfecho) && !/^im|^des/.test(item.desfecho) ? " favorable" : ""}`}>
    <div className="controladoria-row-date"><strong>{shortLabel(item.dueOn)}</strong><small className={lost ? "danger" : ""}>{dueLabel(item)}</small></div>
    <div className="controladoria-row-body">
      <div className="controladoria-row-title"><strong>{item.titulo}</strong><span>· {item.tipo}</span>{item.categoriaLabel && <em className={`badge-${item.categoria}`}>{item.categoriaLabel}</em>}{item.desfechoLabel && <em className="badge-outcome">{item.desfechoLabel}</em>}{item.origem === "regra" && <em className="badge-rule" title={item.baseLegal ?? ""}>Prazo sugerido · conferir</em>}</div>
      <p><b>{item.cliente ?? "Parte não identificada"}</b>{item.contraparte ? <> × {item.contraparte}</> : <span className="muted"> × parte contrária não informada no DJEN</span>} · {formatCnj(item.cnj)}{item.tribunal ? ` · ${item.tribunal}` : ""}</p>
      {item.audiencia && <p className="controladoria-hearing"><CalendarDays size={13} /> Audiência em {isoLabel(item.audiencia.slice(0, 10))}{item.audiencia.length > 10 ? ` às ${item.audiencia.slice(11)}` : ""}</p>}
      {item.andamento && <p className="controladoria-andamento"><Landmark size={12} /> <b>Andamento (CNJ):</b> {[item.andamento.classe, item.andamento.assunto, item.andamento.ultima ? `última movimentação: ${item.andamento.ultima}` : null].filter(Boolean).join(" · ")}</p>}
      {item.baseLegal && <p className="muted"><AlertTriangle size={12} /> {item.baseLegal}</p>}
    </div>
    <div className="controladoria-row-side"><span className="controladoria-owner">{item.responsavel ?? "Sem responsável"}</span>
      <div className="controladoria-row-actions"><button type="button" onClick={() => onText(item)}><FileText size={13} /> Inteiro teor</button><button type="button" onClick={() => onAndamento(item)}><Landmark size={13} /> Andamento</button><button type="button" onClick={() => onDone(item)}><CheckCircle2 size={13} /> Cumprido</button><button type="button" onClick={() => onRedistribute(item)}><Repeat2 size={13} /> Pedir redistribuição</button><TaskControl item={item} creating={creating} onCreate={onCreate} /></div></div>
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

function TextModal({ item, onClose }: { item: Item; onClose: () => void }) {
  const [paragraphs, setParagraphs] = useState<string[] | null>(null);
  const [officialUrl, setOfficialUrl] = useState<string | null>(item.officialUrl);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    void api<{ publication?: { originalText?: string; officialUrl?: string | null } }>(`/api/publications/${encodeURIComponent(item.id)}`)
      .then((data) => { if (cancelled) return; setParagraphs(legalTextParagraphs(data.publication?.originalText)); if (data.publication?.officialUrl) setOfficialUrl(data.publication.officialUrl); })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Não foi possível abrir o texto."); });
    return () => { cancelled = true; };
  }, [item.id]);
  return <ModalShell eyebrow="Inteiro teor" title={item.titulo} subtitle={`${item.cliente ?? "Parte não identificada"}${item.contraparte ? ` × ${item.contraparte}` : ""} · ${formatCnj(item.cnj)}`} icon={<FileText size={20} />} className="controladoria-text-modal" onClose={onClose}>
    {error ? <p className="controladoria-empty" role="alert">{error}</p> : paragraphs === null ? <p className="controladoria-empty"><LoaderCircle className="spin" size={16} /> Carregando...</p> : paragraphs.length ? <div className="controladoria-text">{paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div> : <p className="controladoria-empty">O DJEN não enviou texto para esta intimação{officialUrl ? "; abra a fonte oficial." : "."}</p>}
    <ModalActions>{officialUrl && <a className="outline" href={officialUrl} target="_blank" rel="noreferrer">Abrir fonte oficial</a>}<button type="button" className="primary" onClick={onClose}>Fechar</button></ModalActions>
  </ModalShell>;
}

function DoneModal({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [protocol, setProtocol] = useState("not_applicable");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      await api(`/api/publications/${encodeURIComponent(item.id)}/complete`, { method: "POST", body: JSON.stringify({
        whatWasDone: String(form.get("whatWasDone") ?? "").trim(), doneAt: new Date().toISOString(), protocolStatus: protocol, resolved: true,
        ...(protocol === "yes" ? { protocolNumber: String(form.get("protocolNumber") ?? "").trim(), protocolDate: String(form.get("protocolDate") ?? "") } : {}),
      }) });
      await onDone();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível baixar o prazo."); } finally { setBusy(false); }
  }
  return <ModalShell eyebrow="Baixa de prazo" title="Marcar como cumprido" subtitle={`${item.titulo} · ${formatCnj(item.cnj)}`} icon={<CheckCircle2 size={20} />} onClose={() => !busy && onClose()}>
    <form className="modal-form" onSubmit={(event) => void submit(event)}>
      <label>O que foi feito<textarea name="whatWasDone" required rows={4} placeholder="Ex.: Embargos de declaração protocolados no PJe." disabled={busy} /></label>
      <label>Houve protocolo?<select value={protocol} onChange={(event) => setProtocol(event.target.value)} disabled={busy}><option value="not_applicable">Não se aplica</option><option value="yes">Sim</option><option value="no">Não</option></select></label>
      {protocol === "yes" && <div className="controladoria-form-grid"><label>Número do protocolo<input name="protocolNumber" required disabled={busy} /></label><label>Data do protocolo<input name="protocolDate" type="date" required disabled={busy} /></label></div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <ModalActions><button type="button" className="outline" onClick={onClose} disabled={busy}>Cancelar</button><button type="submit" className="primary" disabled={busy}>{busy ? "Salvando..." : "Marcar como cumprido"}</button></ModalActions>
    </form>
  </ModalShell>;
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
