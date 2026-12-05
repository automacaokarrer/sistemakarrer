import { LoaderCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BOX_GROUPS, BOX_LABELS } from "../shared/boxes";
import { api } from "./api";
import { formatCnj, isoLabel, Pager } from "./controladoria-shared";

interface BoxItem { id: string; code: string; title: string; cnj: string | null; autoBox: string | null; confidence: string | null; source: string | null; date: string | null; evidence: string | null; manualBox: string | null; movedAt: string | null; movedBy: string | null; responsible: string | null; box: string }
interface BoxesData {
  totals: Record<string, number>; total: number; referrals: number; updatedAt: string | null; classified: number;
  owners: Array<{ box: string; userId: string }>; users: Array<{ id: string; name: string }>;
  list: { box: string; page: number; limit: number; total: number; items: BoxItem[]; referrals: Array<{ id: string; name: string | null; createdAt: string }> } | null;
}
const CONFIDENCE: Record<string, string> = { confirmado: "Confirmado", provavel: "Provável", nenhuma: "Sem prova" };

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
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const params = new URLSearchParams();
      if (box) { params.set("box", box); params.set("page", String(page + 1)); if (query.trim()) params.set("q", query.trim()); }
      const result = await api<BoxesData>(`/api/controladoria/boxes?${params.toString()}`);
      if (current !== sequence.current) return;
      if (!result?.totals || !Array.isArray(result.users)) throw new Error("Resposta inesperada das Caixas.");
      setData(result); setError("");
    } catch (reason) { if (current === sequence.current) setError(reason instanceof Error ? reason.message : "Não foi possível carregar as caixas."); }
  }, [box, page, query, reloadKey]);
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
          <input aria-label="Buscar processo na caixa" placeholder="Buscar nome, código ou número" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></div>
        {!list ? <p className="controladoria-empty"><LoaderCircle className="spin" size={14} /> Carregando...</p> : <>
          {list.referrals.length > 0 && <ul className="boxes-referrals">{list.referrals.map((item) => <li key={item.id}><b>{item.name ?? "Cliente"}</b> <small>contrato no Jurídico desde {isoLabel(item.createdAt.slice(0, 10))}, aguardando protocolo</small></li>)}</ul>}
          {list.items.length === 0 && list.referrals.length === 0 && <p className="controladoria-empty">Nenhum processo nesta caixa.</p>}
          {list.items.map((item) => <article key={item.id} className="boxes-item">
            <div><strong>{item.title}</strong><small>{item.code} · {formatCnj(item.cnj)}{item.responsible ? ` · ${item.responsible}` : ""}</small>
              {item.manualBox === item.box && item.movedAt ? <small className="proof">Movido à mão{item.movedBy ? ` por ${item.movedBy}` : ""} em {isoLabel(item.movedAt.slice(0, 10))}.</small>
                : item.evidence ? <small className="proof"><em className={`is-${item.confidence}`}>{CONFIDENCE[item.confidence ?? "nenhuma"]}</em> {item.source ? `${item.source}, ` : ""}{item.date ? `${isoLabel(item.date)}: ` : ""}“{item.evidence.slice(0, 200)}”</small>
                : <small className="proof">Sem informação do tribunal que permita concluir.</small>}
              {item.manualBox && item.manualBox !== item.box && <small className="proof warn">O tribunal trouxe novidade depois da movimentação manual ({BOX_LABELS[item.manualBox]}).</small>}</div>
            <div className="boxes-item-actions">
              <select aria-label={`Mover ${item.code}`} value="" onChange={(event) => event.target.value && void send("/api/controladoria/boxes/move", { processId: item.id, box: event.target.value })}>
                <option value="">Mover para...</option>{BOX_GROUPS.map((entry) => <optgroup key={entry.key} label={entry.label}>{entry.boxes.filter(([key]) => key !== item.box).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup>)}</select>
              {onOpenProcess && <button type="button" className="outline" onClick={() => onOpenProcess(item.id)}>Abrir processo</button>}
            </div>
          </article>)}
          <Pager page={page} total={list.total} size={list.limit} onPage={setPage} />
        </>}
      </div>}
    </section>)}
  </div>;
}

interface ChargeData { enabled: boolean; lastDay: string | null; charges: Array<{ userId: string; name: string; total: number; message: string }> }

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
  return <div id="controladoria-panel" role="tabpanel" className="controladoria-tab-body" aria-label="Painel">
    <div className="card boxes-group">
      <h3>Cobrança da equipe no chat interno <b>{data?.enabled ? "Ligada" : "Desligada"}</b></h3>
      <p className="boxes-progress">Em dia útil, a partir das 8h30, a Controladoria manda uma mensagem por pessoa com as tarefas atrasadas dela, marcando o responsável. Abaixo, exatamente o que seria enviado hoje.</p>
      {error && <div className="client-notice error" role="alert">{error}</div>}
      {canToggle && data && (data.enabled ? <button type="button" className="outline" onClick={() => void toggle(false)}>Desligar cobrança</button>
        : confirming ? <div className="boxes-confirm"><span>As mensagens passarão a ser enviadas à equipe automaticamente. Ligar?</span><button type="button" className="primary" onClick={() => void toggle(true)}>Sim, ligar</button><button type="button" className="outline" onClick={() => setConfirming(false)}>Cancelar</button></div>
        : <button type="button" className="primary" onClick={() => setConfirming(true)}>Ligar cobrança</button>)}
      {data?.charges.length === 0 && <p className="controladoria-empty">Nenhuma tarefa atrasada hoje.</p>}
      {data?.charges.map((charge) => <article key={charge.userId} className="boxes-charge"><strong>{charge.name} <b>{charge.total}</b></strong><pre>{charge.message}</pre></article>)}
    </div>
  </div>;
}
