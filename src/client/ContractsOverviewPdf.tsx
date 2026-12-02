import { useEffect, useMemo } from "react";
import { printLight } from "./theme";
import { createPortal } from "react-dom";

export interface OverviewReport {
  range: { from: string; to: string; origin: "all" | "traffic" | "karrer"; today: string };
  cards: { signedPeriod: number; signedClientsPeriod: number; sentPeriod: number; sentClientsPeriod: number; pendingContracts: number; pendingClients: number };
  daily: Array<{ day: string; signed: number; sent: number }>;
  weekly: Array<{ weekStart: string; signed: number; sent: number }>;
  monthly: Array<{ month: string; signed: number; sent: number }>;
  signed: Array<{ id: string; createdAt?: string; day: string; clientName: string; quantity: number; origin: "traffic" | "karrer"; byName: string | null; source: string }>;
  pending: Array<{ id: string; day: string; clientName: string; sent: number; signed: number; missing: number; origin: "traffic" | "karrer"; daysWaiting: number }>;
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const GREEN = "#3e8f4f"; const RED = "#b04545"; const GOLD = "#c9972f";

function brFull(day: string): string { const [year, month, date] = day.split("-"); return `${date}/${month}/${year}`; }
function brShort(day: string): string { const [, month, date] = day.split("-"); return `${date}/${month}`; }
function monthName(month: string): string { const [year, number] = month.split("-"); return `${MONTHS[Number(number) - 1]}/${year}`; }
function monthShort(month: string): string { const [year, number] = month.split("-"); return `${MONTHS[Number(number) - 1].slice(0, 3)}/${year.slice(2)}`; }
function weekday(day: string): number { return new Date(`${day}T12:00:00Z`).getUTCDay(); }
/** Data e hora de Manaus (UTC−4) a partir do instante gravado em UTC. */
function manausStamp(iso: string | undefined, fallbackDay: string): { date: string; time: string } {
  if (!iso) return { date: brFull(fallbackDay), time: "—" };
  const local = new Date(new Date(iso).getTime() - 4 * 3_600_000).toISOString();
  return { date: brFull(local.slice(0, 10)), time: local.slice(11, 16) };
}
function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= value) return step * magnitude;
  return value;
}

/** Gráfico de barras para impressão (cores fixas, legível em papel). Rótulos de valor sobre as barras quando há poucas. */
function PrintBars({ points, color, highlight }: { points: Array<{ label: string; value: number }>; color: string; highlight?: { max?: boolean; min?: boolean } }) {
  const width = 700; const height = 190; const left = 28; const bottom = 24; const top = 16; const innerW = width - left - 6; const innerH = height - top - bottom;
  const max = niceMax(Math.max(1, ...points.map((point) => point.value)));
  const slot = innerW / Math.max(1, points.length);
  const barW = Math.max(2, Math.min(26, slot * 0.62));
  const labelEvery = Math.max(1, Math.ceil(points.length / 14));
  const values = points.map((point) => point.value);
  const peak = Math.max(...values, 0);
  const low = Math.min(...values.filter((value) => value > 0), Infinity);
  const showValues = points.length <= 31;
  return <svg viewBox={`0 0 ${width} ${height}`} className="cop-chart" role="img">
    {[0, 0.5, 1].map((fraction) => { const y = top + innerH - fraction * innerH; return <g key={fraction}><line x1={left} x2={width - 6} y1={y} y2={y} stroke="#e3dacb" strokeWidth="1" /><text x={left - 5} y={y + 3} textAnchor="end" fontSize="8" fill="#8a7c69">{Math.round(max * fraction * 10) / 10}</text></g>; })}
    {points.map((point, index) => {
      const x = left + slot * index + slot / 2; const h = (point.value / max) * innerH;
      const fill = highlight?.max && point.value === peak && peak > 0 ? GOLD : highlight?.min && point.value === low ? RED : color;
      return <g key={`${point.label}-${index}`}>
        <rect x={x - barW / 2} y={top + innerH - h} width={barW} height={Math.max(h, point.value ? 1.5 : 0)} rx="1.5" fill={fill} />
        {(showValues || point.value === peak) && point.value > 0 && <text x={x} y={top + innerH - h - 3} textAnchor="middle" fontSize="8" fontWeight="700" fill="#2b2522">{point.value}</text>}
        {index % labelEvery === 0 && <text x={x} y={height - 8} textAnchor="middle" fontSize="7.5" fill="#6b6055">{point.label}</text>}
      </g>;
    })}
  </svg>;
}

/**
 * Relatório geral em PDF (todos os contratos assinados + análise de crescimento e queda). Oculto na tela; aparece só na impressão
 * ("Salvar como PDF"). Usa o que já está carregado na página (período e origem escolhidos).
 */
