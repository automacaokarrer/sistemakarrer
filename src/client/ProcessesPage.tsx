import { AlertTriangle, BriefcaseBusiness, CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock3, FileText, Gavel, History, LoaderCircle, Pencil, Plus, Printer, Search, Trash2, Users, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { matchesSearch } from "./search";
import { processTypeExtraFields, processTypeLabel, processTypeOptions } from "./processType";
import type { Contact, ProcessNature, ProcessParty, ProcessStatus, ProcessSummary, UrgencyLevel, User } from "./types";

type LawyerOption = { id: string; fullName: string; oabNumber: string; oabState: string };
type UserOption = { id: string; name: string; professionalRole: string | null };
type ProcessDetail = ProcessSummary & {
  lawyerDetails: Array<{ id: string; fullName: string; oabNumber: string; oabState: string; relationType: string }>;
  parties: ProcessParty[];
  tasks: Array<{ id: string; title: string; description: string | null; status: string; priority: string; dueAt: string | null; assigneeName: string | null; createdByName: string | null }>;
  publications: Array<{ id: string; cnjNumber: string | null; tribunal: string | null; courtBody: string | null; proceduralClass: string | null; communicationType: string | null; status: string; publishedOn: string | null; originalText: string; isCriminal: boolean; urgencyLevel: UrgencyLevel | null }>;
  events: Array<{ id: string; title: string; startsAt: string; endsAt: string; allDay: number; htmlLink: string | null }>;
  timeline: Array<{ id: string; eventType: string; title: string; description: string | null; source: string; happenedAt: string; createdByName: string | null }>;
};

type ProcessForm = {
  title: string; cnjNumber: string; protocolNumber: string; nature: ProcessNature; legalArea: string; actionGroup: string; actionType: string;
  processType: string; processTypeDetails: Record<string, string>;
  subject: string; phase: string; stage: string; situation: string; court: string; branch: string; comarca: string; courtDivision: string;
  courtBody: string; instance: string; distributionDate: string; filingDate: string; requestDate: string; status: ProcessStatus;
  responsibleUserId: string; lawyerIds: string[]; clientParty: string; clientDocument: string; clientContactId: string | null; activeParty: string; passiveParty: string; thirdParties: string; notes: string; internalNotes: string;
  initialTaskTitle: string; initialTaskAssigneeId: string; initialTaskPriority: string; initialTaskDueAt: string;
};

const emptyForm: ProcessForm = {
  title: "", cnjNumber: "", protocolNumber: "", nature: "judicial", legalArea: "", actionGroup: "", actionType: "", processType: "", processTypeDetails: {}, subject: "", phase: "", stage: "", situation: "",
  court: "", branch: "", comarca: "", courtDivision: "", courtBody: "", instance: "", distributionDate: "", filingDate: "", requestDate: "", status: "active",
  responsibleUserId: "", lawyerIds: [], clientParty: "", clientDocument: "", clientContactId: null, activeParty: "", passiveParty: "", thirdParties: "", notes: "", internalNotes: "",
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

export function ProcessesPage({ currentUser, contacts, initialProcessId = null, onInitialProcessOpened }: { currentUser: User; contacts: Contact[]; initialProcessId?: string | null; onInitialProcessOpened?: () => void }) {
  void currentUser;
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
  const [form, setForm] = useState<ProcessForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<ProcessDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [lawyers, setLawyers] = useState<LawyerOption[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: "12" });
      if (appliedSearch) params.set("q", appliedSearch);
      if (status) params.set("status", status);
      const result = await api<{ processes: ProcessSummary[]; pagination: typeof pagination }>(`/api/processes?${params}`);
      setProcesses(result.processes);
      setPagination(result.pagination);
    } finally { setLoading(false); }
  }, [appliedSearch, page, status]);

  useEffect(() => { void load().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar os processos.", tone: "error" })); }, [load]);
  useEffect(() => { void api<{ lawyers: LawyerOption[]; users: UserOption[] }>("/api/processes/options").then((result) => { setLawyers(result.lawyers); setUsers(result.users); }).catch(() => undefined); }, []);

  function openNew() { setEditingId(null); setForm(emptyForm); setShowForm(true); setNotice(null); }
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
  function editProcess(process: ProcessDetail) {
    const byRole = (role: string) => process.parties.find((party) => party.role === role)?.name ?? "";
    const clientParty = process.parties.find((party) => party.role === "client");
    setEditingId(process.id);
    setForm({ ...emptyForm, title: process.title, cnjNumber: process.cnjNumber ?? "", protocolNumber: process.protocolNumber ?? "", nature: process.nature, legalArea: process.legalArea ?? "", actionGroup: process.actionGroup ?? "", actionType: process.actionType ?? "", processType: process.processType ?? "", processTypeDetails: process.processTypeDetails ?? {}, subject: process.subject ?? "", phase: process.phase ?? "", stage: process.stage ?? "", situation: process.situation ?? "", court: process.court ?? "", branch: process.branch ?? "", comarca: process.comarca ?? "", courtDivision: process.courtDivision ?? "", courtBody: process.courtBody ?? "", instance: process.instance ?? "", distributionDate: process.distributionDate ?? "", filingDate: process.filingDate ?? "", requestDate: process.requestDate ?? "", status: process.status, responsibleUserId: process.responsibleUserId ?? "", lawyerIds: process.lawyerDetails.map((lawyer) => lawyer.id), clientParty: byRole("client"), clientDocument: clientParty?.document ?? "", clientContactId: clientParty?.contactId ?? null, activeParty: byRole("active"), passiveParty: byRole("passive"), thirdParties: process.parties.filter((party) => party.role === "third_party").map((party) => party.name).join("\n"), notes: process.notes ?? "", internalNotes: process.internalNotes ?? "" });
    setDetail(null); setShowForm(true);
  }
  async function removeProcess(process: ProcessDetail) {
    if (!window.confirm(`Excluir o processo “${process.internalCode} · ${process.title}”? Essa ação não pode ser desfeita. Tarefas, eventos e intimações vinculados permanecem no sistema, mas sem o vínculo com este processo.`)) return;
    try {
      await api(`/api/processes/${encodeURIComponent(process.id)}`, { method: "DELETE" });
      setDetail(null); setPage(1); await load();
      setNotice({ message: "Processo excluído.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível excluir o processo.", tone: "error" }); }
  }
  function setField<K extends keyof ProcessForm>(key: K, value: ProcessForm[K]) { setForm((current) => ({ ...current, [key]: value })); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setNotice(null);
    const body = { ...form, cnjNumber: form.cnjNumber || null, parties: processParties(form) };
    try {
      const result = await api<{ processId: string; linkedContactName: string | null }>(editingId ? `/api/processes/${encodeURIComponent(editingId)}` : "/api/processes", { method: editingId ? "PATCH" : "POST", body: JSON.stringify(body) });
      let baseMessage = editingId ? "Processo atualizado." : "Processo cadastrado com sucesso.";
      if (!editingId && form.initialTaskTitle.trim()) {
        try {
          await api("/api/tasks", { method: "POST", body: JSON.stringify({ title: form.initialTaskTitle.trim(), assigneeId: form.initialTaskAssigneeId || null, priority: form.initialTaskPriority, dueAt: form.initialTaskDueAt || null, processId: result.processId }) });
          baseMessage += " Tarefa inicial criada.";
        } catch (reason) { baseMessage += ` Porém a tarefa inicial não pôde ser criada: ${reason instanceof Error ? reason.message : "erro desconhecido"}.`; }
      }
      setShowForm(false); setPage(1); await load();
      setNotice({ message: result.linkedContactName ? `${baseMessage} Vinculado ao cliente: ${result.linkedContactName}.` : baseMessage, tone: "success" });
    }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível salvar o processo.", tone: "error" }); }
    finally { setSaving(false); }
  }
  function submitSearch(event: FormEvent) { event.preventDefault(); setPage(1); setAppliedSearch(search.trim()); }
  const visibleRange = useMemo(() => pagination.total === 0 ? "Nenhum processo" : `${(pagination.page - 1) * pagination.limit + 1}–${Math.min(pagination.page * pagination.limit, pagination.total)} de ${pagination.total}`, [pagination]);

  return <section className="page processes-page"><header className="processes-hero"><div><span className="eyebrow">Operação jurídica</span><h1>Processos</h1><p>Cadastro central, partes, responsáveis, prazos, intimações e agenda no mesmo contexto.</p></div><div className="processes-hero-actions"><button className="outline" onClick={() => setShowReportModal(true)}><Printer size={15} /> Gerar relatório</button><button className="primary" onClick={openNew}><Plus size={16} /> Novo processo</button></div></header>{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}<div className="process-kpis"><div><span>Processos cadastrados</span><strong>{pagination.total}</strong></div><div><span>Em acompanhamento</span><strong>{processes.filter((item) => item.status === "active").length}</strong></div><div><span>Intimações vinculadas</span><strong>{processes.reduce((sum, item) => sum + item.publicationCount, 0)}</strong></div><div><span>Eventos na agenda</span><strong>{processes.reduce((sum, item) => sum + item.eventCount, 0)}</strong></div></div><div className="process-toolbar"><form onSubmit={submitSearch}><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por código, CNJ, parte, assunto ou comarca" /><button className="outline">Buscar</button></form><select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}><option value="">Todos os status</option><option value="active">Ativos</option><option value="archived">Arquivados</option><option value="closed">Encerrados</option></select></div><div className="process-list">{loading ? <div className="card process-empty"><LoaderCircle className="spin" size={22} /> Carregando processos...</div> : processes.length === 0 ? <div className="card process-empty"><BriefcaseBusiness size={28} /><strong>Nenhum processo cadastrado</strong><p>Comece pelo botão “Novo processo”. O número CNJ é opcional.</p><button className="primary" onClick={openNew}><Plus size={15} /> Cadastrar primeiro processo</button></div> : processes.map((process) => <article className="card process-card" key={process.id} onClick={() => void openDetail(process.id)}><div className="process-card-heading"><span className={`process-status process-status-${process.status}`}>{statusLabels[process.status]}</span><code>{process.internalCode}</code><span className="process-updated">Atualizado em {formatDate(process.updatedAt)}</span></div><h2>{process.title}</h2><p className="process-identifiers">{process.cnjNumber ?? "CNJ não informado"}{process.court ? ` · ${process.court}` : ""}{process.comarca ? ` · ${process.comarca}` : ""}</p><div className="process-card-meta"><span><Users size={14} /> {process.partiesCount} partes</span><span><FileText size={14} /> {process.publicationCount} intimações</span><span><Clock3 size={14} /> {process.taskCount} tarefas</span><span><CalendarDays size={14} /> {process.eventCount} eventos</span></div><footer><span>{process.lawyers.length ? process.lawyers.join(" · ") : "Advogado não vinculado"}</span><button className="process-open-button" onClick={(event) => { event.stopPropagation(); void openDetail(process.id); }}>Abrir ficha <ChevronRight size={15} /></button></footer></article>)}</div>{pagination.pages > 1 && <nav className="process-pagination"><span>{visibleRange}</span><div><button className="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15} /> Anterior</button><button className="outline" disabled={page >= pagination.pages} onClick={() => setPage((value) => value + 1)}>Próxima <ChevronRight size={15} /></button></div></nav>}{showForm && <ProcessFormModal form={form} setField={setField} lawyers={lawyers} users={users} contacts={contacts} editing={Boolean(editingId)} saving={saving} onSubmit={submit} onClose={() => setShowForm(false)} />}{showReportModal && <ProcessReportModal users={users} lawyers={lawyers} onClose={() => setShowReportModal(false)} />}{detailLoading && <div className="process-modal-backdrop"><div className="process-loading-modal"><LoaderCircle className="spin" size={24} /> Carregando ficha...</div></div>}{detail && <ProcessDetailModal process={detail} users={users} onClose={() => setDetail(null)} onEdit={() => editProcess(detail)} onDelete={() => void removeProcess(detail)} onTaskCreated={() => void openDetail(detail.id)} />}</section>;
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

