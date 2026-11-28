import { AlertTriangle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, FileText, Gavel, LoaderCircle, RefreshCw, Repeat2, Scale, Search, ShieldAlert, Users } from "lucide-react";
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
}
interface Overview {
  today: string;
  kpis: { intimacoesDoDia: number; venceHoje: number; venceAmanha: number; abertos: number; perdidos: number; audiencias7d: number };
  month: { ref: string; total: number; days: Array<{ date: string; open: number; done: number }> };
  selectedDay: { date: string; items: Item[] };
  lost: { total: number; items: Item[] };
  responsaveis: Array<{ nome: string; abertos: number; hojeAmanha: number; perdidos: number; audiencias: number }>;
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
function dueLabel(item: Item): string {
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
      {selected && <><div className="controladoria-day-title"><span>{longDay(selected.date)}</span><b>{selected.items.length} {selected.items.length === 1 ? "prazo" : "prazos"}</b></div>
        {selected.items.length ? <div className="controladoria-list">{selected.items.map((item) => <DeadlineRow key={item.id} item={item} onText={setTextItem} onDone={setDoneItem} onRedistribute={setRedistributionItem} />)}</div> : <p className="controladoria-empty">Nenhum prazo em aberto neste dia{filtersActive ? " com os filtros atuais" : ""}.</p>}</>}
    </div>

    <div className="card controladoria-block">
      <header className="controladoria-block-head"><div><h2>Prazos perdidos <b className="danger">{overview?.lost.total ?? 0}</b></h2><small>Prazos vencidos sem baixa. Marque "Cumprido" quando a providência já foi tomada.</small></div></header>
      {lostItems.length ? <div className="controladoria-list">{lostItems.map((item) => <DeadlineRow key={item.id} item={item} lost onText={setTextItem} onDone={setDoneItem} onRedistribute={setRedistributionItem} />)}</div> : <p className="controladoria-empty">{loading ? "Carregando..." : "Nenhum prazo perdido."}</p>}
      {overview && lostItems.length < overview.lost.total && <button type="button" className="outline controladoria-more" onClick={loadMoreLost}>Mostrar mais {Math.min(25, overview.lost.total - lostItems.length)} (faltam {overview.lost.total - lostItems.length})</button>}
    </div>

    <div className="controladoria-two">
      <div className="card controladoria-block"><header className="controladoria-block-head"><div><h2>Intimações do dia <b>{kpis?.intimacoesDoDia ?? 0}</b></h2><small>Capturadas hoje na Central de Intimações.</small></div></header>
        <p className="controladoria-empty">{kpis?.intimacoesDoDia ? `${kpis.intimacoesDoDia} ${kpis.intimacoesDoDia === 1 ? "intimação chegou" : "intimações chegaram"} hoje.` : "Nenhuma intimação chegou hoje."}</p><button type="button" className="outline" onClick={onOpenPublications}><Gavel size={14} /> Abrir a Central de Intimações</button></div>
      <div className="card controladoria-block"><header className="controladoria-block-head"><div><h2>Por responsável</h2><small>Prazos em aberto por advogado monitorado.</small></div><Users size={19} /></header>
        <div className="controladoria-people">{overview?.responsaveis.length ? overview.responsaveis.map((person) => <article key={person.nome}><strong>{person.nome}</strong><dl><div><dt>em aberto</dt><dd>{person.abertos}</dd></div><div><dt>hoje/amanhã</dt><dd>{person.hojeAmanha}</dd></div><div><dt>perdidos</dt><dd className={person.perdidos ? "danger" : ""}>{person.perdidos}</dd></div><div><dt>audiências</dt><dd>{person.audiencias}</dd></div></dl></article>) : <p className="controladoria-empty">Sem prazos em aberto.</p>}</div></div>
    </div>

    {textItem && <TextModal item={textItem} onClose={() => setTextItem(null)} />}
    {doneItem && <DoneModal item={doneItem} onClose={() => setDoneItem(null)} onDone={async () => { setDoneItem(null); setNotice({ message: "Prazo baixado como cumprido.", tone: "success" }); await load(true); }} />}
    {redistributionItem && <RedistributionModal item={redistributionItem} onClose={() => setRedistributionItem(null)} onSent={() => { setRedistributionItem(null); setNotice({ message: "Pedido enviado à equipe no chat interno.", tone: "success" }); }} />}
  </section>;
}

function Kpi({ label, value, hint, tone }: { label: string; value: string | number | undefined; hint: string; tone?: "warn" | "danger" }) {
  return <div className={`controladoria-kpi${tone ? ` ${tone}` : ""}`}><span>{label}</span><strong>{value ?? <LoaderCircle className="spin" size={22} />}</strong><small>{hint}</small></div>;
}

function DeadlineRow({ item, lost, onText, onDone, onRedistribute }: { item: Item; lost?: boolean; onText: (item: Item) => void; onDone: (item: Item) => void; onRedistribute: (item: Item) => void }) {
  return <article className={`controladoria-row${lost ? " lost" : ""}${item.desfecho && /procedente|provido/.test(item.desfecho) && !/^im|^des/.test(item.desfecho) ? " favorable" : ""}`}>
    <div className="controladoria-row-date"><strong>{shortLabel(item.dueOn)}</strong><small className={lost ? "danger" : ""}>{dueLabel(item)}</small></div>
    <div className="controladoria-row-body">
      <div className="controladoria-row-title"><strong>{item.titulo}</strong><span>· {item.tipo}</span>{item.categoriaLabel && <em className={`badge-${item.categoria}`}>{item.categoriaLabel}</em>}{item.desfechoLabel && <em className="badge-outcome">{item.desfechoLabel}</em>}{item.origem === "regra" && <em className="badge-rule" title={item.baseLegal ?? ""}>Prazo sugerido · conferir</em>}</div>
      <p><b>{item.cliente ?? "Parte não identificada"}</b>{item.contraparte ? <> × {item.contraparte}</> : <span className="muted"> × parte contrária não informada no DJEN</span>} · {formatCnj(item.cnj)}{item.tribunal ? ` · ${item.tribunal}` : ""}</p>
      {item.audiencia && <p className="controladoria-hearing"><CalendarDays size={13} /> Audiência em {isoLabel(item.audiencia.slice(0, 10))}{item.audiencia.length > 10 ? ` às ${item.audiencia.slice(11)}` : ""}</p>}
      {item.baseLegal && <p className="muted"><AlertTriangle size={12} /> {item.baseLegal}</p>}
    </div>
    <div className="controladoria-row-side"><span className="controladoria-owner">{item.responsavel ?? "Sem responsável"}</span>
      <div className="controladoria-row-actions"><button type="button" onClick={() => onText(item)}><FileText size={13} /> Inteiro teor</button><button type="button" onClick={() => onDone(item)}><CheckCircle2 size={13} /> Cumprido</button><button type="button" onClick={() => onRedistribute(item)}><Repeat2 size={13} /> Pedir redistribuição</button></div></div>
  </article>;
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
