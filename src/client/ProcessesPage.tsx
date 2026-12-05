import { AlertTriangle, BriefcaseBusiness, CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock3, FileText, Gavel, History, LoaderCircle, Pencil, Plus, Printer, Search, Trash2, Upload, Users, X } from "lucide-react";
import { printLight } from "./theme";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { matchesSearch } from "./search";
import { processTypeExtraFields, processTypeLabel, processTypeOptions } from "./processType";
import { maskCpfCnpj } from "./masks";
import type { ProcessPrefill, Contact, ProcessNature, ProcessParty, ProcessStatus, ProcessSummary, UrgencyLevel, User } from "./types";

export type LawyerOption = { id: string; fullName: string; oabNumber: string; oabState: string };
export type UserOption = { id: string; name: string; professionalRole: string | null };
export type ParentProcessOption = { id: string; internalCode: string; cnjNumber: string | null; title: string };
type ProcessClientOrigin = "" | "instagram" | "facebook" | "person_referral";
type ProcessDraftStatus = "idle" | "loading" | "saving" | "saved" | "error";
type ProcessDetail = ProcessSummary & {
  lawyerDetails: Array<{ id: string; fullName: string; oabNumber: string; oabState: string; relationType: string }>;
  parties: ProcessParty[];
  deletedTasks?: Array<{ id: string; title: string; status: string; assigneeName: string | null; dueAt: string | null; deletedAt: string; deletedByName: string | null }>;
  tasks: Array<{ id: string; title: string; description: string | null; status: string; priority: string; dueAt: string | null; assigneeName: string | null; createdByName: string | null; creationSource: "contract_signed" | "controladoria" | null }>;
  publications: Array<{ id: string; cnjNumber: string | null; tribunal: string | null; courtBody: string | null; proceduralClass: string | null; communicationType: string | null; status: string; publishedOn: string | null; originalText: string; isCriminal: boolean; urgencyLevel: UrgencyLevel | null }>;
  events: Array<{ id: string; title: string; startsAt: string; endsAt: string; allDay: number; htmlLink: string | null }>;
  timeline: Array<{ id: string; eventType: string; title: string; description: string | null; source: string; happenedAt: string; createdByName: string | null }>;
  childProcesses: Array<{ id: string; internalCode: string; cnjNumber: string | null; title: string; status: ProcessStatus; originProcessId: string | null }>;
};

export type ProcessForm = {
  title: string; cnjNumber: string; protocolNumber: string; nature: ProcessNature; legalArea: string; actionGroup: string; actionType: string;
  processType: string; processTypeDetails: Record<string, string>;
  subject: string; phase: string; stage: string; situation: string; court: string; branch: string; comarca: string; courtDivision: string;
  courtBody: string; instance: string; distributionDate: string; filingDate: string; requestDate: string; status: ProcessStatus;
  responsibleUserId: string; lawyerIds: string[]; clientParty: string; clientDocument: string; clientContactId: string | null; clientOrigin: ProcessClientOrigin; clientReferrerName: string; originProcessId: string | null; originProcessLabel: string; activeParty: string; passiveParty: string; thirdParties: string; notes: string; internalNotes: string;
  initialTaskTitle: string; initialTaskAssigneeId: string; initialTaskPriority: string; initialTaskDueAt: string;
};

export const emptyForm: ProcessForm = {
  title: "", cnjNumber: "", protocolNumber: "", nature: "judicial", legalArea: "", actionGroup: "", actionType: "", processType: "", processTypeDetails: {}, subject: "", phase: "", stage: "", situation: "",
  court: "", branch: "", comarca: "", courtDivision: "", courtBody: "", instance: "", distributionDate: "", filingDate: "", requestDate: "", status: "active",
  responsibleUserId: "", lawyerIds: [], clientParty: "", clientDocument: "", clientContactId: null, clientOrigin: "", clientReferrerName: "", originProcessId: null, originProcessLabel: "", activeParty: "", passiveParty: "", thirdParties: "", notes: "", internalNotes: "",
  initialTaskTitle: "", initialTaskAssigneeId: "", initialTaskPriority: "normal", initialTaskDueAt: "",
};

const phaseOptions = ["Conhecimento", "Recursal", "Execução", "Cumprimento de sentença", "Arquivado"];
const stageOptions = ["Petição inicial", "Citação/Intimação", "Contestação", "Réplica", "Instrução", "Alegações finais", "Sentença", "Recurso", "Trânsito em julgado"];
const situationOptions = ["Em andamento", "Aguardando decisão", "Aguardando audiência", "Suspenso", "Arquivado", "Encerrado"];

function formatCpf(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 11 ? `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}` : value ?? "";
}

const statusLabels: Record<ProcessStatus, string> = { active: "Ativo", archived: "Arquivado", closed: "Encerrado" };
const clientOriginLabels: Record<Exclude<ProcessClientOrigin, "">, string> = { instagram: "Instagram", facebook: "Facebook", person_referral: "Indicação" };
const partyLabels: Record<string, string> = { client: "Cliente", active: "Polo ativo", passive: "Polo passivo", third_party: "Terceiro", representative: "Representante", other: "Outra parte" };
const urgencyLabels: Record<UrgencyLevel, string> = { medio: "Médio", urgente: "Urgente", prioritario: "Prioritário" };
const taskPriorityLabels: Record<string, string> = { low: "Baixa", normal: "Normal", high: "Alta", urgent: "Urgente" };
const timelineIcons: Record<string, typeof FileText> = { created: FileText, updated: Pencil, status_changed: CheckCircle2, publication_linked: Gavel, legal_referral_filed: Gavel };
const detailTabs = [["resumo", "Resumo"], ["parties", "Partes"], ["publications", "Intimações"], ["tasks", "Tarefas e agenda"], ["timeline", "Movimentações"]] as const;
type DetailTab = typeof detailTabs[number][0];

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatDate(value);
  return date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatCnjInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 20);
  if (digits.length < 20) return digits;
  return `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16)}`;
}

function processParties(form: ProcessForm): Array<{ name: string; role: string; document?: string; contactId?: string }> {
  const parties: Array<{ name: string; role: string; document?: string; contactId?: string }> = [];
  if (form.clientParty.trim()) parties.push({ name: form.clientParty.trim(), role: "client", document: form.clientDocument.trim() || undefined, contactId: form.clientContactId ?? undefined });
  if (form.activeParty.trim()) parties.push({ name: form.activeParty.trim(), role: "active" });
  if (form.passiveParty.trim()) parties.push({ name: form.passiveParty.trim(), role: "passive" });
  for (const name of form.thirdParties.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).slice(0, 20)) parties.push({ name, role: "third_party" });
  return parties;
}

function normalizeProcessDraft(value: unknown): ProcessForm {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const draft = { ...emptyForm, ...source } as Record<string, unknown>;
  const textFields = ["title", "cnjNumber", "protocolNumber", "legalArea", "actionGroup", "actionType", "subject", "phase", "stage", "situation", "court", "branch", "comarca", "courtDivision", "courtBody", "instance", "distributionDate", "filingDate", "requestDate", "responsibleUserId", "clientParty", "clientDocument", "clientReferrerName", "originProcessLabel", "activeParty", "passiveParty", "thirdParties", "notes", "internalNotes", "initialTaskTitle", "initialTaskAssigneeId", "initialTaskPriority", "initialTaskDueAt"];
  for (const key of textFields) if (typeof draft[key] !== "string") draft[key] = emptyForm[key as keyof ProcessForm];
  draft.nature = draft.nature === "administrative" ? "administrative" : "judicial";
  draft.status = draft.status === "archived" || draft.status === "closed" ? draft.status : "active";
  draft.clientOrigin = draft.clientOrigin === "instagram" || draft.clientOrigin === "facebook" || draft.clientOrigin === "person_referral" ? draft.clientOrigin : "";
  draft.processTypeDetails = draft.processTypeDetails && typeof draft.processTypeDetails === "object" && !Array.isArray(draft.processTypeDetails) ? draft.processTypeDetails : {};
  draft.lawyerIds = Array.isArray(draft.lawyerIds) ? draft.lawyerIds.filter((id): id is string => typeof id === "string").slice(0, 20) : [];
  draft.clientContactId = typeof draft.clientContactId === "string" ? draft.clientContactId : null;
  draft.originProcessId = typeof draft.originProcessId === "string" ? draft.originProcessId : null;
  return draft as ProcessForm;
}

