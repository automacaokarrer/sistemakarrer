import { BriefcaseBusiness, CalendarClock, CircleAlert, ExternalLink, History, Hourglass, Landmark, ListTodo, LoaderCircle, RefreshCw, Search, User } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Dropdown, formatCnj, isoLabel, PAGE_SIZE, Pager } from "./controladoria-shared";

interface StalledProcess {
  id: string; internalCode: string; cnj: string | null; title: string; clientNames: string | null; responsible: string | null; responsibleId: string | null;
  phase: string | null; stage: string | null; situation: string | null; lawyers: string[];
  lastActivityOn: string; lastActivityKind: "linha do tempo" | "intimação" | "cadastro"; stalledDays: number; stalledMonths?: number; stalledRestDays?: number; neverMoved: boolean;
  openTasks: number; nextTask: { title: string; dueAt: string | null } | null;
  activeParties: string[]; passiveParties: string[]; court: string | null; comarca: string | null; lastTitle: string | null;
  movementCount: number; publicationCount: number; classe: string | null; assunto: string | null; orgaoJulgador: string | null;
  responsibleSource?: "cadastro" | "tarefa" | "advogado" | null; lastDjenOn?: string | null; lastDatajudOn?: string | null; djenCheckedOn?: string | null; archived?: boolean;
  diagnosis?: { situation: string; label: string; confidence: string; source: string | null; date: string | null; evidence: string | null; reviewedBy: string | null; reviewVerdict: string | null; detected: string } | null;
  inSample?: boolean;
}
interface HistoryProgress { djenChecked?: number; totalWithCnj: number; synced: number; pending: number; failing: number; notFound: number; events: number; lastRunAt: string | null }
interface StalledData {
  today: string; days: number;
  kpis: { parados: number; semTarefaAberta: number; maisDe90: number; nuncaMovimentados: number; arquivados?: number; conferidosDjen?: number };
  byResponsible: Array<{ id: string | null; name: string; total: number }>;
  pagination: { page: number; limit: number; total: number; pages: number };
  items: StalledProcess[];
  situations?: Array<{ key: string; label: string; total: number }>; options?: Array<{ key: string; label: string }>;
  sample?: { total: number; reviewed: number; correct: number }; unclassified?: number;
}

const DAY_OPTIONS = [15, 30, 60, 90, 180];
const KIND_LABEL: Record<StalledProcess["lastActivityKind"], string> = { "linha do tempo": "última movimentação lançada", "intimação": "última intimação recebida", cadastro: "nenhuma movimentação desde o cadastro" };

function severity(days: number): "warn" | "high" | "critical" { return days >= 90 ? "critical" : days >= 60 ? "high" : "warn"; }

