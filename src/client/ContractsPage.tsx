import { CalendarDays, CheckCircle2, FileSignature, FileText, Hourglass, LoaderCircle, Pencil, RefreshCw, Send } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { ContractClientPdf, type ClientContractReport } from "./ContractClientPdf";
import { ContractsOverviewPdf } from "./ContractsOverviewPdf";
import { ContractCountStepper } from "./ui/ContractCountStepper";
import { ModalActions, ModalShell } from "./ui/ModalShell";
import "./contracts.css";

type Origin = "all" | "traffic" | "karrer";
type Preset = "today" | "7" | "30" | "month" | "all" | "custom";
type Grain = "day" | "week" | "month";

interface Report {
  range: { from: string; to: string; origin: Origin; today: string };
  cards: { signedToday: number; signedWeek: number; signedMonth: number; signedPeriod: number; signedClientsPeriod: number; sentPeriod: number; sentClientsPeriod: number; pendingContracts: number; pendingClients: number };
  daily: Array<{ day: string; signed: number; sent: number }>;
  weekly: Array<{ weekStart: string; signed: number; sent: number }>;
  monthly: Array<{ month: string; signed: number; sent: number }>;
  signed: Array<{ id: string; contactId: string | null; createdAt?: string; day: string; clientName: string; clientPhone: string | null; quantity: number; origin: "traffic" | "karrer"; byName: string | null; source: string }>;
  pending: Array<{ id: string; contactId: string | null; day: string; clientName: string; clientPhone: string | null; sent: number; signed: number; missing: number; origin: "traffic" | "karrer"; daysWaiting: number }>;
}