export function ProcessesPage({ currentUser, contacts, initialProcessId = null, onInitialProcessOpened, newProcessPrefill = null, onNewProcessPrefillHandled, taskEditor, modalOnly = false, onModalClosed }: { modalOnly?: boolean; onModalClosed?: () => void; currentUser: User; contacts: Contact[]; initialProcessId?: string | null; onInitialProcessOpened?: () => void; newProcessPrefill?: ProcessPrefill | null; onNewProcessPrefillHandled?: () => void; taskEditor?: (props: { taskId: string; processId: string; onClose: () => void; onChanged: () => void }) => React.ReactNode }) {
  const [processes, setProcesses] = useState<ProcessSummary[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 12, total: 0, pages: 0 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [form, setForm] = useState<ProcessForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const taskSubmissionKey = useRef<string | null>(null);
  const [detail, setDetail] = useState<ProcessDetail | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  useEffect(() => { if (!detail) setEditingTaskId(null); }, [detail]);
  // Modo "só o modal" (aberto de dentro da Controladoria): avisa quando a pessoa fecha o processo para a tela de origem recarregar.
  const modalWasOpen = useRef(false);
  useEffect(() => {
    if (!modalOnly) return;
    if (detail || showForm) { modalWasOpen.current = true; return; }
    if (modalWasOpen.current) { modalWasOpen.current = false; onModalClosed?.(); }
  }, [modalOnly, detail, showForm, onModalClosed]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [lawyers, setLawyers] = useState<LawyerOption[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [processOptions, setProcessOptions] = useState<ParentProcessOption[]>([]);
  const [draftStatus, setDraftStatus] = useState<ProcessDraftStatus>("idle");
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const draftHydratedRef = useRef(false);
  const draftSaveTimerRef = useRef<number | null>(null);
  const draftSavePromiseRef = useRef<Promise<unknown> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: status ? "12" : "50" });
      if (appliedSearch) params.set("q", appliedSearch);
      if (status) params.set("status", status);
      const result = await api<{ processes: ProcessSummary[]; pagination: typeof pagination }>(`/api/processes?${params}`);
      setProcesses(result.processes);
      setPagination(result.pagination);
    } finally { setLoading(false); }
  }, [appliedSearch, page, status]);

  useEffect(() => { void load().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar os processos.", tone: "error" })); }, [load]);
  useEffect(() => { void api<{ lawyers: LawyerOption[]; users: UserOption[]; processes?: ParentProcessOption[] }>("/api/processes/options").then((result) => { setLawyers(result.lawyers); setUsers(result.users); setProcessOptions(result.processes ?? []); }).catch(() => undefined); }, []);

  useEffect(() => {
    if (!showForm || editingId || !draftHydratedRef.current) return;
    if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current);
    if (JSON.stringify(form) === JSON.stringify(emptyForm)) { setDraftStatus("idle"); return; }
    draftSaveTimerRef.current = window.setTimeout(() => {
      setDraftStatus("saving");
      const request = api<{ draftId: string | null; updatedAt: string }>("/api/processes/draft", { method: "PUT", body: JSON.stringify({ payload: form }) });
      draftSavePromiseRef.current = request;
      void request.then((result) => { setDraftId(result.draftId); setDraftUpdatedAt(result.updatedAt); setDraftStatus("saved"); }).catch(() => setDraftStatus("error")).finally(() => { if (draftSavePromiseRef.current === request) draftSavePromiseRef.current = null; });
    }, 700);
    return () => { if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current); };
  }, [editingId, form, showForm]);

  async function openNew() {
    taskSubmissionKey.current = null;
    draftHydratedRef.current = false;
    setEditingId(null); setForm(emptyForm); setDraftId(null); setDraftUpdatedAt(null); setDraftStatus("loading"); setNotice(null);
    try {
      const result = await api<{ draft: { id: string; payload: unknown; updatedAt: string } | null }>("/api/processes/draft");
      if (result.draft) {
        setForm(normalizeProcessDraft(result.draft.payload));
        setDraftId(result.draft.id); setDraftUpdatedAt(result.draft.updatedAt); setDraftStatus("saved");
      } else setDraftStatus("idle");
    } catch { setDraftStatus("error"); }
    finally { draftHydratedRef.current = true; setShowForm(true); }
  }
  function closeForm() {
    if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current);
    draftHydratedRef.current = false;
    setShowForm(false); setDraftStatus("idle");
  }
  async function discardDraft() {
    if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current);
    draftHydratedRef.current = false;
    if (draftSavePromiseRef.current) await draftSavePromiseRef.current;
    try {
      await api("/api/processes/draft", { method: "DELETE" });
      setForm(emptyForm); setDraftId(null); setDraftUpdatedAt(null); setDraftStatus("idle"); setShowForm(false);
      setNotice({ message: "Rascunho descartado.", tone: "success" });
    } catch { draftHydratedRef.current = true; setDraftStatus("error"); setNotice({ message: "Não foi possível descartar o rascunho.", tone: "error" }); }
  }
  async function openDetail(processId: string) {
    setDetailLoading(true);
    try { const result = await api<{ process: ProcessDetail }>(`/api/processes/${encodeURIComponent(processId)}`); setDetail(result.process); }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível abrir o processo.", tone: "error" }); }
    finally { setDetailLoading(false); }
  }
  useEffect(() => {
    if (!initialProcessId) return;
    void openDetail(initialProcessId);
    onInitialProcessOpened?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProcessId]);
  // Vindo do Jurídico ("protocolado → cadastrar processo"): abre o formulário novo já com o cliente. Não mexe no rascunho salvo.
  const referralIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!newProcessPrefill) return;
    referralIdRef.current = newProcessPrefill.referralId;
    taskSubmissionKey.current = null;
    draftHydratedRef.current = false;
    setEditingId(null); setDetail(null); setDraftId(null); setDraftUpdatedAt(null); setDraftStatus("idle"); setNotice(null);
    setForm({ ...emptyForm, cnjNumber: newProcessPrefill.cnjNumber ?? "", clientParty: newProcessPrefill.contactName, clientContactId: newProcessPrefill.contactId, clientDocument: newProcessPrefill.contactCpf ?? "", filingDate: newProcessPrefill.filingDate ?? "", responsibleUserId: newProcessPrefill.responsibleUserId ?? "" });
    setShowForm(true);
    onNewProcessPrefillHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newProcessPrefill]);
  function editProcess(process: ProcessDetail) {
    const byRole = (role: string) => process.parties.find((party) => party.role === role)?.name ?? "";
    const clientParty = process.parties.find((party) => party.role === "client");
    taskSubmissionKey.current = null;
    setEditingId(process.id);
    setForm({ ...emptyForm, title: process.title, cnjNumber: process.cnjNumber ?? "", protocolNumber: process.protocolNumber ?? "", nature: process.nature, legalArea: process.legalArea ?? "", actionGroup: process.actionGroup ?? "", actionType: process.actionType ?? "", processType: process.processType ?? "", processTypeDetails: process.processTypeDetails ?? {}, subject: process.subject ?? "", phase: process.phase ?? "", stage: process.stage ?? "", situation: process.situation ?? "", court: process.court ?? "", branch: process.branch ?? "", comarca: process.comarca ?? "", courtDivision: process.courtDivision ?? "", courtBody: process.courtBody ?? "", instance: process.instance ?? "", distributionDate: process.distributionDate ?? "", filingDate: process.filingDate ?? "", requestDate: process.requestDate ?? "", status: process.status, responsibleUserId: process.responsibleUserId ?? "", lawyerIds: process.lawyerDetails.map((lawyer) => lawyer.id), clientParty: byRole("client"), clientDocument: clientParty?.document ?? "", clientContactId: clientParty?.contactId ?? null, clientOrigin: process.clientOrigin ?? "", clientReferrerName: process.clientReferrerName ?? "", originProcessId: process.originProcessId ?? null, originProcessLabel: process.originProcessId ? `${process.originProcessInternalCode ?? "Processo vinculado"} · ${process.originProcessTitle ?? ""}`.trim() : "", activeParty: byRole("active"), passiveParty: byRole("passive"), thirdParties: process.parties.filter((party) => party.role === "third_party").map((party) => party.name).join("\n"), notes: process.notes ?? "", internalNotes: process.internalNotes ?? "" });
    setDetail(null); setShowForm(true);
  }
  async function removeProcess(process: ProcessDetail) {
    if (!window.confirm(`Excluir o processo “${process.internalCode} · ${process.title}”? Essa ação não pode ser desfeita. Tarefas, eventos e intimações vinculados permanecem no sistema, mas sem o vínculo com este processo. Recursos/processos derivados também permanecem no sistema, mas perderão o vínculo com este processo principal.`)) return;
    try {
      await api(`/api/processes/${encodeURIComponent(process.id)}`, { method: "DELETE" });
      setDetail(null); setPage(1); await load();
      setNotice({ message: "Processo excluído.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível excluir o processo.", tone: "error" }); }
  }
  function setField<K extends keyof ProcessForm>(key: K, value: ProcessForm[K]) { setForm((current) => ({ ...current, [key]: value })); }
  function processFormValidationMessage(): string | null {
    if (form.notes.length > 6000) return `As notas da equipe excedem 6.000 caracteres (${form.notes.length}). Reduza o texto antes de salvar.`;
    if (form.internalNotes.length > 6000) return `As notas internas excedem 6.000 caracteres (${form.internalNotes.length}). Reduza o texto antes de salvar.`;
    return null;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setNotice(null);
    const validationMessage = processFormValidationMessage();
    if (validationMessage) { setNotice({ message: validationMessage, tone: "error" }); setSaving(false); return; }
    if (!editingId) {
      if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current);
      if (draftSavePromiseRef.current) await draftSavePromiseRef.current;
    }
    const referralIdAtSubmit = referralIdRef.current;
    const { originProcessLabel: _originProcessLabel, ...persistedForm } = form;
    const body = { ...persistedForm, cnjNumber: form.cnjNumber || null, parties: processParties(form), ...(!editingId && referralIdAtSubmit ? { legalReferralId: referralIdAtSubmit } : {}) };
    try {
      const result = await api<{ processId: string; linkedContactName: string | null; initialTaskCreated?: boolean }>(editingId ? `/api/processes/${encodeURIComponent(editingId)}` : "/api/processes", { method: editingId ? "PATCH" : "POST", body: JSON.stringify(body) });
      let baseMessage = editingId ? "Processo atualizado." : "Processo cadastrado com sucesso.";
      if (!editingId && result.initialTaskCreated) baseMessage += " Tarefa inicial criada.";
      if (editingId && form.initialTaskTitle.trim()) {
        const idempotencyKey = taskSubmissionKey.current ?? crypto.randomUUID();
        taskSubmissionKey.current = idempotencyKey;
        try {
          await api(`/api/processes/${encodeURIComponent(editingId)}/tasks`, { method: "POST", body: JSON.stringify({
            title: form.initialTaskTitle,
            assigneeId: form.initialTaskAssigneeId || null,
            priority: form.initialTaskPriority,
            dueAt: form.initialTaskDueAt ? new Date(`${form.initialTaskDueAt}T09:00:00-04:00`).toISOString() : null,
            processId: editingId,
            idempotencyKey,
          }) });
          taskSubmissionKey.current = null;
          baseMessage += " Nova tarefa vinculada criada.";
        } catch (reason) {
          setShowForm(false);
          setNotice({ message: `Processo atualizado, mas a tarefa não foi criada: ${reason instanceof Error ? reason.message : "tente novamente pela ficha do processo."}`, tone: "error" });
          if (page === 1) void load().catch(() => undefined);
          else setPage(1);
          return;
        }
      }
      const registeredFromReferral = !editingId && Boolean(referralIdAtSubmit);
      const successMessage = (result.linkedContactName ? `${baseMessage} Vinculado ao cliente: ${result.linkedContactName}.` : baseMessage) + (registeredFromReferral ? " A equipe foi avisada no chat." : "");
      if (!editingId) { draftHydratedRef.current = false; setDraftId(null); setDraftUpdatedAt(null); setDraftStatus("idle"); }
      referralIdRef.current = null;
      setShowForm(false);
      setNotice({ message: successMessage, tone: "success" });
      if (page === 1) void load().catch(() => undefined);
      else setPage(1);
    }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível salvar o processo.", tone: "error" }); }
    finally { setSaving(false); }
  }
  function submitSearch(event: FormEvent) { event.preventDefault(); setPage(1); setAppliedSearch(search.trim()); }
  const visibleRange = useMemo(() => pagination.total === 0 ? "Nenhum processo" : `${(pagination.page - 1) * pagination.limit + 1}–${Math.min(pagination.page * pagination.limit, pagination.total)} de ${pagination.total}`, [pagination]);
  const draftAvailable = Boolean(draftId) || JSON.stringify(form) !== JSON.stringify(emptyForm);

  return <section className={`page processes-page${modalOnly ? " processes-modal-only" : ""}`}><div className="processes-chrome" hidden={modalOnly}><header className="processes-hero"><div className="processes-hero-copy"><div className="processes-hero-kicker"><span className="processes-hero-badge"><BriefcaseBusiness size={13} /> Operação jurídica</span><span className="processes-hero-status">Gestão centralizada</span></div><h1>Processos</h1><p>Cadastro central, partes, responsáveis, prazos, intimações e agenda no mesmo contexto.</p></div><div className="processes-hero-actions">{currentUser.role === "admin" && <button className="outline" onClick={() => setShowImportModal(true)} title="Importar processos de uma planilha exportada do Astrea ou similar"><Upload size={15} /> Importar</button>}<button className="outline" onClick={() => setShowReportModal(true)}><Printer size={15} /> Gerar relatório</button><button className="primary" onClick={openNew}><Plus size={16} /> Novo processo</button></div></header>{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}<div className="process-kpis"><div><span>Processos cadastrados</span><strong>{pagination.total}</strong></div><div><span>Em acompanhamento</span><strong>{processes.filter((item) => item.status === "active").length}</strong></div><div><span>Intimações vinculadas</span><strong>{processes.reduce((sum, item) => sum + item.publicationCount, 0)}</strong></div><div><span>Eventos na agenda</span><strong>{processes.reduce((sum, item) => sum + item.eventCount, 0)}</strong></div></div><div className="process-toolbar"><form onSubmit={submitSearch}><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por código, CNJ, nome, CPF, telefone ou parte" /><button className="outline">Buscar</button></form><select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}><option value="">Todos os status</option><option value="active">Ativos</option><option value="archived">Arquivados</option><option value="closed">Encerrados</option></select></div><div className="process-list">{loading ? <div className="card process-empty"><LoaderCircle className="spin" size={22} /> Carregando processos...</div> : processes.length === 0 ? <div className="card process-empty"><BriefcaseBusiness size={28} /><strong>Nenhum processo cadastrado</strong><p>Comece pelo botão “Novo processo”. O número CNJ é opcional.</p><button className="primary" onClick={openNew}><Plus size={15} /> Cadastrar primeiro processo</button></div> : processes.map((process) => <article className="card process-card" key={process.id} onClick={() => void openDetail(process.id)}><div className="process-card-heading"><span className={`process-status process-status-${process.status}`}>{statusLabels[process.status]}</span><code>{process.internalCode}</code><span className="process-updated">Atualizado em {formatDate(process.updatedAt)}</span></div><h2>{process.title}</h2><div className="process-card-context">{process.clientNames && <span><Users size={13} /> {process.clientNames}</span>}{process.processType && <span><Gavel size={13} /> {processTypeLabel(process.processType)}</span>}{process.phase && <span><Clock3 size={13} /> {process.phase}</span>}{process.clientOrigin && <span className="process-origin-chip">{clientOriginLabels[process.clientOrigin]}</span>}{process.originProcessId ? <span className="process-card-parent"><Gavel size={13} /> Recurso de {process.originProcessInternalCode ?? process.originProcessTitle ?? "processo principal"}</span> : process.childProcessCount > 0 ? <span className="process-card-parent"><Gavel size={13} /> {process.childProcessCount} {process.childProcessCount === 1 ? "recurso vinculado" : "recursos vinculados"}</span> : null}</div><p className="process-identifiers">{process.cnjNumber ?? "CNJ não informado"}{process.court ? ` · ${process.court}` : ""}{process.comarca ? ` · ${process.comarca}` : ""}</p><div className="process-card-meta"><span><Users size={14} /> {process.partiesCount} partes</span><span><FileText size={14} /> {process.publicationCount} intimações</span><span><Clock3 size={14} /> {process.taskCount} tarefas</span><span><CalendarDays size={14} /> {process.eventCount} eventos</span></div><footer><div className="process-card-owner"><strong>{process.responsibleUserName || "Sem responsável definido"}</strong><span>{process.lawyers.length ? process.lawyers.join(" · ") : "Advogado não vinculado"}</span></div><button className="process-open-button" onClick={(event) => { event.stopPropagation(); void openDetail(process.id); }}>Abrir ficha <ChevronRight size={15} /></button></footer></article>)}</div>{pagination.pages > 1 && <nav className="process-pagination"><span>{visibleRange}</span><div><button className="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15} /> Anterior</button><button className="outline" disabled={page >= pagination.pages} onClick={() => setPage((value) => value + 1)}>Próxima <ChevronRight size={15} /></button></div></nav>}</div>{showForm && <ProcessFormModal form={form} setField={setField} lawyers={lawyers} users={users} contacts={contacts} processes={processOptions} currentProcessId={editingId} editing={Boolean(editingId)} saving={saving} draftStatus={draftStatus} draftUpdatedAt={draftUpdatedAt} draftAvailable={draftAvailable} onDiscardDraft={() => void discardDraft()} onSubmit={submit} onClose={closeForm} />}{showReportModal && <ProcessReportModal users={users} lawyers={lawyers} onClose={() => setShowReportModal(false)} />}{showImportModal && <ImportProcessesModal onClose={() => setShowImportModal(false)} onImported={() => { setShowImportModal(false); setPage(1); setNotice({ message: "Importação concluída. Lista recarregada.", tone: "success" }); }} />}{detailLoading && <div className="process-modal-backdrop"><div className="process-loading-modal"><LoaderCircle className="spin" size={24} /> Carregando ficha...</div></div>}{detail && <ProcessDetailModal process={detail} users={users} onClose={() => setDetail(null)} onEdit={() => editProcess(detail)} onDelete={() => void removeProcess(detail)} onOpenProcess={(processId) => void openDetail(processId)} onTaskCreated={() => void openDetail(detail.id)} onOpenTask={taskEditor ? (taskId) => setEditingTaskId(taskId) : undefined} />}
    {detail && editingTaskId && taskEditor?.({ taskId: editingTaskId, processId: detail.id, onClose: () => setEditingTaskId(null), onChanged: () => void openDetail(detail.id) })}</section>;
}