/** Controladoria › Processos parados: processos ativos sem movimentação há N dias (linha do tempo ou intimação), com quem cuida e se há tarefa aberta. */
export function StalledTab({ onOpenProcess, canRunHistory, reloadKey = 0 }: { onOpenProcess?: (processId: string) => void; canRunHistory?: boolean; reloadKey?: number }) {
  const [days, setDays] = useState(30);
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const [responsibleId, setResponsibleId] = useState("");
  const [withoutTask, setWithoutTask] = useState(false);
  const [scope, setScope] = useState<"historico" | "sem-registro" | "arquivados" | "todos" | "amostra">("historico");
  const [situation, setSituation] = useState("");
  const [classifying, setClassifying] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<StalledData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const [progress, setProgress] = useState<HistoryProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [runInfo, setRunInfo] = useState("");
  const loadProgress = useCallback(async () => {
    try {
      const result = await api<HistoryProgress>("/api/controladoria/history-sync");
      if (result && typeof result.totalWithCnj === "number") setProgress(result);
    } catch { /* o andamento é informativo: a lista continua funcionando */ }
  }, []);
  useEffect(() => { void loadProgress(); const timer = window.setInterval(() => void loadProgress(), 120_000); return () => window.clearInterval(timer); }, [loadProgress]);
  async function runNow() {
    setRunning(true); setRunInfo("");
    try {
      await api("/api/controladoria/history-sync/run", { method: "POST", body: "{}" });
      setRunInfo("Rodada iniciada em segundo plano. O DataJud pode levar alguns minutos.");
      window.setTimeout(() => { void loadProgress(); void load(); }, 90_000);
    } catch (reason) { setRunInfo(reason instanceof Error ? reason.message : "Não foi possível iniciar a rodada."); } finally { setRunning(false); }
  }

  useEffect(() => { const timer = window.setTimeout(() => setApplied(query.trim()), 350); return () => window.clearTimeout(timer); }, [query]);
  useEffect(() => { setPage(0); }, [days, applied, responsibleId, withoutTask, scope, situation]);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ days: String(days), page: String(page + 1), scope });
      if (applied) params.set("q", applied);
      if (responsibleId) params.set("responsibleId", responsibleId);
      if (withoutTask) params.set("withoutTask", "1");
      if (situation) params.set("situation", situation);
      const result = await api<StalledData>(`/api/controladoria/stalled?${params.toString()}`);
      if (current !== sequence.current) return;
      if (!result || !result.kpis || !Array.isArray(result.items)) throw new Error("Resposta inesperada de Processos parados.");
      setData(result);
    } catch (reason) {
      if (current === sequence.current) setError(reason instanceof Error ? reason.message : "Não foi possível carregar os processos parados.");
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [days, applied, responsibleId, withoutTask, scope, situation, page, reloadKey]);
  useEffect(() => { void load(); }, [load]);

  async function classifyAll() {
    setClassifying("Classificando...");
    try {
      let since: string | undefined;
      let done = 0;
      for (let round = 0; round < 60; round += 1) {
        const result: { processed: number; remaining: number; since: string } = await api("/api/controladoria/diagnosis/run", { method: "POST", body: JSON.stringify({ since }) });
        if (typeof result?.remaining !== "number") throw new Error("Resposta inesperada.");
        since = result.since; done += result.processed;
        setClassifying(`Classificando... ${done} de ${done + result.remaining}`);
        if (!result.remaining || !result.processed) break;
      }
      setClassifying("Classificação atualizada.");
      await load();
    } catch (reason) { setClassifying(reason instanceof Error ? reason.message : "Não foi possível classificar."); }
  }
  const kpis = data?.kpis;
  const filtersActive = Boolean(applied || responsibleId || withoutTask);
  return <div id="controladoria-panel" role="tabpanel" className="controladoria-tab-body" aria-label="Processos parados">
    <div className="controladoria-intro"><Hourglass size={18} /><p><strong>Processos parados:</strong> processos <b>ativos</b> sem movimentação há {days} dias ou mais. Conta como movimentação o que veio do tribunal (DJEN, intimações e DataJud) e o protocolo, sempre pela data mais recente entre as fontes; lançamentos internos do sistema não contam, e os arquivados no tribunal ficam em lista separada; se nada disso existe, conta desde o cadastro. Por padrão a lista traz só os processos que <b>têm histórico</b> (linha do tempo ou intimação); os que nunca tiveram nenhum registro — muitos foram cadastrados sem histórico — ficam separados em "Sem nenhum registro". Tarefa aberta não conta como movimentação — ela aparece ao lado, para separar "parado e sem ninguém cuidando" de "parado, mas com tarefa".</p></div>

    {progress && progress.totalWithCnj > 0 && (() => {
      const done = progress.synced + progress.notFound;
      const percent = Math.min(100, Math.round((done / progress.totalWithCnj) * 100));
      return <div className="card controladoria-history" role="status" aria-label="Andamento do preenchimento do histórico">
        <div className="controladoria-history-head"><strong>Preenchendo o histórico dos processos</strong><span>{done.toLocaleString("pt-BR")} de {progress.totalWithCnj.toLocaleString("pt-BR")} consultados ({percent}%)</span></div>
        <div className="controladoria-history-bar" aria-hidden="true"><i style={{ width: `${percent}%` }} /></div>
        <small>O sistema busca os movimentos de cada processo no DataJud (CNJ) e no DJEN, em lotes pequenos a cada hora, para não sobrecarregar as fontes. Já entraram <b>{progress.events.toLocaleString("pt-BR")}</b> movimentos reais{progress.synced > 0 ? ` em ${progress.synced.toLocaleString("pt-BR")} processos` : ""}. {progress.notFound > 0 ? `${progress.notFound.toLocaleString("pt-BR")} não foram encontrados nas fontes (segredo de justiça ou ainda não enviados). ` : ""}{progress.failing > 0 ? `${progress.failing.toLocaleString("pt-BR")} aguardam nova tentativa (fonte ocupada). ` : ""}{progress.lastRunAt ? `Última rodada: ${new Date(progress.lastRunAt).toLocaleString("pt-BR", { timeZone: "America/Manaus", dateStyle: "short", timeStyle: "short" })}.` : "Primeira rodada na próxima hora cheia."}</small>
        {canRunHistory && <div className="controladoria-history-actions"><button type="button" className="outline" disabled={running} onClick={() => void runNow()}>{running ? "Iniciando..." : "Buscar agora"}</button>{runInfo && <span role="status">{runInfo}</span>}</div>}
      </div>;
    })()}

    {kpis && typeof kpis.conferidosDjen === "number" && <p className={`controladoria-djen-check${kpis.conferidosDjen < kpis.parados ? " partial" : ""}`} role="status"><CircleAlert size={14} /> <span><b>{kpis.conferidosDjen} de {kpis.parados}</b> processos parados já conferidos no DJEN.{kpis.conferidosDjen < kpis.parados ? " Os demais ainda podem ter movimentação mais nova: confira o selo de cada um antes de afirmar que está parado." : ""}{progress && typeof progress.djenChecked === "number" ? ` Na base toda: ${progress.djenChecked.toLocaleString("pt-BR")} de ${progress.totalWithCnj.toLocaleString("pt-BR")}.` : ""}</span></p>}

    {error && <div className="client-notice error" role="alert">{error}</div>}

    {data?.sample && <div className="card controladoria-diagnosis" aria-label="O que está acontecendo">
      <div className="controladoria-diagnosis-head"><div><strong>O que está acontecendo</strong><small>Identificado nos movimentos do DataJud e nos textos do DJEN. <b>Confirmado</b> = código oficial do tribunal; <b>provável</b> = lido do texto; sem prova, fica "não identificado".</small></div>
        <button type="button" className="outline" disabled={classifying.startsWith("Classificando")} onClick={() => void classifyAll()}><RefreshCw size={13} className={classifying.startsWith("Classificando") ? "spin" : ""} /> Classificar agora</button>
        <button type="button" className={`outline${scope === "amostra" ? " active" : ""}`} onClick={() => { setSituation(""); setScope(scope === "amostra" ? "historico" : "amostra"); }}>Conferência da amostra ({data.sample.reviewed} de {data.sample.total})</button></div>
      {classifying && <p role="status">{classifying}</p>}
      {data.sample.reviewed > 0 && <p>Acerto medido na conferência: <b>{Math.round((data.sample.correct / data.sample.reviewed) * 100)}%</b> ({data.sample.correct} de {data.sample.reviewed} conferidos).</p>}
      {Boolean(data.unclassified) && <p>{data.unclassified} processos ainda não classificados.</p>}
      <div className="controladoria-evidence" role="group" aria-label="Filtrar por situação">
        <button type="button" aria-pressed={!situation} className={situation ? "" : "active"} onClick={() => setSituation("")}>Todas</button>
        {data.situations?.map((entry) => <button type="button" key={entry.key} aria-pressed={situation === entry.key} className={situation === entry.key ? "active" : ""} onClick={() => setSituation(entry.key)}>{entry.label} <b>{entry.total}</b></button>)}
      </div>
    </div>}

    <div className="controladoria-kpis controladoria-kpis-4" aria-label="Indicadores">
      <StalledKpi label="Parados (com histórico)" value={kpis?.parados} hint={`última movimentação há ${days}+ dias`} onClick={() => setScope("historico")} active={scope === "historico"} />
      <StalledKpi label="Sem tarefa aberta" value={kpis?.semTarefaAberta} hint="ninguém com providência" tone={kpis && kpis.semTarefaAberta > 0 ? "warn" : undefined} />
      <StalledKpi label="Parados há 90+ dias" value={kpis?.maisDe90} hint="mais críticos" tone={kpis && kpis.maisDe90 > 0 ? "danger" : undefined} />
      <StalledKpi label="Sem nenhum registro" value={kpis?.nuncaMovimentados} hint="só o cadastro · clique para ver" onClick={() => setScope("sem-registro")} active={scope === "sem-registro"} />
    </div>

    <div className="card controladoria-filters controladoria-stalled-filters" role="search" aria-label="Filtros de processos parados">
      <label className="controladoria-filter-wide"><span>Processo, parte ou código</span><div className="controladoria-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Número, parte, título ou código" /></div></label>
      <Dropdown className="narrow" label="Parado há" value={String(days)} onChange={(value) => setDays(Number(value))} options={DAY_OPTIONS.map((value) => ({ value: String(value), label: `${value} dias` }))} />
      <Dropdown label="Responsável" value={responsibleId} onChange={setResponsibleId} options={[{ value: "", label: "Todos" }, { value: "none", label: "Sem responsável" }, ...(data?.byResponsible.filter((entry) => entry.id).map((entry) => ({ value: entry.id as string, label: entry.name, count: entry.total })) ?? [])]} />
      <Dropdown className="wide" label="Mostrar" value={scope} onChange={(value) => setScope(value as typeof scope)} options={[
        { value: "historico", label: "Com histórico de movimentação", hint: "Já têm linha do tempo ou intimação", count: kpis?.parados },
        { value: "sem-registro", label: "Sem nenhum registro", hint: "Só o cadastro — o sistema está buscando o histórico no DataJud e no DJEN", count: kpis?.nuncaMovimentados },
        { value: "arquivados", label: "Arquivados no tribunal", hint: "Último lançamento é o arquivamento: conferir e encerrar no sistema", count: kpis?.arquivados },
        { value: "todos", label: "Todos", hint: "Com e sem histórico", count: kpis ? kpis.parados + kpis.nuncaMovimentados : undefined },
      ]} />
      <label className="controladoria-check"><input type="checkbox" checked={withoutTask} onChange={(event) => setWithoutTask(event.target.checked)} /><span>Só os sem tarefa aberta</span></label>
      {(filtersActive || scope !== "historico") && <button type="button" className="outline controladoria-filter-clear" onClick={() => { setQuery(""); setResponsibleId(""); setWithoutTask(false); setScope("historico"); }}>Limpar filtros</button>}
    </div>

    <div className="card controladoria-block">
      <header className="controladoria-block-head"><div><h2>Processos <b>{data?.pagination.total ?? 0}</b></h2><small>{scope === "amostra" ? "Amostra para conferência: abra o processo e diga se a situação confere." : "Do parado há menos tempo para o parado há mais tempo."}</small></div>{loading && <LoaderCircle className="spin" size={18} />}</header>
      {data?.items.length ? <div className="controladoria-stalled-list">{data.items.map((item) => <StalledCard key={item.id} item={item} options={data.options ?? []} reviewing={scope === "amostra"} onOpen={onOpenProcess} onRefreshed={() => { void load(); void loadProgress(); }} />)}</div>
        : <p className="controladoria-empty">{loading ? "Carregando..." : filtersActive ? "Nenhum processo parado com estes filtros." : scope === "historico" ? `Nenhum processo com histórico está parado há ${days} dias ou mais.` : `Nenhum processo nesta seleção.`}</p>}
      {data && <Pager page={page} total={data.pagination.total} size={PAGE_SIZE} onPage={setPage} />}
    </div>
  </div>;
}

