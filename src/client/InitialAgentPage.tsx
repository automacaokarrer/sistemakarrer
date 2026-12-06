import { CheckCircle2, Download, Eye, FileText, LoaderCircle, Pencil, Plus, RefreshCw, Scissors, Trash2, UploadCloud, UserRound, X } from "lucide-react";
import { printLight } from "./theme";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { ClaudeTaskIfMissing, GenerationSteps } from "./ClaudeTask";
import { GenerationTimer } from "./GenerationTimer";
import type { GenerationState } from "../shared/generation";
import { InitialPetitionBody, LETTERHEAD_URL, Letterhead, LetterFooter, MORAL_DAMAGES_CENTS } from "./InitialPetitionDocument";
import { sendPages } from "./page-upload";
import { centsToInput, cropPageImage, openDocument, parseMoneyToCents } from "./initialPdf";
import { ModalShell } from "./ui";
import { formatBRL, normalizePetitionData, sumInsuranceCents, type PetitionContract, type PetitionCrop, type PetitionData } from "../worker/initial-petition-data";

type CaseStatus = "draft" | "awaiting_read" | "read";
interface CaseSummary { id: string; title: string; status: CaseStatus; createdByName: string | null; updatedAt: string; files: number; petitions: number }
interface CaseFile { id: string; fileName: string; mime: string; size: number; pages: number; readPages: number }
interface PetitionRow { id: string; bankName: string; data: PetitionData; causeValueCents: number | null; reviewed: boolean; updatedAt: string }
interface CaseDetail extends Omit<CaseSummary, "files" | "petitions"> { files: CaseFile[]; petitions: PetitionRow[]; readAt?: string | null; generationAt?: string | null; generationUrl?: string | null; generation?: GenerationState | null }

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
      setDetail(data); void loadCases();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível enviar ao Claude."); }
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
      <li><span>3</span><strong>Aprove e gere o PDF</strong><small>Confira a petição, ajuste o recorte se precisar, aprove e abra a janela de impressão no timbrado.</small></li>
    </ol>
    {error && <p className="ia-error" role="alert">{error}</p>}
    {notice && <p className="ia-notice" role="status">{notice}</p>}
    <div className="ia-layout">
      <aside className="ia-cases" aria-label="Casos">
        <button type="button" className={`ia-new-btn${selectedId === "new" ? " active" : ""}`} onClick={() => setSelectedId("new")}><Plus size={16} /> Novo caso</button>
        <h3>Casos</h3>
        {loading ? <p className="ia-muted"><LoaderCircle className="spin" size={14} /> Carregando…</p> : !cases.length ? <p className="ia-muted">Nenhum caso ainda. Os clientes que você cadastrar aparecem aqui.</p> : <ul>
          {cases.map((item) => <li key={item.id}><button type="button" className={item.id === selectedId ? "active" : ""} onClick={() => setSelectedId(item.id)}>
            <span className="ia-case-name"><UserRound size={14} /><strong>{item.title}</strong></span>
            <span className={`ia-chip ${item.status}`}>{STATUS_LABEL[item.status]}</span>
            <small>{item.files} arquivo(s) · {item.petitions} petição(ões){shortDate(item.updatedAt) ? ` · ${shortDate(item.updatedAt)}` : ""}</small>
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
                  {detail.generationUrl && <a href={detail.generationUrl} target="_blank" rel="noreferrer">Acompanhar no Claude</a>}</div>
                  <div className="ia-claude-actions">
                    <button type="button" className="primary" disabled={busy || pendingUpload || detail.files.length === 0 || running} onClick={() => void generate()}><CheckCircle2 size={15} /> {running ? "Gerando..." : written || detail.petitions.length ? "Gerar de novo" : "Gerar"}</button>
                    {running && <button type="button" className="outline" disabled={busy} onClick={() => void generate(true)}>Cancelar espera</button>}
                  </div></>;
              })()}
            </div>
          </section>
          <ClaudeTaskIfMissing error={error} endpoint="/api/initial-claude" />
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

