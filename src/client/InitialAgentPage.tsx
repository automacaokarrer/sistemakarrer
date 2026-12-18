import { CheckCircle2, Clock3, Download, Eye, FileText, LoaderCircle, Pencil, Plus, RefreshCw, Scale, Sparkles, Trash2, UploadCloud, UserRound, X } from "lucide-react";
import { printLight } from "./theme";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { GenerationSteps } from "./ClaudeTask";
import { GenerationTimer } from "./GenerationTimer";
import { generatedByText } from "./generatedBy";
import type { GenerationState } from "../shared/generation";
import { InitialPetitionBody, LETTERHEAD_URL, Letterhead, LetterFooter, MORAL_DAMAGES_CENTS } from "./InitialPetitionDocument";
import { sendPages } from "./page-upload";
import { cropPageImage, openDocument } from "./initialPdf";
import { ModalShell } from "./ui";
import { formatBRL, sumInsuranceCents, type PetitionContract, type PetitionData } from "../worker/initial-petition-data";
import { QuotaPanel, isQuotaError, useGenerationQuota } from "./GenerationQuota";

type CaseStatus = "draft" | "awaiting_read" | "read";
interface CaseSummary { id: string; title: string; status: CaseStatus; createdByName: string | null; createdAt?: string | null; updatedAt: string; files: number; petitions: number; generationAt?: string | null; generationByName?: string | null }
interface CaseFile { id: string; fileName: string; mime: string; size: number; pages: number; readPages: number }
interface PetitionRow { id: string; bankName: string; data: PetitionData; causeValueCents: number | null; reviewed: boolean; updatedAt: string }
import type { GenerationCost } from "./ContestationAgentPage";

interface CaseDetail extends Omit<CaseSummary, "files" | "petitions"> { files: CaseFile[]; petitions: PetitionRow[]; readAt?: string | null; generationAt?: string | null; generationByName?: string | null; generationUrl?: string | null; generation?: GenerationState | null; cost?: GenerationCost | null }

const STATUS_LABEL: Record<CaseStatus, string> = { draft: "Reunindo documentos", awaiting_read: "Claude trabalhando", read: "Lido pelo Claude" };
const POLL_MS = 6000;

export function valid<T>(value: unknown, check: (item: Record<string, unknown>) => boolean): value is T {
  return Boolean(value) && typeof value === "object" && check(value as Record<string, unknown>);
}

const isCaseList = (value: unknown): value is { cases: CaseSummary[] } => valid(value, (item) => Array.isArray(item.cases));
const isCaseDetail = (value: unknown): value is CaseDetail => valid(value, (item) => typeof item.id === "string" && Array.isArray(item.files) && Array.isArray(item.petitions));