export function ContractsOverviewPdf({ report, preset, onDone }: { report: OverviewReport; preset: string; onDone: () => void }) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `Relatorio geral de contratos - ${brFull(report.range.today)}`;
    const finish = () => onDone();
    window.addEventListener("afterprint", finish);
    const frame = requestAnimationFrame(() => printLight());
    return () => { cancelAnimationFrame(frame); window.removeEventListener("afterprint", finish); document.title = previousTitle; };
  }, [report, onDone]);

  const stats = useMemo(() => {
    const total = report.cards.signedPeriod;
    const days = report.daily;
    const active = days.filter((item) => item.signed > 0);
    const byDay = [...active].sort((a, b) => b.signed - a.signed || b.day.localeCompare(a.day));
    const quiet = [...active].sort((a, b) => a.signed - b.signed || a.day.localeCompare(b.day));
    const zeroDays = days.length - active.length;
    const weekdayTotals = WEEKDAYS.map((name, index) => ({ name, value: days.filter((item) => weekday(item.day) === index).reduce((sum, item) => sum + item.signed, 0) }));
    const firstMonth = report.monthly.findIndex((item) => item.signed > 0 || item.sent > 0);
    const months = firstMonth < 0 ? [] : report.monthly.slice(firstMonth);
    const monthRows = months.map((item, index) => {
      const previous = index > 0 ? months[index - 1].signed : null;
      const change = previous === null ? null : previous === 0 ? (item.signed > 0 ? null : 0) : Math.round(((item.signed - previous) / previous) * 100);
      return { ...item, change, partial: item.month === report.range.today.slice(0, 7) };
    });
    const closed = monthRows.filter((item) => !item.partial);
    const bestMonth = [...(closed.length ? closed : monthRows)].sort((a, b) => b.signed - a.signed)[0] ?? null;
    const worstMonth = [...(closed.length ? closed : monthRows)].sort((a, b) => a.signed - b.signed)[0] ?? null;
    const weeks = report.weekly;
    return { total, active, byDay, quiet, zeroDays, weekdayTotals, monthRows, bestMonth, worstMonth, weeks, average: days.length ? total / days.length : 0, averageActive: active.length ? total / active.length : 0 };
  }, [report]);

  const rows = useMemo(() => [...report.signed].sort((a, b) => (a.createdAt ?? a.day).localeCompare(b.createdAt ?? b.day)), [report.signed]);
  const generated = new Date();
  const originLabel = report.range.origin === "traffic" ? "Tráfego" : report.range.origin === "karrer" ? "Karrer" : "Todas as origens";
  const periodLabel = preset === "all" ? `Todo o período (${brFull(report.range.from)} a ${brFull(report.range.to)})` : `${brFull(report.range.from)} a ${brFull(report.range.to)}`;
  const peakDay = stats.byDay[0];

  return createPortal(<div className="contracts-overview-print" aria-hidden="true">
    <header className="cop-head">
      <div className="cop-brand"><img src="/karrer-logo.png" alt="" /><div><strong>Karrer &amp; Advogados</strong><span>Relatório geral de contratos</span></div></div>
      <div className="cop-date">Emitido em {generated.toLocaleDateString("pt-BR")}<br />às {generated.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</div>
    </header>
    <p className="cop-scope"><b>Período:</b> {periodLabel} · <b>Origem:</b> {originLabel}</p>

    <section className="cop-kpis">
      <div><strong>{stats.total}</strong><span>Contratos assinados</span></div>
      <div><strong>{report.cards.signedClientsPeriod}</strong><span>Clientes</span></div>
      <div><strong>{stats.averageActive.toFixed(1).replace(".", ",")}</strong><span>Média por dia com contrato</span></div>
      <div><strong>{peakDay ? peakDay.signed : 0}</strong><span>Recorde em um dia{peakDay ? ` (${brShort(peakDay.day)})` : ""}</span></div>
      <div><strong>{report.cards.sentPeriod}</strong><span>Contratos enviados</span></div>
      <div><strong>{report.cards.pendingContracts}</strong><span>Enviados, sem assinar</span></div>
    </section>

    <section className="cop-block">
      <h2>1. Contratos assinados por dia</h2>
      <p className="cop-note">Em dourado, o dia de maior movimento; em vermelho, os dias de menor movimento (com pelo menos um contrato). {stats.zeroDays} {stats.zeroDays === 1 ? "dia" : "dias"} do período {stats.zeroDays === 1 ? "não teve" : "não tiveram"} nenhum contrato assinado.</p>
      <PrintBars points={report.daily.map((item) => ({ label: brShort(item.day), value: item.signed }))} color={GREEN} highlight={{ max: true, min: true }} />
      <div className="cop-two">
        <div><h3>Dias com mais contratos</h3><table className="cop-table"><thead><tr><th>Data</th><th>Dia</th><th>Contratos</th></tr></thead><tbody>
          {stats.byDay.slice(0, 7).map((item) => <tr key={item.day}><td>{brFull(item.day)}</td><td>{WEEKDAYS[weekday(item.day)]}</td><td><b className="up">{item.signed}</b></td></tr>)}
          {stats.byDay.length === 0 && <tr><td colSpan={3}>Nenhum contrato no período.</td></tr>}</tbody></table></div>
        <div><h3>Dias com menos contratos</h3><table className="cop-table"><thead><tr><th>Data</th><th>Dia</th><th>Contratos</th></tr></thead><tbody>
          {stats.quiet.slice(0, 7).map((item) => <tr key={item.day}><td>{brFull(item.day)}</td><td>{WEEKDAYS[weekday(item.day)]}</td><td><b className="down">{item.signed}</b></td></tr>)}
          {stats.quiet.length === 0 && <tr><td colSpan={3}>Nenhum contrato no período.</td></tr>}</tbody></table></div>
      </div>
    </section>

    <section className="cop-block">
      <h2>2. Por dia da semana</h2>
      <p className="cop-note">Soma dos contratos assinados em cada dia da semana, no período do relatório.</p>
      <PrintBars points={stats.weekdayTotals.map((item) => ({ label: item.name, value: item.value }))} color={GOLD} highlight={{ max: false, min: false }} />
    </section>

    <section className="cop-block">
      <h2>3. Por semana</h2>
      <PrintBars points={stats.weeks.map((item) => ({ label: `sem. ${brShort(item.weekStart)}`, value: item.signed }))} color={GREEN} highlight={{ max: true, min: true }} />
    </section>

    <section className="cop-block cop-break">
      <h2>4. Por mês — crescimento e queda</h2>
      <PrintBars points={stats.monthRows.map((item) => ({ label: monthShort(item.month), value: item.signed }))} color={GREEN} highlight={{ max: true, min: true }} />
      <table className="cop-table"><thead><tr><th>Mês</th><th>Assinados</th><th>Enviados</th><th>Variação sobre o mês anterior</th></tr></thead><tbody>
        {stats.monthRows.map((item) => <tr key={item.month}><td>{monthName(item.month)}{item.partial ? " (em andamento)" : ""}</td><td><b>{item.signed}</b></td><td>{item.sent}</td>
          <td>{item.change === null ? "—" : item.change > 0 ? <span className="up">▲ +{item.change}%</span> : item.change < 0 ? <span className="down">▼ {item.change}%</span> : <span>= sem variação</span>}</td></tr>)}
        {stats.monthRows.length === 0 && <tr><td colSpan={4}>Sem dados mensais.</td></tr>}</tbody></table>
      {stats.bestMonth && stats.worstMonth && stats.monthRows.length > 1 && <p className="cop-note">Melhor mês (fechado): <b>{monthName(stats.bestMonth.month)}</b>, com {stats.bestMonth.signed} {stats.bestMonth.signed === 1 ? "contrato" : "contratos"}. Menor mês (fechado): <b>{monthName(stats.worstMonth.month)}</b>, com {stats.worstMonth.signed}. A comparação com o mês em andamento é parcial.</p>}
    </section>

    {report.pending.length > 0 && <section className="cop-block">
      <h2>5. Enviados e ainda não assinados</h2>
      <table className="cop-table"><thead><tr><th>Cliente</th><th>Enviados</th><th>Assinados</th><th>Faltam</th><th>Desde</th></tr></thead><tbody>
        {report.pending.map((item) => <tr key={item.id}><td>{item.clientName}</td><td>{item.sent}</td><td>{item.signed}</td><td><b className="down">{item.missing}</b></td><td>{brFull(item.day)} · há {item.daysWaiting} {item.daysWaiting === 1 ? "dia" : "dias"}</td></tr>)}</tbody></table>
    </section>}

    <section className="cop-block cop-list">
      <h2>{report.pending.length > 0 ? "6" : "5"}. Todos os contratos assinados</h2>
      <p className="cop-note">{rows.length} {rows.length === 1 ? "cliente" : "clientes"} · {stats.total} {stats.total === 1 ? "contrato" : "contratos"}. Data e horário no fuso de Manaus; do mais antigo ao mais recente. Contratos anteriores ao registro por quantidade constam com 1 contrato.</p>
      <table className="cop-table cop-rows"><thead><tr><th>#</th><th>Data</th><th>Horário</th><th>Cliente</th><th>Contratos</th><th>Origem</th><th>Marcado por</th></tr></thead><tbody>
        {rows.map((item, index) => { const stamp = manausStamp(item.createdAt, item.day); return <tr key={item.id}><td>{index + 1}</td><td>{stamp.date}</td><td>{stamp.time}</td><td><strong>{item.clientName}</strong></td><td><b>{item.quantity}</b></td><td>{item.origin === "traffic" ? "Tráfego" : "Karrer"}</td><td>{item.source === "backfill" ? "Histórico" : item.byName ?? "—"}</td></tr>; })}
        {rows.length === 0 && <tr><td colSpan={7}>Nenhum contrato assinado no período.</td></tr>}</tbody>
        {rows.length > 0 && <tfoot><tr><td colSpan={4}>Total</td><td><b>{stats.total}</b></td><td colSpan={2}></td></tr></tfoot>}</table>
    </section>
    <footer className="cop-foot">Relatório gerado pelo Sistema Karrer com os contratos registrados até a data de emissão.</footer>
  </div>, document.body);
}