function SelectOrCustomField({ label, value, options, placeholder, onChange }: { label: string; value: string; options: readonly string[]; placeholder?: string; onChange: (value: string) => void }) {
  const known = value === "" || options.includes(value);
  const [choice, setChoice] = useState(value === "" ? "" : known ? value : "custom");
  return <label className="select-or-custom">{label}
    <select value={choice} onChange={(event) => { const next = event.target.value; setChoice(next); onChange(next === "custom" ? "" : next); }}>
      <option value="">Selecione...</option>
      {options.map((option) => <option key={option} value={option}>{option}</option>)}
      <option value="custom">Outro (digitar)</option>
    </select>
    {choice === "custom" && <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />}
  </label>;
}

function SearchComboField<T>({ items, value, onChange, onSelect, getId, getLabel, getSubLabel, matchText, placeholder, minChars = 0 }: {
  items: T[];
  value: string;
  onChange: (value: string) => void;
  onSelect: (item: T) => void;
  getId: (item: T) => string;
  getLabel: (item: T) => string;
  getSubLabel?: (item: T) => string | null;
  matchText: (item: T) => string;
  placeholder: string;
  minChars?: number;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const trimmed = value.trim();
  const suggestions = trimmed.length < minChars ? [] : (trimmed ? items.filter((item) => matchesSearch(matchText(item), trimmed)) : items).slice(0, 8);
  return <div ref={rootRef} className="client-autocomplete">
    <input value={value} autoComplete="off" placeholder={placeholder} onChange={(event) => { onChange(event.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
    {open && suggestions.length > 0 && <div className="client-autocomplete-menu" role="listbox">
      {suggestions.map((item) => <button type="button" key={getId(item)} role="option" onClick={() => { onSelect(item); setOpen(false); }}>
        <strong>{getLabel(item)}</strong>{getSubLabel?.(item) && <small>{getSubLabel(item)}</small>}
      </button>)}
    </div>}
  </div>;
}

/** Seletor de processos do relatório: a busca vai ao servidor (número, código, título, nome/CPF/telefone das partes, vara, fase...) — não só entre os primeiros 50. */
function ProcessMultiSelectField({ selectedIds, onChange }: { selectedIds: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProcessSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [known, setKnown] = useState<Record<string, ProcessSummary>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const trimmed = query.trim();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      void api<{ processes?: ProcessSummary[]; pagination?: { total: number } }>(`/api/processes?limit=50${trimmed ? `&q=${encodeURIComponent(trimmed)}` : ""}`, { signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted || !Array.isArray(data?.processes)) return;
          setResults(data.processes);
          setTotal(Number(data.pagination?.total ?? data.processes.length));
          setKnown((current) => ({ ...current, ...Object.fromEntries(data.processes!.map((process) => [process.id, process])) }));
        })
        .catch(() => undefined)
        .finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, trimmed ? 280 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, trimmed]);
  function toggle(id: string) { onChange(selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id]); }
  const allShownSelected = results.length > 0 && results.every((process) => selectedIds.includes(process.id));
  function toggleAllShown() {
    if (allShownSelected) onChange(selectedIds.filter((id) => !results.some((process) => process.id === id)));
    else onChange([...selectedIds, ...results.filter((process) => !selectedIds.includes(process.id)).map((process) => process.id)]);
  }
  return <div ref={rootRef} className="process-multiselect">
    <button type="button" className="process-multiselect-trigger" onClick={() => setOpen((value) => !value)}>
      <span>{selectedIds.length === 0 ? "Selecionar processos" : `${selectedIds.length} ${selectedIds.length === 1 ? "processo selecionado" : "processos selecionados"}`}</span>
      <ChevronDown size={14} />
    </button>
    {open && <div className="client-autocomplete-menu process-multiselect-menu" role="listbox">
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por número, nome da parte, CPF, código, vara, título..." autoFocus />
      <div className="process-multiselect-bar">
        <small>{searching ? "Buscando..." : `${results.length}${total > results.length ? ` de ${total}` : ""} ${total === 1 ? "processo" : "processos"}${trimmed ? " encontrados" : ""}`}</small>
        {results.length > 0 && <button type="button" onClick={toggleAllShown}>{allShownSelected ? "Desmarcar os listados" : `Selecionar os ${results.length} listados`}</button>}
        {selectedIds.length > 0 && <button type="button" onClick={() => onChange([])}>Limpar seleção</button>}
      </div>
      <div className="process-multiselect-options">
        {results.length === 0 ? <p className="process-multiselect-empty">{searching ? "Buscando..." : "Nenhum processo encontrado."}</p> : results.map((process) => <label key={process.id} className="process-multiselect-option">
          <input type="checkbox" checked={selectedIds.includes(process.id)} onChange={() => toggle(process.id)} />
          <span><strong>{process.internalCode} · {process.cnjNumber ?? "CNJ não informado"}</strong><small>{process.clientNames ? `${process.clientNames} · ` : ""}{process.title}</small></span>
        </label>)}
      </div>
    </div>}
    {selectedIds.length > 0 && <div className="process-multiselect-chips">
      {selectedIds.map((id) => <span key={id} className="process-multiselect-chip" title={known[id]?.title}>{known[id]?.internalCode ?? "Processo"}<button type="button" onClick={() => toggle(id)} aria-label={`Remover ${known[id]?.internalCode ?? "processo"}`}><X size={11} /></button></span>)}
    </div>}
  </div>;
}

type ProcessReportRow = {
  id: string; internalCode: string; cnjNumber: string | null; title: string; status: ProcessStatus; nature: ProcessNature; processType: string | null;
  legalArea: string | null; actionType: string | null; phase: string | null; stage: string | null; situation: string | null; court: string | null; branch: string | null;
  comarca: string | null; instance: string | null; distributionDate: string | null; filingDate: string | null; requestDate: string | null;
  clientOrigin: ProcessClientOrigin | null; clientReferrerName: string | null; clientNames: string | null; originProcessId: string | null; originProcessInternalCode: string | null;
  responsibleUserName: string; partiesCount: number; publicationCount: number; taskCount: number; eventCount: number; openTaskCount: number;
  nextTaskTitle: string | null; nextTaskDueAt: string | null; latestMovementTitle: string | null; latestMovementAt: string | null; latestMovementSource: string | null;
  movementCount: number; childProcessCount: number; updatedAt: string;
};
type ProcessReportMovement = { id: string; processId: string; internalCode: string; processTitle: string; eventType: string; title: string; description: string | null; source: string; happenedAt: string; createdByName: string };
type ProcessReport = {
  total: number;
  processes: ProcessReportRow[];
  byStatus: Array<{ status: ProcessStatus; total: number }>;
  byProcessType: Array<{ processType: string; total: number }>;
  byResponsible: Array<{ responsibleUserName: string; total: number }>;
  byPhase: Array<{ phase: string; total: number }>;
  byStage: Array<{ stage: string; total: number }>;
  bySituation: Array<{ situation: string; total: number }>;
  movements: ProcessReportMovement[];
};

const emptyProcessReportFilters = { cnjNumber: "", party: "", status: "", processType: "", phase: "", stage: "", situation: "", responsibleUserId: "", lawyerId: "", createdFrom: "", createdTo: "", updatedFrom: "", updatedTo: "" };
type ProcessReportFilters = typeof emptyProcessReportFilters;

function ProcessReportModal({ users, lawyers, onClose }: { users: UserOption[]; lawyers: LawyerOption[]; onClose: () => void }) {
  const [filters, setFilters] = useState<ProcessReportFilters>(emptyProcessReportFilters);
  const [report, setReport] = useState<ProcessReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const [includeDetails, setIncludeDetails] = useState(true);
  const [building, setBuilding] = useState(false);
  const [details, setDetails] = useState<ProcessReportDetails | null>(null);
  const [selectedProcessIds, setSelectedProcessIds] = useState<string[]>([]);
  const { cnjNumber, party, status, processType, phase, stage, situation, responsibleUserId, lawyerId, createdFrom, createdTo, updatedFrom, updatedTo } = filters;
  function setFilter<K extends keyof ProcessReportFilters>(key: K, value: string) { setFilters((current) => ({ ...current, [key]: value })); }

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (selectedProcessIds.length > 0) params.set("processIds", selectedProcessIds.join(","));
      if (cnjNumber) params.set("cnjNumber", cnjNumber);
      if (party) params.set("party", party);
      if (status) params.set("status", status);
      if (processType) params.set("processType", processType);
      if (phase) params.set("phase", phase);
      if (stage) params.set("stage", stage);
      if (situation) params.set("situation", situation);
      if (responsibleUserId) params.set("responsibleUserId", responsibleUserId);
      if (lawyerId) params.set("lawyerId", lawyerId);
      if (createdFrom) params.set("createdFrom", createdFrom);
      if (createdTo) params.set("createdTo", createdTo);
      if (updatedFrom) params.set("updatedFrom", updatedFrom);
      if (updatedTo) params.set("updatedTo", updatedTo);
      const result = await api<ProcessReport>(`/api/processes/report?${params.toString()}`, { signal });
      setReport(result);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Não foi possível carregar o relatório.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [selectedProcessIds, cnjNumber, party, status, processType, phase, stage, situation, responsibleUserId, lawyerId, createdFrom, createdTo, updatedFrom, updatedTo]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (!printing) return;
    const previousTitle = document.title;
    document.title = "Relatorio de processos";
    const finish = () => { setPrinting(false); document.title = previousTitle; };
    window.addEventListener("afterprint", finish);
    // Espera o logo carregar antes de imprimir (senão o PDF sai sem a imagem).
    let cancelled = false;
    const images = Array.from(document.querySelectorAll<HTMLImageElement>(".process-report-print img"));
    const ready = Promise.race([Promise.all(images.map((image) => image.complete ? Promise.resolve() : new Promise<void>((resolve) => { image.onload = () => resolve(); image.onerror = () => resolve(); }))), new Promise<void>((resolve) => window.setTimeout(resolve, 2500))]);
    const frame = requestAnimationFrame(() => { void ready.then(() => { if (!cancelled) printLight(); }); });
    return () => { cancelled = true; cancelAnimationFrame(frame); window.removeEventListener("afterprint", finish); document.title = previousTitle; };
  }, [printing]);

  async function generate() {
    setError("");
    if (!includeDetails || !report) { setDetails(null); setPrinting(true); return; }
    const ids = selectedProcessIds.length > 0 ? selectedProcessIds : report.processes.map((process) => process.id);
    if (ids.length === 0) { setDetails(null); setPrinting(true); return; }
    setBuilding(true);
    try {
      const data = await api<ProcessReportDetails>(`/api/processes/report/details?processIds=${encodeURIComponent(ids.slice(0, 40).join(","))}`);
      if (!data || !Array.isArray(data.items)) throw new Error("Resposta inesperada ao montar o PDF.");
      setDetails({ ...data, total: ids.length, truncated: ids.length > 40 });
      setPrinting(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível montar o PDF detalhado.");
    } finally {
      setBuilding(false);
    }
  }

  const hasFilters = Boolean(selectedProcessIds.length > 0 || cnjNumber || party || status || processType || phase || stage || situation || responsibleUserId || lawyerId || createdFrom || createdTo || updatedFrom || updatedTo);
  const responsibleName = responsibleUserId ? users.find((user) => user.id === responsibleUserId)?.name ?? null : null;
  const lawyerName = lawyerId ? lawyers.find((lawyer) => lawyer.id === lawyerId)?.fullName ?? null : null;

  return <>
    <div className="process-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !printing && onClose()}>
      <section className="process-form-modal process-report-modal" role="dialog" aria-modal="true" aria-label="Gerar relatório de processos">
        <header><div><span className="eyebrow">Cadastro de processo</span><h2>Gerar relatório em PDF</h2><p>Selecione os processos específicos que deseja incluir, ou use os filtros abaixo para refinar por número, partes e outros critérios antes de gerar o PDF.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Fechar"><X size={18} /></button></header>
        <div className="process-form-scroll">
          <fieldset><legend>Processos</legend><ProcessMultiSelectField selectedIds={selectedProcessIds} onChange={setSelectedProcessIds} /><p className="process-form-hint">Clique para ver e marcar os processos que deseja incluir no relatório, ou busque por código interno, número ou título. Sem nenhum marcado, o relatório considera todos os processos (filtrados pelos critérios abaixo).</p></fieldset>
          <fieldset><legend>Número do processo</legend><div className="process-form-grid">
            <label>Número do processo (CNJ)<input value={cnjNumber} onChange={(event) => setFilter("cnjNumber", event.target.value)} placeholder="0000000-00.0000.0.00.0000" /></label>
          </div></fieldset>
          <fieldset><legend>Outros filtros</legend><div className="process-form-grid">
            <label>Partes<input value={party} onChange={(event) => setFilter("party", event.target.value)} placeholder="Nome de qualquer parte" /></label>
            <label>Status<select value={status} onChange={(event) => setFilter("status", event.target.value)}><option value="">Todos</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>Tipo de processo<select value={processType} onChange={(event) => setFilter("processType", event.target.value)}><option value="">Todos</option>{processTypeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label>Responsável operacional<select value={responsibleUserId} onChange={(event) => setFilter("responsibleUserId", event.target.value)}><option value="">Todos</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
            <label>Advogado monitorado<select value={lawyerId} onChange={(event) => setFilter("lawyerId", event.target.value)}><option value="">Todos</option>{lawyers.map((lawyer) => <option key={lawyer.id} value={lawyer.id}>{lawyer.fullName}</option>)}</select></label>
            <label>Cadastrado de<input type="date" value={createdFrom} onChange={(event) => setFilter("createdFrom", event.target.value)} /></label>
            <label>Cadastrado até<input type="date" value={createdTo} onChange={(event) => setFilter("createdTo", event.target.value)} /></label>
          </div>
          </fieldset>
          <fieldset><legend>Andamento e movimentações</legend><div className="process-form-grid">
            <label>Fase<select value={phase} onChange={(event) => setFilter("phase", event.target.value)}><option value="">Todas</option>{phaseOptions.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
            <label>Etapa<select value={stage} onChange={(event) => setFilter("stage", event.target.value)}><option value="">Todas</option>{stageOptions.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
            <label>Situação<select value={situation} onChange={(event) => setFilter("situation", event.target.value)}><option value="">Todas</option>{situationOptions.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
            <label>Atualizado de<input type="date" value={updatedFrom} onChange={(event) => setFilter("updatedFrom", event.target.value)} /></label>
            <label>Atualizado até<input type="date" value={updatedTo} onChange={(event) => setFilter("updatedTo", event.target.value)} /></label>
          </div>
          {hasFilters && <button type="button" className="report-clear-filters" onClick={() => { setFilters(emptyProcessReportFilters); setSelectedProcessIds([]); }}><X size={12} /> Limpar filtros</button>}
          </fieldset>
          <fieldset><legend>Conteúdo do PDF</legend>
            <label className="report-include-text"><input type="checkbox" checked={includeDetails} onChange={(event) => setIncludeDetails(event.target.checked)} /><span><strong>Incluir a ficha completa e todo o histórico de cada processo</strong><small>Dados do processo, partes, advogados, todas as movimentações, tarefas (inclusive as excluídas), intimações, agenda e processos vinculados. Até 40 processos por PDF; sem esta opção, o PDF traz só o resumo e a lista.</small></span></label>
          </fieldset>
          {error && <p className="process-task-form-error">{error}</p>}
          {!loading && report && <div className="publication-report-preview-box">
            <div className="process-report-preview-heading"><div><span>Prévia em tempo real</span><strong>{report.total} {report.total === 1 ? "processo encontrado" : "processos encontrados"}</strong></div><small>{report.movements.length} movimentações carregadas</small></div>
            <div className="process-report-preview-kpis"><div><strong>{report.byPhase.filter((item) => item.phase).length}</strong><span>Fases</span></div><div><strong>{report.bySituation.filter((item) => item.situation).length}</strong><span>Situações</span></div><div><strong>{report.movements.length}</strong><span>Movimentações</span></div><div><strong>{report.processes.reduce((sum, item) => sum + item.openTaskCount, 0)}</strong><span>Tarefas abertas</span></div></div>
            {report.byStatus.length > 0 && <div className="process-report-preview-chips">{report.byStatus.map((item) => <span key={item.status} className={`process-status process-status-${item.status}`}>{statusLabels[item.status] ?? item.status} · {item.total}</span>)}</div>}
            {report.processes.length > 0 && <div className="process-report-preview-list">{report.processes.slice(0, 3).map((process) => <article key={process.id}><div><strong>{process.internalCode} · {process.title}</strong><small>{[process.phase, process.stage, process.situation].filter(Boolean).join(" · ") || "Andamento não informado"}</small></div><span>{process.latestMovementTitle ? `Último: ${process.latestMovementTitle}` : "Sem movimentações"}</span></article>)}{report.processes.length > 3 && <small className="process-report-preview-more">+ {report.processes.length - 3} processos no PDF</small>}</div>}
          </div>}
        </div>
        <footer><button type="button" className="outline" onClick={onClose}>Cancelar</button><button type="button" className="primary" disabled={loading || !report || building} onClick={() => void generate()}><Printer size={15} /> {building ? "Montando o PDF..." : "Gerar PDF"}</button></footer>
      </section>
    </div>
    {printing && report && createPortal(
      <ProcessReportPrintView report={report} filters={filters} selectedCount={selectedProcessIds.length} responsibleName={responsibleName} lawyerName={lawyerName} details={details} />,
      document.body,
    )}
  </>;
}

function ProcessReportPrintView({ report, filters, selectedCount, responsibleName, lawyerName, details }: { report: ProcessReport; filters: ProcessReportFilters; selectedCount: number; responsibleName: string | null; lawyerName: string | null; details?: ProcessReportDetails | null }) {
  const activeFilters = [
    selectedCount > 0 && `Processos selecionados manualmente: ${selectedCount}`,
    filters.cnjNumber && `Número do processo: ${filters.cnjNumber}`,
    filters.party && `Partes: ${filters.party}`,
    filters.status && `Status: ${statusLabels[filters.status as ProcessStatus] ?? filters.status}`,
    filters.processType && `Tipo: ${processTypeLabel(filters.processType)}`,
    filters.phase && `Fase: ${filters.phase}`,
    filters.stage && `Etapa: ${filters.stage}`,
    filters.situation && `Situação: ${filters.situation}`,
    responsibleName && `Responsável: ${responsibleName}`,
    lawyerName && `Advogado: ${lawyerName}`,
    filters.createdFrom && `Cadastrado de: ${formatDate(filters.createdFrom)}`,
    filters.createdTo && `Cadastrado até: ${formatDate(filters.createdTo)}`,
    filters.updatedFrom && `Atualizado de: ${formatDate(filters.updatedFrom)}`,
    filters.updatedTo && `Atualizado até: ${formatDate(filters.updatedTo)}`,
  ].filter(Boolean) as string[];
  return <div className="process-report-print">
    <header className="prt-band">
      <img src="/karrer-logo.png" alt="Karrer & Advogados" />
      <div><span>Processos</span><h1>Relatório de processos</h1><p>Gerado em {new Date().toLocaleString("pt-BR")}</p></div>
    </header>
    <p className="prt-filters">Filtros — {activeFilters.length > 0 ? activeFilters.join(" · ") : "Todos os processos"}</p>
    <section className="process-report-print-kpis">
      <div><strong>{report.total}</strong><span>Processos encontrados</span></div>
      {report.byStatus.map((item) => <div key={item.status}><strong>{item.total}</strong><span>{statusLabels[item.status] ?? item.status}</span></div>)}
      <div><strong>{report.movements.length}</strong><span>Movimentações</span></div>
      <div><strong>{report.processes.reduce((sum, item) => sum + item.openTaskCount, 0)}</strong><span>Tarefas abertas</span></div>
    </section>
    <ProcessReportPrintSummaryTable title="Por tipo de processo" rows={report.byProcessType.map((item) => [item.processType ? processTypeLabel(item.processType) : "Não definido", item.total])} />
    <ProcessReportPrintSummaryTable title="Por fase" rows={report.byPhase.map((item) => [item.phase || "Não informada", item.total])} />
    <ProcessReportPrintSummaryTable title="Por etapa" rows={report.byStage.map((item) => [item.stage || "Não informada", item.total])} />
    <ProcessReportPrintSummaryTable title="Por situação" rows={report.bySituation.map((item) => [item.situation || "Não informada", item.total])} />
    <ProcessReportPrintSummaryTable title="Por responsável operacional" rows={report.byResponsible.map((item) => [item.responsibleUserName, item.total])} />
    <section className="process-report-print-table">
      <h2>Processos ({report.processes.length}{report.processes.length < report.total ? ` de ${report.total}` : ""})</h2>
      {report.processes.length === 0 ? <p>Nenhum processo encontrado com os filtros selecionados.</p> : <table>
        <thead><tr><th>Código / processo</th><th>Cliente</th><th>Andamento</th><th>Status</th><th>Responsável</th><th>Última movimentação</th><th>Atualizado em</th></tr></thead>
        <tbody>{report.processes.map((process) => <tr key={process.id}>
          <td><strong>{process.internalCode}</strong><br />{process.cnjNumber ?? "CNJ não informado"}<br />{process.title}</td>
          <td>{process.clientNames ?? "Não informado"}<br /><small>{process.partiesCount} partes</small></td>
          <td>{[process.phase, process.stage, process.situation].filter(Boolean).join(" · ") || "Não informado"}<br /><small>{process.openTaskCount} tarefas abertas · {process.movementCount} movimentações</small></td>
          <td>{statusLabels[process.status] ?? process.status}</td>
          <td>{process.responsibleUserName}</td>
          <td>{process.latestMovementTitle ?? "Sem movimentações"}{process.latestMovementAt ? <><br /><small>{formatDateTime(process.latestMovementAt)}</small></> : null}</td>
          <td>{formatDate(process.updatedAt)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
    <section className="process-report-print-table">
      <h2>Movimentações ({report.movements.length})</h2>
      {report.movements.length === 0 ? <p>Nenhuma movimentação registrada para os filtros selecionados.</p> : <table>
        <thead><tr><th>Data</th><th>Processo</th><th>Movimentação</th><th>Origem</th><th>Responsável</th></tr></thead>
        <tbody>{report.movements.map((movement) => <tr key={movement.id}><td>{formatDateTime(movement.happenedAt)}</td><td><strong>{movement.internalCode}</strong><br />{movement.processTitle}</td><td><strong>{movement.title}</strong>{movement.description ? <><br /><small>{movement.description}</small></> : null}</td><td>{movement.source}</td><td>{movement.createdByName}</td></tr>)}</tbody>
      </table>}
    </section>
    {details && <section className="prt-items">
      <h2 className="prt-items-title">Fichas completas <span>{details.items.length}{details.truncated ? ` de ${details.total}` : ""}</span></h2>
      {details.truncated && <p className="prt-note">Este PDF traz as {details.items.length} primeiras fichas (de {details.total}). Selecione menos processos para incluir os demais.</p>}
      {details.items.map((item, index) => <ProcessReportPrintDossier key={item.id} item={item} index={index + 1} />)}
    </section>}
    <footer className="prt-footer">Karrer &amp; Advogados — Relatório de processos · documento interno e confidencial.</footer>
  </div>;
}

type ReportDetailItem = ProcessSummary & {
  lawyerDetails: Array<{ id: string; fullName: string; oabNumber: string; oabState: string; relationType: string }>;
  parties: ProcessParty[];
  deletedTasks?: Array<{ id: string; title: string; status: string; assigneeName: string | null; dueAt: string | null; deletedAt: string; deletedByName: string | null }>;
  tasks: Array<{ id: string; title: string; description: string | null; status: string; priority: string; dueAt: string | null; assigneeName: string | null; createdByName: string | null; creationSource: "contract_signed" | "controladoria" | null }>;
  publications: Array<{ id: string; cnjNumber: string | null; tribunal: string | null; courtBody: string | null; proceduralClass: string | null; communicationType: string | null; status: string; publishedOn: string | null; excerpt: string; isCriminal: boolean }>;
  events: Array<{ id: string; title: string; startsAt: string; endsAt: string; allDay: number }>;
  timeline: Array<{ id: string; eventType: string; title: string; description: string | null; source: string; happenedAt: string; createdByName: string | null }>;
  childProcesses: Array<{ id: string; internalCode: string; cnjNumber: string | null; title: string; status: ProcessStatus }>;
};
type ProcessReportDetails = { total: number; shown: number; truncated: boolean; items: ReportDetailItem[] };

const partyRoleLabels: Record<string, string> = { client: "Cliente", active: "Polo ativo", passive: "Polo passivo", third_party: "Terceiro", representative: "Representante", other: "Outro" };
const reportTaskStatus: Record<string, string> = { todo: "A fazer", in_progress: "Em andamento", done: "Concluída", cancelled: "Cancelada" };
const reportSourceLabels: Record<string, string> = { internal: "Interno", judicial: "Judicial", system: "Sistema" };

/** Ficha completa de UM processo no PDF: dados, partes, advogados e tudo o que aconteceu nele. */
function ProcessReportPrintDossier({ item, index }: { item: ReportDetailItem; index: number }) {
  const fields: Array<[string, string | null]> = [
    ["Número (CNJ)", item.cnjNumber ?? "Não informado"], ["Protocolo", item.protocolNumber], ["Natureza", item.nature === "judicial" ? "Judicial" : "Administrativo"],
    ["Tipo de processo", item.processType ? processTypeLabel(item.processType) : null], ["Área", item.legalArea], ["Grupo / ação", [item.actionGroup, item.actionType].filter(Boolean).join(" · ") || null],
    ["Assunto", item.subject], ["Fase", item.phase], ["Etapa", item.stage], ["Situação", item.situation],
    ["Tribunal / vara", [item.court, item.branch, item.courtDivision, item.courtBody].filter(Boolean).join(" · ") || null], ["Comarca / instância", [item.comarca, item.instance].filter(Boolean).join(" · ") || null],
    ["Distribuição", item.distributionDate ? formatDate(item.distributionDate) : null], ["Ajuizamento", item.filingDate ? formatDate(item.filingDate) : null], ["Solicitação", item.requestDate ? formatDate(item.requestDate) : null],
    ["Responsável operacional", item.responsibleUserName ?? "Sem responsável"],
    ["Advogados", item.lawyerDetails.length ? item.lawyerDetails.map((lawyer) => `${lawyer.fullName} (OAB/${lawyer.oabState} ${lawyer.oabNumber})`).join("; ") : null],
    ["Cliente(s)", item.clientNames], ["Origem do cliente", item.clientOrigin === "instagram" ? "Instagram" : item.clientOrigin === "facebook" ? "Facebook" : item.clientOrigin === "person_referral" ? `Indicação${item.clientReferrerName ? ` de ${item.clientReferrerName}` : ""}` : null],
    ["Processo de origem", item.originProcessInternalCode ? `${item.originProcessInternalCode}${item.originProcessCnjNumber ? ` · ${item.originProcessCnjNumber}` : ""}` : null],
    ["Cadastrado em", formatDateTime(item.createdAt)], ["Atualizado em", formatDateTime(item.updatedAt)],
  ];
  const shown = fields.filter((entry): entry is [string, string] => Boolean(entry[1]));
  return <article className="prt-item prt-dossier">
    <header><span className="prt-index">{index}</span><h3>{item.internalCode} · {item.title}</h3><em className="prt-status">{statusLabels[item.status] ?? item.status}</em></header>
    <dl>{shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {item.notes && <div className="prt-about"><b>Observações</b><p>{item.notes}</p></div>}
    {item.internalNotes && <div className="prt-about"><b>Observações internas</b><p>{item.internalNotes}</p></div>}
    {item.parties.length > 0 && <div className="prt-block"><b>Partes ({item.parties.length})</b><table><tbody>{item.parties.map((party) => <tr key={party.id}><td><strong>{party.name}</strong></td><td>{partyRoleLabels[party.role] ?? party.role}</td><td>{[party.document, party.phone, party.email].filter(Boolean).join(" · ") || "—"}</td></tr>)}</tbody></table></div>}
    <div className="prt-block"><b>Movimentações e histórico ({item.timeline.length})</b>
      {item.timeline.length === 0 ? <p className="prt-muted">Nenhuma movimentação registrada.</p> : <table className="prt-timeline"><tbody>{item.timeline.map((move) => <tr key={move.id}><td className="prt-date">{formatDateTime(move.happenedAt)}</td><td><strong>{move.title}</strong>{move.description ? <small>{move.description}</small> : null}</td><td className="prt-src">{reportSourceLabels[move.source] ?? move.source}{move.createdByName ? <small>{move.createdByName}</small> : null}</td></tr>)}</tbody></table>}
    </div>
    {item.tasks.length > 0 && <div className="prt-block"><b>Tarefas ({item.tasks.length})</b><table><tbody>{item.tasks.map((task) => <tr key={task.id}><td><strong>{task.title}</strong>{task.creationSource === "controladoria" ? <small>Criada pela Controladoria</small> : null}{task.description ? <small>{task.description.slice(0, 400)}</small> : null}</td><td>{reportTaskStatus[task.status] ?? task.status}</td><td>{task.assigneeName ?? "Sem responsável"}{task.dueAt ? <small>prazo {formatDate(task.dueAt)}</small> : null}</td></tr>)}</tbody></table></div>}
    {(item.deletedTasks?.length ?? 0) > 0 && <div className="prt-block"><b>Tarefas excluídas ({item.deletedTasks!.length})</b><table><tbody>{item.deletedTasks!.map((task) => <tr key={task.id}><td><strong>{task.title}</strong></td><td>{reportTaskStatus[task.status] ?? task.status}</td><td>excluída em {formatDate(task.deletedAt)}{task.deletedByName ? <small>por {task.deletedByName}</small> : null}</td></tr>)}</tbody></table></div>}
    {item.publications.length > 0 && <div className="prt-block"><b>Intimações vinculadas ({item.publications.length})</b><table><tbody>{item.publications.map((publication) => <tr key={publication.id}><td className="prt-date">{publication.publishedOn ? formatDate(publication.publishedOn) : "—"}</td><td><strong>{[publication.communicationType, publication.tribunal, publication.courtBody].filter(Boolean).join(" · ") || "Intimação"}{publication.isCriminal ? " · Criminal" : ""}</strong>{publication.excerpt ? <small>{publication.excerpt}{publication.excerpt.length >= 700 ? "…" : ""}</small> : null}</td></tr>)}</tbody></table></div>}
    {item.events.length > 0 && <div className="prt-block"><b>Agenda ({item.events.length})</b><table><tbody>{item.events.map((event) => <tr key={event.id}><td className="prt-date">{event.allDay ? formatDate(event.startsAt) : formatDateTime(event.startsAt)}</td><td><strong>{event.title}</strong></td></tr>)}</tbody></table></div>}
    {item.childProcesses.length > 0 && <div className="prt-block"><b>Processos vinculados (recursos / desdobramentos)</b><table><tbody>{item.childProcesses.map((child) => <tr key={child.id}><td><strong>{child.internalCode}</strong></td><td>{child.cnjNumber ?? "CNJ não informado"}</td><td>{child.title}</td><td>{statusLabels[child.status] ?? child.status}</td></tr>)}</tbody></table></div>}
  </article>;
}


function ProcessReportPrintSummaryTable({ title, rows }: { title: string; rows: Array<[string, number]> }) {
  return <section className="process-report-print-table">
    <h2>{title}</h2>
    {rows.length === 0 ? <p>Sem dados para os filtros selecionados.</p> : <table><tbody>{rows.map(([label, total]) => <tr key={label}><td>{label}</td><td>{total}</td></tr>)}</tbody></table>}
  </section>;
}

function ParentProcessField({ value, onChange, processes, currentProcessId, selectedLabel }: { value: string | null; onChange: (value: string | null) => void; processes: ParentProcessOption[]; currentProcessId: string | null; selectedLabel?: string }) {
  const [query, setQuery] = useState(selectedLabel ?? "");
  const [remoteProcesses, setRemoteProcesses] = useState<ParentProcessOption[]>([]);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  useEffect(() => {
    const trimmed = query.trim();
    if (!open || trimmed.length < 2) { setRemoteProcesses([]); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      void api<{ processes: ParentProcessOption[] }>(`/api/processes/options?q=${encodeURIComponent(trimmed)}&limit=30`)
        .then((result) => { if (active) setRemoteProcesses(result.processes ?? []); })
        .catch(() => { if (active) setRemoteProcesses([]); });
    }, 220);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, query]);
  const uniqueProcesses = Array.from(new Map([...processes, ...remoteProcesses].map((process) => [process.id, process])).values());
  const trimmed = query.trim();
  const visible = uniqueProcesses.filter((process) => process.id !== currentProcessId)
    .filter((process) => !trimmed || matchesSearch(`${process.internalCode} ${process.cnjNumber ?? ""} ${process.title}`, trimmed)).slice(0, 8);
  function select(process: ParentProcessOption) { setQuery(`${process.internalCode} · ${process.title}`); onChange(process.id); setOpen(false); }
  return <div ref={rootRef} className="client-autocomplete process-parent-picker">
    <div className="process-parent-input-row"><input value={query} autoComplete="off" placeholder="Buscar código, CNJ ou título do processo principal" onChange={(event) => { setQuery(event.target.value); onChange(null); setOpen(true); }} onFocus={() => setOpen(true)} />{value && <button type="button" className="process-parent-clear" onClick={() => { setQuery(""); onChange(null); setOpen(false); }} aria-label="Remover processo principal"><X size={13} /></button>}</div>
    {open && visible.length > 0 && <div className="client-autocomplete-menu" role="listbox">{visible.map((process) => <button type="button" key={process.id} role="option" onClick={() => select(process)}><strong>{process.internalCode} · {process.title}</strong><small>{process.cnjNumber ?? "CNJ não informado"}</small></button>)}</div>}
    <small className="process-parent-hint">{value ? "Este processo será salvo como recurso/processo derivado do processo selecionado." : "Opcional. Selecione o processo principal para agrupar recursos como agravo de instrumento e agravo interno."}</small>
  </div>;
}

export function ProcessFormModal({ form, setField, lawyers, users, contacts, processes, currentProcessId, editing, saving, draftStatus, draftUpdatedAt, draftAvailable, onDiscardDraft, onSubmit, onClose }: { form: ProcessForm; setField: <K extends keyof ProcessForm>(key: K, value: ProcessForm[K]) => void; lawyers: LawyerOption[]; users: UserOption[]; contacts: Contact[]; processes: ParentProcessOption[]; currentProcessId: string | null; editing: boolean; saving: boolean; draftStatus: ProcessDraftStatus; draftUpdatedAt: string | null; draftAvailable: boolean; onDiscardDraft: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  const draftStatusLabel = draftStatus === "loading" ? "Verificando rascunho..." : draftStatus === "saving" ? "Salvando rascunho..." : draftStatus === "saved" ? `Rascunho salvo${draftUpdatedAt ? ` em ${formatDateTime(draftUpdatedAt)}` : ""}.` : draftStatus === "error" ? "Não foi possível salvar o rascunho automaticamente." : "As alterações serão salvas automaticamente.";
  function selectClientContact(contact: Contact) {
    setField("clientParty", contact.name ?? "");
    setField("clientDocument", contact.cpf ? formatCpf(contact.cpf) : "");
    setField("clientContactId", contact.id);
  }
  function changeClientName(value: string) {
    setField("clientParty", value);
    setField("clientContactId", null);
  }
  return <div className="process-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="process-form-modal" onSubmit={onSubmit}><header><div><span className="eyebrow">Cadastro de processo</span><h2>{editing ? "Editar processo" : "Novo processo"}</h2><p>Preencha o que já estiver disponível. O CNJ pode ser informado depois.</p><p className={`process-draft-status process-draft-${draftStatus}`} role="status">{!editing && draftStatusLabel}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Fechar"><X size={18} /></button></header><div className="process-form-scroll"><div className="process-form-intro"><div className="process-form-intro-icon"><BriefcaseBusiness size={18} /></div><div><strong>{editing ? "Atualize a ficha com segurança" : "Cadastre o processo por etapas"}</strong><span>Identificação, partes, classificação e tarefas ficam organizadas em blocos.</span></div>{!editing && <span className="process-form-intro-save"><CheckCircle2 size={13} /> Salvamento automático</span>}</div><fieldset><legend>Identificação</legend><div className="process-form-grid"><label className="wide">Título ou identificação interna<input value={form.title} onChange={(event) => setField("title", event.target.value)} placeholder="Ex.: Ação de cobrança — Cliente" /></label><label>Número CNJ <input value={form.cnjNumber} onChange={(event) => setField("cnjNumber", formatCnjInput(event.target.value))} placeholder="0000000-00.0000.0.00.0000" /></label><label>Número interno/protocolo<input value={form.protocolNumber} onChange={(event) => setField("protocolNumber", event.target.value)} /></label><label>Natureza<select value={form.nature} onChange={(event) => setField("nature", event.target.value as ProcessNature)}><option value="judicial">Judicial</option><option value="administrative">Administrativo</option></select></label><label>Status<select value={form.status} onChange={(event) => setField("status", event.target.value as ProcessStatus)}><option value="active">Ativo</option><option value="archived">Arquivado</option><option value="closed">Encerrado</option></select></label></div></fieldset><fieldset><legend>Classificação e localização</legend><div className="process-form-grid"><label>Área jurídica<input value={form.legalArea} onChange={(event) => setField("legalArea", event.target.value)} placeholder="Trabalhista, cível..." /></label><label>Grupo de ação<input value={form.actionGroup} onChange={(event) => setField("actionGroup", event.target.value)} /></label><label>Tipo de ação<input value={form.actionType} onChange={(event) => setField("actionType", event.target.value)} /></label><label>Tipo de processo<select value={form.processType} onChange={(event) => setField("processType", event.target.value)}><option value="">Não definido</option>{processTypeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label>Assunto<input value={form.subject} onChange={(event) => setField("subject", event.target.value)} /></label><label>Tribunal/órgão<input value={form.court} onChange={(event) => setField("court", event.target.value)} /></label><label>Ramo/justiça<input value={form.branch} onChange={(event) => setField("branch", event.target.value)} /></label><label>Comarca<input value={form.comarca} onChange={(event) => setField("comarca", event.target.value)} /></label><label>Vara/unidade<input value={form.courtDivision} onChange={(event) => setField("courtDivision", event.target.value)} /></label><label>Órgão julgador<input value={form.courtBody} onChange={(event) => setField("courtBody", event.target.value)} /></label><label>Instância<input value={form.instance} onChange={(event) => setField("instance", event.target.value)} placeholder="1º grau" /></label></div>{(processTypeExtraFields[form.processType as keyof typeof processTypeExtraFields] ?? []).length > 0 && <div className="process-form-grid process-type-extra-fields">{processTypeExtraFields[form.processType as keyof typeof processTypeExtraFields].map((extraField) => <label key={extraField.key}>{extraField.label}<input type={extraField.type === "date" ? "date" : "text"} value={form.processTypeDetails[extraField.key] ?? ""} placeholder={extraField.placeholder} onChange={(event) => setField("processTypeDetails", { ...form.processTypeDetails, [extraField.key]: event.target.value })} /></label>)}</div>}</fieldset><fieldset><legend>Partes e responsáveis</legend><div className="process-form-grid"><label>Cliente<SearchComboField items={contacts} value={form.clientParty} onChange={changeClientName} onSelect={selectClientContact} getId={(contact) => contact.id} getLabel={(contact) => contact.name ?? contact.phone} getSubLabel={(contact) => contact.cpf ? `CPF ${formatCpf(contact.cpf)}` : contact.phone} matchText={(contact) => contact.name ?? ""} placeholder="Nome do cliente" minChars={2} /></label><label>{form.clientDocument.replace(/\D/g, "").length === 14 ? "CNPJ do cliente" : "CPF do cliente"}<input value={form.clientDocument} onChange={(event) => setField("clientDocument", maskCpfCnpj(event.target.value))} inputMode="numeric" placeholder="CPF (000.000.000-00) ou CNPJ (00.000.000/0000-00)" /></label><label className="wide">Processo principal (opcional)<ParentProcessField value={form.originProcessId} onChange={(value) => setField("originProcessId", value)} processes={processes} currentProcessId={currentProcessId} selectedLabel={form.originProcessLabel} /></label><label>Origem do cliente<select value={form.clientOrigin} onChange={(event) => setField("clientOrigin", event.target.value as ProcessClientOrigin)}><option value="">Não informada</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option><option value="person_referral">Indicação de pessoa</option></select></label>{form.clientOrigin === "person_referral" && <label>Nome da pessoa que indicou<input value={form.clientReferrerName} onChange={(event) => setField("clientReferrerName", event.target.value)} placeholder="Digite o nome da pessoa" required /></label>}<label>Polo ativo<input value={form.activeParty} onChange={(event) => setField("activeParty", event.target.value)} /></label><label>Polo passivo<input value={form.passiveParty} onChange={(event) => setField("passiveParty", event.target.value)} /></label><label>Responsável operacional<select value={form.responsibleUserId} onChange={(event) => setField("responsibleUserId", event.target.value)}><option value="">Não definido</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label><label className="wide">Outras partes <textarea value={form.thirdParties} onChange={(event) => setField("thirdParties", event.target.value)} placeholder="Uma parte por linha" /></label><div className="wide process-lawyer-picker"><span>Advogados monitorados</span><div>{lawyers.map((lawyer) => <label key={lawyer.id}><input type="checkbox" checked={form.lawyerIds.includes(lawyer.id)} onChange={(event) => setField("lawyerIds", event.target.checked ? [...form.lawyerIds, lawyer.id] : form.lawyerIds.filter((id) => id !== lawyer.id))} />{lawyer.fullName} · OAB/{lawyer.oabState} {lawyer.oabNumber}</label>)}</div></div></div></fieldset><fieldset><legend>Fases e datas</legend><div className="process-form-grid"><SelectOrCustomField label="Fase" value={form.phase} options={phaseOptions} placeholder="Descreva a fase" onChange={(value) => setField("phase", value)} /><SelectOrCustomField label="Etapa" value={form.stage} options={stageOptions} placeholder="Descreva a etapa" onChange={(value) => setField("stage", value)} /><SelectOrCustomField label="Situação" value={form.situation} options={situationOptions} placeholder="Descreva a situação" onChange={(value) => setField("situation", value)} /><label>Distribuição<input type="date" value={form.distributionDate} onChange={(event) => setField("distributionDate", event.target.value)} /></label><label>Protocolo<input type="date" value={form.filingDate} onChange={(event) => setField("filingDate", event.target.value)} /></label><label>Requerimento<input type="date" value={form.requestDate} onChange={(event) => setField("requestDate", event.target.value)} /></label></div></fieldset><fieldset><legend>Observações</legend><div className="process-form-grid"><label className="wide">Notas da equipe<textarea value={form.notes} onChange={(event) => setField("notes", event.target.value)} /></label><label className="wide">Notas internas restritas<textarea value={form.internalNotes} onChange={(event) => setField("internalNotes", event.target.value)} /></label></div></fieldset><fieldset><legend>{editing ? "Nova tarefa vinculada (opcional)" : "Tarefa inicial (opcional)"}</legend><p className="process-form-hint">Já vincule uma demanda a este processo, como elaborar a contestação, sem precisar abrir a tela de Tarefas depois.</p><div className="process-form-grid"><label className="wide">Título da tarefa<input value={form.initialTaskTitle} onChange={(event) => setField("initialTaskTitle", event.target.value)} placeholder="Ex.: Elaborar contestação" /></label><label>Responsável<select value={form.initialTaskAssigneeId} onChange={(event) => setField("initialTaskAssigneeId", event.target.value)}><option value="">Não definido</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label><label>Prioridade<select value={form.initialTaskPriority} onChange={(event) => setField("initialTaskPriority", event.target.value)}>{Object.entries(taskPriorityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>Prazo<input type="date" value={form.initialTaskDueAt} onChange={(event) => setField("initialTaskDueAt", event.target.value)} /></label></div></fieldset></div><footer><button type="button" className="outline" onClick={onClose}>{editing ? "Cancelar" : "Fechar e manter rascunho"}</button>{!editing && draftAvailable && <button type="button" className="danger-button" onClick={onDiscardDraft}>Descartar rascunho</button>}<button className="primary" disabled={saving}>{saving ? "Salvando..." : editing ? "Salvar alterações" : "Cadastrar processo"}</button></footer></form></div>;
}

function ProcessDetailModal({ process, users, onClose, onEdit, onDelete, onOpenProcess, onTaskCreated, onOpenTask }: { process: ProcessDetail; users: UserOption[]; onClose: () => void; onEdit: () => void; onDelete: () => void; onOpenProcess: (processId: string) => void; onTaskCreated: () => void; onOpenTask?: (taskId: string) => void }) {
  const [tab, setTab] = useState<DetailTab>("resumo");
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskBusy, setTaskBusy] = useState(false);
  const [taskError, setTaskError] = useState("");
  const [expandedPublication, setExpandedPublication] = useState<string | null>(null);
  const taskSubmissionKey = useRef<string | null>(null);
  const extraFields = processTypeExtraFields[process.processType as keyof typeof processTypeExtraFields] ?? [];
  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTaskBusy(true);
    setTaskError("");
    const form = new FormData(event.currentTarget);
    const idempotencyKey = taskSubmissionKey.current ?? crypto.randomUUID();
    taskSubmissionKey.current = idempotencyKey;
    try {
      await api(`/api/processes/${encodeURIComponent(process.id)}/tasks`, { method: "POST", body: JSON.stringify({ ...Object.fromEntries(form.entries()), idempotencyKey }) });
      taskSubmissionKey.current = null;
      setShowTaskForm(false);
      onTaskCreated();
    } catch (reason) {
      setTaskError(reason instanceof Error ? reason.message : "Não foi possível criar a tarefa.");
    } finally { setTaskBusy(false); }
  }
  return <div className="process-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="process-detail-modal">
      <header>
        <div className="process-detail-heading"><div className="process-detail-heading-kicker"><span className={`process-status process-status-${process.status}`}>{statusLabels[process.status]}</span><span className="process-detail-type">{process.originProcessId ? "Recurso processual" : process.childProcessCount > 0 ? "Processo principal" : "Processo"}</span></div><h2>{process.title}</h2><p>{process.internalCode}{process.cnjNumber ? ` · ${process.cnjNumber}` : " · CNJ não informado"}</p><div className="process-detail-header-meta"><span>Atualizado em {formatDate(process.updatedAt)}</span>{process.comarca && <span>{process.comarca}</span>}{process.phase && <span>{process.phase}</span>}</div></div>
        <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </header>
      <div className="process-detail-stats">
        <button type="button" onClick={() => setTab("parties")}><Users size={14} /><strong>{process.partiesCount}</strong><span>partes</span></button>
        <button type="button" onClick={() => setTab("publications")}><FileText size={14} /><strong>{process.publicationCount}</strong><span>intimações</span></button>
        <button type="button" onClick={() => setTab("tasks")}><Clock3 size={14} /><strong>{process.taskCount}</strong><span>tarefas</span></button>
        <button type="button" onClick={() => setTab("tasks")}><CalendarDays size={14} /><strong>{process.eventCount}</strong><span>eventos</span></button>
      </div>
      <div className="process-detail-actions">
        <button className="outline" onClick={onEdit}><Pencil size={14} /> Editar ficha</button>
        <button className="danger-button" onClick={onDelete}><Trash2 size={14} /> Excluir processo</button>
      </div>
      <div className="process-detail-tabs">{detailTabs.map(([value, label]) => <button key={value} className={tab === value ? "active" : ""} onClick={() => setTab(value)}>{label}</button>)}</div>
      <div className="process-detail-scroll">
        {tab === "resumo" && <div className="process-detail-grid">
          <div className="process-detail-summary-banner wide"><div><span>Cliente</span><strong>{process.clientNames || "Cliente não informado"}</strong><small>{process.clientOrigin ? `${clientOriginLabels[process.clientOrigin]}${process.clientReferrerName ? ` · ${process.clientReferrerName}` : ""}` : "Origem não informada"}</small></div><div><span>Andamento</span><strong>{process.phase || process.situation || "Não informado"}</strong><small>{process.stage || "Sem etapa definida"}</small></div><div><span>Vínculo</span><strong>{process.originProcessId ? "Recurso vinculado" : "Processo principal"}</strong><small>{process.childProcessCount ? `${process.childProcessCount} recurso(s) relacionado(s)` : "Sem recursos relacionados"}</small></div></div>
          <section><span>Tribunal/órgão</span><strong>{process.court || "Não informado"}</strong><small>{process.courtDivision || process.comarca || "Localização não informada"}</small></section>
          <section><span>Área e ação</span><strong>{process.legalArea || "Não informada"}</strong><small>{process.actionType || process.subject || "Classificação pendente"}</small></section>
          <section><span>Tipo de processo</span><strong>{processTypeLabel(process.processType)}</strong><small>{extraFields.length && process.processTypeDetails ? extraFields.map((field) => process.processTypeDetails?.[field.key]).filter(Boolean).join(" · ") || "Sem detalhes adicionais" : "Sem detalhes adicionais"}</small></section>
          <section><span>Responsável</span><strong>{process.responsibleUserName || "Não definido"}</strong><small>{process.lawyers.length ? process.lawyers.join(" · ") : "Advogado não vinculado"}</small></section>
          <section><span>Datas principais</span><strong>Distribuição: {formatDate(process.distributionDate)}</strong><small>Protocolo: {formatDate(process.filingDate)} · Requerimento: {formatDate(process.requestDate)}</small></section>
          <section><span>Natureza</span><strong>{process.nature === "administrative" ? "Administrativo" : "Judicial"}</strong><small>Instância: {process.instance || "Não informada"}</small></section><section><span>Origem do cliente</span><strong>{process.clientOrigin === "instagram" ? "Instagram" : process.clientOrigin === "facebook" ? "Facebook" : process.clientOrigin === "person_referral" ? "Indicação de pessoa" : "Não informada"}</strong>{process.clientOrigin === "person_referral" && process.clientReferrerName && <small>Indicado por: {process.clientReferrerName}</small>}</section><section><span>Processo principal</span><strong>{process.originProcessId ? process.originProcessInternalCode ?? "Processo vinculado" : "Processo principal"}</strong><small>{process.originProcessId ? `${process.originProcessTitle ?? "Sem título"}${process.originProcessCnjNumber ? ` · ${process.originProcessCnjNumber}` : ""}` : "Este processo não possui processo principal."}</small></section>
          {process.childProcesses.length > 0 && <section className="wide process-related-processes"><span>Recursos/processos derivados ({process.childProcesses.length})</span><div>{process.childProcesses.map((child) => <button type="button" className="process-linked-row process-related-button" key={child.id} onClick={() => onOpenProcess(child.id)}><BriefcaseBusiness size={15} /><span>{child.internalCode} · {child.title}<small>{child.cnjNumber ?? "CNJ não informado"} · {statusLabels[child.status]}</small></span><ChevronRight size={15} /></button>)}</div></section>}{process.notes && <section className="wide"><span>Notas da equipe</span><p>{process.notes}</p></section>}
        </div>}
        {tab === "parties" && <section className="process-detail-block">
          {process.parties.length ? <div className="process-party-list">{process.parties.map((party) => <div key={party.id}><strong>{party.name}</strong><span>{partyLabels[party.role] ?? party.role}</span>{party.contactId && <small className="process-party-linked">Cadastro vinculado</small>}</div>)}</div> : <p>Nenhuma parte vinculada.</p>}
        </section>}
        {tab === "publications" && <section className="process-detail-block">
          {process.publications.length === 0 ? <p>Nenhuma intimação vinculada a este processo.</p> : <div className="process-publication-cards">{process.publications.map((publication) => {
            const isOpen = expandedPublication === publication.id;
            const summary = publication.originalText ? publication.originalText.replace(/\s+/g, " ").trim() : "";
            const preview = summary.length > 200 ? summary.slice(0, 200) + "…" : summary;
            const deadlineMatch = summary.match(/prazo de (\d+)\s*dias?\s*(úteis|corridos)?/i);
            const deadlinePill = deadlineMatch ? `${deadlineMatch[1]} ${Number(deadlineMatch[1]) === 1 ? "dia" : "dias"}${deadlineMatch[2] ? " " + deadlineMatch[2].toLowerCase() : ""}` : null;
            const statusKind = publication.status === "completed" || publication.status === "closed" || publication.status === "archived" ? "done" : publication.status === "pending" || publication.status === "open" || publication.status === "in_progress" ? "pending" : "neutral";
            const statusLabelMap: Record<string, string> = { completed: "Concluída", closed: "Encerrada", archived: "Arquivada", pending: "Pendente", open: "Em aberto", in_progress: "Em andamento" };
            const statusLabel = statusLabelMap[publication.status] || publication.status;
            return <article key={publication.id} className={`process-publication-card${isOpen ? " open" : ""}${publication.isCriminal ? " criminal" : ""}`}>
              <button type="button" className="process-publication-card-head" onClick={() => setExpandedPublication(isOpen ? null : publication.id)} aria-expanded={isOpen}>
                <div className="process-publication-head-icon"><FileText size={18} /></div>
                <div className="process-publication-head-text">
                  <strong>{publication.communicationType || publication.proceduralClass || "Intimação"}</strong>
                  <small>{publication.tribunal || "DJEN/CNJ"} · publicada em {formatDate(publication.publishedOn)}</small>
                  {!isOpen && preview && <p className="process-publication-preview">{preview}</p>}
                </div>
                <div className="process-publication-head-tags">
                  {deadlinePill && <span className="process-publication-deadline-pill" title="Prazo informado na intimação"><Clock3 size={11} /> {deadlinePill}</span>}
                  {publication.isCriminal && <b className="process-badge-criminal"><AlertTriangle size={11} /> Criminal</b>}
                  {publication.urgencyLevel && <b className={`process-badge-urgency urgency-${publication.urgencyLevel}`}>{urgencyLabels[publication.urgencyLevel]}</b>}
                  <ChevronDown size={18} className="process-publication-chevron" />
                </div>
              </button>
              {isOpen && <div className="process-publication-card-body">
                <dl className="process-publication-meta">
                  {publication.courtBody && <div><dt>Órgão julgador</dt><dd>{publication.courtBody}</dd></div>}
                  {publication.proceduralClass && <div><dt>Classe processual</dt><dd>{publication.proceduralClass}</dd></div>}
                  {publication.cnjNumber && <div><dt>CNJ</dt><dd>{publication.cnjNumber}</dd></div>}
                  <div><dt>Status</dt><dd><span className={`process-publication-status ${statusKind}`}>{statusLabel}</span></dd></div>
                </dl>
                <div className="process-publication-text">
                  <span className="process-publication-text-label"><FileText size={11} /> Teor da publicação</span>
                  <p>{summary || "(Teor não disponível — consulte a Publicação original na Central de Intimações.)"}</p>
                </div>
              </div>}
            </article>;
          })}</div>}
        </section>}
        {tab === "tasks" && <section className="process-detail-block">
          <div className="process-task-form-toggle"><button type="button" className="outline" onClick={() => setShowTaskForm((value) => !value)}><Plus size={14} /> Nova tarefa</button></div>
          {showTaskForm && <form className="planning-form-grid process-task-form" onSubmit={createTask}>
            <label>Título<input name="title" required placeholder="Ex.: Elaborar contestação" disabled={taskBusy} /></label>
            <label>Responsável<select name="assigneeId" disabled={taskBusy}><option value="">Sem responsável</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
            <label>Prioridade<select name="priority" defaultValue="normal" disabled={taskBusy}>{Object.entries(taskPriorityLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            <label>Prazo<input name="dueAt" type="datetime-local" disabled={taskBusy} /></label>
            {taskError && <p className="process-task-form-error">{taskError}</p>}
            <div className="process-task-form-actions"><button type="button" className="outline" onClick={() => setShowTaskForm(false)} disabled={taskBusy}>Cancelar</button><button type="submit" className="primary" disabled={taskBusy}>{taskBusy ? "Salvando..." : "Criar tarefa"}</button></div>
          </form>}
          {process.tasks.length === 0 && process.events.length === 0 && !(process.deletedTasks?.length) ? <p>Ainda não há tarefas ou eventos vinculados a este processo.</p> : <>
            {process.tasks.map((task) => <div className={`process-linked-row task-row-${task.status}${task.creationSource === "controladoria" ? " task-from-controladoria" : ""}${onOpenTask ? " process-linked-row-clickable" : ""}`} key={`task-${task.id}`} role={onOpenTask ? "button" : undefined} tabIndex={onOpenTask ? 0 : undefined} title={onOpenTask ? "Abrir tarefa" : undefined} onClick={onOpenTask ? () => onOpenTask(task.id) : undefined} onKeyDown={onOpenTask ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpenTask(task.id); } } : undefined}><Clock3 size={15} /><span><em className="process-task-title">{task.title}</em>{task.creationSource === "controladoria" && <i className="task-controladoria-flag">Controladoria · revisar, dar seguimento ou redirecionar</i>}<small>{task.assigneeName || "Sem responsável"}{task.dueAt ? ` · prazo ${formatDate(task.dueAt)}` : ""}{task.creationSource === "contract_signed" ? " · gerada pelo encaminhamento jurídico" : task.creationSource === "controladoria" ? " · criada pela Controladoria" : task.createdByName ? ` · criada por ${task.createdByName}` : ""}</small></span><b>{({ todo: "A fazer", in_progress: "Em andamento", done: "Concluída", cancelled: "Cancelada" } as Record<string, string>)[task.status] ?? task.status}</b></div>)}
            {(process.deletedTasks ?? []).map((task) => <div className="process-linked-row task-row-removed" key={`deleted-${task.id}`} title="Tarefa removida da lista de Tarefas; o histórico fica no processo"><Clock3 size={15} /><span>{task.title}<small>{task.assigneeName || "Sem responsável"}{task.dueAt ? ` · prazo ${formatDate(task.dueAt)}` : ""} · removida das Tarefas em {formatDate(task.deletedAt)}{task.deletedByName ? ` por ${task.deletedByName}` : ""}</small></span><b>{({ todo: "A fazer", in_progress: "Em andamento", done: "Concluída", cancelled: "Cancelada" } as Record<string, string>)[task.status] ?? task.status} · histórico</b></div>)}
            {process.events.map((event) => <div className="process-linked-row" key={`event-${event.id}`}><CalendarDays size={15} /><span>{event.title}<small>{formatDate(event.startsAt)}</small></span><b>Agenda</b></div>)}
          </>}
        </section>}
        {tab === "timeline" && <section className="process-detail-block process-timeline-block">
          {process.timeline.length ? process.timeline.map((item) => { const Icon = timelineIcons[item.eventType] ?? History; return <div className="process-timeline-row" key={item.id}>
            <div className="process-timeline-icon"><Icon size={14} /></div>
            <div><strong>{item.title}</strong><time>{formatDateTime(item.happenedAt)}</time>{item.description && <p>{item.description}</p>}<small>{item.createdByName ? `Por ${item.createdByName}` : "Registro automático do sistema"}</small></div>
          </div>; }) : <p>Sem movimentações registradas ainda. Cada atualização do processo, vínculo de intimação ou mudança de status passa a aparecer aqui.</p>}
        </section>}
      </div>
    </section>
  </div>;
}

function ImportProcessesModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ total: number; sample: Array<{ title: string; cnjNumber: string | null }> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ candidatos: number; inseridos: number; pularamSemTitulo: number; duplicadosNoPayload: number; intimacoesVinculadas: number } | null>(null);
  const [parsed, setParsed] = useState<unknown[] | null>(null);

  async function handleFile(selected: File) {
    setFile(selected);
    setError(null);
    setPreview(null);
    setResult(null);
    setParsed(null);
    setParsing(true);
    try {
      const { parseAstreaWorkbook } = await import("./astreaImport");
      const list = await parseAstreaWorkbook(selected);
      if (!list.length) throw new Error("Nenhum processo válido encontrado na planilha.");
      setParsed(list);
      setPreview({ total: list.length, sample: list.slice(0, 5).map((p) => ({ title: p.title, cnjNumber: p.cnjNumber })) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível ler a planilha.");
    } finally { setParsing(false); }
  }

  async function confirm() {
    if (!parsed) return;
    setUploading(true);
    setError(null);
    try {
      const response = await api<{ ok: boolean; candidatos: number; inseridos: number; pularamSemTitulo: number; duplicadosNoPayload: number; intimacoesVinculadas: number }>("/api/processes/import", { method: "POST", body: JSON.stringify({ processes: parsed, source: "astrea" }) });
      setResult(response);
      setTimeout(() => onImported(), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao importar processos.");
    } finally { setUploading(false); }
  }

  return <div className="process-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !uploading) onClose(); }}>
    <section className="process-form-modal import-processes-modal" role="dialog" aria-modal="true" aria-label="Importar processos">
      <header>
        <div><span className="eyebrow">Cadastro de processos</span><h2><Upload size={19} /> Importar processos</h2><p>Envie a planilha exportada do Astrea (.xlsx). Processos duplicados pelo número CNJ são ignorados automaticamente.</p></div>
        <button type="button" className="icon-button" onClick={onClose} disabled={uploading} aria-label="Fechar"><X size={18} /></button>
      </header>
      <div className="import-processes-body">
        {!file && <label className="import-processes-dropzone"><input type="file" accept=".xlsx,.xls" onChange={(event) => { const f = event.target.files?.[0]; if (f) void handleFile(f); }} /><Upload size={32} /><strong>Selecione a planilha exportada</strong><small>Suporta .xlsx e .xls · Formato Astrea detectado automaticamente</small></label>}
        {parsing && <div className="import-processes-status"><LoaderCircle className="spin" size={22} /> Analisando planilha...</div>}
        {preview && !result && <div className="import-processes-preview">
          <div className="import-processes-preview-summary"><FileText size={16} /><div><strong>{preview.total} processos únicos identificados</strong><small>Arquivo: {file?.name} · Duplicados pelo CNJ já foram removidos.</small></div></div>
          <div className="import-processes-preview-sample"><span className="eyebrow">Amostra dos primeiros 5:</span>{preview.sample.map((p, idx) => <div key={idx}><strong>{p.title}</strong><small>CNJ {p.cnjNumber || "não informado"}</small></div>)}</div>
          <p className="import-processes-note">Processos com CNJ já cadastrado serão ignorados (sem risco de duplicar). Intimações órfãs com CNJ conhecido serão vinculadas automaticamente aos processos importados.</p>
        </div>}
        {result && <div className="import-processes-result"><CheckCircle2 size={28} /><strong>Importação concluída</strong><ul><li><b>{result.inseridos}</b> processos novos cadastrados</li><li><b>{result.candidatos - result.inseridos - result.pularamSemTitulo - result.duplicadosNoPayload}</b> já existiam (CNJ duplicado, ignorados)</li>{result.duplicadosNoPayload > 0 && <li><b>{result.duplicadosNoPayload}</b> duplicados na própria planilha</li>}{result.pularamSemTitulo > 0 && <li><b>{result.pularamSemTitulo}</b> pulados sem título</li>}<li><b>{result.intimacoesVinculadas}</b> intimações órfãs vinculadas retroativamente</li></ul></div>}
        {error && <p className="import-processes-error"><AlertTriangle size={14} /> {error}</p>}
      </div>
      <footer>
        <button type="button" className="outline" onClick={onClose} disabled={uploading}>{result ? "Fechar" : "Cancelar"}</button>
        {preview && !result && <button type="button" className="primary" onClick={() => void confirm()} disabled={uploading}>{uploading ? <><LoaderCircle className="spin" size={14} /> Importando {preview.total} processos...</> : <><Upload size={14} /> Importar {preview.total} processos</>}</button>}
      </footer>
    </section>
  </div>;
}
