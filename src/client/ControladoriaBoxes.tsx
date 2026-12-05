import { AlertTriangle, ArrowRightLeft, Bell, BellOff, CalendarClock, CircleAlert, ExternalLink, Landmark, ListTodo, LoaderCircle, MessageSquare, Newspaper, RefreshCw, User } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BOX_GROUPS, BOX_LABELS } from "../shared/boxes";
import { api } from "./api";
import { formatCnj, isoLabel, Pager } from "./controladoria-shared";

interface BoxItem { id: string; code: string; title: string; cnj: string | null; autoBox: string | null; confidence: string | null; source: string | null; date: string | null; evidence: string | null; manualBox: string | null; movedAt: string | null; movedBy: string | null; responsible: string | null; box: string; court?: string | null; comarca?: string | null; clients?: string | null; openTasks?: number; nextTask?: string | null; nextTaskOwner?: string | null; publications?: number; lastEvent?: string | null; lastEventOn?: string | null; lastEventSource?: string | null }
interface BoxesData {
  totals: Record<string, number>; total: number; referrals: number; updatedAt: string | null; classified: number;
  owners: Array<{ box: string; userId: string }>; users: Array<{ id: string; name: string }>;
  list: { box: string; page: number; limit: number; total: number; items: BoxItem[]; referrals: Array<{ id: string; name: string | null; createdAt: string }> } | null;
}
const CONFIDENCE: Record<string, string> = { confirmado: "Confirmado", provavel: "Provável", nenhuma: "Sem prova" };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
const daysSince = (date: string): number => Math.max(0, Math.floor((Date.now() - Date.parse(`${date}T12:00:00Z`)) / 86_400_000));

