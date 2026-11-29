import { BriefcaseBusiness, CalendarClock, CircleAlert, ExternalLink, Hourglass, ListTodo, LoaderCircle, Search, User } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { formatCnj, isoLabel, PAGE_SIZE, Pager } from "./controladoria-shared";

interface StalledProcess {
  id: string; internalCode: string; cnj: string | null; title: string; clientNames: string | null; responsible: string | null; responsibleId: string | null;
  phase: string | null; stage: string | null; situation: string | null; lawyers: string[];
  lastActivityOn: string; lastActivityKind: "linha do tempo" | "intimação" | "cadastro"; stalledDays: number; neverMoved: boolean;
  openTasks: number; nextTask: { title: string; dueAt: string | null } | null;
}
interface StalledData {
  today: string; days: number;
  kpis: { parados: number; semTarefaAberta: number; maisDe90: number; nuncaMovimentados: number };
  byResponsible: Array<{ id: string | null; name: string; total: number }>;
  pagination: { page: number; limit: number; total: number; pages: number };
  items: StalledProcess[];
}

const DAY_OPTIONS = [15, 30, 60, 90, 180];
const KIND_LABEL: Record<StalledProcess["lastActivityKind"], string> = { "linha do tempo": "última movimentação lançada", "intimação": "última intimação recebida", cadastro: "nenhuma movimentação desde o cadastro" };

function severity(days: number): "warn" | "high" | "critical" { return days >= 90 ? "critical" : days >= 60 ? "high" : "warn"; }

/** Controladoria › Processos parados: processos ativos sem movimentação há N dias (linha do tempo ou intimação), com quem cuida e se há tarefa aberta. */
export function StalledTab({ onOpenProcess }: { onOpenProcess?: (processId: string) => void }) {
  const [days, setDays] = useState(30);
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const [responsibleId, setResponsibleId] = useState("");
  const [withoutTask, setWithoutTask] = useState(false);
  const [scope, setScope] = useState<"historico" | "sem-registro" | "todos">("historico");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<StalledData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);

  useEffect(() => { const timer = window.setTimeout(() => setApplied(query.trim()), 350); return () => window.clearTimeout(timer); }, [query]);
  useEffect(() => { setPage(0); }, [days, applied, responsibleId, withoutTask, scope]);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ days: String(days), page: String(page + 1), scope });
      if (applied) params.set("q", applied);
      if (responsibleId) params.set("responsibleId", responsibleId);
      if (withoutTask) params.set("withoutTask", "1");
      const result = await api<StalledData>(`/api/controladoria/stalled?${params.toString()}`);
      if (current !== sequence.current) return;
      if (!result || !result.kpis || !Array.isArray(result.items)) throw new Error("Resposta inesperada de Processos parados.");
      setData(result);
    } catch (reason) {
      if (current === sequence.current) setError(reason instanceof Error ? reason.message : "Não foi possível carregar os processos parados.");
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [days, applied, responsibleId, withoutTask, scope, page]);
  useEffect(() => { void load(); }, [load]);

  const kpis = data?.kpis;
  const filtersActive = Boolean(applied || responsibleId || withoutTask);
  return <div id="controladoria-panel" role="tabpanel" className="controladoria-tab-body" aria-label="Processos parados">
    <div className="controladoria-intro"><Hourglass size={18} /><p><strong>Processos parados:</strong> processos <b>ativos</b> sem movimentação há {days} dias ou mais. Conta como movimentação o que foi lançado na linha do tempo do processo e as intimações recebidas; se nada disso existe, conta desde o cadastro. Por padrão a lista traz só os processos que <b>têm histórico</b> (linha do tempo ou intimação); os que nunca tiveram nenhum registro — muitos foram cadastrados sem histórico — ficam separados em "Sem nenhum registro". Tarefa aberta não conta como movimentação — ela aparece ao lado, para separar "parado e sem ninguém cuidando" de "parado, mas com tarefa".</p></div>

    {error && <div className="client-notice error" role="alert">{error}</div>}

    <div className="controladoria-kpis controladoria-kpis-4" aria-label="Indicadores">
      <StalledKpi label="Parados (com histórico)" value={kpis?.parados} hint={`última movimentação há ${days}+ dias`} onClick={() => setScope("historico")} active={scope === "historico"} />
      <StalledKpi label="Sem tarefa aberta" value={kpis?.semTarefaAberta} hint="ninguém com providência" tone={kpis && kpis.semTarefaAberta > 0 ? "warn" : undefined} />
      <StalledKpi label="Parados há 90+ dias" value={kpis?.maisDe90} hint="mais críticos" tone={kpis && kpis.maisDe90 > 0 ? "danger" : undefined} />
      <StalledKpi label="Sem nenhum registro" value={kpis?.nuncaMovimentados} hint="só o cadastro · clique para ver" onClick={() => setScope("sem-registro")} active={scope === "sem-registro"} />
    </div>

    <div className="card controladoria-filters controladoria-stalled-filters" role="search" aria-label="Filtros de processos parados">
      <label className="controladoria-filter-wide"><span>Processo, parte ou código</span><div className="controladoria-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Número, nome do cliente, título ou código interno" /></div></label>
      <label><span>Parado há pelo menos</span><select value={days} onChange={(event) => setDays(Number(event.target.value))}>{DAY_OPTIONS.map((value) => <option key={value} value={value}>{value} dias</option>)}</select></label>
      <label><span>Responsável</span><select value={responsibleId} onChange={(event) => setResponsibleId(event.target.value)}><option value="">Todos</option><option value="none">Sem responsável</option>{data?.byResponsible.filter((entry) => entry.id).map((entry) => <option key={entry.id} value={entry.id as string}>{entry.name} ({entry.total})</option>)}</select></label>
      <label><span>Mostrar</span><select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}><option value="historico">Com histórico de movimentação</option><option value="sem-registro">Sem nenhum registro</option><option value="todos">Todos</option></select></label>
      <label className="controladoria-check"><input type="checkbox" checked={withoutTask} onChange={(event) => setWithoutTask(event.target.checked)} /><span>Só os sem tarefa aberta</span></label>
      {(filtersActive || scope !== "historico") && <button type="button" className="outline controladoria-filter-clear" onClick={() => { setQuery(""); setResponsibleId(""); setWithoutTask(false); setScope("historico"); }}>Limpar filtros</button>}
    </div>

    <div className="card controladoria-block">
      <header className="controladoria-block-head"><div><h2>Processos <b>{data?.pagination.total ?? 0}</b></h2><small>Do mais parado para o menos parado.</small></div>{loading && <LoaderCircle className="spin" size={18} />}</header>
      {data?.items.length ? <div className="controladoria-stalled-list">{data.items.map((item) => <StalledCard key={item.id} item={item} onOpen={onOpenProcess} />)}</div>
        : <p className="controladoria-empty">{loading ? "Carregando..." : filtersActive ? "Nenhum processo parado com estes filtros." : scope === "historico" ? `Nenhum processo com histórico está parado há ${days} dias ou mais.` : `Nenhum processo nesta seleção.`}</p>}
      {data && <Pager page={page} total={data.pagination.total} size={PAGE_SIZE} onPage={setPage} />}
    </div>
  </div>;
}