function StalledKpi({ label, value, hint, tone, onClick, active }: { label: string; value: number | undefined; hint: string; tone?: "warn" | "danger"; onClick?: () => void; active?: boolean }) {
  return <div className={`controladoria-kpi${tone ? ` ${tone}` : ""}${onClick ? " clickable" : ""}${active ? " selected" : ""}`} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} onClick={onClick} onKeyDown={onClick ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onClick(); } } : undefined}><span>{label}</span><strong>{value ?? <LoaderCircle className="spin" size={22} />}</strong><small>{hint}</small></div>;
}

interface Movement { id: string; date: string; kind: "djen" | "datajud" | "intimacao" | "equipe" | "sistema" | "judicial"; title: string; description: string | null }
interface MovementsData {
  process: { id: string; code: string; title: string; cnj: string | null };
  movements: Movement[]; totals: { timeline: number; publications: number };
  datajud: { status: string; classe: string | null; assuntos: string[]; orgao: string | null; ajuizamento: string | null; atualizacao: string | null; fetchedAt: string | null; message: string | null } | null;
  sync: { status: string; lastTryAt: string; message: string | null } | null;
}
const KIND_BADGE: Record<Movement["kind"], string> = { djen: "DJEN", datajud: "DataJud", intimacao: "Intimação", equipe: "Equipe", sistema: "Sistema", judicial: "Judicial" };

