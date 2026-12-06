import { GenerationTimer } from "./GenerationTimer";
import { ContestationModelsPanel } from "./ContestationModelsPanel";
import { ContestationDownloads } from "./ContestationDownloads";
import { BookOpenCheck, CheckCircle2, ClipboardCopy, FileSearch, FileText, LoaderCircle, Pencil, Plus, RefreshCw, Trash2, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { ContestationCalcPanel } from "./ContestationCalcPanel";
import { ContestationDraftPanel } from "./ContestationDraftPanel";
import { ContestationStrategyPanel } from "./ContestationStrategyPanel";
import { ContestationThesesPanel } from "./ContestationThesesPanel";
import { DropZone, fileSize, guessMime, isSystemJunk, responseError, sendWithRetry, shortDate, valid, type UploadItem } from "./InitialAgentPage";
import { sendPages } from "./page-upload";
import { centsToInput, openDocument, parseMoneyToCents } from "./initialPdf";
import { ModalShell } from "./ui";
import { DOC_TYPES, REQUIRED_DOCS, SECTIONS, docTypeLabel, type ContestationData, type FieldDef, type FieldSource, type PlaintiffRequest } from "../worker/contestation-data";

type CaseStatus = "draft" | "awaiting_read" | "read";
interface CaseSummary { id: string; title: string; status: CaseStatus; createdByName: string | null; updatedAt: string; files: number; reviewedAt: string | null }
interface CaseFile { id: string; fileName: string; mime: string; size: number; pages: number; readPages: number; docType: string | null }
interface CaseDetail extends Omit<CaseSummary, "files"> { reviewedByName: string | null; generationAt?: string | null; generationUrl?: string | null; piece?: import("../shared/piece").Piece | null; pieceAt?: string | null; files: CaseFile[]; data: ContestationData; missingFields: string[]; missingDocuments: string[] }

const BASE = "/api/contestation-cases";
const STATUS_LABEL: Record<CaseStatus, string> = { draft: "Reunindo documentos", awaiting_read: "Aguardando o Claude", read: "Dados extraídos" };
const POLL_MS = 6000;
const DOC_LABEL = new Map(DOC_TYPES);

const isCaseList = (value: unknown): value is { cases: CaseSummary[] } => valid(value, (item) => Array.isArray(item.cases));
const isCaseDetail = (value: unknown): value is CaseDetail => valid(value, (item) => typeof item.id === "string" && Array.isArray(item.files) && typeof item.data === "object" && item.data !== null);

function SourceButton({ source, onOpen }: { source: FieldSource | null | undefined; onOpen: (source: FieldSource) => void }) {
  if (!source || (!source.fileId && !source.page)) return null;
  return <button type="button" className="ct-source" onClick={() => onOpen(source)} title="Ver a página de onde o dado foi tirado"><FileSearch size={12} /> {source.fileName ?? "documento"}{source.page ? ` · p.${source.page}` : ""}</button>;
}

function FieldInput({ def, value, onChange }: { def: FieldDef; value: string | number | null; onChange: (value: string | number | null) => void }) {
  const [text, setText] = useState(() => def.type === "money" ? centsToInput(typeof value === "number" ? value : null) : value === null ? "" : String(value));
  const label = def.label;
  if (def.type === "enum") return <select aria-label={label} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value || null)}><option value="">— não informado —</option>{def.options?.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>;
  if (def.type === "longtext") return <textarea aria-label={label} rows={3} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value || null)} />;
  if (def.type === "date") return <input aria-label={label} type="date" value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value || null)} />;
  if (def.type === "money") return <input aria-label={label} inputMode="decimal" placeholder="0,00" value={text} onChange={(event) => { setText(event.target.value); const cents = parseMoneyToCents(event.target.value); onChange(event.target.value.trim() === "" ? null : cents); }} />;
  if (def.type === "int") return <input aria-label={label} inputMode="numeric" value={text} onChange={(event) => { const digits = event.target.value.replace(/\D/g, ""); setText(digits); onChange(digits === "" ? null : Number(digits)); }} />;
  return <input aria-label={label} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value || null)} />;
}