function ProcessMultiSelectField({ processes, selectedIds, onChange }: { processes: ProcessSummary[]; selectedIds: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const trimmed = query.trim();
  const visible = (trimmed ? processes.filter((process) => matchesSearch(`${process.internalCode} ${process.cnjNumber ?? ""} ${process.title}`, trimmed)) : processes).slice(0, 50);
  function toggle(id: string) { onChange(selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id]); }
  const selectedProcesses = processes.filter((process) => selectedIds.includes(process.id));
  return <div ref={rootRef} className="process-multiselect">
    <button type="button" className="process-multiselect-trigger" onClick={() => setOpen((value) => !value)}>
      <span>{selectedIds.length === 0 ? "Selecionar processos" : `${selectedIds.length} ${selectedIds.length === 1 ? "processo selecionado" : "processos selecionados"}`}</span>
      <ChevronDown size={14} />
    </button>
    {open && <div className="client-autocomplete-menu process-multiselect-menu" role="listbox">
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar código, número ou título" autoFocus />
      <div className="process-multiselect-options">
        {visible.length === 0 ? <p className="process-multiselect-empty">Nenhum processo encontrado.</p> : visible.map((process) => <label key={process.id} className="process-multiselect-option">
          <input type="checkbox" checked={selectedIds.includes(process.id)} onChange={() => toggle(process.id)} />
          <span><strong>{process.internalCode} · {process.cnjNumber ?? "CNJ não informado"}</strong><small>{process.title}</small></span>
        </label>)}
      </div>
    </div>}
    {selectedProcesses.length > 0 && <div className="process-multiselect-chips">
      {selectedProcesses.map((process) => <span key={process.id} className="process-multiselect-chip">{process.internalCode}<button type="button" onClick={() => toggle(process.id)} aria-label={`Remover ${process.internalCode}`}><X size={11} /></button></span>)}
    </div>}
  </div>;
}