function StalledKpi({ label, value, hint, tone, onClick, active }: { label: string; value: number | undefined; hint: string; tone?: "warn" | "danger"; onClick?: () => void; active?: boolean }) {
  return <div className={`controladoria-kpi${tone ? ` ${tone}` : ""}${onClick ? " clickable" : ""}${active ? " selected" : ""}`} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} onClick={onClick} onKeyDown={onClick ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onClick(); } } : undefined}><span>{label}</span><strong>{value ?? <LoaderCircle className="spin" size={22} />}</strong><small>{hint}</small></div>;
}

function StalledCard({ item, onOpen }: { item: StalledProcess; onOpen?: (processId: string) => void }) {
  const level = severity(item.stalledDays);
  const progress = [item.phase, item.stage, item.situation].filter(Boolean).join(" · ");
  return <article className={`controladoria-stalled-card level-${level}`}>
    <div className="controladoria-stalled-days"><strong>{item.stalledDays}</strong><span>dias parado</span></div>
    <div className="controladoria-stalled-body">
      <div className="controladoria-stalled-title"><strong>{item.title}</strong><em>{item.internalCode}</em></div>
      <p className="controladoria-stalled-meta"><BriefcaseBusiness size={13} /> {formatCnj(item.cnj) === "Processo sem número" ? "Sem número CNJ" : formatCnj(item.cnj)}{item.clientNames ? ` · ${item.clientNames}` : ""}{progress ? ` · ${progress}` : ""}</p>
      <p className="controladoria-stalled-meta"><CalendarClock size={13} /> {item.neverMoved ? <>Nenhuma movimentação desde o cadastro ({isoLabel(item.lastActivityOn)})</> : <>{KIND_LABEL[item.lastActivityKind]}: <b>{isoLabel(item.lastActivityOn)}</b></>}</p>
      <div className="controladoria-stalled-tags">
        <span className="who"><User size={12} /> {item.responsible ?? "Sem responsável"}</span>
        {item.lawyers.length > 0 && <span>{item.lawyers.slice(0, 2).join(", ")}{item.lawyers.length > 2 ? ` +${item.lawyers.length - 2}` : ""}</span>}
        {item.openTasks > 0
          ? <span className="task"><ListTodo size={12} /> {item.openTasks} {item.openTasks === 1 ? "tarefa aberta" : "tarefas abertas"}{item.nextTask ? ` · próxima: ${item.nextTask.title.slice(0, 48)}${item.nextTask.dueAt ? ` (${isoLabel(item.nextTask.dueAt.slice(0, 10))})` : ""}` : ""}</span>
          : <span className="no-task"><CircleAlert size={12} /> Sem tarefa aberta</span>}
      </div>
    </div>
    {onOpen && <div className="controladoria-stalled-actions"><button type="button" onClick={() => onOpen(item.id)}><ExternalLink size={13} /> Abrir processo</button></div>}
  </article>;
}