export function guessMime(file: File): string {
  const name = file.name.toLowerCase();
  // Pelo nome primeiro: o Windows às vezes informa outro tipo para .docx e .txt.
  if (name.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (name.endsWith(".txt")) return "text/plain";
  if (name.endsWith(".doc")) return "application/msword";
  if (file.type) return file.type;
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export function fileSize(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

export interface UploadItem { id: string; name: string; stage: string; done: number; total: number; error?: string; file?: File; caseId?: string }

/** Arquivos de sistema que vêm junto ao arrastar uma pasta (desktop.ini, Thumbs.db, .DS_Store…) não são documentos. */
export function isSystemJunk(file: File): boolean {
  return /^(desktop\.ini|thumbs\.db|\.ds_store)$/i.test(file.name) || file.name.startsWith(".") || file.name.startsWith("~$");
}

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Falha de rede ou do servidor (5xx/429) tenta de novo até 4 vezes, com espera crescente; erro de validação (4xx) não repete. */
export async function sendWithRetry(make: () => Promise<Response>): Promise<Response> {
  let last: Response | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt) await wait(700 * attempt);
    try {
      const response = await make();
      if (response.status < 500 && response.status !== 429) return response;
      last = response;
    } catch { last = null; }
  }
  if (last) return last;
  throw new Error("Sem conexão com o servidor. Confira a internet e tente de novo.");
}

export async function responseError(response: Response, fallback: string): Promise<string> {
  const payload = await response.json().catch(() => null) as { error?: string } | null;
  return payload?.error ?? fallback;
}

const DOCUMENT_GUIDE: Array<{ title: string; hint: string }> = [
  { title: "RG ou CNH", hint: "frente e verso" },
  { title: "Comprovante de residência", hint: "recente, no nome do cliente" },
  { title: "Contrato do banco (CCB)", hint: "todas as páginas, de todos os contratos" },
  { title: "Extrato / histórico de descontos", hint: "se houver" },
];

function caseInitials(name: string): string { return name.split(/\s+/).map((part) => part.replace(/[^\p{L}]/gu, "")).filter((part) => part.length > 2).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || (name[0]?.toUpperCase() ?? "?"); }

export function shortDate(value: string): string {
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Área de documentos: arrastar e soltar OU clicar para abrir o explorador de arquivos. */
export function DropZone({ onFiles, disabled, compact, label = "Adicionar documentos do cliente", title = "Arraste os documentos do cliente para cá" }: { onFiles: (files: File[]) => void; disabled?: boolean; compact?: boolean; label?: string; title?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const open = () => { if (!disabled) inputRef.current?.click(); };
  return <div className={`ia-drop${over ? " over" : ""}${disabled ? " disabled" : ""}${compact ? " compact" : ""}`} role="button" tabIndex={0} aria-label={label}
    onClick={open} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } }}
    onDragOver={(event) => { event.preventDefault(); if (!disabled) setOver(true); }} onDragLeave={() => setOver(false)}
    onDrop={(event) => { event.preventDefault(); setOver(false); if (!disabled) onFiles(Array.from(event.dataTransfer.files)); }}>
    <span className="ia-drop-icon"><UploadCloud size={compact ? 24 : 34} /></span>
    <strong>{over ? "Solte os arquivos aqui" : title}</strong>
    <span className="ia-drop-or">ou <u>clique aqui para escolher no seu computador</u></span>
    <small>PDF, Word (.docx), texto (.txt), JPG, PNG ou WEBP · até 20 MB cada · pode enviar vários de uma vez</small>
    <span className="ia-drop-btn">Escolher arquivos</span>
    <input ref={inputRef} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp,text/plain,.txt,.docx" hidden aria-label="Escolher documentos"
      onClick={(event) => event.stopPropagation()} onChange={(event) => { onFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
  </div>;
}

function DocumentGuide() {
  return <ul className="ia-guide" aria-label="Documentos que você deve enviar">
    {DOCUMENT_GUIDE.map((item) => <li key={item.title}><FileText size={15} /><span><b>{item.title}</b><small>{item.hint}</small></span></li>)}
  </ul>;
}

export function InitialAgentPage() {
  const { quota, reload: reloadQuota, setQuota } = useGenerationQuota();
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | "new" | null>("new");
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [nameError, setNameError] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
    const [renaming, setRenaming] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const uploadingRef = useRef(false);
  const serverIds = useRef(new Map<string, string>());
  const [notice, setNotice] = useState("");
  const caseId = selectedId && selectedId !== "new" ? selectedId : null;

  const loadCases = useCallback(async () => {
    try {
      const data = await api<unknown>("/api/initial-cases");
      if (!isCaseList(data)) throw new Error("Resposta inesperada da lista de casos.");
      setCases(data.cases); setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar os casos."); }
    finally { setLoading(false); }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const data = await api<unknown>(`/api/initial-cases/${encodeURIComponent(id)}`);
      if (!isCaseDetail(data)) throw new Error("Resposta inesperada do caso.");
      setDetail(data);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível abrir o caso."); }
  }, []);

  useEffect(() => { void loadCases(); }, [loadCases]);
  useEffect(() => { setConfirmDelete(false); setRenaming(null); if (caseId) void loadDetail(caseId); else setDetail(null); }, [caseId, loadDetail]);
  // Atualiza sozinho (o Claude devolve os dados por fora da tela): a cada 6 s com a aba visível.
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

  async function createCase(files: File[] = []) {
    const title = newTitle.trim();
    if (!title) { setNameError("Informe o nome do cliente para identificar esta inicial."); nameRef.current?.focus(); return; }
    if (busy) return;
    setBusy(true); setNameError("");
    try {
      const created = await api<unknown>("/api/initial-cases", { method: "POST", body: JSON.stringify({ title }) });
      if (!isCaseDetail(created)) throw new Error("Resposta inesperada ao criar o caso.");
      setNewTitle(""); setError(""); setDetail(created); setSelectedId(created.id); void loadCases();
      if (files.length) void uploadFiles(created.id, files);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível criar o caso."); }
    finally { setBusy(false); }
  }

  async function uploadFiles(targetId: string, picked: File[], retry?: { itemId: string; serverId: string }) {
    const files = picked.filter((file) => !isSystemJunk(file));
    const ignored = picked.length - files.length;
    setNotice(ignored ? `${ignored} arquivo(s) de sistema ignorado(s) (como desktop.ini): só documentos e imagens são enviados.` : "");
    if (!files.length) return;
    uploadingRef.current = true;
    for (const file of files) {
      const id = retry?.itemId ?? crypto.randomUUID();
      const serverId = retry?.serverId ?? crypto.randomUUID(); // o mesmo id no servidor permite repetir o envio sem duplicar
      const patch = (change: Partial<UploadItem>) => setUploads((current) => current.map((item) => item.id === id ? { ...item, ...change } : item));
      if (retry) patch({ stage: "Tentando de novo…", error: undefined, done: 0 });
      else setUploads((current) => [...current, { id, name: file.name, stage: "Abrindo o arquivo…", done: 0, total: 1, file, caseId: targetId }]);
      try {
        const mime = guessMime(file);
        if (!["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(mime)) throw new Error("Use PDF, Word (.docx), texto (.txt) ou imagem. Word antigo (.doc): salve como .docx.");
        const opened = await openDocument(file);
        try {
          patch({ stage: "Enviando o original…", total: opened.pages });
          const response = await sendWithRetry(() => fetch(`/api/initial-cases/${encodeURIComponent(targetId)}/files?filename=${encodeURIComponent(file.name)}&pages=${opened.pages}&id=${serverId}`, { method: "POST", headers: { "Content-Type": mime }, body: file, credentials: "same-origin" }));
          if (!response.ok) throw new Error(await responseError(response, "Não foi possível enviar o arquivo."));
          patch({ stage: `Enviando ${opened.pages} página(s)…`, done: 0 });
          const failed = await sendPages(opened.pages, (page) => opened.page(page), async (page, prepared) => {
            const sent = await sendWithRetry(() => {
              const form = new FormData();
              form.set("text", prepared.text);
              if (prepared.image) form.set("image", prepared.image, `p${page}.jpg`);
              return fetch(`/api/initial-cases/${encodeURIComponent(targetId)}/files/${serverId}/pages/${page}`, { method: "POST", body: form, credentials: "same-origin" });
            });
            if (!sent.ok) throw new Error(await responseError(sent, "falha ao gravar"));
          }, (done) => patch({ stage: `Página ${done} de ${opened.pages}…`, done }));
          if (failed.length) throw new Error(`${failed.length} de ${opened.pages} página(s) não foram enviadas (${failed.slice(0, 3).map((item) => item.page).join(", ")}${failed.length > 3 ? "…" : ""}): ${failed[0].reason}`);
        } finally { opened.close(); }
        patch({ stage: "Pronto", done: 1, total: 1 });
      } catch (reason) {
        patch({ stage: "Falhou", error: reason instanceof Error ? reason.message : "Falha ao processar o arquivo.", file, caseId: targetId });
        // guarda o id do servidor para o "Tentar de novo" reaproveitar o mesmo arquivo
        serverIds.current.set(id, serverId);
      }
    }
    uploadingRef.current = false;
    await loadDetail(targetId); await loadCases();
    window.setTimeout(() => setUploads((current) => current.filter((item) => item.error || item.stage !== "Pronto")), 2500);
  }

  function retryUpload(item: UploadItem) {
    if (!item.file || !item.caseId) return;
    void uploadFiles(item.caseId, [item.file], { itemId: item.id, serverId: serverIds.current.get(item.id) ?? crypto.randomUUID() });
  }

  async function patchCase(body: Record<string, unknown>) {
    if (!detail || busy) return false;
    setBusy(true);
    try {
      const data = await api<unknown>(`/api/initial-cases/${encodeURIComponent(detail.id)}`, { method: "PATCH", body: JSON.stringify(body) });
      if (!isCaseDetail(data)) throw new Error("Resposta inesperada.");
      setDetail(data); setError(""); void loadCases(); return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível atualizar o caso."); return false; }
    finally { setBusy(false); }
  }

  async function removeFile(fileId: string) {
    if (!detail) return;
    try { await api(`/api/initial-cases/${encodeURIComponent(detail.id)}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }); await loadDetail(detail.id); void loadCases(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível remover o arquivo."); }
  }

  async function deleteCase() {
    if (!detail) return;
    try { await api(`/api/initial-cases/${encodeURIComponent(detail.id)}`, { method: "DELETE" }); setSelectedId("new"); await loadCases(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível apagar o caso."); }
  }

  async function generate(cancel = false) {
    if (!detail) return;
    setBusy(true); setError("");
    try {
      const data = await api<unknown>(`/api/initial-cases/${encodeURIComponent(detail.id)}/generate`, { method: cancel ? "DELETE" : "POST", body: cancel ? undefined : "{}" });
      if (!isCaseDetail(data)) throw new Error("Resposta inesperada ao gerar.");
      setDetail(data); void loadCases(); void reloadQuota();
    } catch (reason) { const text = reason instanceof Error ? reason.message : "Não foi possível enviar ao Claude."; setError(text); if (isQuotaError(text)) void reloadQuota(); }
    finally { setBusy(false); }
  }

  const pendingUpload = uploads.some((item) => !item.error && item.stage !== "Pronto");

  const uploadList = uploads.length > 0 && <ul className="ia-uploads">{uploads.map((item) => <li key={item.id} className={item.error ? "bad" : item.stage === "Pronto" ? "ok" : ""}>
    <FileText size={15} /><span>{item.name}</span><em>{item.error ?? item.stage}</em>
    {!item.error && item.stage !== "Pronto" && <progress value={item.done} max={Math.max(item.total, 1)} />}
    {item.error && item.file && <button type="button" className="ia-retry" onClick={() => retryUpload(item)}><RefreshCw size={13} /> Tentar de novo</button>}
  </li>)}</ul>;

  return <div className="ia-agent">
    <div className="ia-agent-intro"><span className="ia-eyebrow">Ferramenta de petição</span><h2>Inicial de <em>venda casada</em></h2><p>Suba os documentos do cliente e clique em Gerar: o Claude lê tudo e a petição aparece aqui, com o recorte do seguro de cada contrato e o valor da causa calculado. <b>Uma petição por banco</b>, com quantos contratos houver.</p></div>
    <ol className="ia-steps" aria-label="Como funciona">
      <li><span>1</span><strong>Suba os documentos</strong><small>RG/CNH, comprovante de residência e o contrato do banco, em PDF ou foto. Pode ser vários de uma vez.</small></li>
      <li><span>2</span><strong>Gere</strong><small>O Claude lê os documentos, localiza o seguro em cada contrato e devolve os dados. A petição aparece aqui sozinha.</small></li>
      <li><span>3</span><strong>Aprove e gere o PDF</strong><small>Confira na pré-visualização, aprove e abra a janela de impressão no timbrado.</small></li>
    </ol>
    {error && <p className="ia-error" role="alert">{error}</p>}
    {notice && <p className="ia-notice" role="status">{notice}</p>}
    <div className="ia-layout">
      <aside className="ia-cases" aria-label="Casos">
        <button type="button" className={`ia-new-btn${selectedId === "new" ? " active" : ""}`} onClick={() => setSelectedId("new")}><Plus size={16} /> Novo caso</button>
        <h3>Casos</h3>
        {loading ? <p className="ia-muted"><LoaderCircle className="spin" size={14} /> Carregando…</p> : !cases.length ? <p className="ia-muted">Nenhum caso ainda. Os clientes que você cadastrar aparecem aqui.</p> : <ul>
          {cases.map((item) => <li key={item.id}><button type="button" className={`ia-case-card ${item.status}${item.id === selectedId ? " active" : ""}`} onClick={() => setSelectedId(item.id)} aria-label={`Caso de ${item.title}`}>
            <span className="ia-case-top">
              <i className="ia-case-avatar" aria-hidden="true">{caseInitials(item.title)}</i>
              <span className="ia-case-head"><strong title={item.title}>{item.title}</strong><span className={`ia-chip ${item.status}`}>{STATUS_LABEL[item.status]}</span></span>
            </span>
            <span className="ia-case-owner"><UserRound size={13} /><span>Criado por <b>{item.createdByName ?? "usuário removido"}</b>{item.createdAt && shortDate(item.createdAt) ? <> · {shortDate(item.createdAt)}</> : null}</span></span>
            {item.generationByName && item.generationAt && <span className="ia-case-gen"><Sparkles size={13} /><span>{generatedByText(item.generationByName, item.generationAt)}</span></span>}
            <span className="ia-case-pills">
              <span><FileText size={12} /> {item.files} {item.files === 1 ? "arquivo" : "arquivos"}</span>
              <span><Scale size={12} /> {item.petitions} {item.petitions === 1 ? "petição" : "petições"}</span>
              {shortDate(item.updatedAt) && <span className="ia-case-date"><Clock3 size={12} /> {shortDate(item.updatedAt)}</span>}
            </span>
          </button></li>)}
        </ul>}
      </aside>
      <div className="ia-main">
        {selectedId === "new" ? <section className="ia-panel ia-new-card">
          <header><div><span className="ia-step">Passo 1</span><h2>Novo caso</h2></div></header>
          <label className={`ia-name${nameError ? " invalid" : ""}`}>
            <span>Nome do cliente</span>
            <input ref={nameRef} value={newTitle} onChange={(event) => { setNewTitle(event.target.value); setNameError(""); }} placeholder="Ex.: Izaura Gonçalves dos Santos" maxLength={120} aria-label="Nome do cliente" />
            <small>{nameError || "É por ele que você reconhece de quem é cada inicial na lista."}</small>
          </label>
          <div className="ia-step-title"><span className="ia-step">Passo 2</span><strong>Documentos do cliente</strong></div>
          <DocumentGuide />
          <DropZone onFiles={(files) => void createCase(files)} disabled={busy} />
          {uploadList}
          <div className="ia-new-actions"><small>Você também pode criar o caso agora e anexar os documentos depois.</small><button type="button" className="outline" disabled={busy} onClick={() => void createCase()}><Plus size={15} /> Criar caso sem documentos</button></div>
        </section> : !detail ? <div className="ia-empty"><LoaderCircle className="spin" size={26} /><p>Abrindo o caso…</p></div> : <>
          <section className="ia-panel">
            <header>
              <div className="ia-case-title">
                <span className="ia-step">Cliente</span>
                {renaming === null ? <h2>{detail.title}<button type="button" className="ia-icon-btn" onClick={() => setRenaming(detail.title)} aria-label="Corrigir o nome do cliente"><Pencil size={14} /></button></h2>
                  : <form onSubmit={(event) => { event.preventDefault(); void patchCase({ title: renaming }).then((ok) => { if (ok) setRenaming(null); }); }}>
                    <input value={renaming} onChange={(event) => setRenaming(event.target.value)} aria-label="Nome do cliente" maxLength={120} autoFocus />
                    <button type="submit" className="primary" disabled={!renaming.trim() || busy}>Salvar</button><button type="button" className="outline" onClick={() => setRenaming(null)}>Cancelar</button></form>}
                <span className={`ia-chip ${detail.status}`}>{STATUS_LABEL[detail.status]}</span>
              </div>
              <button type="button" className={`ia-danger${confirmDelete ? " armed" : ""}`} onClick={() => confirmDelete ? void deleteCase() : setConfirmDelete(true)} onBlur={() => setConfirmDelete(false)}><Trash2 size={14} /> {confirmDelete ? "Confirmar: apagar o caso" : "Apagar caso"}</button>
            </header>
            <div className="ia-step-title"><span className="ia-step">Documentos</span><strong>Adicione quantos precisar</strong></div>
            <DocumentGuide />
            <DropZone onFiles={(files) => void uploadFiles(detail.id, files)} compact />
            {uploadList}
            {detail.files.length > 0 && <ul className="ia-files">{detail.files.map((file) => <li key={file.id}>
              <FileText size={16} /><div><strong>{file.fileName}</strong><small>{file.pages} página(s) · {fileSize(file.size)}{file.readPages < file.pages ? ` · ${file.readPages}/${file.pages} lidas` : ""}</small></div>
              <button type="button" onClick={() => void removeFile(file.id)} aria-label={`Remover ${file.fileName}`}><X size={14} /></button>
            </li>)}</ul>}
            <QuotaPanel agent="inicial" quota={quota} onChange={setQuota} />
            <div className="ia-claude">
              {(() => {
                const written = Boolean(detail.generationAt) && (detail.readAt ?? "") >= detail.generationAt!;
                const recent = Boolean(detail.generationAt) && Date.now() - Date.parse(detail.generationAt!) < 30 * 60_000;
                const running = recent && !written;
                const stalled = Boolean(detail.generationAt) && !written && !recent;
                return <><div><strong>Gerar a inicial</strong>
                  {detail.generation && (running || stalled) ? <GenerationSteps state={detail.generation} expired={stalled} initial />
                    : <p role="status">{written || detail.petitions.length ? "Dados lidos. Revise a petição abaixo, aprove e gere o PDF." : "Envie os documentos e clique em Gerar: o Claude lê tudo, acha o seguro em cada contrato e separa uma petição por banco."}</p>}
                  <GenerationTimer startedAt={detail.generationAt} finishedAt={detail.readAt} running={running} endpoint="/api/initial-claude" />
                  {generatedByText(detail.generationByName, detail.generationAt) && <p className="gen-by">{generatedByText(detail.generationByName, detail.generationAt)}</p>}
                  {detail.cost && <p className="gen-by" title={`${detail.cost.tokens.toLocaleString("pt-BR")} tokens medidos na própria execução${detail.cost.partial ? ", sem o último turno" : ""}`}>Custo medido desta petição: {detail.cost.costBrl.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} (US$ {detail.cost.costUsd.toFixed(2)})</p>}
                  {detail.generationUrl && <a href={detail.generationUrl} target="_blank" rel="noreferrer">Acompanhar no Claude</a>}</div>
                  <div className="ia-claude-actions">
                    <button type="button" className="primary" disabled={busy || pendingUpload || detail.files.length === 0 || running || Boolean(quota?.blocked)} onClick={() => void generate()}><CheckCircle2 size={15} /> {running ? "Gerando..." : written || detail.petitions.length ? "Gerar de novo" : "Gerar"}</button>
                    {running && <button type="button" className="outline" disabled={busy} onClick={() => void generate(true)}>Cancelar espera</button>}
                  </div></>;
              })()}
            </div>
          </section>
          {detail.petitions.length > 0 && <PetitionsPanel caseDetail={detail} onChanged={(next) => { setDetail(next); void loadCases(); }} />}
        </>}
      </div>
    </div>
  </div>;
}

// ---------------------------------------------------------------------------------------------------------------------------------

function useCropImages(caseId: string, contracts: PetitionContract[]): Array<string | null> {
  const [images, setImages] = useState<Array<string | null>>(() => contracts.map(() => null));
  const cache = useRef(new Map<string, string>());
  const signature = JSON.stringify(contracts.map((contract) => [contract.fileId, contract.page, contract.crop, contract.highlight]));
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Array<string | null> = [];
      for (const contract of contracts) {
        if (!contract.fileId || !contract.page || !contract.crop) { next.push(null); continue; }
        try {
          const key = `${contract.fileId}:${contract.page}`;
          let url = cache.current.get(key);
          if (!url) {
            const response = await fetch(`/api/initial-cases/${encodeURIComponent(caseId)}/files/${encodeURIComponent(contract.fileId)}/content?page=${contract.page}`, { credentials: "same-origin" });
            if (!response.ok) throw new Error("sem imagem");
            url = URL.createObjectURL(await response.blob());
            cache.current.set(key, url);
          }
          next.push(await cropPageImage(url, contract.crop, contract.highlight));
        } catch { next.push(null); }
      }
      if (!cancelled) setImages(next);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, signature]);
  return images;
}

/** Petições prontas: o Claude lê os documentos e o sistema monta o texto do modelo. Aqui só se confere na pré-visualização, aprova e imprime. */
function PetitionsPanel({ caseDetail, onChanged }: { caseDetail: CaseDetail; onChanged: (next: CaseDetail) => void }) {
  return <section className="ia-panel ia-ready" aria-label="Inicial pronta">
    <header><div><span className="ia-step">Resultado</span><h2>{caseDetail.petitions.length > 1 ? "Iniciais prontas" : "Inicial pronta"}</h2></div></header>
    <p className="ia-muted">{generatedByText(caseDetail.generationByName, caseDetail.generationAt) ? `${generatedByText(caseDetail.generationByName, caseDetail.generationAt)}. ` : ""}Confira na pré-visualização e aprove. Um erro de leitura se corrige gerando de novo.</p>
    <ul className="ia-ready-list">{caseDetail.petitions.map((petition) => <PetitionReady key={petition.id} caseDetail={caseDetail} petition={petition} onChanged={onChanged} />)}</ul>
  </section>;
}

function PetitionReady({ caseDetail, petition, onChanged }: { caseDetail: CaseDetail; petition: PetitionRow; onChanged: (next: CaseDetail) => void }) {
  const data = petition.data;
  const [preview, setPreview] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [wordBusy, setWordBusy] = useState(false);
  const wordSource = useRef<HTMLDivElement>(null);
  const crops = useCropImages(caseDetail.id, data.contracts);
  const total = sumInsuranceCents(data);
  // Valor da causa calculado pelo sistema: seguro em dobro + dano moral. Sem digitação.
  const cause = total * 2 + MORAL_DAMAGES_CENTS;
  const missing = data.contracts.map((contract, index) => crops[index] ? null : contract.contractNumber || String(index + 1)).filter((item): item is string => item !== null);
  async function setApproved(reviewed: boolean) {
    setBusy(true); setMessage("");
    try {
      const next = await api<unknown>(`/api/initial-cases/${encodeURIComponent(caseDetail.id)}/petitions/${encodeURIComponent(petition.id)}`, { method: "PATCH", body: JSON.stringify({ causeValueCents: cause, reviewed }) });
      if (!isCaseDetail(next)) throw new Error("Resposta inesperada ao aprovar.");
      onChanged(next);
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível aprovar."); }
    finally { setBusy(false); }
  }
  const sheet = <InitialPetitionBody data={data} causeValueCents={cause} crops={crops} issuedOn={new Date()} />;
  // Word no timbrado a partir do MESMO texto da pré-visualização: o advogado edita no Word ou no Google Docs.
  useEffect(() => {
    if (!wordBusy) return;
    let cancelled = false;
    void (async () => {
      try {
        const body = wordSource.current?.querySelector(".ip-body") as HTMLElement | null;
        if (!body) throw new Error("Texto da petição indisponível.");
        const [{ buildInitialDocx }, { loadLetterhead, downloadBlob }] = await Promise.all([import("./initialDocx"), import("./contestation-export")]);
        const blob = await buildInitialDocx(body, `Inicial - ${data.author.name} - ${data.bank.name}`, await loadLetterhead());
        if (!cancelled) downloadBlob(blob, `inicial-${data.author.name}-${data.bank.name}`.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).toLowerCase() + ".docx");
        if (!cancelled) setMessage("Word baixado. Procure na pasta Downloads.");
      } catch (reason) { if (!cancelled) setMessage(reason instanceof Error ? `Não foi possível gerar o Word: ${reason.message}` : "Não foi possível gerar o Word."); }
      finally { if (!cancelled) setWordBusy(false); }
    })();
    return () => { cancelled = true; };
  }, [wordBusy, data.author.name, data.bank.name]);
  const wordButton = <button type="button" className="outline" title={petition.reviewed ? "Baixar em Word (.docx) no timbrado, para editar" : "Aprove para liberar o Word"} disabled={!petition.reviewed || missing.length > 0 || wordBusy} onClick={() => setWordBusy(true)}>{wordBusy ? <LoaderCircle className="spin" size={15} /> : <FileText size={15} />} Baixar Word</button>;
  return <li className={`ia-ready-item${petition.reviewed ? " approved" : ""}`}>
    <div className="ia-ready-info"><strong>{data.author.name}</strong><small>× {data.bank.name}</small>
      <span>{data.contracts.length} contrato(s) · seguros {formatBRL(total)} · causa {formatBRL(cause)}</span>
      {missing.length > 0 && <em className="ia-ready-warn">Sem recorte do contrato {missing.join(", ")}: gere de novo.</em>}
      {message && <em className="ia-ready-warn" role="status">{message}</em>}</div>
    <div className="ia-ready-actions">
      <button type="button" className="outline" onClick={() => setPreview(true)}><Eye size={15} /> Pré-visualizar</button>
      <button type="button" className="outline" disabled={busy || (missing.length > 0 && !petition.reviewed)} onClick={() => void setApproved(!petition.reviewed)}><CheckCircle2 size={15} /> {petition.reviewed ? "Aprovada (desfazer)" : "Aprovar"}</button>
      <button type="button" className="primary" title={petition.reviewed ? undefined : "Aprove para liberar o PDF"} disabled={!petition.reviewed || missing.length > 0} onClick={() => setPrinting(true)}><Download size={15} /> Gerar PDF</button>
      {wordButton}
    </div>
    {preview && <ModalShell title="Petição inicial" subtitle={`${data.author.name} × ${data.bank.name}`} className="ia-preview-modal" onClose={() => setPreview(false)}>
      <div className="ia-sheet"><Letterhead variant="screen" />{sheet}<LetterFooter /></div>
      <div className="ia-ready-actions">{petition.reviewed ? <><span className="ia-approved"><CheckCircle2 size={15} /> Aprovada</span><button type="button" className="primary" disabled={missing.length > 0} onClick={() => setPrinting(true)}><Download size={15} /> Gerar PDF</button>{wordButton}</> : <button type="button" className="primary" disabled={busy || missing.length > 0} onClick={() => void setApproved(true)}><CheckCircle2 size={15} /> Aprovar petição</button>}</div>
    </ModalShell>}
    {printing && <PrintRoot data={data} onDone={() => setPrinting(false)}>{sheet}</PrintRoot>}
    {wordBusy && <div ref={wordSource} className="ia-word-source" aria-hidden="true">{sheet}</div>}
  </li>;
}

function PrintRoot({ data, onDone, children }: { data: PetitionData; onDone: () => void; children: React.ReactNode }) {
  // O pai recria onDone a cada render: guarda em ref para a impressão disparar UMA vez por geração.
  const done = useRef(onDone);
  done.current = onDone;
  const title = `Inicial - ${data.author.name} - ${data.bank.name}`;
  useEffect(() => {
    const previousTitle = document.title;
    document.title = title;
    const finish = () => done.current();
    window.addEventListener("afterprint", finish);
    // Só imprime depois que a imagem do timbrado estiver decodificada, senão a 1ª folha sai sem ele.
    let timer = 0;
    let cancelled = false;
    const image = new Image();
    image.src = LETTERHEAD_URL;
    const start = () => { if (!cancelled) timer = window.setTimeout(() => printLight(), 250); };
    image.decode().then(start, start);
    return () => { cancelled = true; window.clearTimeout(timer); window.removeEventListener("afterprint", finish); document.title = previousTitle; };
  }, [title]);
  return createPortal(<div className="ip-print-root" aria-hidden="true">
    <div className="ip-print-bg"><Letterhead variant="print" /></div>
    <table className="ip-print-flow"><thead><tr><td><div className="ip-head-space" /></td></tr></thead><tbody><tr><td>{children}</td></tr></tbody><tfoot><tr><td><div className="ip-foot-space" /></td></tr></tfoot></table>
  </div>, document.body);
}