type ProcessReportRow = { id: string; internalCode: string; cnjNumber: string | null; title: string; status: ProcessStatus; processType: string | null; responsibleUserName: string; updatedAt: string; clientNames: string | null };
type ProcessReport = {
  total: number;
  processes: ProcessReportRow[];
  byStatus: Array<{ status: ProcessStatus; total: number }>;
  byProcessType: Array<{ processType: string; total: number }>;
  byResponsible: Array<{ responsibleUserName: string; total: number }>;
};

const emptyProcessReportFilters = { cnjNumber: "", party: "", status: "", processType: "", responsibleUserId: "", lawyerId: "", createdFrom: "", createdTo: "" };
type ProcessReportFilters = typeof emptyProcessReportFilters;

function ProcessReportModal({ users, lawyers, onClose }: { users: UserOption[]; lawyers: LawyerOption[]; onClose: () => void }) {
  const [filters, setFilters] = useState<ProcessReportFilters>(emptyProcessReportFilters);
  const [report, setReport] = useState<ProcessReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const [codeOptions, setCodeOptions] = useState<ProcessSummary[]>([]);
  const [selectedProcessIds, setSelectedProcessIds] = useState<string[]>([]);
  const { cnjNumber, party, status, processType, responsibleUserId, lawyerId, createdFrom, createdTo } = filters;
  function setFilter<K extends keyof ProcessReportFilters>(key: K, value: string) { setFilters((current) => ({ ...current, [key]: value })); }

  useEffect(() => { void api<{ processes: ProcessSummary[] }>("/api/processes?limit=50").then((result) => setCodeOptions(result.processes)).catch(() => undefined); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (selectedProcessIds.length > 0) params.set("processIds", selectedProcessIds.join(","));
      if (cnjNumber) params.set("cnjNumber", cnjNumber);
      if (party) params.set("party", party);
      if (status) params.set("status", status);
      if (processType) params.set("processType", processType);
      if (responsibleUserId) params.set("responsibleUserId", responsibleUserId);
      if (lawyerId) params.set("lawyerId", lawyerId);
      if (createdFrom) params.set("createdFrom", createdFrom);
      if (createdTo) params.set("createdTo", createdTo);
      const result = await api<ProcessReport>(`/api/processes/report?${params.toString()}`);
      setReport(result);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar o relatório."); }
    finally { setLoading(false); }
  }, [selectedProcessIds, cnjNumber, party, status, processType, responsibleUserId, lawyerId, createdFrom, createdTo]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!printing) return;
    const previousTitle = document.title;
    document.title = "Relatorio de processos";
    const finish = () => { setPrinting(false); document.title = previousTitle; };
    window.addEventListener("afterprint", finish);
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener("afterprint", finish); document.title = previousTitle; };
  }, [printing]);

  const hasFilters = Boolean(selectedProcessIds.length > 0 || cnjNumber || party || status || processType || responsibleUserId || lawyerId || createdFrom || createdTo);
  const responsibleName = responsibleUserId ? users.find((user) => user.id === responsibleUserId)?.name ?? null : null;
  const lawyerName = lawyerId ? lawyers.find((lawyer) => lawyer.id === lawyerId)?.fullName ?? null : null;

  return <>
    <div className="process-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !printing && onClose()}>
      <section className="process-form-modal process-report-modal" role="dialog" aria-modal="true" aria-label="Gerar relatório de processos">
        <header><div><span className="eyebrow">Cadastro de processo</span><h2>Gerar relatório em PDF</h2><p>Selecione os processos específicos que deseja incluir, ou use os filtros abaixo para refinar por número, partes e outros critérios antes de gerar o PDF.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Fechar"><X size={18} /></button></header>
        <div className="process-form-scroll">
          <fieldset><legend>Processos</legend><ProcessMultiSelectField processes={codeOptions} selectedIds={selectedProcessIds} onChange={setSelectedProcessIds} /><p className="process-form-hint">Clique para ver e marcar os processos que deseja incluir no relatório, ou busque por código interno, número ou título. Sem nenhum marcado, o relatório considera todos os processos (filtrados pelos critérios abaixo).</p></fieldset>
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
          {hasFilters && <button type="button" className="report-clear-filters" onClick={() => { setFilters(emptyProcessReportFilters); setSelectedProcessIds([]); }}><X size={12} /> Limpar filtros</button>}
          </fieldset>
          {error && <p className="process-task-form-error">{error}</p>}
          {!loading && report && <div className="publication-report-preview-box">
            <p className="publication-report-preview"><FileText size={14} /> {report.total} {report.total === 1 ? "processo encontrado" : "processos encontrados"}.</p>
            {report.byStatus.length > 0 && <div className="process-report-preview-chips">{report.byStatus.map((item) => <span key={item.status} className={`process-status process-status-${item.status}`}>{statusLabels[item.status] ?? item.status} · {item.total}</span>)}</div>}
          </div>}
        </div>
        <footer><button type="button" className="outline" onClick={onClose}>Cancelar</button><button type="button" className="primary" disabled={loading || !report} onClick={() => setPrinting(true)}><Printer size={15} /> Gerar PDF</button></footer>
      </section>
    </div>
    {printing && report && createPortal(
      <ProcessReportPrintView report={report} filters={filters} selectedCount={selectedProcessIds.length} responsibleName={responsibleName} lawyerName={lawyerName} />,
      document.body,
    )}
  </>;
}