const REFRESH_MS = 30_000;
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function manausToday(): string { return new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10); }
function addDays(day: string, delta: number): string { return new Date(Date.parse(`${day}T12:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10); }
function br(day: string): string { const [, month, date] = day.split("-"); return `${date}/${month}`; }
function brFull(day: string): string { const [year, month, date] = day.split("-"); return `${date}/${month}/${year}`; }
function monthLabel(month: string): string { const [year, number] = month.split("-"); return `${MONTHS[Number(number) - 1]}/${year.slice(2)}`; }
function validReport(value: unknown): value is Report {
  const report = value as Partial<Report> | null;
  return Boolean(report && report.cards && Array.isArray(report.daily) && Array.isArray(report.weekly) && Array.isArray(report.monthly) && Array.isArray(report.signed) && Array.isArray(report.pending));
}

function rangeFor(preset: Preset, custom: { from: string; to: string }): { from: string; to: string } {
  const today = manausToday();
  if (preset === "today") return { from: today, to: today };
  if (preset === "7") return { from: addDays(today, -6), to: today };
  if (preset === "30") return { from: addDays(today, -29), to: today };
  if (preset === "month") return { from: `${today.slice(0, 7)}-01`, to: today };
  if (preset === "all") return { from: "2020-01-01", to: today };
  return custom.from && custom.to ? custom : { from: addDays(today, -29), to: today };
}

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= value) return step * magnitude;
  return value;
}

/** Barras agrupadas (assinados em verde, enviados em laranja). SVG puro: sem biblioteca, acompanha o tema pelas variáveis de cor. */
function BarChart({ points }: { points: Array<{ key: string; label: string; signed: number; sent: number }> }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 920; const height = 260; const left = 34; const bottom = 26; const top = 12; const innerW = width - left - 8; const innerH = height - top - bottom;
  const max = niceMax(Math.max(1, ...points.map((point) => Math.max(point.signed, point.sent))));
  const slot = innerW / Math.max(1, points.length);
  const barW = Math.max(2, Math.min(22, slot * 0.36));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => Math.round(max * fraction * 100) / 100);
  const labelEvery = Math.max(1, Math.ceil(points.length / 12));
  const active = hover !== null ? points[hover] : null;
  return <div className="contracts-chart">
    <div className="contracts-chart-tip" aria-live="polite">{active ? <><b>{active.label}</b><span className="signed"><i />Assinados: {active.signed}</span><span className="sent"><i />Enviados: {active.sent}</span></> : <span className="hint">Passe o mouse sobre uma barra para ver os números.</span>}</div>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Contratos assinados e enviados">
      {ticks.map((tick) => { const y = top + innerH - (tick / max) * innerH; return <g key={tick}><line x1={left} x2={width - 8} y1={y} y2={y} className="grid" /><text x={left - 6} y={y + 3} textAnchor="end" className="axis">{tick}</text></g>; })}
      {points.map((point, index) => {
        const x = left + slot * index + slot / 2;
        const signedH = (point.signed / max) * innerH; const sentH = (point.sent / max) * innerH;
        return <g key={point.key} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(index)} onBlur={() => setHover(null)} tabIndex={0} aria-label={`${point.label}: ${point.signed} assinados, ${point.sent} enviados`}>
          <rect x={x - slot / 2} y={top} width={slot} height={innerH} className="hit" />
          <rect x={x - barW - 1} y={top + innerH - signedH} width={barW} height={Math.max(signedH, point.signed ? 2 : 0)} rx="2" className="bar signed" />
          <rect x={x + 1} y={top + innerH - sentH} width={barW} height={Math.max(sentH, point.sent ? 2 : 0)} rx="2" className="bar sent" />
          {index % labelEvery === 0 && <text x={x} y={height - 8} textAnchor="middle" className="axis">{point.label}</text>}
        </g>;
      })}
    </svg>
    <div className="contracts-legend"><span className="signed"><i />Assinados</span><span className="sent"><i />Enviados</span></div>
  </div>;
}

function OriginBadge({ origin }: { origin: "traffic" | "karrer" }) {
  return <span className={`contracts-origin ${origin}`}>{origin === "traffic" ? "Tráfego" : "Karrer"}</span>;
}

export function ContractsPage() {
  const [preset, setPreset] = useState<Preset>("30");
  const [custom, setCustom] = useState({ from: addDays(manausToday(), -29), to: manausToday() });
  const [origin, setOrigin] = useState<Origin>("all");
  const [grain, setGrain] = useState<Grain>("day");
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const inFlight = useRef(false);
  const range = useMemo(() => rangeFor(preset, custom), [preset, custom]);

  const load = useCallback(async (quiet = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (!quiet) setLoading(true);
    try {
      const data = await api<unknown>(`/api/contracts/report?from=${range.from}&to=${range.to}&origin=${origin}${preset === "all" ? "&all=1" : ""}`);
      if (!validReport(data)) throw new Error("Resposta inesperada do relatório de contratos.");
      setReport(data); setError(""); setUpdatedAt(new Date());
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar os contratos."); }
    finally { inFlight.current = false; setLoading(false); }
  }, [range.from, range.to, origin, preset]);

  useEffect(() => { void load(); }, [load]);
  // Atualiza sozinho: a cada 30 s com a aba visível e assim que voltar para ela.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") void load(true); };
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [load]);

  const points = useMemo(() => {
    if (!report) return [];
    if (grain === "week") return report.weekly.map((item) => ({ key: item.weekStart, label: `sem. ${br(item.weekStart)}`, signed: item.signed, sent: item.sent }));
    if (grain === "month") return report.monthly.map((item) => ({ key: item.month, label: monthLabel(item.month), signed: item.signed, sent: item.sent }));
    return report.daily.map((item) => ({ key: item.day, label: br(item.day), signed: item.signed, sent: item.sent }));
  }, [report, grain]);
  const cards = report?.cards;
  const periodLabel = preset === "all" ? "todo o período" : `${brFull(range.from)} a ${brFull(range.to)}`;
  const [editing, setEditing] = useState<{ id: string; name: string; kind: "signed" | "sent"; quantity: number } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState("");
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [pdf, setPdf] = useState<ClientContractReport | null>(null);
  const finishPdf = useCallback(() => setPdf(null), []);
  const [overviewPdf, setOverviewPdf] = useState(false);
  const finishOverview = useCallback(() => setOverviewPdf(false), []);
  async function saveEdit() {
    if (!editing || editBusy) return;
    setEditBusy(true); setEditError("");
    try {
      await api(`/api/contracts/events/${editing.id}`, { method: "PATCH", body: JSON.stringify({ quantity: editing.quantity }) });
      setEditing(null);
      await load(true);
    } catch (reason) { setEditError(reason instanceof Error ? reason.message : "Não foi possível salvar a quantidade."); }
    finally { setEditBusy(false); }
  }
  async function openPdf(contactId: string | null) {
    if (!contactId || pdfBusy) return;
    setPdfBusy(contactId); setError("");
    try {
      const data = await api<ClientContractReport>(`/api/contracts/client/${contactId}`);
      if (!data || !data.contact || !data.contracts || !Array.isArray(data.processes)) throw new Error("Resposta inesperada do relatório do cliente.");
      setPdf(data);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível gerar o relatório do cliente."); }
    finally { setPdfBusy(null); }
  }

  return <section className="page contracts-page">
    <header className="contracts-hero">
      <div className="contracts-hero-main"><span className="contracts-hero-icon"><FileSignature size={26} /></span>
        <div><span className="eyebrow">Relatório</span><h1>Contratos</h1><p>Contratos <b>assinados</b> e <b>enviados</b>, por dia, semana e mês. Cada vez que a equipe marca o contrato no chat, ele entra aqui com a quantidade informada.</p></div></div>
      <div className="contracts-hero-actions"><small>{updatedAt ? `Atualizado às ${updatedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · automático` : "Carregando…"}</small>
        <div className="contracts-hero-buttons"><button className="primary" onClick={() => setOverviewPdf(true)} disabled={!report} title="Relatório geral em PDF com todos os contratos assinados, gráficos e comparativos"><FileText size={15} /> Relatório geral em PDF</button><button className="outline" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""} /> Atualizar</button></div></div>
    </header>

    <div className="contracts-filters" role="group" aria-label="Filtros">
      <div className="contracts-seg" role="group" aria-label="Período">
        {([["today", "Hoje"], ["7", "7 dias"], ["30", "30 dias"], ["month", "Este mês"], ["all", "Todo o período"], ["custom", "Período"]] as const).map(([value, label]) => <button type="button" key={value} className={preset === value ? "active" : ""} aria-pressed={preset === value} onClick={() => setPreset(value)}>{label}</button>)}
      </div>
      {preset === "custom" && <div className="contracts-dates"><label>De<input type="date" value={custom.from} max={custom.to} onChange={(event) => setCustom((current) => ({ ...current, from: event.target.value }))} /></label><label>Até<input type="date" value={custom.to} min={custom.from} max={manausToday()} onChange={(event) => setCustom((current) => ({ ...current, to: event.target.value }))} /></label></div>}
      <div className="contracts-seg" role="group" aria-label="Origem">
        {([["all", "Todas as origens"], ["traffic", "Tráfego"], ["karrer", "Karrer"]] as const).map(([value, label]) => <button type="button" key={value} className={origin === value ? "active" : ""} aria-pressed={origin === value} onClick={() => setOrigin(value)}>{label}</button>)}
      </div>
    </div>

    {error && <p className="contracts-error" role="alert">{error}</p>}
    {!report && loading && <div className="contracts-loading"><LoaderCircle className="spin" size={20} /> Carregando contratos…</div>}

    {report && cards && <>
      <div className="contracts-cards">
        <article className="contracts-card signed"><span><CheckCircle2 size={14} /> Assinados hoje</span><strong>{cards.signedToday}</strong><small>{brFull(report.range.today)}</small></article>
        <article className="contracts-card signed"><span><CalendarDays size={14} /> Assinados na semana</span><strong>{cards.signedWeek}</strong><small>segunda-feira até hoje</small></article>
        <article className="contracts-card signed"><span><CalendarDays size={14} /> Assinados no mês</span><strong>{cards.signedMonth}</strong><small>{monthLabel(report.range.today.slice(0, 7))}</small></article>
        <article className="contracts-card signed strong"><span><FileSignature size={14} /> Assinados no período</span><strong>{cards.signedPeriod}</strong><small>{cards.signedClientsPeriod} {cards.signedClientsPeriod === 1 ? "cliente" : "clientes"} · {periodLabel}</small></article>
        <article className="contracts-card sent"><span><Send size={14} /> Enviados no período</span><strong>{cards.sentPeriod}</strong><small>{cards.sentClientsPeriod} {cards.sentClientsPeriod === 1 ? "cliente" : "clientes"} · {periodLabel}</small></article>
        <article className="contracts-card pending"><span><Hourglass size={14} /> Enviados, sem assinar</span><strong>{cards.pendingContracts}</strong><small>{cards.pendingClients} {cards.pendingClients === 1 ? "cliente aguardando" : "clientes aguardando"} · hoje</small></article>
      </div>

      <article className="contracts-panel">
        <header><div><h2>Evolução</h2><p>{grain === "month" ? "Últimos 12 meses" : periodLabel}</p></div>
          <div className="contracts-seg small" role="group" aria-label="Agrupar por">
            {([["day", "Por dia"], ["week", "Por semana"], ["month", "Por mês"]] as const).map(([value, label]) => <button type="button" key={value} className={grain === value ? "active" : ""} aria-pressed={grain === value} onClick={() => setGrain(value)}>{label}</button>)}
          </div></header>
        <BarChart points={points} />
      </article>

      <div className="contracts-tables">
        <article className="contracts-panel">
          <header><div><h2>Enviados e ainda não assinados</h2><p>Contratos enviados menos os assinados, por cliente (situação de hoje).</p></div></header>
          {report.pending.length === 0 ? <p className="contracts-empty">Nenhum contrato aguardando assinatura.</p> : <div className="contracts-table-wrap"><table className="contracts-table"><thead><tr><th>Cliente</th><th>Enviados</th><th>Assinados</th><th>Faltam</th><th>Desde</th><th>Origem</th><th></th></tr></thead>
            <tbody>{report.pending.map((item) => <tr key={item.id}><td><strong>{item.clientName}</strong></td><td>{item.sent}</td><td>{item.signed}</td><td><b className="missing">{item.missing}</b></td><td>{brFull(item.day)}<small>{item.daysWaiting === 0 ? "hoje" : `há ${item.daysWaiting} ${item.daysWaiting === 1 ? "dia" : "dias"}`}</small></td><td><OriginBadge origin={item.origin} /></td><td><div className="contracts-row-actions"><button type="button" title="Corrigir a quantidade de contratos enviados" onClick={() => { setEditError(""); setEditing({ id: item.id, name: item.clientName, kind: "sent", quantity: item.sent }); }}><Pencil size={12} /> Editar</button><button type="button" title="Relatório em PDF para o cliente" disabled={pdfBusy === item.contactId} onClick={() => void openPdf(item.contactId)}>{pdfBusy === item.contactId ? <LoaderCircle className="spin" size={12} /> : <FileText size={12} />} PDF</button></div></td></tr>)}</tbody></table></div>}
        </article>
        <article className="contracts-panel">
          <header><div><h2>Contratos assinados no período</h2><p>{report.signed.length === 0 ? "Nenhum contrato assinado neste período." : `${report.signed.length} ${report.signed.length === 1 ? "cliente" : "clientes"}, do mais recente ao mais antigo.`}</p></div></header>
          {report.signed.length > 0 && <div className="contracts-table-wrap"><table className="contracts-table"><thead><tr><th>Data</th><th>Cliente</th><th>Contratos</th><th>Origem</th><th>Marcado por</th><th></th></tr></thead>
            <tbody>{report.signed.map((item) => <tr key={item.id}><td>{brFull(item.day)}</td><td><strong>{item.clientName}</strong></td><td><b>{item.quantity}</b></td><td><OriginBadge origin={item.origin} /></td><td>{item.source === "backfill" ? <em>Histórico anterior</em> : item.byName ?? "—"}</td><td><div className="contracts-row-actions"><button type="button" title="Corrigir a quantidade de contratos assinados" onClick={() => { setEditError(""); setEditing({ id: item.id, name: item.clientName, kind: "signed", quantity: item.quantity }); }}><Pencil size={12} /> Editar</button><button type="button" title="Relatório em PDF para o cliente" disabled={pdfBusy === item.contactId} onClick={() => void openPdf(item.contactId)}>{pdfBusy === item.contactId ? <LoaderCircle className="spin" size={12} /> : <FileText size={12} />} PDF</button></div></td></tr>)}</tbody></table></div>}
        </article>
      </div>
    </>}
    {editing && <ModalShell title={editing.kind === "signed" ? "Contratos assinados" : "Contratos enviados"} subtitle={editing.name} icon={<FileSignature size={20} />} onClose={() => { if (!editBusy) setEditing(null); }}>
      <div className="contract-count-modal"><p className="contracts-modal-note">Informe <b>quantos contratos</b> este cliente {editing.kind === "signed" ? "assinou" : "recebeu"}. O número substitui o atual e atualiza os cartões e gráficos.</p>
        <ContractCountStepper value={editing.quantity} onChange={(quantity) => setEditing((current) => current ? { ...current, quantity } : current)} disabled={editBusy} />
        {editError && <p className="contracts-error" role="alert">{editError}</p>}
        <ModalActions><button type="button" className="outline" onClick={() => setEditing(null)} disabled={editBusy}>Cancelar</button><button type="button" className="primary" onClick={() => void saveEdit()} disabled={editBusy}>{editBusy ? "Salvando…" : "Salvar"}</button></ModalActions></div>
    </ModalShell>}
    {pdf && <ContractClientPdf report={pdf} onDone={finishPdf} />}
    {overviewPdf && report && <ContractsOverviewPdf report={report} preset={preset} onDone={finishOverview} />}
  </section>;
}