function PetitionsPanel({ caseDetail, onChanged }: { caseDetail: CaseDetail; onChanged: (next: CaseDetail) => void }) {
  const [active, setActive] = useState(caseDetail.petitions[0]?.id ?? "");
  const current = caseDetail.petitions.find((item) => item.id === active) ?? caseDetail.petitions[0];
  return <section className="ia-panel">
    <header><div><h2>Petições para revisar</h2><small>{caseDetail.petitions.length} banco(s) neste caso</small></div></header>
    {caseDetail.petitions.length > 1 && <div className="ia-tabs" role="tablist">{caseDetail.petitions.map((item) => <button key={item.id} type="button" role="tab" aria-selected={item.id === current.id} className={item.id === current.id ? "active" : ""} onClick={() => setActive(item.id)}>{item.bankName}{item.reviewed ? " ✓" : ""}</button>)}</div>}
    <PetitionEditor key={current.id} caseDetail={caseDetail} petition={current} onChanged={onChanged} />
  </section>;
}

function Field({ label, value, onChange, wide, placeholder }: { label: string; value: string; onChange: (value: string) => void; wide?: boolean; placeholder?: string }) {
  return <label className={wide ? "wide" : ""}><span>{label}</span><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /></label>;
}

function PetitionEditor({ caseDetail, petition, onChanged }: { caseDetail: CaseDetail; petition: PetitionRow; onChanged: (next: CaseDetail) => void }) {
  const [data, setData] = useState<PetitionData>(petition.data);
  const [cause, setCause] = useState(centsToInput(petition.causeValueCents));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [cropFor, setCropFor] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [printing, setPrinting] = useState(false);
  // Os dados mudaram no servidor (salvamento ou nova leitura do Claude): atualiza o formulário SEM recriar o editor.
  const [loadedAt, setLoadedAt] = useState(petition.updatedAt);
  if (loadedAt !== petition.updatedAt) {
    setLoadedAt(petition.updatedAt);
    setData(petition.data);
    setCause(centsToInput(petition.causeValueCents));
  }
  const crops = useCropImages(caseDetail.id, data.contracts);
  const total = sumInsuranceCents(data);
  // Valor da causa calculado: seguro em dobro + dano moral. Só vale o digitado se o advogado trocar.
  const autoCause = total * 2 + MORAL_DAMAGES_CENTS;
  const causeCents = parseMoneyToCents(cause) || autoCause;
  const missing = useMemo(() => {
    const list: string[] = [];
    data.contracts.forEach((contract, index) => { if (!crops[index]) list.push(`Defina o recorte do contrato ${contract.contractNumber || index + 1}`); });
    return list;
  }, [crops, data.contracts]);

  const setAuthor = (key: keyof PetitionData["author"], value: string) => setData((current) => ({ ...current, author: { ...current.author, [key]: value } }));
  const setBank = (key: keyof PetitionData["bank"], value: string) => setData((current) => ({ ...current, bank: { ...current.bank, [key]: value } }));
  const setContract = (index: number, change: Partial<PetitionContract>) => setData((current) => ({ ...current, contracts: current.contracts.map((contract, position) => position === index ? { ...contract, ...change } : contract) }));

  async function save(extra: Record<string, unknown> = {}): Promise<boolean> {
    setSaving(true);
    try {
      normalizePetitionData(data); // valida antes de enviar, com a mensagem do campo
      const next = await api<unknown>(`/api/initial-cases/${encodeURIComponent(caseDetail.id)}/petitions/${encodeURIComponent(petition.id)}`, { method: "PATCH", body: JSON.stringify({ data, causeValueCents: causeCents, ...extra }) });
      if (!isCaseDetail(next)) throw new Error("Resposta inesperada ao salvar.");
      onChanged(next); setMessage("Alterações salvas."); return true;
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível salvar."); return false; }
    finally { setSaving(false); }
  }

  async function printPdf() {
    if (missing.length) return;
    if (await save()) setPrinting(true);
  }

  const sheet = <InitialPetitionBody data={data} causeValueCents={causeCents} crops={crops} issuedOn={new Date()} />;
  return <div className="ia-editor">
    <div className="ia-grid">
      <h3>Autora / autor</h3>
      <Field label="Nome" value={data.author.name} onChange={(value) => setAuthor("name", value)} wide />
      <Field label="CPF" value={data.author.cpf} onChange={(value) => setAuthor("cpf", value)} />
      <Field label="RG (número e órgão)" value={data.author.rg} onChange={(value) => setAuthor("rg", value)} />
      <label><span>Gênero do texto</span><select value={data.author.gender} onChange={(event) => setData((current) => ({ ...current, author: { ...current.author, gender: event.target.value === "M" ? "M" : "F" } }))}><option value="F">Feminino (a)</option><option value="M">Masculino (o)</option></select></label>
      <Field label="Estado civil" value={data.author.maritalStatus} onChange={(value) => setAuthor("maritalStatus", value)} />
      <Field label="Profissão" value={data.author.profession} onChange={(value) => setAuthor("profession", value)} />
      <Field label="Endereço (rua e número)" value={data.author.street} onChange={(value) => setAuthor("street", value)} wide />
      <Field label="Bairro" value={data.author.district} onChange={(value) => setAuthor("district", value)} />
      <Field label="CEP" value={data.author.zip} onChange={(value) => setAuthor("zip", value)} />
      <Field label="Cidade" value={data.author.city} onChange={(value) => setAuthor("city", value)} />
      <Field label="UF" value={data.author.state} onChange={(value) => setAuthor("state", value)} />
      <Field label="Comarca (cidade/UF)" value={data.court} onChange={(value) => setData((current) => ({ ...current, court: value }))} wide />
    </div>
    <div className="ia-grid">
      <h3>Banco (réu)</h3>
      <Field label="Razão social" value={data.bank.name} onChange={(value) => setBank("name", value)} wide />
      <Field label="Tipo de sociedade" value={data.bank.companyType} onChange={(value) => setBank("companyType", value)} />
      <Field label="CNPJ" value={data.bank.cnpj} onChange={(value) => setBank("cnpj", value)} />
      <Field label="Endereço" value={data.bank.address} onChange={(value) => setBank("address", value)} wide />
      <Field label="Produto cobrado" value={data.product} onChange={(value) => setData((current) => ({ ...current, product: value }))} />
    </div>
    <div className="ia-contracts">
      <h3>Contratos ({data.contracts.length}) · seguros somam {formatBRL(total)}</h3>
      {data.contracts.map((contract, index) => <article key={index} className="ia-contract">
        <div className="ia-contract-fields">
          <Field label="Nº do contrato" value={contract.contractNumber} onChange={(value) => setContract(index, { contractNumber: value })} />
          <Field label="Nº da proposta" value={contract.proposalNumber ?? ""} onChange={(value) => setContract(index, { proposalNumber: value || null })} />
          <label><span>Valor do seguro (R$)</span><input value={centsToInput(contract.insuranceCents)} onChange={(event) => { const cents = parseMoneyToCents(event.target.value); if (cents) setContract(index, { insuranceCents: cents }); }} inputMode="decimal" /></label>
          <button type="button" className="outline" onClick={() => setCropFor(index)}><Scissors size={14} /> {crops[index] ? "Ajustar recorte" : "Definir recorte"}</button>
          {data.contracts.length > 1 && <button type="button" className="ia-danger" onClick={() => setData((current) => ({ ...current, contracts: current.contracts.filter((_, position) => position !== index) }))}><Trash2 size={14} /></button>}
        </div>
        <div className="ia-crop-preview">{crops[index] ? <img src={crops[index]!} alt={`Recorte do contrato ${contract.contractNumber}`} /> : <span>Sem recorte do quadro do contrato</span>}</div>
      </article>)}
      <button type="button" className="outline" onClick={() => setData((current) => ({ ...current, contracts: [...current.contracts, { contractNumber: "", proposalNumber: null, insuranceCents: 100, fileId: null, page: null, crop: null, highlight: null }] }))}><Plus size={14} /> Adicionar contrato do mesmo banco</button>
    </div>
    <div className="ia-cause">
      <label><span>Valor da causa</span><input value={cause} onChange={(event) => setCause(event.target.value)} placeholder={centsToInput(autoCause)} inputMode="decimal" aria-label="Valor da causa" /></label>
      <small>{parseMoneyToCents(cause) ? "Valor definido por você." : "Calculado:"} seguro em dobro {formatBRL(total * 2)} + dano moral {formatBRL(MORAL_DAMAGES_CENTS)} = {formatBRL(autoCause)}. Digite outro valor para trocar; apague para voltar ao cálculo.</small>
    </div>
    {missing.length > 0 && <ul className="ia-missing">{missing.map((item) => <li key={item}>{item}</li>)}</ul>}
    {message && <p className="ia-message" role="status">{message}</p>}
    <div className="ia-actions">
      {!petition.reviewed && <small className="ia-muted">Aprove a petição para liberar o PDF.</small>}
      <button type="button" className="outline" disabled={saving} onClick={() => void save()}>{saving ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />} Salvar alterações</button>
      <button type="button" className="outline" onClick={() => setPreview(true)}><Eye size={15} /> Ver petição</button>
      <button type="button" className="outline" disabled={saving} onClick={() => void save({ reviewed: !petition.reviewed })}><CheckCircle2 size={15} /> {petition.reviewed ? "Aprovada (desfazer)" : "Aprovar petição"}</button>
      <button type="button" className="primary" title={petition.reviewed ? undefined : "Aprove a petição para liberar o PDF"} disabled={missing.length > 0 || saving || !petition.reviewed} onClick={() => void printPdf()}><Download size={15} /> Gerar PDF</button>
    </div>
    {cropFor !== null && <CropModal caseDetail={caseDetail} contract={data.contracts[cropFor]} onClose={() => setCropFor(null)} onApply={(change) => { setContract(cropFor, change); setCropFor(null); }} />}
    {preview && <ModalShell title="Petição inicial" subtitle={`${data.author.name} × ${data.bank.name}`} className="ia-preview-modal" onClose={() => setPreview(false)}><div className="ia-sheet"><Letterhead variant="screen" />{sheet}<LetterFooter /></div></ModalShell>}
    {printing && <PrintRoot data={data} onDone={() => setPrinting(false)}>{sheet}</PrintRoot>}
  </div>;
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

type Rect = { x: number; y: number; w: number; h: number };

function CropModal({ caseDetail, contract, onClose, onApply }: { caseDetail: CaseDetail; contract: PetitionContract; onClose: () => void; onApply: (change: Partial<PetitionContract>) => void }) {
  const files = caseDetail.files.filter((file) => file.readPages > 0);
  const [fileId, setFileId] = useState(contract.fileId && files.some((file) => file.id === contract.fileId) ? contract.fileId : files[0]?.id ?? "");
  const [page, setPage] = useState(contract.page ?? 1);
  const [mode, setMode] = useState<"crop" | "highlight">("crop");
  const [crop, setCrop] = useState<PetitionCrop | null>(contract.crop);
  const [highlight, setHighlight] = useState<PetitionCrop | null>(contract.highlight);
  const [url, setUrl] = useState("");
  const [loadError, setLoadError] = useState("");
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [live, setLive] = useState<Rect | null>(null);
  // Em qual arquivo/página o quadro e o destaque foram marcados (as marcações só aparecem nela).
  const [anchor, setAnchor] = useState<{ fileId: string | null; page: number | null }>({ fileId: contract.fileId, page: contract.page });
  const boxRef = useRef<HTMLDivElement>(null);
  const file = files.find((item) => item.id === fileId);

  useEffect(() => {
    if (!fileId) return;
    let objectUrl = "";
    let cancelled = false;
    setLoadError("");
    void (async () => {
      try {
        const response = await fetch(`/api/initial-cases/${encodeURIComponent(caseDetail.id)}/files/${encodeURIComponent(fileId)}/content?page=${page}`, { credentials: "same-origin" });
        if (!response.ok) throw new Error("Esta página não tem imagem.");
        objectUrl = URL.createObjectURL(await response.blob());
        if (!cancelled) setUrl(objectUrl);
      } catch (reason) { if (!cancelled) { setUrl(""); setLoadError(reason instanceof Error ? reason.message : "Falha ao carregar a página."); } }
    })();
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [caseDetail.id, fileId, page]);

  const point = (event: React.PointerEvent) => {
    const box = boxRef.current!.getBoundingClientRect();
    return { x: Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1), y: Math.min(Math.max((event.clientY - box.top) / box.height, 0), 1) };
  };
  const rectFrom = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  const style = (rect: PetitionCrop | Rect) => ({ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` });
  const samePage = anchor.fileId === fileId && anchor.page === page;

  return <ModalShell title="Recorte do contrato" subtitle="Arraste sobre a página: primeiro o quadro inteiro, depois só a linha do seguro" className="ia-crop-modal" onClose={onClose}>
    <div className="ia-crop-bar">
      <select value={fileId} onChange={(event) => { setFileId(event.target.value); setPage(1); }} aria-label="Arquivo">{files.map((item) => <option key={item.id} value={item.id}>{item.fileName}</option>)}</select>
      <button type="button" className="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button>
      <span>Página {page} de {file?.pages ?? 1}</span>
      <button type="button" className="outline" disabled={!file || page >= file.pages} onClick={() => setPage(page + 1)}>›</button>
      <div className="ia-seg"><button type="button" className={mode === "crop" ? "active" : ""} onClick={() => setMode("crop")}>1. Quadro do contrato</button><button type="button" className={mode === "highlight" ? "active" : ""} onClick={() => setMode("highlight")}>2. Linha do seguro (amarelo)</button></div>
    </div>
    {loadError && <p className="ia-error">{loadError}</p>}
    {url && <div className="ia-crop-stage"><div className="ia-crop-box" ref={boxRef}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); const start = point(event); setDrag(start); setLive({ ...start, w: 0, h: 0 }); }}
      onPointerMove={(event) => { if (drag) setLive(rectFrom(drag, point(event))); }}
      onPointerUp={(event) => { if (!drag) return; const rect = rectFrom(drag, point(event)); setDrag(null); setLive(null); if (rect.w > 0.01 && rect.h > 0.005) { (mode === "crop" ? setCrop : setHighlight)(rect); setAnchor({ fileId, page }); } }}>
      <img src={url} alt={`Página ${page}`} draggable={false} />
      {crop && samePage && <div className="ia-rect crop" style={style(crop)} />}
      {highlight && samePage && <div className="ia-rect highlight" style={style(highlight)} />}
      {live && <div className={`ia-rect ${mode}`} style={style(live)} />}
    </div></div>}
    <div className="ia-crop-foot">
      <small>{crop ? "Quadro definido." : "Falta definir o quadro."} {highlight ? "Linha destacada definida." : "A linha do seguro é opcional, mas recomendada."}</small>
      <button type="button" className="outline" onClick={() => { setCrop(null); setHighlight(null); }}>Limpar marcações</button>
      <button type="button" className="primary" disabled={!crop || !fileId} onClick={() => onApply({ fileId: anchor.fileId ?? fileId, page: anchor.page ?? page, crop, highlight })}>Aplicar recorte</button>
    </div>
  </ModalShell>;
}