/** Cada usuário cadastra a própria tarefa na nuvem do Claude; o token é só de escrita (nunca volta para a tela). */
function MyClaudeTask() {
  const [state, setState] = useState<{ configured: boolean; updatedAt: string | null } | null>(null);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    try { const result = await api<{ configured: boolean; updatedAt: string | null }>("/api/contestation-claude"); if (typeof result?.configured === "boolean") setState(result); } catch { /* painel opcional */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function send(method: "PUT" | "DELETE") {
    setMessage("");
    try {
      await api("/api/contestation-claude", { method, body: method === "PUT" ? JSON.stringify({ url, token }) : undefined });
      setUrl(""); setToken(""); setMessage(method === "PUT" ? "Tarefa salva." : "Tarefa removida."); await load();
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível salvar."); }
  }
  if (!state) return null;
  return <details className="ct-manual ct-my-claude"><summary>Minha tarefa do Claude: {state.configured ? "cadastrada" : "falta cadastrar"}</summary>
    <p>Cole a <b>Fire URL</b> e o <b>Token</b> da tarefa criada na SUA conta em claude.ai/code/routines. O uso é cobrado na sua assinatura. O token é guardado cifrado e não aparece de novo.</p>
    <div className="ct-my-claude-fields">
      <input aria-label="Fire URL" placeholder="https://api.anthropic.com/v1/claude_code/routines/trig_.../fire" value={url} onChange={(event) => setUrl(event.target.value)} autoComplete="off" />
      <input aria-label="Token da tarefa" type="password" placeholder="Token" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="new-password" />
      <button type="button" className="outline" disabled={!url.trim() || !token.trim()} onClick={() => void send("PUT")}>Salvar tarefa</button>
      {state.configured && <button type="button" className="outline" onClick={() => void send("DELETE")}>Remover</button>}
    </div>
    {message && <p role="status">{message}</p>}
  </details>;
}

export function ContestationAgentPage() {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | "new" | null>("new");
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [draft, setDraft] = useState<ContestationData | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [nameError, setNameError] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const [viewing, setViewing] = useState<FieldSource | null>(null);
  const [view, setView] = useState<"cases" | "library" | "models">("cases");
  const nameRef = useRef<HTMLInputElement>(null);
  const uploadingRef = useRef(false);
  const dirtyRef = useRef(false);
  const serverIds = useRef(new Map<string, string>());
  const caseId = selectedId && selectedId !== "new" ? selectedId : null;
  dirtyRef.current = dirty;

  const loadCases = useCallback(async () => {
    try {
      const data = await api<unknown>(BASE);
      if (!isCaseList(data)) throw new Error("Resposta inesperada da lista de casos.");
      setCases(data.cases); setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar os casos."); }
    finally { setLoading(false); }
  }, []);

  const applyDetail = useCallback((next: CaseDetail, force = false) => {
    setDetail(next);
    if (force || !dirtyRef.current) { setDraft(next.data); setDirty(false); }
  }, []);

  const loadDetail = useCallback(async (id: string, force = false) => {
    try {
      const data = await api<unknown>(`${BASE}/${encodeURIComponent(id)}`);
      if (!isCaseDetail(data)) throw new Error("Resposta inesperada do caso.");
      applyDetail(data, force);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível abrir o caso."); }
  }, [applyDetail]);

  useEffect(() => { void loadCases(); }, [loadCases]);
  useEffect(() => { setConfirmDelete(false); setDirty(false); if (caseId) void loadDetail(caseId, true); else { setDetail(null); setDraft(null); } }, [caseId, loadDetail]);
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible" || uploadingRef.current) return;
      void loadCases();
      if (caseId) void loadDetail(caseId);
    };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [loadCases, loadDetail, caseId]);

  async function uploadFiles(targetId: string, picked: File[], retry?: { itemId: string; serverId: string }) {
    const files = picked.filter((file) => !isSystemJunk(file));
    const ignored = picked.length - files.length;
    setNotice(ignored ? `${ignored} arquivo(s) de sistema ignorado(s): só documentos e imagens são enviados.` : "");
    if (!files.length) return;
    uploadingRef.current = true;
    for (const file of files) {
      const id = retry?.itemId ?? crypto.randomUUID();
      const serverId = retry?.serverId ?? crypto.randomUUID();
      const patch = (change: Partial<UploadItem>) => setUploads((current) => current.map((item) => item.id === id ? { ...item, ...change } : item));
      if (retry) patch({ stage: "Tentando de novo…", error: undefined, done: 0 });
      else setUploads((current) => [...current, { id, name: file.name, stage: "Abrindo o arquivo…", done: 0, total: 1, file, caseId: targetId }]);
      try {
        const mime = guessMime(file);
        if (!["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(mime)) throw new Error("Use PDF, Word (.docx), texto (.txt) ou imagem. Word antigo (.doc): salve como .docx.");
        const opened = await openDocument(file, { smallerTextPages: true });
        try {
          patch({ stage: "Enviando o original…", total: opened.pages });
          const response = await sendWithRetry(() => fetch(`${BASE}/${encodeURIComponent(targetId)}/files?filename=${encodeURIComponent(file.name)}&pages=${opened.pages}&id=${serverId}`, { method: "POST", headers: { "Content-Type": mime }, body: file, credentials: "same-origin" }));
          if (!response.ok) throw new Error(await responseError(response, "Não foi possível enviar o arquivo."));
          patch({ stage: `Enviando ${opened.pages} página(s)…`, done: 0 });
          const failed = await sendPages(opened.pages, (page) => opened.page(page), async (page, prepared) => {
            const sent = await sendWithRetry(() => {
              const form = new FormData();
              form.set("text", prepared.text);
              if (prepared.image) form.set("image", prepared.image, `p${page}.jpg`);
              return fetch(`${BASE}/${encodeURIComponent(targetId)}/files/${serverId}/pages/${page}`, { method: "POST", body: form, credentials: "same-origin" });
            });
            if (!sent.ok) throw new Error(await responseError(sent, "falha ao gravar"));
          }, (done) => patch({ stage: `Página ${done} de ${opened.pages}…`, done }));
          if (failed.length) throw new Error(`${failed.length} de ${opened.pages} página(s) não foram enviadas (${failed.slice(0, 3).map((item) => item.page).join(", ")}${failed.length > 3 ? "…" : ""}): ${failed[0].reason}`);
        } finally { opened.close(); }
        patch({ stage: "Pronto", done: 1, total: 1 });
      } catch (reason) {
        patch({ stage: "Falhou", error: reason instanceof Error ? reason.message : "Falha ao processar o arquivo.", file, caseId: targetId });
        serverIds.current.set(id, serverId);
      }
    }
    uploadingRef.current = false;
    await loadDetail(targetId); await loadCases();
    window.setTimeout(() => setUploads((current) => current.filter((item) => item.error || item.stage !== "Pronto")), 2500);
  }

  async function createCase(files: File[] = []) {
    const title = newTitle.trim();
    if (!title) { setNameError("Informe o nome do caso (por exemplo, o nome do autor da ação)."); nameRef.current?.focus(); return; }
    if (busy) return;
    setBusy(true); setNameError("");
    try {
      const created = await api<unknown>(BASE, { method: "POST", body: JSON.stringify({ title }) });
      if (!isCaseDetail(created)) throw new Error("Resposta inesperada ao criar o caso.");
      setNewTitle(""); setError(""); applyDetail(created, true); setSelectedId(created.id); void loadCases();
      if (files.length) void uploadFiles(created.id, files);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível criar o caso."); }
    finally { setBusy(false); }
  }

  async function send(path: string, method: string, body: Record<string, unknown> | null, okMessage?: string): Promise<boolean> {
    if (!detail || busy) return false;
    setBusy(true);
    try {
      const data = await api<unknown>(`${BASE}/${encodeURIComponent(detail.id)}${path}`, { method, body: body ? JSON.stringify(body) : undefined });
      if (!isCaseDetail(data)) throw new Error("Resposta inesperada.");
      applyDetail(data, true); setError(""); setNotice(okMessage ?? ""); void loadCases(); return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível salvar."); return false; }
    finally { setBusy(false); }
  }

  async function removeFile(fileId: string) {
    if (!detail) return;
    try { await api(`${BASE}/${encodeURIComponent(detail.id)}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }); await loadDetail(detail.id); void loadCases(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível remover o arquivo."); }
  }

  async function deleteCase() {
    if (!detail) return;
    try { await api(`${BASE}/${encodeURIComponent(detail.id)}`, { method: "DELETE" }); setSelectedId("new"); await loadCases(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível apagar o caso."); }
  }

  const change = (next: ContestationData) => { setDraft(next); setDirty(true); };
  const setField = (key: string, value: string | number | null) => {
    if (!draft) return;
    const previous = draft.fields[key];
    change({ ...draft, fields: { ...draft.fields, [key]: { value, source: previous?.source ?? null, ...(previous?.manual ? { manual: true } : {}) } } });
  };
  const setRequests = (requests: PlaintiffRequest[]) => { if (draft) change({ ...draft, requests }); };

  const request = detail ? `Leia os documentos do caso "${detail.title}" (caso_id ${detail.id}) para a contestação no sistema Karrer: use contestacao_casos, leia todos os arquivos com contestacao_ler_arquivo e devolva os dados com contestacao_salvar_dados, informando de qual arquivo e página saiu cada dado. Não invente o que não achar.` : "";
  async function generate() {
    if (!detail) return;
    setBusy(true); setError("");
    try {
      const data = await api<unknown>(`${BASE}/${encodeURIComponent(detail.id)}/generate`, { method: "POST", body: "{}" });
      if (!isCaseDetail(data)) throw new Error("Resposta inesperada ao gerar.");
      applyDetail(data, true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível enviar ao Claude."); }
    finally { setBusy(false); }
  }

  async function cancelWait() {
    if (!detail) return;
    setBusy(true); setError("");
    try {
      const data = await api<unknown>(`${BASE}/${encodeURIComponent(detail.id)}/generate`, { method: "DELETE" });
      if (!isCaseDetail(data)) throw new Error("Resposta inesperada ao cancelar.");
      applyDetail(data, true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível cancelar a espera."); }
    finally { setBusy(false); }
  }

  async function copyRequest() {
    try { await navigator.clipboard.writeText(request); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setError("Não consegui copiar. Selecione o texto e copie manualmente."); }
  }

  const pendingUpload = uploads.some((item) => !item.error && item.stage !== "Pronto");
  const typed = detail?.files.some((file) => file.docType) ?? false;
  const uploadList = uploads.length > 0 && <ul className="ia-uploads">{uploads.map((item) => <li key={item.id} className={item.error ? "bad" : item.stage === "Pronto" ? "ok" : ""}>
    <FileText size={15} /><span>{item.name}</span><em>{item.error ?? item.stage}</em>
    {!item.error && item.stage !== "Pronto" && <progress value={item.done} max={Math.max(item.total, 1)} />}
    {item.error && item.file && <button type="button" className="ia-retry" onClick={() => item.file && item.caseId && void uploadFiles(item.caseId, [item.file], { itemId: item.id, serverId: serverIds.current.get(item.id) ?? crypto.randomUUID() })}><RefreshCw size={13} /> Tentar de novo</button>}
  </li>)}</ul>;

  const filled = detail && draft ? SECTIONS.reduce((total, section) => total + section.fields.filter((field) => draft.fields[`${section.id}.${field.key}`]?.value != null).length, 0) : 0;
  const totalFields = SECTIONS.reduce((total, section) => total + section.fields.length, 0);
  const hasData = Boolean(detail && (detail.status === "read" || filled > 0 || (draft?.requests.length ?? 0) > 0));

  return <div className="ia-agent ct-agent">
    <div className="ia-agent-intro"><span className="ia-eyebrow">Ferramenta de defesa</span><h2>Contestação e <em>cálculo</em></h2><p>Suba os documentos do processo e clique em <b>Gerar</b>: o Claude lê tudo e redige a contestação com a skill do escritório. Você lê aqui, baixa o Word e revisa.</p></div>
    <ol className="ia-steps" aria-label="Como funciona">
      <li><span>1</span><strong>Suba os documentos</strong><small>Petição inicial, decisões, citação, contrato, relatório financeiro e conversas, em PDF, Word, texto ou foto.</small></li>
      <li><span>2</span><strong>Clique em Gerar</strong><small>O Claude lê os documentos e os modelos e escreve a peça inteira. O cronômetro mostra o andamento.</small></li>
      <li><span>3</span><strong>Baixe e revise</strong><small>Baixe o Word e os pontos a conferir. Revise por inteiro antes de protocolar.</small></li>
    </ol>
    <div className="ct-views" role="tablist" aria-label="Área do agente">
      <button type="button" role="tab" aria-selected={view === "cases"} className={view === "cases" ? "active" : ""} onClick={() => setView("cases")}><FileText size={14} /> Casos</button>
      <button type="button" role="tab" aria-selected={view === "library"} className={view === "library" ? "active" : ""} onClick={() => setView("library")}><BookOpenCheck size={14} /> Biblioteca de teses</button>
      <button type="button" role="tab" aria-selected={view === "models"} className={view === "models" ? "active" : ""} onClick={() => setView("models")}><FileText size={14} /> Modelos</button>
    </div>
    {view === "models" ? <ContestationModelsPanel /> : view === "library" ? <ContestationThesesPanel /> : <>
    {error && <p className="ia-error" role="alert">{error}</p>}
    {notice && <p className="ia-notice" role="status">{notice}</p>}
    <div className="ia-layout">
      <aside className="ia-cases" aria-label="Casos">
        <button type="button" className={`ia-new-btn${selectedId === "new" ? " active" : ""}`} onClick={() => setSelectedId("new")}><Plus size={16} /> Novo caso</button>
        <h3>Casos</h3>
        {loading ? <p className="ia-muted"><LoaderCircle className="spin" size={14} /> Carregando…</p> : !cases.length ? <p className="ia-muted">Nenhum caso ainda. Os processos que você cadastrar aparecem aqui.</p> : <ul>
          {cases.map((item) => <li key={item.id}><button type="button" className={item.id === selectedId ? "active" : ""} onClick={() => setSelectedId(item.id)}>
            <span className="ia-case-name"><UserRound size={14} /><strong>{item.title}</strong></span>
            <span className={`ia-chip ${item.status}`}>{item.reviewedAt ? "Conferido" : STATUS_LABEL[item.status]}</span>
            <small>{item.files} arquivo(s){shortDate(item.updatedAt) ? ` · ${shortDate(item.updatedAt)}` : ""}</small>
          </button></li>)}
        </ul>}
      </aside>
      <div className="ia-main">
        {selectedId === "new" ? <section className="ia-panel ia-new-card">
          <header><div><span className="ia-step">Passo 1</span><h2>Novo caso</h2></div></header>
          <label className={`ia-name${nameError ? " invalid" : ""}`}>
            <span>Nome do caso</span>
            <input ref={nameRef} value={newTitle} onChange={(event) => { setNewTitle(event.target.value); setNameError(""); }} placeholder="Ex.: Maria da Silva (autora)" maxLength={120} aria-label="Nome do caso" />
            <small>{nameError || "É por ele que você reconhece o processo na lista."}</small>
          </label>
          <div className="ia-step-title"><span className="ia-step">Passo 2</span><strong>Documentos do processo</strong></div>
          <DropZone onFiles={(files) => void createCase(files)} disabled={busy} label="Adicionar documentos do processo" title="Arraste os documentos do processo para cá" />
          {uploadList}
          <div className="ia-new-actions"><small>Você também pode criar o caso agora e anexar os documentos depois.</small><button type="button" className="outline" disabled={busy} onClick={() => void createCase()}><Plus size={15} /> Criar caso sem documentos</button></div>
        </section> : !detail || !draft ? <div className="ia-empty"><LoaderCircle className="spin" size={26} /><p>Abrindo o caso…</p></div> : <>
          <section className="ia-panel">
            <header>
              <div className="ia-case-title">
                <span className="ia-step">Caso</span>
                <h2>{detail.title}</h2>
                <span className={`ia-chip ${detail.status}`}>{detail.reviewedAt ? "Conferido" : STATUS_LABEL[detail.status]}</span>
              </div>
              <button type="button" className={`ia-danger${confirmDelete ? " armed" : ""}`} onClick={() => confirmDelete ? void deleteCase() : setConfirmDelete(true)} onBlur={() => setConfirmDelete(false)}><Trash2 size={14} /> {confirmDelete ? "Confirmar: apagar o caso" : "Apagar caso"}</button>
            </header>
            <div className="ia-step-title"><span className="ia-step">Documentos</span><strong>O que precisa estar no caso</strong></div>
            <ul className="ct-docs" aria-label="Documentos necessários">{REQUIRED_DOCS.map((type) => {
              const has = detail.files.some((file) => file.docType === type);
              return <li key={type} className={typed ? (has ? "ok" : "missing") : ""}>{has ? <CheckCircle2 size={15} /> : <FileText size={15} />}<span>{DOC_LABEL.get(type)}</span><small>{typed ? (has ? "encontrado" : "não encontrado") : "o Claude identifica ao ler"}</small></li>;
            })}</ul>
            <DropZone onFiles={(files) => void uploadFiles(detail.id, files)} compact label="Adicionar documentos do processo" title="Arraste os documentos do processo para cá" />
            {uploadList}
            {detail.files.length > 0 && <ul className="ia-files">{detail.files.map((file) => <li key={file.id}>
              <FileText size={16} /><div><strong>{file.fileName}</strong><small>{docTypeLabel(file.docType)} · {file.pages} página(s) · {fileSize(file.size)}{file.readPages < file.pages ? ` · ${file.readPages}/${file.pages} lidas` : ""}</small></div>
              <button type="button" onClick={() => void removeFile(file.id)} aria-label={`Remover ${file.fileName}`}><X size={14} /></button>
            </li>)}</ul>}
            <div className="ia-claude">
              {(() => {
                const written = detail.piece ? !detail.generationAt || (detail.pieceAt ?? "") >= detail.generationAt : !detail.generationAt && Object.keys(detail.data.draft?.claude ?? {}).length > 0;
                const recent = Boolean(detail.generationAt) && Date.now() - Date.parse(detail.generationAt!) < 30 * 60_000;
                const running = recent && !written;
                const stalled = Boolean(detail.generationAt) && !written && !recent;
                return <><div><strong>Gerar a contestação</strong>
                  <p role="status">{running ? "Enviado ao Claude. Ele está lendo os documentos e redigindo a peça; o Word aparece aqui sozinho (pode levar vários minutos)."
                    : written ? "Contestação pronta. Baixe o Word abaixo para revisar."
                    : detail.generationAt ? "O Claude foi acionado, mas a peça ainda não chegou. Abra o acompanhamento ou gere de novo."
                    : "Envie os documentos e clique em Gerar: o Claude lê tudo e redige a contestação com a skill do escritório."}</p>
                  <GenerationTimer startedAt={detail.generationAt} finishedAt={detail.pieceAt} running={running} />
                  {stalled && <p role="alert" className="ct-slow">Esta geração expirou sem entregar a peça (mais de 30 minutos). Pode ter faltado cota no plano do Claude: confira no acompanhamento antes de gerar de novo.</p>}
                  {detail.generationUrl && <a href={detail.generationUrl} target="_blank" rel="noreferrer">Acompanhar no Claude</a>}</div>
                  <div className="ia-claude-actions">
                    <button type="button" className="primary" disabled={busy || pendingUpload || detail.files.length === 0 || running} onClick={() => void generate()}><CheckCircle2 size={15} /> {running ? "Gerando..." : written ? "Gerar de novo" : "Gerar"}</button>
                    {running && <button type="button" className="outline" disabled={busy} onClick={() => void cancelWait()}>Cancelar espera</button>}
                  </div></>;
              })()}
            </div>
            <MyClaudeTask />
            <details className="ct-manual"><summary>Fazer pelo chat do Claude (sem o botão)</summary>
              <p>No Claude, com o conector Karrer ligado e <b>Permitir ações</b> ativo, cole o pedido abaixo.</p><code>{request}</code>
              <div className="ia-claude-actions">
                <button type="button" className="outline" disabled={busy || pendingUpload || detail.files.length === 0 || detail.status === "awaiting_read" || Boolean(detail.reviewedAt)} onClick={() => void send("", "PATCH", { status: "awaiting_read" })}>{detail.status === "awaiting_read" ? "Aguardando o Claude…" : "Marcar como pronto para o Claude"}</button>
                <button type="button" className="outline" onClick={() => void copyRequest()}><ClipboardCopy size={15} /> {copied ? "Copiado!" : "Copiar pedido"}</button>
                {detail.status === "awaiting_read" && <button type="button" className="outline" onClick={() => void send("", "PATCH", { status: "draft" })}>Cancelar espera</button>}
              </div>
            </details>
          </section>
          {(() => {
            const written = Boolean(detail.piece) || Object.keys(detail.data.draft?.claude ?? {}).length > 0;
            return <>
              {written && !(Boolean(detail.generationAt) && (detail.pieceAt ?? "") < detail.generationAt! && Date.now() - Date.parse(detail.generationAt!) < 30 * 60_000) && <ContestationDownloads caseTitle={detail.title} dataReviewed={Boolean(detail.reviewedAt)} data={draft} piece={detail.piece} />}
              {hasData && !detail.piece && <details className="ct-details" key={`${detail.id}-${written}`} open={!written || undefined}>
                <summary>Ver dados, cálculo e conferência (opcional)</summary>
          {hasData && <section className="ia-panel ct-data">
            <header><div><span className="ia-step">Passo 3</span><h2>Dados extraídos</h2><small>{filled} de {totalFields} campos preenchidos{draft.requests.length ? ` · ${draft.requests.length} pedido(s) do autor` : ""}</small></div>
              <span className={`ct-review${detail.reviewedAt ? " done" : ""}`}>{detail.reviewedAt ? `Conferido${detail.reviewedByName ? ` por ${detail.reviewedByName}` : ""}` : "Aguardando conferência"}</span></header>
            {draft.pendencies.length > 0 && <div className="ct-pend" role="status"><strong>Pendências apontadas na leitura</strong><ul>{draft.pendencies.map((item) => <li key={item}>{item}</li>)}</ul></div>}
            {SECTIONS.map((section) => <details key={section.id} className="ct-section" open={section.id === "processo" || section.id === "citacao"}>
              <summary><strong>{section.title}</strong><small>{section.fields.filter((field) => draft.fields[`${section.id}.${field.key}`]?.value != null).length}/{section.fields.length}</small></summary>
              <div className="ct-grid">{section.fields.map((field) => {
                const key = `${section.id}.${field.key}`;
                const entry = draft.fields[key];
                const empty = entry?.value == null;
                return <div key={key} className={`ct-field${empty ? " ct-blank" : ""}${field.type === "longtext" ? " wide" : ""}`}>
                  <label><span>{field.label}{entry?.manual ? <em title="Corrigido por uma pessoa"> · editado</em> : null}</span><FieldInput def={field} value={entry?.value ?? null} onChange={(value) => setField(key, value)} /></label>
                  {empty ? <small className="ct-pending">Pendente: não encontrado nos documentos</small> : field.hint && <small>{field.hint}</small>}
                  <SourceButton source={entry?.source} onOpen={setViewing} />
                </div>;
              })}</div>
            </details>)}
            <details className="ct-section" open={draft.requests.length > 0}>
              <summary><strong>Pedidos do autor</strong><small>{draft.requests.length}</small></summary>
              <ul className="ct-requests">{draft.requests.map((item, index) => <li key={index}>
                <input aria-label={`Pedido ${index + 1}`} value={item.text} onChange={(event) => setRequests(draft.requests.map((row, position) => position === index ? { ...row, text: event.target.value } : row))} />
                <input aria-label={`Valor do pedido ${index + 1}`} inputMode="decimal" placeholder="Valor (R$)" defaultValue={centsToInput(item.valueCents)} onChange={(event) => setRequests(draft.requests.map((row, position) => position === index ? { ...row, valueCents: event.target.value.trim() ? parseMoneyToCents(event.target.value) : null } : row))} />
                <SourceButton source={item.source} onOpen={setViewing} />
                <button type="button" className="ia-icon-btn" aria-label={`Remover pedido ${index + 1}`} onClick={() => setRequests(draft.requests.filter((_, position) => position !== index))}><X size={14} /></button>
              </li>)}</ul>
              <button type="button" className="outline" onClick={() => setRequests([...draft.requests, { text: "Novo pedido", valueCents: null, source: null }])}><Plus size={14} /> Adicionar pedido</button>
            </details>
            <div className="ia-editor-actions ct-actions">
              <button type="button" className="outline" disabled={!dirty || busy} onClick={() => void send("/data", "PATCH", { data: draft }, "Correções salvas.")}><Pencil size={14} /> {dirty ? "Salvar correções" : "Sem correções pendentes"}</button>
              {detail.reviewedAt
                ? <button type="button" className="outline" disabled={busy} onClick={() => void send("/data", "PATCH", { reviewed: false }, "Conferência reaberta: o Claude pode gravar de novo.")}>Reabrir conferência</button>
                : <button type="button" className="primary" disabled={busy || dirty} onClick={() => void send("/data", "PATCH", { reviewed: true }, "Dados conferidos.")}><CheckCircle2 size={15} /> Marcar como conferido</button>}
              {dirty && <small className="ia-muted">Salve as correções antes de marcar como conferido.</small>}
            </div>
          </section>}
          {hasData && <ContestationCalcPanel data={draft} onChange={(calc) => change({ ...draft, calc })} />}
          {hasData && <ContestationStrategyPanel data={draft} onChange={(strategy) => change({ ...draft, strategy })} onOpenSource={setViewing} onOpenLibrary={() => setView("library")} dirty={dirty} busy={busy} onSave={() => void send("/data", "PATCH", { data: draft }, "Estratégia salva.")} />}
          {hasData && <ContestationDraftPanel caseTitle={detail.title} dataReviewed={Boolean(detail.reviewedAt)} data={draft} onChange={(next) => change({ ...draft, draft: next })} onOpenSource={setViewing} dirty={dirty} busy={busy}
            onSave={() => void send("/data", "PATCH", { data: draft }, "Edições da minuta salvas.")} onReview={(reviewed) => void send("/data", "PATCH", { draftReviewed: reviewed }, reviewed ? "Minuta marcada como revisada." : "Revisão da minuta reaberta.")} />}
              </details>}
            </>;
          })()}
        </>}
      </div>
    </div>
    </>}
    {viewing && detail && <ModalShell title="Origem do dado" subtitle={`${viewing.fileName ?? "Documento"}${viewing.page ? ` · página ${viewing.page}` : ""}`} onClose={() => setViewing(null)}>
      {viewing.fileId && viewing.page ? <img className="ct-page-image" src={`${BASE}/${encodeURIComponent(detail.id)}/files/${encodeURIComponent(viewing.fileId)}/content?page=${viewing.page}`} alt={`Página ${viewing.page} de ${viewing.fileName ?? "documento"}`} /> : <p className="ia-muted">Este dado não tem página de origem registrada.</p>}
    </ModalShell>}
  </div>;
}