function ProcessReportPrintView({ report, filters, selectedCount, responsibleName, lawyerName }: { report: ProcessReport; filters: ProcessReportFilters; selectedCount: number; responsibleName: string | null; lawyerName: string | null }) {
  const activeFilters = [
    selectedCount > 0 && `Processos selecionados manualmente: ${selectedCount}`,
    filters.cnjNumber && `Número do processo: ${filters.cnjNumber}`,
    filters.party && `Partes: ${filters.party}`,
    filters.status && `Status: ${statusLabels[filters.status as ProcessStatus] ?? filters.status}`,
    filters.processType && `Tipo: ${processTypeLabel(filters.processType)}`,
    responsibleName && `Responsável: ${responsibleName}`,
    lawyerName && `Advogado: ${lawyerName}`,
    filters.createdFrom && `Cadastrado de: ${formatDate(filters.createdFrom)}`,
    filters.createdTo && `Cadastrado até: ${formatDate(filters.createdTo)}`,
  ].filter(Boolean) as string[];
  return <div className="process-report-print">
    <header>
      <strong>Karrer — Processos</strong>
      <h1>Relatório de processos</h1>
      <p>Filtros — {activeFilters.length > 0 ? activeFilters.join(" · ") : "Todos os processos"}</p>
      <p>Gerado em {new Date().toLocaleString("pt-BR")}</p>
    </header>
    <section className="process-report-print-kpis">
      <div><strong>{report.total}</strong><span>Processos encontrados</span></div>
      {report.byStatus.map((item) => <div key={item.status}><strong>{item.total}</strong><span>{statusLabels[item.status] ?? item.status}</span></div>)}
    </section>
    <ProcessReportPrintSummaryTable title="Por tipo de processo" rows={report.byProcessType.map((item) => [item.processType ? processTypeLabel(item.processType) : "Não definido", item.total])} />
    <ProcessReportPrintSummaryTable title="Por responsável operacional" rows={report.byResponsible.map((item) => [item.responsibleUserName, item.total])} />
    <section className="process-report-print-table">
      <h2>Processos ({report.processes.length}{report.processes.length < report.total ? ` de ${report.total}` : ""})</h2>
      {report.processes.length === 0 ? <p>Nenhum processo encontrado com os filtros selecionados.</p> : <table>
        <thead><tr><th>Código interno</th><th>Número do processo</th><th>Título</th><th>Status</th><th>Partes</th><th>Responsável</th><th>Atualizado em</th></tr></thead>
        <tbody>{report.processes.map((process) => <tr key={process.id}>
          <td>{process.internalCode}</td>
          <td>{process.cnjNumber ?? "Não informado"}</td>
          <td>{process.title}</td>
          <td>{statusLabels[process.status] ?? process.status}</td>
          <td>{process.clientNames ?? "—"}</td>
          <td>{process.responsibleUserName}</td>
          <td>{formatDate(process.updatedAt)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
  </div>;
}

function ProcessReportPrintSummaryTable({ title, rows }: { title: string; rows: Array<[string, number]> }) {
  return <section className="process-report-print-table">
    <h2>{title}</h2>
    {rows.length === 0 ? <p>Sem dados para os filtros selecionados.</p> : <table><tbody>{rows.map(([label, total]) => <tr key={label}><td>{label}</td><td>{total}</td></tr>)}</tbody></table>}
  </section>;
}

function ProcessFormModal({ form, setField, lawyers, users, contacts, editing, saving, onSubmit, onClose }: { form: ProcessForm; setField: <K extends keyof ProcessForm>(key: K, value: ProcessForm[K]) => void; lawyers: LawyerOption[]; users: UserOption[]; contacts: Contact[]; editing: boolean; saving: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  function selectClientContact(contact: Contact) {
    setField("clientParty", contact.name ?? "");
    setField("clientDocument", contact.cpf ? formatCpf(contact.cpf) : "");
    setField("clientContactId", contact.id);
  }
  function changeClientName(value: string) {
    setField("clientParty", value);
    setField("clientContactId", null);
  }
  return <div className="process-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="process-form-modal" onSubmit={onSubmit}><header><div><span className="eyebrow">Cadastro de processo</span><h2>{editing ? "Editar processo" : "Novo processo"}</h2><p>Preencha o que já estiver disponível. O CNJ pode ser informado depois.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Fechar"><X size={18} /></button></header><div className="process-form-scroll"><fieldset><legend>Identificação</legend><div className="process-form-grid"><label className="wide">Título ou identificação interna<input value={form.title} onChange={(event) => setField("title", event.target.value)} placeholder="Ex.: Ação de cobrança — Cliente" /></label><label>Número CNJ <input value={form.cnjNumber} onChange={(event) => setField("cnjNumber", formatCnjInput(event.target.value))} placeholder="0000000-00.0000.0.00.0000" /></label><label>Número interno/protocolo<input value={form.protocolNumber} onChange={(event) => setField("protocolNumber", event.target.value)} /></label><label>Natureza<select value={form.nature} onChange={(event) => setField("nature", event.target.value as ProcessNature)}><option value="judicial">Judicial</option><option value="administrative">Administrativo</option></select></label><label>Status<select value={form.status} onChange={(event) => setField("status", event.target.value as ProcessStatus)}><option value="active">Ativo</option><option value="archived">Arquivado</option><option value="closed">Encerrado</option></select></label></div></fieldset><fieldset><legend>Classificação e localização</legend><div className="process-form-grid"><label>Área jurídica<input value={form.legalArea} onChange={(event) => setField("legalArea", event.target.value)} placeholder="Trabalhista, cível..." /></label><label>Grupo de ação<input value={form.actionGroup} onChange={(event) => setField("actionGroup", event.target.value)} /></label><label>Tipo de ação<input value={form.actionType} onChange={(event) => setField("actionType", event.target.value)} /></label><label>Tipo de processo<select value={form.processType} onChange={(event) => setField("processType", event.target.value)}><option value="">Não definido</option>{processTypeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label>Assunto<input value={form.subject} onChange={(event) => setField("subject", event.target.value)} /></label><label>Tribunal/órgão<input value={form.court} onChange={(event) => setField("court", event.target.value)} /></label><label>Ramo/justiça<input value={form.branch} onChange={(event) => setField("branch", event.target.value)} /></label><label>Comarca<input value={form.comarca} onChange={(event) => setField("comarca", event.target.value)} /></label><label>Vara/unidade<input value={form.courtDivision} onChange={(event) => setField("courtDivision", event.target.value)} /></label><label>Órgão julgador<input value={form.courtBody} onChange={(event) => setField("courtBody", event.target.value)} /></label><label>Instância<input value={form.instance} onChange={(event) => setField("instance", event.target.value)} placeholder="1º grau" /></label></div>{(processTypeExtraFields[form.processType as keyof typeof processTypeExtraFields] ?? []).length > 0 && <div className="process-form-grid process-type-extra-fields">{processTypeExtraFields[form.processType as keyof typeof processTypeExtraFields].map((extraField) => <label key={extraField.key}>{extraField.label}<input type={extraField.type === "date" ? "date" : "text"} value={form.processTypeDetails[extraField.key] ?? ""} placeholder={extraField.placeholder} onChange={(event) => setField("processTypeDetails", { ...form.processTypeDetails, [extraField.key]: event.target.value })} /></label>)}</div>}</fieldset><fieldset><legend>Partes e responsáveis</legend><div className="process-form-grid"><label>Cliente<SearchComboField items={contacts} value={form.clientParty} onChange={changeClientName} onSelect={selectClientContact} getId={(contact) => contact.id} getLabel={(contact) => contact.name ?? contact.phone} getSubLabel={(contact) => contact.cpf ? `CPF ${formatCpf(contact.cpf)}` : contact.phone} matchText={(contact) => contact.name ?? ""} placeholder="Nome do cliente" minChars={2} /></label><label>CPF do cliente<input value={form.clientDocument} onChange={(event) => setField("clientDocument", event.target.value)} placeholder="000.000.000-00" /></label><label>Polo ativo<input value={form.activeParty} onChange={(event) => setField("activeParty", event.target.value)} /></label><label>Polo passivo<input value={form.passiveParty} onChange={(event) => setField("passiveParty", event.target.value)} /></label><label>Responsável operacional<select value={form.responsibleUserId} onChange={(event) => setField("responsibleUserId", event.target.value)}><option value="">Não definido</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label><label className="wide">Outras partes <textarea value={form.thirdParties} onChange={(event) => setField("thirdParties", event.target.value)} placeholder="Uma parte por linha" /></label><div className="wide process-lawyer-picker"><span>Advogados monitorados</span><div>{lawyers.map((lawyer) => <label key={lawyer.id}><input type="checkbox" checked={form.lawyerIds.includes(lawyer.id)} onChange={(event) => setField("lawyerIds", event.target.checked ? [...form.lawyerIds, lawyer.id] : form.lawyerIds.filter((id) => id !== lawyer.id))} />{lawyer.fullName} · OAB/{lawyer.oabState} {lawyer.oabNumber}</label>)}</div></div></div></fieldset><fieldset><legend>Fases e datas</legend><div className="process-form-grid"><SelectOrCustomField label="Fase" value={form.phase} options={phaseOptions} placeholder="Descreva a fase" onChange={(value) => setField("phase", value)} /><SelectOrCustomField label="Etapa" value={form.stage} options={stageOptions} placeholder="Descreva a etapa" onChange={(value) => setField("stage", value)} /><SelectOrCustomField label="Situação" value={form.situation} options={situationOptions} placeholder="Descreva a situação" onChange={(value) => setField("situation", value)} /><label>Distribuição<input type="date" value={form.distributionDate} onChange={(event) => setField("distributionDate", event.target.value)} /></label><label>Protocolo<input type="date" value={form.filingDate} onChange={(event) => setField("filingDate", event.target.value)} /></label><label>Requerimento<input type="date" value={form.requestDate} onChange={(event) => setField("requestDate", event.target.value)} /></label></div></fieldset><fieldset><legend>Observações</legend><div className="process-form-grid"><label className="wide">Notas da equipe<textarea value={form.notes} onChange={(event) => setField("notes", event.target.value)} /></label><label className="wide">Notas internas restritas<textarea value={form.internalNotes} onChange={(event) => setField("internalNotes", event.target.value)} /></label></div></fieldset>{!editing && <fieldset><legend>Tarefa inicial (opcional)</legend><p className="process-form-hint">Já vincule uma demanda a este processo, como elaborar a contestação, sem precisar abrir a tela de Tarefas depois.</p><div className="process-form-grid"><label className="wide">Título da tarefa<input value={form.initialTaskTitle} onChange={(event) => setField("initialTaskTitle", event.target.value)} placeholder="Ex.: Elaborar contestação" /></label><label>Responsável<select value={form.initialTaskAssigneeId} onChange={(event) => setField("initialTaskAssigneeId", event.target.value)}><option value="">Não definido</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label><label>Prioridade<select value={form.initialTaskPriority} onChange={(event) => setField("initialTaskPriority", event.target.value)}>{Object.entries(taskPriorityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>Prazo<input type="date" value={form.initialTaskDueAt} onChange={(event) => setField("initialTaskDueAt", event.target.value)} /></label></div></fieldset>}</div><footer><button type="button" className="outline" onClick={onClose}>Cancelar</button><button className="primary" disabled={saving}>{saving ? "Salvando..." : editing ? "Salvar alterações" : "Cadastrar processo"}</button></footer></form></div>;
}

function ProcessDetailModal({ process, users, onClose, onEdit, onDelete, onTaskCreated }: { process: ProcessDetail; users: UserOption[]; onClose: () => void; onEdit: () => void; onDelete: () => void; onTaskCreated: () => void }) {
  const [tab, setTab] = useState<DetailTab>("resumo");
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskBusy, setTaskBusy] = useState(false);
  const [taskError, setTaskError] = useState("");
  const extraFields = processTypeExtraFields[process.processType as keyof typeof processTypeExtraFields] ?? [];
  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTaskBusy(true);
    setTaskError("");
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/tasks", { method: "POST", body: JSON.stringify({ ...Object.fromEntries(form.entries()), processId: process.id }) });
      setShowTaskForm(false);
      onTaskCreated();
    } catch (reason) {
      setTaskError(reason instanceof Error ? reason.message : "Não foi possível criar a tarefa.");
    } finally { setTaskBusy(false); }
  }
  return <div className="process-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="process-detail-modal">
      <header>
        <div><span className={`process-status process-status-${process.status}`}>{statusLabels[process.status]}</span><h2>{process.title}</h2><p>{process.internalCode}{process.cnjNumber ? ` · ${process.cnjNumber}` : " · CNJ não informado"}</p></div>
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
          <section><span>Tribunal/órgão</span><strong>{process.court || "Não informado"}</strong><small>{process.courtDivision || process.comarca || "Localização não informada"}</small></section>
          <section><span>Área e ação</span><strong>{process.legalArea || "Não informada"}</strong><small>{process.actionType || process.subject || "Classificação pendente"}</small></section>
          <section><span>Tipo de processo</span><strong>{processTypeLabel(process.processType)}</strong><small>{extraFields.length && process.processTypeDetails ? extraFields.map((field) => process.processTypeDetails?.[field.key]).filter(Boolean).join(" · ") || "Sem detalhes adicionais" : "Sem detalhes adicionais"}</small></section>
          <section><span>Responsável</span><strong>{process.responsibleUserName || "Não definido"}</strong><small>{process.lawyers.length ? process.lawyers.join(" · ") : "Advogado não vinculado"}</small></section>
          <section><span>Datas principais</span><strong>Distribuição: {formatDate(process.distributionDate)}</strong><small>Protocolo: {formatDate(process.filingDate)} · Requerimento: {formatDate(process.requestDate)}</small></section>
          <section><span>Natureza</span><strong>{process.nature === "administrative" ? "Administrativo" : "Judicial"}</strong><small>Instância: {process.instance || "Não informada"}</small></section>
          {process.notes && <section className="wide"><span>Notas da equipe</span><p>{process.notes}</p></section>}
        </div>}
        {tab === "parties" && <section className="process-detail-block">
          {process.parties.length ? <div className="process-party-list">{process.parties.map((party) => <div key={party.id}><strong>{party.name}</strong><span>{partyLabels[party.role] ?? party.role}</span>{party.contactId && <small className="process-party-linked">Cadastro vinculado</small>}</div>)}</div> : <p>Nenhuma parte vinculada.</p>}
        </section>}
        {tab === "publications" && <section className="process-detail-block">
          {process.publications.length ? process.publications.map((publication) => <div className="process-linked-row" key={publication.id}>
            <FileText size={15} />
            <span>{publication.cnjNumber || "Publicação sem CNJ"}<small>{publication.tribunal || "DJEN/CNJ"} · {formatDate(publication.publishedOn)}</small></span>
            <div className="process-publication-badges">
              {publication.isCriminal && <b className="process-badge-criminal"><AlertTriangle size={11} /> Criminal</b>}
              {publication.urgencyLevel && <b className={`process-badge-urgency urgency-${publication.urgencyLevel}`}>{urgencyLabels[publication.urgencyLevel]}</b>}
              <b>{publication.status}</b>
            </div>
          </div>) : <p>Nenhuma intimação vinculada.</p>}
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
          {process.tasks.length === 0 && process.events.length === 0 ? <p>Ainda não há tarefas ou eventos vinculados a este processo.</p> : <>
            {process.tasks.map((task) => <div className="process-linked-row" key={`task-${task.id}`}><Clock3 size={15} /><span>{task.title}<small>{task.assigneeName || "Sem responsável"}{task.dueAt ? ` · prazo ${formatDate(task.dueAt)}` : ""}{task.createdByName ? ` · criada por ${task.createdByName}` : ""}</small></span><b>{task.status}</b></div>)}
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