function dayLabel(value: string): string { return isoLabel(value.slice(0, 10)); }

/** Últimas movimentações do processo: DJEN primeiro, completadas pelo DataJud; "Atualizar agora" consulta as duas fontes. */
function MovementsPanel({ processId, hasCnj, onRefreshed }: { processId: string; hasCnj: boolean; onRefreshed: () => void }) {
  const [data, setData] = useState<MovementsData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const timers = useRef<number[]>([]);
  const load = useCallback(async () => {
    try {
      const result = await api<MovementsData>(`/api/controladoria/process-movements?processId=${encodeURIComponent(processId)}`);
      if (!result || !Array.isArray(result.movements)) throw new Error("Resposta inesperada.");
      setData(result); setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar as movimentações."); }
  }, [processId]);
  useEffect(() => { void load(); const pending = timers.current; return () => pending.forEach((timer) => window.clearTimeout(timer)); }, [load]);
  async function refresh() {
    setBusy(true); setInfo("");
    try {
      const result = await api<{ queued?: boolean; reason?: string; djenInserted?: number; djenError?: string | null }>("/api/controladoria/process-movements/refresh", { method: "POST", body: JSON.stringify({ processId }) });
      if (result?.reason === "recent") setInfo("Este processo foi consultado há poucos minutos. Tente de novo daqui a pouco.");
      else {
        setInfo(`${result?.djenError ? `DJEN: ${result.djenError} ` : `DJEN: ${result?.djenInserted ?? 0} ${result?.djenInserted === 1 ? "movimento novo" : "movimentos novos"}. `}Completando com o DataJud em segundo plano (pode levar de 1 a 3 minutos)…`);
        await load();
        timers.current.push(window.setTimeout(() => void load(), 45_000), window.setTimeout(() => { void load(); onRefreshed(); }, 110_000));
      }
    } catch (reason) { setInfo(reason instanceof Error ? reason.message : "Não foi possível atualizar."); } finally { setBusy(false); }
  }
  const dj = data?.datajud;
  return <div className="controladoria-movements" role="region" aria-label="Últimas movimentações do processo">
    <div className="controladoria-movements-head">
      <strong>Últimas movimentações</strong>
      {data && <span>{data.totals.timeline} na linha do tempo · {data.totals.publications} {data.totals.publications === 1 ? "intimação" : "intimações"}</span>}
      <button type="button" className="outline" disabled={busy || !hasCnj} title={hasCnj ? "Consulta o DJEN e completa com o DataJud" : "Processo sem número CNJ"} onClick={() => void refresh()}><RefreshCw size={13} className={busy ? "spin" : ""} /> Atualizar agora</button>
    </div>
    {dj && dj.status === "ok" && <p className="controladoria-movements-datajud"><Landmark size={12} /> <b>DataJud:</b> {[dj.classe, dj.assuntos[0], dj.orgao].filter(Boolean).join(" · ")}{dj.atualizacao ? ` · atualizado no CNJ em ${dayLabel(dj.atualizacao)}` : ""}</p>}
    {info && <p className="controladoria-movements-info" role="status">{info}</p>}
    {error ? <p className="controladoria-empty" role="alert">{error}</p>
      : !data ? <p className="controladoria-empty"><LoaderCircle className="spin" size={14} /> Carregando...</p>
      : data.movements.length === 0 ? <p className="controladoria-empty">Ainda não há movimentos deste processo no sistema.{hasCnj ? " Clique em “Atualizar agora” para buscar no DJEN e no DataJud." : ""}</p>
      : <ol className="controladoria-movements-list">{data.movements.map((move) => <li key={move.id}>
          <time>{dayLabel(move.date)}</time><span className={`badge kind-${move.kind}`}>{KIND_BADGE[move.kind]}</span>
          <div><strong>{move.title}</strong>{move.description && <small>{move.description}</small>}</div></li>)}</ol>}
  </div>;
}

const CONFIDENCE_LABEL: Record<string, string> = { confirmado: "Confirmado", provavel: "Provável", conferido: "Conferido pela equipe", nenhuma: "Sem prova" };

function DiagnosisBox({ item, options, reviewing, onReviewed }: { item: StalledProcess; options: Array<{ key: string; label: string }>; reviewing: boolean; onReviewed: () => void }) {
  const [wrong, setWrong] = useState(false);
  const [situation, setSituation] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const diagnosis = item.diagnosis;
  if (!diagnosis) return null;
  async function send(verdict: "correct" | "wrong") {
    setMessage("Salvando...");
    try {
      await api("/api/controladoria/diagnosis/review", { method: "POST", body: JSON.stringify({ processId: item.id, verdict, situation: verdict === "wrong" ? situation : undefined, note }) });
      setMessage(""); setWrong(false); onReviewed();
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível salvar."); }
  }
  return <div className={`controladoria-situation is-${diagnosis.confidence}`}>
    <p><b>{diagnosis.label}</b> <em>{CONFIDENCE_LABEL[diagnosis.confidence] ?? diagnosis.confidence}</em>{diagnosis.reviewVerdict === "wrong" ? <small>corrigido por {diagnosis.reviewedBy ?? "equipe"} (o sistema tinha lido "{diagnosis.detected}")</small> : diagnosis.reviewedBy ? <small>conferido por {diagnosis.reviewedBy}</small> : null}</p>
    {diagnosis.evidence && <small className="proof">Prova{diagnosis.source ? ` (${diagnosis.source}` : ""}{diagnosis.source && diagnosis.date ? `, ${isoLabel(diagnosis.date)}` : ""}{diagnosis.source ? ")" : ""}: “{diagnosis.evidence.slice(0, 260)}”</small>}
    {reviewing && <div className="controladoria-review">
      <button type="button" onClick={() => void send("correct")}>Confere</button>
      <button type="button" aria-expanded={wrong} onClick={() => setWrong((value) => !value)}>Não confere</button>
      {wrong && <><select aria-label="Situação correta" value={situation} onChange={(event) => setSituation(event.target.value)}><option value="">Situação correta...</option>{options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select>
        <input aria-label="Observação" placeholder="Observação (opcional)" value={note} onChange={(event) => setNote(event.target.value)} />
        <button type="button" disabled={!situation} onClick={() => void send("wrong")}>Salvar correção</button></>}
      {message && <span role="status">{message}</span>}
    </div>}
  </div>;
}

function StalledCard({ item, options, reviewing, onOpen, onRefreshed }: { item: StalledProcess; options: Array<{ key: string; label: string }>; reviewing: boolean; onOpen?: (processId: string) => void; onRefreshed: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const level = severity(item.stalledDays);
  const progress = [item.phase, item.stage, item.situation].filter(Boolean).join(" · ");
  const where = [item.court, item.comarca, item.orgaoJulgador].filter(Boolean).join(" · ");
  const parties = item.activeParties.length || item.passiveParties.length ? `${item.activeParties.join(", ") || item.clientNames || "—"}${item.passiveParties.length ? ` × ${item.passiveParties.join(", ")}` : ""}` : null;
  const about = [item.classe, item.assunto].filter(Boolean).join(" · ");
  return <article className={`controladoria-stalled-card level-${level}${expanded ? " expanded" : ""}`}>
    <div className="controladoria-stalled-days">{item.stalledMonths ? <><strong>{item.stalledMonths}</strong><span>{item.stalledMonths === 1 ? "mês" : "meses"}{item.stalledRestDays ? ` e ${item.stalledRestDays} ${item.stalledRestDays === 1 ? "dia" : "dias"}` : ""} parado</span></> : <><strong>{item.stalledDays}</strong><span>{item.stalledDays === 1 ? "dia" : "dias"} parado</span></>}</div>
    <div className="controladoria-stalled-body">
      <div className="controladoria-stalled-title"><strong>{item.title}</strong><em>{item.internalCode}</em></div>
      <p className="controladoria-stalled-meta"><BriefcaseBusiness size={13} /> {formatCnj(item.cnj) === "Processo sem número" ? "Sem número CNJ" : formatCnj(item.cnj)}{parties ? ` · ${parties}` : item.clientNames ? ` · ${item.clientNames}` : ""}</p>
      {(about || where || progress) && <p className="controladoria-stalled-meta"><Landmark size={13} /> {[about, where, progress].filter(Boolean).join(" · ")}</p>}
      <p className="controladoria-stalled-meta"><CalendarClock size={13} /> {item.neverMoved ? <>Nenhuma movimentação desde o cadastro ({isoLabel(item.lastActivityOn)})</> : <>{KIND_LABEL[item.lastActivityKind]}: <b>{isoLabel(item.lastActivityOn)}</b>{item.lastTitle && item.lastActivityKind === "linha do tempo" ? <> — {item.lastTitle}</> : null}</>}</p>
      {item.djenCheckedOn !== undefined && <p className="controladoria-stalled-meta sources"><Landmark size={13} /> <span>DJEN: <b>{item.lastDjenOn ? isoLabel(item.lastDjenOn) : "nada encontrado"}</b> · DataJud: <b>{item.lastDatajudOn ? isoLabel(item.lastDatajudOn) : "sem dados"}</b></span>
        <em className={item.djenCheckedOn ? "ok" : "pending"}>{item.djenCheckedOn ? `Conferido no DJEN em ${isoLabel(item.djenCheckedOn)}` : "DJEN ainda não conferido"}</em>{item.archived && <em className="archived">Arquivado no tribunal</em>}</p>}
      <DiagnosisBox item={item} options={options} reviewing={reviewing} onReviewed={onRefreshed} />
      <div className="controladoria-stalled-tags">
        <span className="who"><User size={12} /> {item.responsible ? `${item.responsible}${item.responsibleSource === "tarefa" ? " (pela tarefa)" : item.responsibleSource === "advogado" ? " (advogado do processo)" : ""}` : "Sem responsável"}</span>
        {item.lawyers.length > 0 && item.responsibleSource !== "advogado" && <span>{item.lawyers.slice(0, 2).join(", ")}{item.lawyers.length > 2 ? ` +${item.lawyers.length - 2}` : ""}</span>}
        <span title="Movimentos lançados na linha do tempo">{item.movementCount} {item.movementCount === 1 ? "movimento" : "movimentos"}</span>
        <span title="Intimações recebidas">{item.publicationCount} {item.publicationCount === 1 ? "intimação" : "intimações"}</span>
        {item.openTasks > 0
          ? <span className="task"><ListTodo size={12} /> {item.openTasks} {item.openTasks === 1 ? "tarefa aberta" : "tarefas abertas"}{item.nextTask ? ` · próxima: ${item.nextTask.title.slice(0, 48)}${item.nextTask.dueAt ? ` (${isoLabel(item.nextTask.dueAt.slice(0, 10))})` : ""}` : ""}</span>
          : <span className="no-task"><CircleAlert size={12} /> Sem tarefa aberta</span>}
      </div>
    </div>
    <div className="controladoria-stalled-actions">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}><History size={13} /> {expanded ? "Ocultar movimentações" : "Ver movimentações"}</button>
      {onOpen && <button type="button" onClick={() => onOpen(item.id)}><ExternalLink size={13} /> Abrir processo</button>}
    </div>
    {expanded && <MovementsPanel processId={item.id} hasCnj={Boolean(item.cnj && item.cnj.replace(/\D/g, "").length === 20)} onRefreshed={onRefreshed} />}
  </article>;
}