function ProcessCard({ item, onMove, onOpen }: { item: BoxItem; onMove: (box: string) => void; onOpen?: (id: string) => void }) {
  const manual = item.manualBox === item.box && Boolean(item.movedAt);
  const level = manual ? "manual" : item.confidence ?? "nenhuma";
  const age = item.date ? daysSince(item.date) : null;
  const [first, ...rest] = item.title.split(/\s+x\s+/i);
  const where = [item.court, item.comarca].filter(Boolean).join(" · ");
  return <article className={`boxes-item level-${level}`}>
    <span className="boxes-avatar" aria-hidden="true">{initials(item.clients?.split(",")[0] || first)}</span>
    <div className="boxes-item-body">
      <header><strong>{first}{rest.length > 0 && <span className="versus"> × {rest.join(" × ")}</span>}</strong>
        <em className={`boxes-badge is-${level}`}>{manual ? "Movido à mão" : CONFIDENCE[level]}</em></header>
      <div className="boxes-pills"><span className="code">{item.code}</span><span>{formatCnj(item.cnj)}</span>
        {where && <span><Landmark size={11} /> {where}</span>}
        <span className={item.responsible ? "" : "missing"}><User size={11} /> {item.responsible ?? "Sem responsável"}</span>
        {Boolean(item.publications) && <span><Newspaper size={11} /> {item.publications} {item.publications === 1 ? "intimação" : "intimações"}</span>}
        {age !== null && <span className={age > 90 ? "old" : ""}><CalendarClock size={11} /> {age === 0 ? "hoje" : `há ${age} ${age === 1 ? "dia" : "dias"}`}</span>}</div>
      {manual ? <p className="boxes-proof">Colocado nesta caixa{item.movedBy ? ` por ${item.movedBy}` : ""} em {isoLabel(item.movedAt!.slice(0, 10))}.</p>
        : item.evidence ? <p className="boxes-proof"><b>{item.source ?? "Fonte"}{item.date ? ` · ${isoLabel(item.date)}` : ""}</b>“{item.evidence.slice(0, 220)}”</p>
        : <p className="boxes-proof"><CircleAlert size={12} /> Sem informação do tribunal que permita concluir.</p>}
      {item.lastEvent && item.lastEventOn && <p className="boxes-last"><Landmark size={12} /> <span><b>Último registro no tribunal:</b> {item.lastEvent} · {isoLabel(item.lastEventOn)} ({item.lastEventSource})</span></p>}
      {item.manualBox && item.manualBox !== item.box && <p className="boxes-warn"><AlertTriangle size={12} /> O tribunal trouxe novidade depois da movimentação manual ({BOX_LABELS[item.manualBox]}).</p>}
      <footer>
        {item.openTasks ? <span className="boxes-task"><ListTodo size={12} /> {item.openTasks} {item.openTasks === 1 ? "tarefa aberta" : "tarefas abertas"}{item.nextTask ? ` · ${item.nextTask.slice(0, 60)}` : ""}{item.nextTaskOwner ? ` (${item.nextTaskOwner.split(" ")[0]})` : ""}</span>
          : <span className="boxes-task none"><CircleAlert size={12} /> Sem tarefa aberta</span>}
        <div className="boxes-item-actions">
          <label><ArrowRightLeft size={13} /><select aria-label={`Mover ${item.code}`} value="" onChange={(event) => event.target.value && onMove(event.target.value)}>
            <option value="">Mover para...</option>{BOX_GROUPS.map((entry) => <optgroup key={entry.key} label={entry.label}>{entry.boxes.filter(([key]) => key !== item.box).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup>)}</select></label>
          {onOpen && <button type="button" onClick={() => onOpen(item.id)}><ExternalLink size={13} /> Abrir processo</button>}
        </div>
      </footer>
    </div>
  </article>;
}

/** Recalcula situação e caixa de todos os processos, em lotes pequenos para não pesar no servidor. */
export async function classifyAllProcesses(onProgress: (text: string) => void): Promise<void> {
  let since: string | undefined;
  let done = 0;
  for (let round = 0; round < 60; round += 1) {
    const result: { processed: number; remaining: number; since: string } = await api("/api/controladoria/diagnosis/run", { method: "POST", body: JSON.stringify({ since }) });
    if (typeof result?.remaining !== "number") throw new Error("Resposta inesperada ao classificar.");
    since = result.since; done += result.processed;
    onProgress(`Consultando os dados... ${done} de ${done + result.remaining}`);
    if (!result.remaining || !result.processed) break;
  }
}

export function BoxesTab({ onOpenProcess, reloadKey = 0 }: { onOpenProcess?: (processId: string) => void; reloadKey?: number }) {
  const [data, setData] = useState<BoxesData | null>(null);
  const [box, setBox] = useState("");
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [onlyOld, setOnlyOld] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const params = new URLSearchParams();
      if (box) { params.set("box", box); params.set("page", String(page + 1)); if (query.trim()) params.set("q", query.trim()); if (box === "sem_dados" && onlyOld) params.set("old", "1"); }
      const result = await api<BoxesData>(`/api/controladoria/boxes?${params.toString()}`);
      if (current !== sequence.current) return;
      if (!result?.totals || !Array.isArray(result.users)) throw new Error("Resposta inesperada das Caixas.");
      setData(result); setError("");
    } catch (reason) { if (current === sequence.current) setError(reason instanceof Error ? reason.message : "Não foi possível carregar as caixas."); }
  }, [box, page, query, onlyOld, reloadKey]);
  useEffect(() => { void load(); }, [load]);

  const send = async (path: string, body: unknown) => {
    try { await api(path, { method: "POST", body: JSON.stringify(body) }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível salvar."); }
  };
  const update = async () => {
    setBusy(true);
    try { await classifyAllProcesses(setProgress); setProgress("Caixas atualizadas."); await load(); }
    catch (reason) { setProgress(reason instanceof Error ? reason.message : "Não foi possível atualizar."); }
    finally { setBusy(false); }
  };
  const exportList = async () => {
    try {
      const params = new URLSearchParams({ box, export: "1" });
      if (onlyOld) params.set("old", "1");
      if (query.trim()) params.set("q", query.trim());
      const result = await api<{ rows: Array<Record<string, string | null>> }>(`/api/controladoria/boxes?${params.toString()}`);
      if (!Array.isArray(result?.rows)) throw new Error("Resposta inesperada ao exportar.");
      // Célula começando com = + - @ vira fórmula na planilha: neutraliza com apóstrofo.
      const cell = (value: string | null) => `"${String(value ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
      const lines = [["Código", "Processo", "Número CNJ", "Ano", "Tribunal", "Comarca", "Responsável", "Situação conferida (preencher)"], ...result.rows.map((row) => [row.code, row.title, row.cnj, row.year, row.court, row.comarca, row.responsible, ""])];
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(["\uFEFF" + lines.map((line) => line.map(cell).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
      link.download = `processos-${box}${onlyOld ? "-ate-2019" : ""}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível exportar."); }
  };
  const ownerOf = (key: string) => data?.owners.find((entry) => entry.box === key)?.userId ?? "";
  const ownerName = (key: string) => data?.users.find((user) => user.id === ownerOf(key))?.name;
  const list = data?.list?.box === box ? data.list : null;

  return <div id="controladoria-panel" role="tabpanel" className="controladoria-tab-body" aria-label="Caixas">
    <header className="boxes-head"><div><span className="eyebrow">Caixas</span><h2>Onde está cada processo</h2></div>
      <p>{data ? `${data.total.toLocaleString("pt-BR")} itens. ` : ""}Clique numa caixa para ver a lista e mover. Mudar de caixa nunca dá prazo por cumprido.
        <br />{data?.updatedAt ? `Dados do tribunal lidos até ${new Date(data.updatedAt).toLocaleString("pt-BR", { timeZone: "America/Manaus", dateStyle: "short", timeStyle: "short" })}.` : "Ainda não classificado."}</p>
      <button type="button" className="outline" disabled={busy} onClick={() => void update()}><RefreshCw size={13} className={busy ? "spin" : ""} /> Atualizar agora</button>
    </header>
    {progress && <p className="boxes-progress" role="status">{progress}</p>}
    {error && <div className="client-notice error" role="alert">{error}</div>}
    {!data && !error && <p className="controladoria-empty"><LoaderCircle className="spin" size={16} /> Carregando...</p>}
    {data && BOX_GROUPS.map((group) => <section key={group.key} className="card boxes-group" aria-label={group.label}>
      <h3>{group.label} <b>{group.boxes.reduce((sum, [key]) => sum + (data.totals[key] ?? 0), 0)}</b></h3>
      <div className="boxes-grid">{group.boxes.map(([key, label]) => <button type="button" key={key} aria-pressed={box === key} className={`box-card${box === key ? " active" : ""}`} onClick={() => { setBox(box === key ? "" : key); setPage(0); setQuery(""); }}>
        <span>{label}</span><strong>{data.totals[key] ?? 0}</strong><small className={ownerName(key) ? "owned" : ""}>{ownerName(key) ?? "sem responsável padrão"}</small></button>)}</div>
      {group.boxes.some(([key]) => key === box) && <div className="boxes-list" role="region" aria-label={`Processos em ${BOX_LABELS[box]}`}>
        <div className="boxes-list-head"><strong>{BOX_LABELS[box]}</strong>
          <label>Responsável padrão <select aria-label="Responsável padrão" value={ownerOf(box)} onChange={(event) => void send("/api/controladoria/boxes/owner", { box, userId: event.target.value })}><option value="">Sem responsável</option>{data.users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
          <input aria-label="Buscar processo na caixa" placeholder="Buscar nome, código ou número" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
          {box === "sem_dados" && <label><input type="checkbox" checked={onlyOld} onChange={(event) => { setOnlyOld(event.target.checked); setPage(0); }} /> Só até 2019</label>}
          <button type="button" className="outline" onClick={() => void exportList()}>Baixar planilha</button></div>
        {!list ? <p className="controladoria-empty"><LoaderCircle className="spin" size={14} /> Carregando...</p> : <>
          {list.referrals.length > 0 && <ul className="boxes-referrals">{list.referrals.map((item) => <li key={item.id}><b>{item.name ?? "Cliente"}</b> <small>contrato no Jurídico desde {isoLabel(item.createdAt.slice(0, 10))}, aguardando protocolo</small></li>)}</ul>}
          {list.items.length === 0 && list.referrals.length === 0 && <p className="controladoria-empty">Nenhum processo nesta caixa.</p>}
          {list.items.map((item) => <ProcessCard key={item.id} item={item} onOpen={onOpenProcess} onMove={(target) => void send("/api/controladoria/boxes/move", { processId: item.id, box: target })} />)}
          <Pager page={page} total={list.total} size={list.limit} onPage={setPage} />
        </>}
      </div>}
    </section>)}
  </div>;
}

interface ChargeData { enabled: boolean; lastDay: string | null; charges: Array<{ userId: string; name: string; total: number; message: string; tasks?: Array<{ title: string; code: string | null; due: string; daysLate: number }> }> }

export function ChargeTab({ canToggle }: { canToggle?: boolean }) {
  const [data, setData] = useState<ChargeData | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await api<ChargeData>("/api/controladoria/charge");
      if (!result || !Array.isArray(result.charges)) throw new Error("Resposta inesperada da cobrança.");
      setData(result); setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar a cobrança."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const toggle = async (enabled: boolean) => {
    try { await api("/api/controladoria/charge", { method: "POST", body: JSON.stringify({ enabled }) }); setConfirming(false); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível salvar."); }
  };
  const late = data?.charges.flatMap((charge) => charge.tasks ?? []) ?? [];
  return <div id="controladoria-panel" role="tabpanel" className="controladoria-tab-body" aria-label="Painel">
    <div className={`card charge-hero${data?.enabled ? " on" : ""}`}>
      <span className="charge-hero-icon" aria-hidden="true">{data?.enabled ? <Bell size={22} /> : <BellOff size={22} />}</span>
      <div><h3>Cobrança da equipe no chat interno <em>{data?.enabled ? "Ligada" : "Desligada"}</em></h3>
        <p>Em dia útil, a partir das 8h30, a Controladoria manda uma mensagem por pessoa com as tarefas atrasadas dela, marcando o responsável.</p></div>
      {canToggle && data && (data.enabled ? <button type="button" className="outline" onClick={() => void toggle(false)}>Desligar cobrança</button>
        : confirming ? <div className="boxes-confirm"><span>As mensagens passarão a ser enviadas à equipe automaticamente. Ligar?</span><button type="button" className="primary" onClick={() => void toggle(true)}>Sim, ligar</button><button type="button" className="outline" onClick={() => setConfirming(false)}>Cancelar</button></div>
        : <button type="button" className="primary" onClick={() => setConfirming(true)}>Ligar cobrança</button>)}
    </div>
    {error && <div className="client-notice error" role="alert">{error}</div>}
    {data && <div className="charge-kpis">
      <div><span>Tarefas atrasadas</span><strong>{late.length || data.charges.reduce((sum, charge) => sum + charge.total, 0)}</strong></div>
      <div><span>Pessoas a cobrar</span><strong>{data.charges.length}</strong></div>
      <div><span>Maior atraso</span><strong>{late.length ? Math.max(...late.map((task) => task.daysLate)) : 0}<small> dias</small></strong></div>
    </div>}
    {data?.charges.length === 0 && <p className="controladoria-empty">Nenhuma tarefa atrasada hoje.</p>}
    <div className="charge-grid">{data?.charges.map((charge) => <article key={charge.userId} className="card charge-card">
      <header><span className="boxes-avatar" aria-hidden="true">{initials(charge.name)}</span><div><strong>{charge.name}</strong><small>{charge.total} {charge.total === 1 ? "tarefa atrasada" : "tarefas atrasadas"}</small></div><b>{charge.total}</b></header>
      <ul>{(charge.tasks ?? []).map((task, index) => <li key={index}><span className={task.daysLate > 7 ? "days high" : "days"}>{task.daysLate}<small>{task.daysLate === 1 ? "dia" : "dias"}</small></span>
        <div><strong>{task.title}</strong><small>{task.code ? `${task.code} · ` : ""}venceu em {isoLabel(task.due)}</small></div></li>)}</ul>
      <details><summary><MessageSquare size={13} /> Ver a mensagem que será enviada</summary><pre>{charge.message}</pre></details>
    </article>)}</div>
  </div>;
}
