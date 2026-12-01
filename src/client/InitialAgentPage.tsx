import { Bot, CheckCircle2, ClipboardCopy, Download, Eye, FilePlus2, FileText, LoaderCircle, Plus, RefreshCw, Scissors, Trash2, UploadCloud, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { InitialPetitionBody, Letterhead, LetterFooter, MORAL_DAMAGES_CENTS } from "./InitialPetitionDocument";
import { centsToInput, cropPageImage, openDocument, parseMoneyToCents } from "./initialPdf";
import { ModalShell } from "./ui";
import { formatBRL, normalizePetitionData, sumInsuranceCents, type PetitionContract, type PetitionCrop, type PetitionData } from "../worker/initial-petition-data";

type CaseStatus = "draft" | "awaiting_read" | "read";
interface CaseSummary { id: string; title: string; status: CaseStatus; createdByName: string | null; updatedAt: string; files: number; petitions: number }
interface CaseFile { id: string; fileName: string; mime: string; size: number; pages: number; readPages: number }
interface PetitionRow { id: string; bankName: string; data: PetitionData; causeValueCents: number | null; reviewed: boolean; updatedAt: string }
interface CaseDetail extends Omit<CaseSummary, "files" | "petitions"> { files: CaseFile[]; petitions: PetitionRow[] }

const STATUS_LABEL: Record<CaseStatus, string> = { draft: "Reunindo documentos", awaiting_read: "Aguardando o Claude", read: "Lido pelo Claude" };
const POLL_MS = 6000;

function valid<T>(value: unknown, check: (item: Record<string, unknown>) => boolean): value is T {
  return Boolean(value) && typeof value === "object" && check(value as Record<string, unknown>);
}

const isCaseList = (value: unknown): value is { cases: CaseSummary[] } => valid(value, (item) => Array.isArray(item.cases));
const isCaseDetail = (value: unknown): value is CaseDetail => valid(value, (item) => typeof item.id === "string" && Array.isArray(item.files) && Array.isArray(item.petitions));

function guessMime(file: File): string {
  if (file.type) return file.type;
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function fileSize(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

interface UploadItem { id: string; name: string; stage: string; done: number; total: number; error?: string }

export function InitialAgentPage() {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadingRef = useRef(false);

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
  useEffect(() => { setConfirmDelete(false); if (selectedId) void loadDetail(selectedId); else setDetail(null); }, [selectedId, loadDetail]);
  // Atualiza sozinho (o Claude devolve os dados por fora da tela): a cada 6 s com a aba visível.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible" || uploadingRef.current) return;
      void loadCases();
      if (selectedId) void loadDetail(selectedId);
    };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [loadCases, loadDetail, selectedId]);

  async function createCase() {
    const title = newTitle.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      const created = await api<unknown>("/api/initial-cases", { method: "POST", body: JSON.stringify({ title }) });
      if (!isCaseDetail(created)) throw new Error("Resposta inesperada ao criar o caso.");
      setNewTitle(""); setError(""); await loadCases(); setSelectedId(created.id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível criar o caso."); }
    finally { setBusy(false); }
  }

  async function uploadFiles(files: File[]) {
    if (!detail || !files.length) return;
    const caseId = detail.id;
    uploadingRef.current = true;
    for (const file of files) {
      const id = crypto.randomUUID();
      const patch = (change: Partial<UploadItem>) => setUploads((current) => current.map((item) => item.id === id ? { ...item, ...change } : item));
      setUploads((current) => [...current, { id, name: file.name, stage: "Abrindo o arquivo…", done: 0, total: 1 }]);
      try {
        const mime = guessMime(file);
        if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)) throw new Error("Use PDF ou imagem (JPG, PNG, WEBP).");
        const opened = await openDocument(file);
        try {
          patch({ stage: "Enviando o original…", total: opened.pages });
          const response = await fetch(`/api/initial-cases/${encodeURIComponent(caseId)}/files?filename=${encodeURIComponent(file.name)}&pages=${opened.pages}`, { method: "POST", headers: { "Content-Type": mime }, body: file, credentials: "same-origin" });
          const created = await response.json().catch(() => null) as { id?: string; error?: string } | null;
          if (!response.ok || !created?.id) throw new Error(created?.error ?? "Não foi possível enviar o arquivo.");
          for (let page = 1; page <= opened.pages; page += 1) {
            patch({ stage: `Lendo a página ${page} de ${opened.pages}…`, done: page - 1 });
            const prepared = await opened.page(page);
            const form = new FormData();
            form.set("text", prepared.text);
            if (prepared.image) form.set("image", prepared.image, `p${page}.jpg`);
            const sent = await fetch(`/api/initial-cases/${encodeURIComponent(caseId)}/files/${encodeURIComponent(created.id)}/pages/${page}`, { method: "POST", body: form, credentials: "same-origin" });
            if (!sent.ok) throw new Error((await sent.json().catch(() => null) as { error?: string } | null)?.error ?? `Falha ao enviar a página ${page}.`);
          }
        } finally { opened.close(); }
        patch({ stage: "Pronto", done: opened.pages });
      } catch (reason) { patch({ stage: "Falhou", error: reason instanceof Error ? reason.message : "Falha ao processar o arquivo." }); }
    }
    uploadingRef.current = false;
    await loadDetail(caseId); await loadCases();
    window.setTimeout(() => setUploads((current) => current.filter((item) => item.error)), 2500);
  }

  async function setStatus(status: CaseStatus) {
    if (!detail || busy) return;
    setBusy(true);
    try {
      const data = await api<unknown>(`/api/initial-cases/${encodeURIComponent(detail.id)}`, { method: "PATCH", body: JSON.stringify({ status }) });
      if (!isCaseDetail(data)) throw new Error("Resposta inesperada.");
      setDetail(data); setError(""); void loadCases();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível atualizar o caso."); }
    finally { setBusy(false); }
  }

  async function removeFile(fileId: string) {
    if (!detail) return;
    try { await api(`/api/initial-cases/${encodeURIComponent(detail.id)}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }); await loadDetail(detail.id); void loadCases(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível remover o arquivo."); }
  }

  async function deleteCase() {
    if (!detail) return;
    try { await api(`/api/initial-cases/${encodeURIComponent(detail.id)}`, { method: "DELETE" }); setSelectedId(null); await loadCases(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível apagar o caso."); }
  }

  const request = detail ? `Gere a petição inicial de venda casada do caso "${detail.title}" (caso_id ${detail.id}) no sistema Karrer: use inicial_casos, leia todos os documentos com inicial_ler_arquivo e devolva os dados com inicial_salvar_dados.` : "";
  async function copyRequest() {
    try { await navigator.clipboard.writeText(request); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setError("Não consegui copiar. Selecione o texto e copie manualmente."); }
  }

  const pendingUpload = uploads.some((item) => !item.error && item.stage !== "Pronto");

  return <section className="page ia-page">
    <header className="ia-hero">
      <div className="ia-hero-icon"><Bot size={30} /></div>
      <div><span className="eyebrow">Agentes</span><h1>Inicial de venda casada</h1><p>Arraste os documentos do cliente, peça ao Claude para ler e revise a petição pronta no papel timbrado. <b>Uma petição por banco</b>, com quantos contratos houver.</p></div>
    </header>
    {error && <p className="ia-error" role="alert">{error}</p>}
    <div className="ia-layout">
      <aside className="ia-cases" aria-label="Casos">
        <form className="ia-new" onSubmit={(event) => { event.preventDefault(); void createCase(); }}>
          <input value={newTitle} onChange={(event) => setNewTitle(event.target.value)} placeholder="Nome do cliente" maxLength={120} aria-label="Nome do novo caso" />
          <button type="submit" disabled={!newTitle.trim() || busy} aria-label="Criar caso"><Plus size={16} /></button>
        </form>
        {loading ? <p className="ia-muted"><LoaderCircle className="spin" size={14} /> Carregando…</p> : !cases.length ? <p className="ia-muted">Nenhum caso ainda. Digite o nome do cliente e crie o primeiro.</p> : <ul>
          {cases.map((item) => <li key={item.id}><button type="button" className={item.id === selectedId ? "active" : ""} onClick={() => setSelectedId(item.id)}>
            <strong>{item.title}</strong><span className={`ia-chip ${item.status}`}>{STATUS_LABEL[item.status]}</span><small>{item.files} arquivo(s) · {item.petitions} petição(ões)</small>
          </button></li>)}
        </ul>}
      </aside>
      <div className="ia-main">
        {!detail ? <div className="ia-empty"><FilePlus2 size={30} /><p>Escolha um caso ao lado ou crie um novo para começar.</p></div> : <>
          <section className="ia-panel">
            <header><div><h2>{detail.title}</h2><span className={`ia-chip ${detail.status}`}>{STATUS_LABEL[detail.status]}</span></div>
              <button type="button" className={`ia-danger${confirmDelete ? " armed" : ""}`} onClick={() => confirmDelete ? void deleteCase() : setConfirmDelete(true)} onBlur={() => setConfirmDelete(false)}><Trash2 size={14} /> {confirmDelete ? "Confirmar: apagar o caso" : "Apagar caso"}</button></header>
            <div className={`ia-drop${dragging ? " over" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
              onDrop={(event) => { event.preventDefault(); setDragging(false); void uploadFiles(Array.from(event.dataTransfer.files)); }} onClick={() => inputRef.current?.click()} role="button" tabIndex={0}
              onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") inputRef.current?.click(); }}>
              <UploadCloud size={28} /><strong>Arraste aqui os documentos do cliente</strong><span>RG/CNH, comprovante de residência, contrato do banco, extrato… (PDF ou imagem, até 20 MB cada)</span>
              <input ref={inputRef} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" hidden onChange={(event) => { void uploadFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
            </div>
            {uploads.length > 0 && <ul className="ia-uploads">{uploads.map((item) => <li key={item.id} className={item.error ? "bad" : item.stage === "Pronto" ? "ok" : ""}>
              <FileText size={15} /><span>{item.name}</span><em>{item.error ?? item.stage}</em>
              {!item.error && item.stage !== "Pronto" && <progress value={item.done} max={Math.max(item.total, 1)} />}
            </li>)}</ul>}
            {detail.files.length > 0 && <ul className="ia-files">{detail.files.map((file) => <li key={file.id}>
              <FileText size={16} /><div><strong>{file.fileName}</strong><small>{file.pages} página(s) · {fileSize(file.size)}{file.readPages < file.pages ? ` · ${file.readPages}/${file.pages} lidas` : ""}</small></div>
              <button type="button" onClick={() => void removeFile(file.id)} aria-label={`Remover ${file.fileName}`}><X size={14} /></button>
            </li>)}</ul>}
            <div className="ia-claude">
              <div><strong>Peça ao Claude</strong><p>No Claude (com o conector Karrer ligado e <b>Permitir ações</b> ativo), cole o pedido abaixo. Ele lê os documentos e devolve os dados; a petição aparece aqui sozinha.</p>
                <code>{request}</code></div>
              <div className="ia-claude-actions">
                <button type="button" className="primary" disabled={busy || pendingUpload || detail.files.length === 0 || detail.status === "awaiting_read"} onClick={() => void setStatus("awaiting_read")}><CheckCircle2 size={15} /> {detail.status === "awaiting_read" ? "Aguardando o Claude…" : "Marcar como pronto para o Claude"}</button>
                <button type="button" className="outline" onClick={() => void copyRequest()}><ClipboardCopy size={15} /> {copied ? "Copiado!" : "Copiar pedido"}</button>
                {detail.status === "awaiting_read" && <button type="button" className="outline" onClick={() => void setStatus("draft")}>Cancelar espera</button>}
              </div>
            </div>
          </section>
          {detail.petitions.length > 0 && <PetitionsPanel caseDetail={detail} onChanged={(next) => { setDetail(next); void loadCases(); }} />}
        </>}
      </div>
    </div>
  </section>;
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
    <PetitionEditor key={`${current.id}:${current.updatedAt}`} caseDetail={caseDetail} petition={current} onChanged={onChanged} />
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
  const crops = useCropImages(caseDetail.id, data.contracts);
  const causeCents = parseMoneyToCents(cause);
  const total = sumInsuranceCents(data);
  const missing = useMemo(() => {
    const list: string[] = [];
    if (!causeCents) list.push("Informe o valor da causa");
    data.contracts.forEach((contract, index) => { if (!crops[index]) list.push(`Defina o recorte do contrato ${contract.contractNumber || index + 1}`); });
    return list;
  }, [causeCents, crops, data.contracts]);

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
      <label><span>Valor da causa (você define)</span><input value={cause} onChange={(event) => setCause(event.target.value)} placeholder="0,00" inputMode="decimal" aria-label="Valor da causa" /></label>
      <small>Referência: danos materiais em dobro {formatBRL(total * 2)} + dano moral {formatBRL(MORAL_DAMAGES_CENTS)} = {formatBRL(total * 2 + MORAL_DAMAGES_CENTS)}. Não é preenchido automaticamente.</small>
    </div>
    {missing.length > 0 && <ul className="ia-missing">{missing.map((item) => <li key={item}>{item}</li>)}</ul>}
    {message && <p className="ia-message" role="status">{message}</p>}
    <div className="ia-actions">
      <button type="button" className="outline" disabled={saving} onClick={() => void save()}>{saving ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />} Salvar alterações</button>
      <button type="button" className="outline" onClick={() => setPreview(true)}><Eye size={15} /> Ver petição</button>
      <button type="button" className="outline" disabled={saving} onClick={() => void save({ reviewed: !petition.reviewed })}><CheckCircle2 size={15} /> {petition.reviewed ? "Revisada (desmarcar)" : "Marcar como revisada"}</button>
      <button type="button" className="primary" disabled={missing.length > 0 || saving} onClick={() => void printPdf()}><Download size={15} /> Gerar PDF</button>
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
    const timer = window.setTimeout(() => window.print(), 250);
    return () => { window.clearTimeout(timer); window.removeEventListener("afterprint", finish); document.title = previousTitle; };
  }, [title]);
  return createPortal(<div className="ip-print-root" aria-hidden="true">
    <div className="ip-print-bg"><Letterhead variant="print" /><LetterFooter /></div>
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
