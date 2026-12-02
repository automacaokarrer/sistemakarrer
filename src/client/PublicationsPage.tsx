import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  ExternalLink,
  FileText,
  Gavel,
  History,
  Info,
  Landmark,
  Layers,
  Link2,
  ListTodo,
  Plus,
  Printer,
  MessageSquare,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  Users,
  X,
} from "lucide-react";
import { FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { printLight } from "./theme";
import { ApiError, api } from "./api";
import { matchesSearch } from "./search";
import { repairMojibake } from "../worker/text-normalization";
import type { JudicialPublication, MonitoredLawyer, ProcessSummary, PublicationAction, PublicationDeadline, PublicationTask, User } from "./types";
import { ModalShell } from "./ui";
import { legalTextParagraphs } from "./legal-text";

type Notice = { message: string; tone: "success" | "error" };
type Tab = "all" | "new" | "pending" | "in_progress" | "critical" | "completed" | "report";
type MetricFilter = "received_today" | "pending_reading" | "read" | "pending_action" | "upcoming_deadlines" | "critical" | "completed" | "unlinked";
type DetailPublication = JudicialPublication & {
  originalText: string;
  deadlines: PublicationDeadline[];
  actions: PublicationAction[];
  tasks: PublicationTask[];
  lawyerDetails: Array<{ id: string; fullName: string; oabNumber: string; oabState: string; relationType: string; userId: string | null }>;
};
type PublicationPagination = { page: number; limit: number; total: number; pages: number };
type PublicationListPayload = { publications: JudicialPublication[]; pagination: PublicationPagination };
type PublicationSummary = { stats: Record<string, number>; source: { name: string; active: boolean; intervalMinutes: number; scheduleLabel?: string; lookbackDays: number; lastSync: { status?: string; finishedAt?: string | null; errorMessage?: string | null } | null } };

const publicationPageCache = new Map<string, PublicationListPayload>();
const publicationSummaryCache = new Map<string, PublicationSummary>();

function cachePublicationPage(key: string, payload: PublicationListPayload): void {
  publicationPageCache.delete(key);
  publicationPageCache.set(key, payload);
  while (publicationPageCache.size > 24) {
    const oldest = publicationPageCache.keys().next();
    if (oldest.done) break;
    publicationPageCache.delete(oldest.value);
  }
}

const tabLabels: Array<[Tab, string]> = [["all", "Todas"], ["new", "Novas"], ["pending", "Pendentes"], ["in_progress", "Em andamento"], ["critical", "Críticas"], ["completed", "Concluídas"], ["report", "Relatório"]];
const operationalLabels: Record<string, string> = {
  new: "Nova publicação",
  in_analysis: "Em análise",
  action_started: "Providência iniciada",
  awaiting_documents: "Aguardando documentos",
  awaiting_guidance: "Aguardando orientação",
  action_done: "Providência executada",
  acknowledged_no_action: "Ciência sem providência",
  completed: "Concluída",
};
const situationOptions = [
  ["in_analysis", "Em análise"],
  ["action_started", "Providência iniciada"],
  ["awaiting_documents", "Aguardando documentos"],
  ["awaiting_guidance", "Aguardando orientação"],
  ["action_done", "Providência executada"],
  ["acknowledged_no_action", "Apenas ciência, sem providência necessária"],
] as const;
const deadlineLabels: Record<PublicationDeadline["kind"], string> = {
  availability: "Disponibilização",
  publication: "Publicação",
  start: "Início da contagem",
  ideal: "Meta ideal",
  critical: "Prazo fatal",
  legal: "Prazo legal",
};

function dateLabel(value: string | null | undefined): string {
  if (!value) return "Não informado";
  const date = new Date(value + (value.length === 10 ? "T00:00:00" : ""));
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("pt-BR");
}

function timeLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function receivedAtLabel(value: string | null | undefined): string {
  if (!value) return "Horário não informado";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", {
    timeZone: "America/Manaus",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function publicationSubject(publication: Pick<JudicialPublication, "classification" | "communicationType" | "summary">): string {
  const candidates = [publication.classification, publication.summary?.subject, publication.communicationType]
    .map((value) => value ? repairMojibake(value) : value)
    .filter((value): value is string => Boolean(value?.trim()));
  const candidate = candidates.find((value) => {
    const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
    return !["outra publicacao", "publicacao", "intimacao", "comunicacao"].includes(normalized);
  }) ?? candidates[0] ?? "Intimação";
  const normalized = candidate.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
  if (normalized.includes("audienc")) return normalized.includes("redesign") ? "Audiência redesignada" : "Audiência";
  if (normalized.includes("contrarraz")) return "Contrarrazões";
  if (normalized.includes("manifest")) return "Manifestação";
  if (normalized.includes("pagamento") || normalized.includes("pagar")) return "Pagamento";
  if (normalized.includes("contest")) return "Contestação";
  if (normalized.includes("embarg")) return "Embargos";
  if (normalized.includes("recurso") || normalized.includes("apelac") || normalized.includes("agrav")) return "Recurso";
  if (normalized.includes("perici")) return "Perícia";
  if (normalized.includes("document")) return "Documentos";
  if (normalized.includes("sentenc") || normalized.includes("decis")) return "Sentença / decisão";
  if (normalized.includes("acord")) return "Acórdão";
  if (["outra publicacao", "publicacao", "intimacao", "comunicacao"].includes(normalized)) return "Intimação";
  return candidate;
}

function statusClass(publication: JudicialPublication): string {
  if (publication.operationalStatus === "completed") return "publication-status completed";
  if (publication.needsReview) return "publication-status review";
  const critical = publication.deadlines.critical && deadlineTone("critical", publication.deadlines.critical) === "critical";
  return critical ? "publication-status critical" : publication.operationalStatus === "new" ? "publication-status new" : "publication-status progress";
}

function statusLabel(publication: JudicialPublication): string {
  if (publication.needsReview) return "Revisão jurídica necessária";
  return operationalLabels[publication.operationalStatus] ?? publication.operationalStatus;
}

type DeadlineTone = "critical" | "expected" | "suggested" | "source" | "internal" | "missing";

function manausToday(): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Manaus", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function daysUntil(value: string): number {
  const today = manausToday();
  const [year, month, day] = today.split("-").map(Number);
  const [dueYear, dueMonth, dueDay] = value.split("-").map(Number);
  return Math.round((Date.UTC(dueYear, dueMonth - 1, dueDay) - Date.UTC(year, month - 1, day)) / 86400000);
}

function deadlineTone(kind: PublicationDeadline["kind"], dueOn: string | null | undefined, status: PublicationDeadline["status"] = "suggested"): DeadlineTone {
  if (kind === "availability" || kind === "publication") return "source";
  if (!dueOn || status === "invalidated" || status === "not_applicable") return "missing";
  if (kind === "legal" && status !== "confirmed") return "suggested";
  if (kind === "critical") return "critical";
  const remaining = daysUntil(dueOn);
  if (remaining <= 2) return "critical";
  if (kind === "start" || kind === "ideal") return "internal";
  return "expected";
}

export function PublicationsPage({ currentUser }: { currentUser: User }) {
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [page, setPage] = useState(1);
  const initialCacheKey = [currentUser.id, "all", 1, "", "", ""].join("|");
  const cachedPage = publicationPageCache.get(initialCacheKey);
  const cachedSummary = publicationSummaryCache.get(currentUser.id);
  const [pagination, setPagination] = useState<PublicationPagination>(() => cachedPage?.pagination ?? { page: 1, limit: 20, total: 0, pages: 1 });
  const [publications, setPublications] = useState<JudicialPublication[]>(() => cachedPage?.publications ?? []);
  const [summary, setSummary] = useState<PublicationSummary | null>(() => cachedSummary ?? null);
  const [lawyers, setLawyers] = useState<MonitoredLawyer[]>([]);
  const [teamUsers, setTeamUsers] = useState<Array<{ id: string; name: string }>>([]);
  const [processes, setProcesses] = useState<ProcessSummary[]>([]);
  const [loading, setLoading] = useState(() => !cachedPage);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [selected, setSelected] = useState<DetailPublication | null>(null);
  const [detailTab, setDetailTab] = useState<"summary" | "original" | "tasks" | "history" | "deadlines">("summary");
  const [action, setAction] = useState<"read" | "complete" | "manual" | "task" | "process" | null>(null);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [processSuggestions, setProcessSuggestions] = useState<Array<{ id: string; title: string; cnj: string | null; reason: string }>>([]);
  const [criminalOnly, setCriminalOnly] = useState(false);
  const [metricFilter, setMetricFilter] = useState<MetricFilter | null>(null);
  const taskSubmissionKeys = useRef(new Map<string, string>());
  const hasLoadedRef = useRef(Boolean(cachedPage));
  const cacheKey = [currentUser.id, tab, page, appliedQuery, criminalOnly ? "criminal" : "", metricFilter ?? ""].join("|");

  const load = useCallback(async () => {
    const initialLoad = !hasLoadedRef.current;
    if (initialLoad) setLoading(true);
    setRefreshing(true);
    try {
      if (tab !== "report") {
        const params = new URLSearchParams({ page: String(page) });
        if (tab !== "all") params.set("tab", tab);
        if (metricFilter) params.set("focus", metricFilter);
        if (appliedQuery) params.set("q", appliedQuery);
        if (criminalOnly) params.set("criminal", "1");
        const result = await api<PublicationListPayload>("/api/publications?" + params.toString());
        setPublications(result.publications);
        const nextPagination = result.pagination ?? { page, limit: 20, total: result.publications.length, pages: 1 };
        setPagination(nextPagination);
        cachePublicationPage(cacheKey, { publications: result.publications, pagination: nextPagination });
        hasLoadedRef.current = true;
        setLoading(false);
      }
      const source = await api<PublicationSummary>("/api/publications/summary");
      setSummary(source);
      publicationSummaryCache.set(currentUser.id, source);
      if (currentUser.role === "admin") {
        const lawyerResult = await api<{ lawyers: MonitoredLawyer[] }>("/api/publications/lawyers");
        setLawyers(lawyerResult.lawyers);
        const userResult = await api<{ users: Array<{ id: string; name: string }> }>("/api/settings/users");
        setTeamUsers(userResult.users);
      } else if (currentUser.permissions.leads || currentUser.permissions.publications) {
        const userResult = await api<{ attendants: Array<{ id: string; name: string }> }>("/api/leads/attendants");
        setTeamUsers(userResult.attendants);
      }
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar as intimações.", tone: "error" });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [appliedQuery, cacheKey, criminalOnly, currentUser.id, currentUser.permissions.leads, currentUser.role, metricFilter, page, tab]);

  useEffect(() => {
    const cached = publicationPageCache.get(cacheKey);
    if (!cached) return;
    setPublications(cached.publications);
    setPagination(cached.pagination);
  }, [cacheKey]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const nextQuery = query.trim();
    if (nextQuery === appliedQuery) return;
    const timer = window.setTimeout(() => {
      setPage(1);
      setAppliedQuery(nextQuery);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [appliedQuery, query]);
  useEffect(() => { void api<{ processes: ProcessSummary[] }>("/api/processes?limit=200").then((result) => setProcesses(result.processes)).catch(() => undefined); }, []);

  async function openPublication(publication: JudicialPublication) {
    try {
      const result = await api<{ publication: DetailPublication }>("/api/publications/" + encodeURIComponent(publication.id));
      setSelected(result.publication);
      setDetailTab("summary");
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível abrir a publicação.", tone: "error" });
    }
  }

  async function sync() {
    setSyncBusy(true);
    setNotice(null);
    try {
      const result = await api<{ status: string; imported: number; updated: number; errors: string[] }>("/api/publications/sync?days=7", { method: "POST" });
      if (result.status === "busy") {
        setNotice({ message: result.errors[0] ?? "Já existe uma sincronização em andamento. Aguarde a conclusão.", tone: "error" });
      } else {
        setNotice({ message: result.errors.length ? "Sincronização concluída com falhas registradas." : "Sincronização concluída: " + result.imported + " novas e " + result.updated + " atualizadas.", tone: result.errors.length ? "error" : "success" });
      }
      await load();
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível sincronizar o DJEN.", tone: "error" });
    } finally {
      setSyncBusy(false);
    }
  }

  async function backfillDeadlines() {
    if (!window.confirm("Reprocessar o prazo de todas as intimações do DJEN que ainda não têm prazo legal identificado, usando a regra de extração atual? Prazos já confirmados pelo advogado não são alterados.")) return;
    setSyncBusy(true);
    setNotice(null);
    try {
      const result = await api<{ scanned: number; updated: number }>("/api/publications/backfill-deadlines", { method: "POST" });
      setNotice({ message: `Reprocessamento concluído: ${result.scanned} intimações verificadas, ${result.updated} com prazo identificado agora.`, tone: "success" });
      await load();
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível reprocessar os prazos.", tone: "error" });
    } finally {
      setSyncBusy(false);
    }
  }

  async function submitRead(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/publications/" + encodeURIComponent(selected.id) + "/read", { method: "POST", body: JSON.stringify({ situation: form.get("situation"), observation: form.get("observation") }) });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível registrar a ciência.", tone: "error" });
      setBusy(false);
      return;
    }
    setAction(null);
    setNotice({ message: "Ciência registrada no histórico.", tone: "success" });
    await load().catch(() => undefined);
    await openPublication({ ...selected, operationalStatus: String(form.get("situation")) as JudicialPublication["operationalStatus"] }).catch(() => undefined);
    setBusy(false);
  }

  async function submitComplete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/publications/" + encodeURIComponent(selected.id) + "/complete", { method: "POST", body: JSON.stringify({ whatWasDone: form.get("whatWasDone"), doneAt: form.get("doneAt"), protocolStatus: form.get("protocolStatus"), protocolNumber: form.get("protocolNumber"), protocolDate: form.get("protocolDate"), resolved: form.get("resolved") === "yes" }) });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível concluir a providência.", tone: "error" });
      setBusy(false);
      return;
    }
    setAction(null);
    setNotice({ message: "Providência registrada no histórico.", tone: "success" });
    await load().catch(() => undefined);
    setSelected(null);
    setBusy(false);
  }

  async function createCalendar(deadlineId?: string) {
    if (!selected) return;
    setBusy(true);
    try {
      await api("/api/publications/" + encodeURIComponent(selected.id) + "/calendar", { method: "POST", body: JSON.stringify(deadlineId ? { deadlineId } : {}) });
      setNotice({ message: "Evento criado na agenda institucional.", tone: "success" });
      await openPublication(selected);
      setDetailTab("deadlines");
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível criar o evento na agenda.", tone: "error" });
    } finally { setBusy(false); }
  }

  async function confirmDeadline(deadlineId: string, dueOn: string, notes: string, createEvent: boolean) {
    if (!selected) return;
    if (!dueOn) {
      setNotice({ message: "Informe a data do prazo antes de confirmar.", tone: "error" });
      return;
    }
    const current = selected;
    setBusy(true);
    try {
      await api("/api/publications/" + encodeURIComponent(current.id) + "/deadlines/" + encodeURIComponent(deadlineId) + "/validate", { method: "POST", body: JSON.stringify({ status: "confirmed", dueOn, notes: notes || null }) });
      if (createEvent) await api("/api/publications/" + encodeURIComponent(current.id) + "/calendar", { method: "POST", body: JSON.stringify({ deadlineId }) });
      setNotice({ message: createEvent ? "Prazo confirmado e evento criado na agenda institucional." : "Prazo confirmado para esta intimação.", tone: "success" });
      await openPublication(current);
      setDetailTab("deadlines");
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível confirmar o prazo.", tone: "error" });
      await openPublication(current).catch(() => undefined);
      setDetailTab("deadlines");
    } finally { setBusy(false); }
  }

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const dueOn = String(form.get("dueOn") ?? "").trim();
    const dueAt = dueOn ? new Date(dueOn + "T09:00:00-04:00").toISOString() : null;
    const submissionKey = taskSubmissionKeys.current.get(selected.id) ?? crypto.randomUUID();
    taskSubmissionKeys.current.set(selected.id, submissionKey);
    const operationalDeadline = dueOn
      ? selected.deadlines?.find((deadline) => deadline.dueOn === dueOn && deadline.kind === "critical")
        ?? selected.deadlines?.find((deadline) => deadline.dueOn === dueOn && deadline.kind === "legal")
        ?? selected.deadlines?.find((deadline) => deadline.dueOn === dueOn && deadline.kind === "ideal")
        ?? selected.deadlines?.find((deadline) => deadline.kind === "legal")
      : undefined;
    try {
      await api("/api/publications/" + encodeURIComponent(selected.id) + "/tasks", { method: "POST", body: JSON.stringify({ title: form.get("title"), description: form.get("description"), priority: form.get("priority"), assigneeId: form.get("assigneeId") || null, dueAt, idempotencyKey: submissionKey, deadlineId: operationalDeadline?.id ?? null, deadlineDueOn: dueOn || null, confirmDeadline: Boolean(operationalDeadline && dueOn) }) });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível salvar a tarefa.", tone: "error" });
      setBusy(false);
      return;
    }
    taskSubmissionKeys.current.delete(selected.id);
    setAction(null);
    setNotice({ message: operationalDeadline ? "Tarefa e prazo confirmados juntos e agrupados na Agenda da intimação." : "Tarefa criada e vinculada à intimação.", tone: "success" });
    await load().catch(() => undefined);
    await openPublication(selected).catch(() => undefined);
    setBusy(false);
  }

  useEffect(() => {
    setProcessSuggestions([]);
    if (action !== "process" || !selected || selected.processId) return;
    let cancelled = false;
    void api<{ suggestions: Array<{ id: string; title: string; cnj: string | null; reason: string }> }>("/api/publications/" + encodeURIComponent(selected.id) + "/process-suggestions")
      .then((result) => { if (!cancelled) setProcessSuggestions(Array.isArray(result.suggestions) ? result.suggestions : []); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [action, selected?.id, selected?.processId]);

  async function linkSuggestedProcess(processId: string) {
    if (!selected) return;
    setBusy(true);
    try {
      const url = "/api/publications/" + encodeURIComponent(selected.id) + "/process";
      try {
        await api(url, { method: "POST", body: JSON.stringify({ processId }) });
      } catch (reason) {
        if (!(reason instanceof ApiError) || reason.status !== 409) throw reason;
        if (!window.confirm(reason.message + "\n\nDeseja continuar mesmo assim?")) { setNotice({ message: "Vínculo cancelado. Nenhuma alteração foi feita.", tone: "error" }); return; }
        await api(url, { method: "POST", body: JSON.stringify({ processId, confirmDifferentCnj: true }) });
      }
      setAction(null);
      setNotice({ message: "Processo vinculado à intimação.", tone: "success" });
      await load().catch(() => undefined);
      await openPublication(selected).catch(() => undefined);
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível vincular o processo.", tone: "error" });
    } finally { setBusy(false); }
  }

  async function submitProcess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const payload = { processId: form.get("processId") || null, cnjNumber: form.get("cnjNumber"), title: form.get("title"), court: form.get("court") };
    try {
      try {
        await api("/api/publications/" + encodeURIComponent(selected.id) + "/process", { method: "POST", body: JSON.stringify(payload) });
      } catch (reason) {
        if (!(reason instanceof ApiError) || reason.status !== 409) throw reason;
        const confirmed = window.confirm(reason.message + "\n\nDeseja continuar mesmo assim?");
        if (!confirmed) {
          setNotice({ message: "Vínculo cancelado. Nenhuma alteração foi feita.", tone: "error" });
          setBusy(false);
          return;
        }
        await api("/api/publications/" + encodeURIComponent(selected.id) + "/process", { method: "POST", body: JSON.stringify({ ...payload, confirmDifferentCnj: true }) });
      }
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível vincular o processo.", tone: "error" });
      setBusy(false);
      return;
    }
    setAction(null);
    setNotice({ message: "Processo vinculado à intimação.", tone: "success" });
    await load().catch(() => undefined);
    await openPublication(selected).catch(() => undefined);
    setBusy(false);
  }

  async function updateLawyer(lawyer: MonitoredLawyer, userId: string) {
    try {
      await api("/api/publications/lawyers/" + encodeURIComponent(lawyer.id), { method: "PATCH", body: JSON.stringify({ userId: userId || null }) });
      setLawyers((current) => current.map((item) => item.id === lawyer.id ? { ...item, userId: userId || null, userName: teamUsers.find((user) => user.id === userId)?.name ?? null } : item));
      setNotice({ message: "Vínculo do advogado atualizado.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível atualizar o vínculo.", tone: "error" }); }
  }

  function focusMetric(focus: MetricFilter) {
    setPage(1);
    setTab("all");
    setMetricFilter(focus);
  }

  function selectTab(value: Tab) {
    setPage(1);
    setMetricFilter(null);
    setTab(value);
  }

  const statCards = useMemo(() => [
    ["receivedToday", "Recebidas hoje", FileText, "received_today"],
    ["pendingReading", "Pendente de leitura", ShieldAlert, "pending_reading"],
    ["read", "Lidas", CheckCircle2, "read"],
    ["pendingAction", "Pendentes de providência", ClipboardCheck, "pending_action"],
    ["upcomingDeadlines", "Prazos próximos", CalendarDays, "upcoming_deadlines"],
    ["critical", "Críticas", AlertTriangle, "critical"],
    ["completed", "Finalizadas", CheckCircle2, "completed"],
    ["unlinked", "Sem processo", Link2, "unlinked"],
  ] as const, []);
  const activeMetricLabel = statCards.find(([, , , focus]) => focus === metricFilter)?.[1];
  const serviceState = syncBusy
    ? "Sincronização em andamento"
    : summary?.source.active === false
      ? "Monitoramento desativado"
      : summary?.source.lastSync?.status === "failed"
        ? "Falha na última consulta"
        : "Monitoramento ativo";

  return (
    <section className="page publications-page">
      <header className="publications-hero">
        <div className="publications-hero-main"><span className="publications-hero-icon"><Gavel size={26} /></span>
        <div className="publications-hero-copy"><span className="eyebrow">Operação jurídica</span><h1>Central de Intimações</h1><p>As intimações permanecem visíveis enquanto a Central atualiza os dados e acompanha os prazos.</p><div className="publications-hero-state"><i className={`publications-live-dot${syncBusy ? " is-syncing" : serviceState.includes("Falha") ? " is-error" : ""}`} /><strong>{serviceState}</strong><small>{refreshing ? "Atualizando a lista agora..." : summary?.source.lastSync?.finishedAt ? "Última atualização: " + timeLabel(summary.source.lastSync.finishedAt) : "Aguardando a primeira sincronização"}</small></div></div></div>
        <div className="publications-actions">
          {currentUser.role === "admin" && <button className="outline" disabled={syncBusy} onClick={() => setAction("manual")}><Plus size={15} /> Nova intimação manual</button>}
          {currentUser.role === "admin" && <button className="outline" disabled={syncBusy} onClick={() => void backfillDeadlines()}><CalendarDays size={15} /> Reprocessar prazos não identificados</button>}
          <button className="outline" disabled={syncBusy} onClick={() => setReportModalOpen(true)}><Printer size={15} /> Gerar relatório</button>
          {currentUser.role === "admin" && <button className="primary" disabled={syncBusy} onClick={() => void sync()} title="Consultar o DJEN agora, sem esperar o próximo horário automático"><RefreshCw size={15} className={syncBusy ? "spin" : ""} /> {syncBusy ? "Sincronizando..." : "Sincronizar agora"}</button>}
        </div>
      </header>
      {notice && <div className={"client-notice " + notice.tone} role="status">{notice.message}</div>}
      <div className="publication-source-strip">
        <div><Gavel size={17} /><span><strong>Fonte monitorada</strong><small>{summary?.source.name ?? "DJEN / CNJ"} · consulta pública</small></span></div>
        <div><span><strong>Última sincronização</strong><small>{summary?.source.lastSync?.finishedAt ? timeLabel(summary.source.lastSync.finishedAt) : "Ainda não executada"}</small></span></div>
        <div><span><strong>Estado do serviço</strong><small className={syncBusy || summary?.source.lastSync?.status !== "failed" ? "source-ok" : "source-error"}>{serviceState}</small></span></div>
        <div><span><strong>Cobertura</strong><small>{summary?.source.lookbackDays ?? 7} dias · {summary?.source.scheduleLabel ?? "07h, 12h e 17h (Manaus)"}</small></span></div>
      </div>
      <div className="publication-kpis">{statCards.map(([key, label, Icon, focus]) => <button type="button" className={`publication-kpi publication-kpi-${key}${metricFilter === focus ? " active" : ""}`} key={key} onClick={() => focusMetric(focus)} aria-label={`Filtrar intimações: ${label}`}><Icon size={17} /><strong>{summary?.stats[key] ?? 0}</strong><span>{label}</span></button>)}</div>
      {currentUser.role === "admin" && <div className="publication-lawyers card"><header><div><span className="eyebrow">Monitoramento por profissional</span><h2>Advogados monitorados</h2></div><Users size={20} /></header><div className="publication-lawyer-list">{lawyers.map((lawyer) => <span key={lawyer.id}><i className={Number(lawyer.active) ? "active" : ""} /><strong>{lawyer.fullName}</strong><small>OAB/{lawyer.oabState} {lawyer.oabNumber}</small><select value={lawyer.userId ?? ""} onChange={(event) => void updateLawyer(lawyer, event.target.value)} aria-label={"Vincular " + lawyer.fullName}><option value="">Usuário não vinculado</option>{teamUsers.map((user) => <option value={user.id} key={user.id}>{user.name}</option>)}</select></span>)}</div></div>}
      <div className="publication-toolbar"><div className="publication-tabs">{tabLabels.map(([value, label]) => <button key={value} className={tab === value && !metricFilter ? "active" : ""} onClick={() => selectTab(value)}>{label}</button>)}</div><div className="publication-toolbar-right">{activeMetricLabel && <button type="button" className="publication-filter-chip" onClick={() => setMetricFilter(null)}>Filtro: {activeMetricLabel} ×</button>}<button type="button" className={`publication-criminal-filter${criminalOnly ? " active" : ""}`} onClick={() => { setPage(1); setCriminalOnly((value) => !value); }}><AlertTriangle size={14} /> Somente criminais</button><form className="search-box publication-search" onSubmit={(event) => { event.preventDefault(); setPage(1); setAppliedQuery(query.trim()); }}><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="CNJ, fonte, nome, assunto ou texto da intimação..." aria-label="Buscar intimações" />{(query || appliedQuery) && <button type="button" className="publication-search-clear" aria-label="Limpar busca" onClick={() => { setQuery(""); setAppliedQuery(""); setPage(1); }}><X size={14} /></button>}</form></div></div>
      {tab === "report" ? <PublicationsReportPanel lawyers={lawyers} teamUsers={teamUsers} canSeeLawyerFilter={currentUser.role === "admin"} /> : <>
        <div className="publication-list">{loading ? <div className="card empty">Carregando publicações...</div> : publications.length === 0 ? <div className="card empty"><Gavel size={22} /><strong>Nenhuma publicação encontrada</strong><span>O resultado vazio não é tratado como falha. Verifique a fonte e o período da sincronização.</span></div> : publications.map((publication) => <PublicationCard key={publication.id} publication={publication} onOpen={() => void openPublication(publication)} onRead={() => { void openPublication(publication); setAction("read"); }} onComplete={() => { void openPublication(publication); setAction("complete"); }} onTask={() => { void openPublication(publication); setAction("task"); }} onProcess={() => { void openPublication(publication); setAction("process"); }} />)}</div>
        {!loading && pagination.total > 0 && <nav className="publication-pagination" aria-label="Paginação das intimações"><span>Mostrando {(pagination.page - 1) * pagination.limit + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} de {pagination.total} intimações</span><div><button type="button" className="outline" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Anterior</button><strong>Página {pagination.page} de {Math.max(1, pagination.pages)}</strong><button type="button" className="outline" disabled={page >= pagination.pages} onClick={() => setPage((value) => Math.min(pagination.pages, value + 1))}>Próxima</button></div></nav>}
      </>}
      {selected && <PublicationModal publication={selected} tab={detailTab} onTab={setDetailTab} onClose={() => setSelected(null)} onRead={() => setAction("read")} onComplete={() => setAction("complete")} onTask={() => setAction("task")} onProcess={() => setAction("process")} onCalendar={(deadlineId) => void createCalendar(deadlineId)} onConfirmDeadline={(deadlineId, dueOn, notes, createEvent) => void confirmDeadline(deadlineId, dueOn, notes, createEvent)} busy={busy} />}
      {action === "read" && selected && <ActionModal title="Registrar ciência" subtitle="Ler a publicação não encerra automaticamente a demanda." onClose={() => setAction(null)}><form className="modal-form" onSubmit={(event) => void submitRead(event)}><label>Situação<select name="situation" defaultValue="in_analysis">{situationOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>Observação obrigatória<textarea name="observation" required minLength={3} placeholder="Explique a ciência ou a providência iniciada." /></label><div className="modal-actions"><button type="button" className="outline" onClick={() => setAction(null)}>Cancelar</button><button className="primary" disabled={busy}>Registrar ciência</button></div></form></ActionModal>}
      {action === "complete" && selected && <ActionModal className="complete-action-modal" title="Registrar providência" subtitle="Documente a atuação realizada para manter o histórico completo e encerrar a demanda com segurança." context={<div className="action-modal-context"><div><span>Sobre o quê?</span><strong>{publicationSubject(selected)}</strong></div><div><span>Processo</span><strong>{selected.cnjNumber ?? "Não identificado"}</strong></div></div>} onClose={() => setAction(null)}><CompleteActionForm busy={busy} onClose={() => setAction(null)} onSubmit={submitComplete} /></ActionModal>}
      {action === "task" && selected && <DirectTaskModal publication={selected} teamUsers={teamUsers} busy={busy} onClose={() => setAction(null)} onSubmit={submitTask} />}
      {action === "process" && selected && <ActionModal className="process-link-modal" title="Vincular processo à intimação" subtitle="Associe esta intimação a um processo existente ou crie o vínculo usando o número CNJ." context={<div className="action-modal-context process-link-context"><div><span>Intimação</span><strong>{publicationSubject(selected)}</strong></div><div><span>Responsável</span><strong>{selected.assignedUserName ?? (selected.lawyers.join(", ") || "A definir")}</strong></div></div>} onClose={() => setAction(null)}><form className="modal-form process-link-form" onSubmit={(event) => void submitProcess(event)}>{processSuggestions.length > 0 && <section className="process-link-section process-link-suggestions"><header><div><strong>Sugestões do sistema</strong><small>Encontradas pelo nome das partes. Confirme antes de vincular.</small></div><Link2 size={18} /></header><ul>{processSuggestions.map((item) => <li key={item.id}><span><strong>{item.cnj ?? "CNJ não informado"}</strong><small>{item.title} · {item.reason}</small></span><button type="button" disabled={busy} onClick={() => void linkSuggestedProcess(item.id)}>Vincular</button></li>)}</ul></section>}<section className="process-link-section process-link-existing"><header><div><strong>Processo já cadastrado</strong><small>Use o ID interno quando o processo já estiver no CRM.</small></div><Link2 size={18} /></header><label><span>Buscar processo</span><small>Opcional — busque por código interno, CNJ ou título, ou preencha os dados abaixo para criar um novo vínculo.</small><ProcessLinkSearchField processes={processes} /></label></section><div className="process-link-divider"><span>ou informe os dados do processo</span></div><section className="process-link-section"><header><div><strong>Novo vínculo pelo CNJ</strong><small>Preencha o número CNJ e complemente os dados para facilitar a identificação.</small></div><FileText size={18} /></header><div className="form-grid process-link-fields"><label className="process-link-cnj"><span>Número CNJ</span><input name="cnjNumber" defaultValue={selected.cnjNumber ?? ""} placeholder="0000000-00.0000.0.00.0000" /></label><label><span>Título do processo</span><input name="title" placeholder="Ex.: Ação penal — Cliente" /></label><label><span>Tribunal</span><input name="court" defaultValue={selected.tribunal ?? ""} placeholder="Ex.: TJAM" /></label></div></section><div className="modal-actions"><button type="button" className="outline" onClick={() => setAction(null)}>Cancelar</button><button className="primary" disabled={busy}>Vincular processo</button></div></form></ActionModal>}
      {action === "manual" && <ManualPublicationModal busy={busy} lawyers={lawyers} onClose={() => setAction(null)} onSaved={async () => { setAction(null); setNotice({ message: "Intimação manual registrada para revisão.", tone: "success" }); await load(); }} />}
      {reportModalOpen && <PublicationReportModal lawyers={lawyers} teamUsers={teamUsers} canSeeLawyerFilter={currentUser.role === "admin"} onClose={() => setReportModalOpen(false)} />}
    </section>
  );
}

function PublicationCard({ publication, onOpen, onRead, onComplete, onTask, onProcess }: { publication: JudicialPublication; onOpen: () => void; onRead: () => void; onComplete: () => void; onTask: () => void; onProcess: () => void }) {
  const subject = publicationSubject(publication);
  const isRead = publication.operationalStatus !== "new";
  const needsProcessLink = !publication.processId && publication.operationalStatus !== "completed";
  const enriched = publication.insights;
  const insightBlocks: Array<[string, string | string[], typeof Gavel]> = ([
    ["Determinação do DJEN", enriched?.determination ?? publication.summary?.determination, Gavel],
    ["Providência sugerida", enriched?.suggestedAction ?? publication.summary?.suggestedAction ?? publication.suggestedAction, ShieldCheck],
    [enriched?.attention?.length && enriched.attention.length > 1 ? "Pontos de atenção" : "Ponto de atenção", enriched?.attention?.length ? enriched.attention : publication.summary?.risk, Info],
  ] as Array<[string, string | string[] | null | undefined, typeof Gavel]>).filter((item): item is [string, string | string[], typeof Gavel] => Array.isArray(item[1]) ? item[1].length > 0 : Boolean(item[1]?.trim()));
  return <article className={"publication-card publication-card-v2 card " + (publication.needsReview ? "needs-review " : "") + (publication.isCriminal ? "criminal" : "")}><button className="publication-card-main" onClick={onOpen}>
    <div className="publication-card-heading"><div className="publication-card-heading-left"><span className={statusClass(publication)}>{statusLabel(publication)}</span><span className={`publication-read-badge ${isRead ? "read" : "unread"}`}>{isRead ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />} {isRead ? "Lida" : "Não lida"}</span>{publication.isCriminal && <span className="publication-criminal-badge"><AlertTriangle size={11} /> Criminal</span>}{needsProcessLink && <span className="publication-unlinked-badge"><Link2 size={11} /> Sem processo</span>}<span className="publication-source-label">{publication.source === "manual" ? "Registro manual" : "DJEN / CNJ"}</span></div><time className="publication-received"><Clock3 size={13} /> Recebida no CRM <b>{receivedAtLabel(publication.createdAt)}</b></time></div>
    <div className="publication-card-title-row"><div><span className="publication-card-title-label">Sobre o quê?</span><h2>{subject}</h2></div><div className="publication-card-process"><small>Processo</small><strong>{publication.cnjNumber ?? "Não identificado"}</strong></div></div>
    <div className="publication-card-grid"><div><UserIcon size={19} /><span><small>Advogado responsável</small><strong>{publication.lawyers.join(", ") || publication.assignedUserName || "A definir"}</strong></span></div><div><Landmark size={19} /><span><small>Tribunal / órgão</small><strong>{[publication.tribunal, publication.courtBody].filter(Boolean).join(" · ") || "Não informado"}</strong></span></div><div><Layers size={19} /><span><small>Classe processual</small><strong>{publication.proceduralClass ?? "Não informada"}</strong></span></div><div><MessageSquare size={19} /><span><small>Tipo de comunicação</small><strong>{publication.communicationType ?? publication.documentType ?? "Não informado"}</strong></span></div></div>
    {enriched?.parties && <p className="publication-card-parties"><Users size={15} /><span><b>{enriched.parties.cliente ?? enriched.parties.ativo[0] ?? "Parte não identificada"}</b>{enriched.parties.contraparte ? <> × {enriched.parties.contraparte}</> : enriched.parties.passivo.length ? <> × {enriched.parties.passivo.join(" e ")}</> : <em> × parte contrária não informada no DJEN</em>}{enriched.outcomeLabel && <i className="publication-outcome-tag">{enriched.outcomeLabel}</i>}</span></p>}
    <p className="publication-card-summary"><FileText size={17} /><span>{repairMojibake(publication.summary?.whatHappened ?? publication.suggestedAction ?? "Teor disponível para conferência.")}</span></p>
    {insightBlocks.length > 0 && <div className="publication-card-insights">{insightBlocks.map(([label, value, Icon]) => <span key={label}><Icon size={22} /><em><small>{label}</small>{Array.isArray(value) ? <ul className="publication-attention-list">{value.map((point) => <li key={point}>{repairMojibake(point)}</li>)}</ul> : <strong>{repairMojibake(value)}</strong>}</em></span>)}</div>}
    <div className="publication-dates-line"><div className="publication-date-row"><span><CalendarDays size={18} /><em><small>Disponibilização</small><b>{dateLabel(publication.availableOn)}</b></em></span><span><CalendarDays size={18} /><em><small>Publicação</small><b>{dateLabel(publication.publishedOn)}</b></em></span></div><div className="publication-deadline-row"><span><CheckCircle2 size={15} />Ideal <b>{dateLabel(publication.deadlines.ideal)}</b></span><span><AlertTriangle size={15} />Crítico <b>{dateLabel(publication.deadlines.critical)}</b></span><span><Scale size={15} />Legal <b>{publication.deadlines.legal ? dateLabel(publication.deadlines.legal) : "Aguardando validação"}</b></span></div></div>
  </button>{needsProcessLink && <div className="publication-link-alert" role="alert"><Link2 size={16} /><span><strong>Nenhum processo cadastrado foi vinculado com segurança.</strong> Confira as sugestões e vincule manualmente para o histórico e as tarefas ficarem no processo certo.</span><button type="button" onClick={onProcess}>Vincular processo</button></div>}<footer className="publication-card-actions"><button className="primary-action" onClick={onOpen}><FileText size={14} /> Detalhes</button>{publication.officialUrl && <a href={publication.officialUrl} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}><ExternalLink size={14} /> Fonte oficial</a>}<button onClick={onRead}><ClipboardCheck size={14} /> Registrar ciência</button><button onClick={onComplete}><CheckCircle2 size={14} /> Providência</button><button onClick={onTask}><ListTodo size={14} /> Direcionar prazo</button><button onClick={onProcess}><Link2 size={14} /> Processo</button></footer></article>;
}

function PublicationModal({ publication, tab, onTab, onClose, onRead, onComplete, onTask, onProcess, onCalendar, onConfirmDeadline, busy }: { publication: DetailPublication; tab: "summary" | "original" | "tasks" | "history" | "deadlines"; onTab: (value: "summary" | "original" | "tasks" | "history" | "deadlines") => void; onClose: () => void; onRead: () => void; onComplete: () => void; onTask: () => void; onProcess: () => void; onCalendar: (deadlineId?: string) => void; onConfirmDeadline: (deadlineId: string, dueOn: string, notes: string, createEvent: boolean) => void; busy: boolean }) {
  const tabs: Array<["summary" | "original" | "tasks" | "history" | "deadlines", string]> = [["summary", "Resumo"], ["original", "Publicação original"], ["tasks", "Tarefas"], ["history", "Histórico"], ["deadlines", "Agenda e prazos"]];
  const legalDeadline = publication.deadlines?.find((deadline) => deadline.kind === "legal");
  const subject = publicationSubject(publication);
  return <div className="modal-backdrop publication-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className="modal-card publication-modal" role="dialog" aria-modal="true" aria-label="Detalhes da intimação"><button className="modal-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button><div className="publication-modal-heading"><span className={statusClass(publication)}>{statusLabel(publication)}</span>{publication.isCriminal && <span className="publication-criminal-badge"><AlertTriangle size={11} /> Criminal</span>}<span className="eyebrow">{publication.source === "manual" ? "Registro manual" : "DJEN / CNJ"}</span><h2>{subject}</h2><p>{publication.cnjNumber ?? "Processo não identificado"} · {publication.tribunal ?? "Tribunal não informado"} · {dateLabel(publication.publishedOn ?? publication.availableOn)}</p></div><div className="publication-detail-tabs">{tabs.map(([value, label]) => <button key={value} className={tab === value ? "active" : ""} onClick={() => onTab(value)}>{label}</button>)}</div><div className="publication-detail-body">{tab === "summary" && <><PublicationMetadata publication={publication} /><SummaryBlock title="Assunto" text={subject} /><SummaryBlock title="O que aconteceu" text={repairMojibake(publication.summary?.whatHappened ?? "Não há resumo disponível.")} /><SummaryBlock title="O que o juízo determinou" text={repairMojibake(publication.summary?.determination ?? "Não identificado com segurança.")} /><SummaryBlock title="Providência sugerida" text={repairMojibake(publication.summary?.suggestedAction ?? publication.suggestedAction ?? "A definir após revisão.")} /><details className="publication-summary-original"><summary>Ver o teor integral nesta tela</summary><div className="publication-original-text">{legalTextParagraphs(publication.originalText).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div></details><div className="publication-warning"><AlertTriangle size={16} /><span>{repairMojibake(publication.summary?.risk ?? "O resumo não substitui a publicação original nem a validação jurídica.")}</span></div><div className="publication-detail-actions"><button className="outline" onClick={onRead}><ClipboardCheck size={14} /> Registrar ciência</button><button className="outline" onClick={onTask}><ListTodo size={14} /> Direcionar prazo</button><button className="outline" onClick={onProcess}><Link2 size={14} /> Vincular processo</button><button className="primary" onClick={onComplete}><CheckCircle2 size={14} /> Registrar providência</button></div></>}{tab === "original" && <div className="publication-original"><div className="publication-original-head"><strong>Texto integral recebido</strong>{publication.officialUrl && <a href={publication.officialUrl} target="_blank" rel="noreferrer">Abrir fonte oficial <ExternalLink size={13} /></a>}</div><pre>{repairMojibake(publication.originalText)}</pre></div>}{tab === "tasks" && <div className="publication-sublist">{publication.tasks?.length ? publication.tasks.map((task) => <article key={task.id}><ListTodo size={16} /><span><strong>{task.title}</strong><small>{task.assigneeName ?? "Sem responsável"} · {task.dueAt ? timeLabel(task.dueAt) : "Sem prazo"} · {task.status}</small>{task.description && <p>{task.description}</p>}</span></article>) : <div className="empty">Nenhuma tarefa vinculada a esta intimação.</div>}</div>}{tab === "history" && <div className="publication-sublist">{publication.actions?.length ? publication.actions.map((item) => <article key={item.id}><History size={16} /><span><strong>{item.actionType}</strong><small>{item.actorName} · {timeLabel(item.createdAt)}</small>{item.observation && <p>{item.observation}</p>}{item.whatWasDone && <p>{item.whatWasDone}</p>}</span></article>) : <div className="empty">Nenhum evento registrado.</div>}</div>}{tab === "deadlines" && <div className="publication-deadline-panel"><div className="publication-sublist">{publication.deadlines?.map((deadline) => <article key={deadline.id}><CalendarDays size={16} /><span><strong>{deadlineLabels[deadline.kind]} · {deadline.status === "confirmed" ? "confirmado" : "aguardando validação"}</strong><small>{deadline.dueOn ? dateLabel(deadline.dueOn) : "Sem data"} · {deadline.countingMethod === "business" ? "dias úteis" : deadline.countingMethod === "calendar" ? "dias corridos" : "regra não informada"}</small>{deadline.sourceText && <small>Trecho identificado: {deadline.sourceText}</small>}{deadline.notes && <p>{deadline.notes}</p>}{deadline.kind === "legal" && <form className="deadline-confirm-form" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); onConfirmDeadline(deadline.id, String(form.get("dueOn") ?? ""), String(form.get("notes") ?? ""), form.get("action") === "calendar"); }}><label>Data legal confirmada<input name="dueOn" type="date" defaultValue={deadline.dueOn ?? ""} required /></label><label>Observação da validação<input name="notes" defaultValue={deadline.notes ?? ""} placeholder="Ex.: prazo conferido na publicação original" /></label><div className="deadline-confirm-actions">{deadline.status !== "confirmed" ? <><button className="outline" name="action" value="confirm" disabled={busy}>Confirmar prazo</button><button className="primary" name="action" value="calendar" disabled={busy}>Confirmar e criar evento</button></> : <button className="outline" name="action" value="confirm" disabled={busy}>Salvar confirmação</button>}{deadline.status === "confirmed" && !publication.calendar && <button type="button" className="primary" onClick={() => onCalendar(deadline.id)} disabled={busy}><CalendarDays size={14} /> Enviar para a agenda</button>}</div></form>}{deadline.kind === "publication" && deadline.dueOn && !publication.calendar && <button type="button" className="primary deadline-publish-button" onClick={() => onCalendar(deadline.id)} disabled={busy}><CalendarDays size={14} /> Lançar publicação na agenda</button>}</span></article>)}</div>{publication.calendar ? <div className="publication-warning"><CalendarDays size={16} /><span>Evento já vinculado à agenda institucional.</span></div> : !legalDeadline ? <div className="publication-warning"><AlertTriangle size={16} /><span>O texto não trouxe um prazo legal expresso. A data não será inventada; a data oficial de publicação pode ser lançada na agenda pelo botão acima.</span></div> : legalDeadline.status !== "confirmed" ? <div className="publication-warning"><AlertTriangle size={16} /><span>O prazo sugerido só entra na agenda depois da conferência jurídica; a publicação oficial pode ser lançada separadamente.</span></div> : null}</div>}</div></section></div>;
}

function PublicationMetadata({ publication }: { publication: JudicialPublication }) {
  const items = [["Processo", publication.cnjNumber ?? "Não identificado"], ["Tribunal / órgão", [publication.tribunal, publication.courtBody].filter(Boolean).join(" · ") || "Não informado"], ["Classe processual", publication.proceduralClass ?? "Não informada"], ["Tipo de documento", publication.documentType ?? "Não informado"], ["Disponibilização", dateLabel(publication.availableOn)], ["Publicação", dateLabel(publication.publishedOn)], ["Advogado monitorado", publication.lawyers.join(", ") || publication.assignedUserName || "A definir"]];
  return <div className="publication-metadata">{items.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>;
}

function SummaryBlock({ title, text }: { title: string; text: string }) { return <div className="publication-summary-block"><span>{title}</span><p>{text}</p></div>; }

function ProcessLinkSearchField({ processes }: { processes: ProcessSummary[] }) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const trimmed = query.trim();
  const [remote, setRemote] = useState<ProcessSummary[] | null>(null);
  // A lista inicial traz só uma amostra; com a base importada do Astrea a busca precisa ir ao servidor.
  useEffect(() => {
    if (trimmed.length < 2 || selectedId) { setRemote(null); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api<{ processes: ProcessSummary[] }>("/api/processes?limit=8&q=" + encodeURIComponent(trimmed)).then((result) => { if (!cancelled) setRemote(result.processes); }).catch(() => { if (!cancelled) setRemote(null); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [trimmed, selectedId]);
  const suggestions = (remote ?? (trimmed ? processes.filter((process) => matchesSearch(`${process.internalCode} ${process.cnjNumber ?? ""} ${process.title}`, trimmed)) : processes)).slice(0, 8);
  function select(process: ProcessSummary) {
    setSelectedId(process.id);
    setQuery(`${process.internalCode} · ${process.title}`);
    setOpen(false);
  }
  function clear() { setSelectedId(""); setQuery(""); setOpen(false); }
  return <div ref={rootRef} className="client-autocomplete process-link-search">
    <input value={query} autoComplete="off" placeholder="Buscar por código interno, CNJ ou título"
      onChange={(event) => { setQuery(event.target.value); setSelectedId(""); setOpen(true); }} onFocus={() => setOpen(true)} />
    {selectedId && <button type="button" className="process-autocomplete-clear" aria-label="Remover processo selecionado" onClick={clear}><X size={13} /></button>}
    <input type="hidden" name="processId" value={selectedId} />
    {open && suggestions.length > 0 && <div className="client-autocomplete-menu" role="listbox">
      {suggestions.map((process) => <button type="button" key={process.id} role="option" onClick={() => select(process)}>
        <strong>{process.internalCode} · {process.cnjNumber ?? "CNJ não informado"}</strong><small>{process.title}</small>
      </button>)}
    </div>}
  </div>;
}

function ActionModal({ title, subtitle, context, children, onClose, className }: { title: string; subtitle: string; context?: ReactNode; children: ReactNode; onClose: () => void; className?: string }) {
  return <ModalShell eyebrow="Central de intimações" title={title} subtitle={subtitle} className={`action-modal ${className ?? ""}`} headerClassName="action-modal-heading" bodyClassName="action-modal-body" icon={<ClipboardCheck size={20} />} onClose={onClose}>{context}{children}</ModalShell>;
}

function DirectTaskModal({ publication, teamUsers, busy, onClose, onSubmit }: {
  publication: DetailPublication;
  teamUsers: Array<{ id: string; name: string }>;
  busy: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const legalDeadline = publication.deadlines?.find((deadline) => deadline.kind === "legal");
  const defaultTitle = publicationSubject(publication);
  const defaultDescription = publication.summary?.suggestedAction ?? publication.suggestedAction ?? "";
  const subtitle = legalDeadline
    ? "Ao salvar, o prazo legal é confirmado, a tarefa é criada com o responsável escolhido e um compromisso entra automaticamente na agenda institucional — tudo em uma única ação."
    : "Esta intimação não trouxe um prazo legal identificável; a tarefa fica vinculada ao histórico, mas nenhuma data é confirmada automaticamente.";
  return <ActionModal className="task-action-modal" title="Direcionar prazo" subtitle={subtitle}
    context={<div className="action-modal-context"><div><span>Sobre o quê?</span><strong>{defaultTitle}</strong></div><div><span>Processo</span><strong>{publication.cnjNumber ?? "Não identificado"}</strong></div>{legalDeadline && <div><span>Prazo sugerido</span><strong>{legalDeadline.dueOn ? dateLabel(legalDeadline.dueOn) : "Sem data"}{legalDeadline.status === "confirmed" ? " · já confirmado" : ""}</strong></div>}</div>}
    onClose={onClose}>
    <form className="modal-form" onSubmit={onSubmit}>
      <label>Título<input name="title" required defaultValue={defaultTitle} /></label>
      <label>Descrição<textarea name="description" defaultValue={defaultDescription} /></label>
      <div className="form-grid thirds">
        <label>Prioridade<select name="priority" defaultValue="normal"><option value="low">Baixa</option><option value="normal">Normal</option><option value="high">Alta</option><option value="urgent">Urgente</option></select></label>
        <label>Responsável<select name="assigneeId" defaultValue={publication.assignedUserId ?? ""}><option value="">Sem responsável</option>{teamUsers.map((user) => <option value={user.id} key={user.id}>{user.name}</option>)}</select></label>
        <label>{legalDeadline ? "Prazo fatal" : "Prazo da tarefa"}<input name="dueOn" type="date" defaultValue={legalDeadline?.dueOn ?? ""} /></label>
      </div>
      <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button className="primary" disabled={busy}>{busy ? "Salvando..." : "Direcionar prazo"}</button></div>
    </form>
  </ActionModal>;
}

function CompleteActionForm({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [protocolStatus, setProtocolStatus] = useState<"yes" | "no" | "not_applicable">("not_applicable");
  return <form className="modal-form complete-form" onSubmit={onSubmit}>
    <section className="modal-form-section modal-form-section-primary">
      <header><div><span>Registro da atuação</span><small>Descreva de forma objetiva a providência realizada.</small></div><CheckCircle2 size={18} /></header>
      <label><span>O que foi feito?</span><small>Inclua a medida adotada, a data relevante e qualquer retorno recebido.</small><textarea name="whatWasDone" required minLength={3} rows={5} placeholder="Ex.: Petição protocolada e comprovante anexado ao processo..." /></label>
    </section>
    <section className="modal-form-section">
      <header><div><span>Conclusão da demanda</span><small>Informe quando a atuação ocorreu e se a intimação foi resolvida.</small></div><ClipboardCheck size={18} /></header>
      <div className="complete-form-grid">
        <label><span>Quando foi feito?</span><input name="doneAt" type="datetime-local" defaultValue={new Date().toISOString().slice(0, 16)} required /></label>
        <label><span>Demanda resolvida?</span><select name="resolved" defaultValue="yes"><option value="yes">Sim, demanda resolvida</option><option value="no">Não, requer acompanhamento</option></select></label>
      </div>
    </section>
    <section className="modal-form-section">
      <header><div><span>Protocolo</span><small>Registre o comprovante apenas quando houver protocolo formal.</small></div><Link2 size={18} /></header>
      <label><span>Houve protocolo?</span><select name="protocolStatus" value={protocolStatus} onChange={(event) => setProtocolStatus(event.target.value as typeof protocolStatus)}><option value="yes">Sim, houve protocolo</option><option value="no">Não houve protocolo</option><option value="not_applicable">Não se aplica</option></select></label>
      {protocolStatus === "yes" && <div className="complete-form-grid">
        <label><span>Número do protocolo</span><input name="protocolNumber" placeholder="Ex.: 1234567" /></label>
        <label><span>Data do protocolo</span><input name="protocolDate" type="date" /></label>
      </div>}
    </section>
    <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button className="primary" disabled={busy}><CheckCircle2 size={15} /> {busy ? "Salvando..." : "Salvar providência"}</button></div>
  </form>;
}

function ManualPublicationModal({ lawyers, busy, onClose, onSaved }: { lawyers: MonitoredLawyer[]; busy: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await api("/api/publications", { method: "POST", body: JSON.stringify({ originalText: form.get("originalText"), cnjNumber: form.get("cnjNumber"), tribunal: form.get("tribunal"), courtBody: form.get("courtBody"), communicationType: form.get("communicationType"), publishedOn: form.get("publishedOn"), lawyerId: form.get("lawyerId") }) });
    await onSaved();
  }
  return <ActionModal title="Nova intimação manual" subtitle="Use apenas para registros autorizados. O texto ficará marcado para revisão jurídica." onClose={onClose}><form className="modal-form" onSubmit={(event) => void submit(event)}><div className="form-grid thirds"><label>Número CNJ<input name="cnjNumber" placeholder="0000000-00.0000.0.00.0000" /></label><label>Tribunal<input name="tribunal" placeholder="TJAM" /></label><label>Data da publicação<input name="publishedOn" type="date" /></label></div><div className="form-grid thirds"><label>Órgão julgador<input name="courtBody" /></label><label>Tipo de ato<input name="communicationType" placeholder="Intimação" /></label><label>Advogado<select name="lawyerId"><option value="">A definir</option>{lawyers.map((lawyer) => <option key={lawyer.id} value={lawyer.id}>{lawyer.fullName}</option>)}</select></label></div><label>Texto integral<textarea name="originalText" required minLength={3} rows={10} /></label><div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button className="primary" disabled={busy}>Registrar para revisão</button></div></form></ActionModal>;
}

interface PublicationReport {
  from: string;
  to: string;
  total: number;
  byStatus: Array<{ status: string; total: number }>;
  byLawyer: Array<{ lawyerId: string; lawyerName: string; total: number }>;
  byAssignee: Array<{ assignedUserId: string | null; assignedUserName: string; total: number }>;
  byTribunal: Array<{ tribunal: string; total: number }>;
  deadlines: { onTime: number; missed: number; pending: number; noDeadline: number };
}

function defaultReportFrom(): string {
  const date = new Date();
  date.setDate(date.getDate() - 29);
  return date.toISOString().slice(0, 10);
}

function defaultReportTo(): string {
  return new Date().toISOString().slice(0, 10);
}

function PublicationsReportPanel({ lawyers, teamUsers, canSeeLawyerFilter }: { lawyers: MonitoredLawyer[]; teamUsers: Array<{ id: string; name: string }>; canSeeLawyerFilter: boolean }) {
  const [from, setFrom] = useState(defaultReportFrom);
  const [to, setTo] = useState(defaultReportTo);
  const [status, setStatus] = useState("");
  const [lawyerId, setLawyerId] = useState("");
  const [assignedUserId, setAssignedUserId] = useState("");
  const [tribunal, setTribunal] = useState("");
  const [report, setReport] = useState<PublicationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ from, to });
      if (status) params.set("status", status);
      if (lawyerId) params.set("lawyerId", lawyerId);
      if (assignedUserId) params.set("assignedUserId", assignedUserId);
      if (tribunal) params.set("tribunal", tribunal);
      const result = await api<PublicationReport>("/api/publications/report?" + params.toString());
      setReport(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível carregar o relatório.");
    } finally {
      setLoading(false);
    }
  }, [from, to, status, lawyerId, assignedUserId, tribunal]);

  useEffect(() => { void load(); }, [load]);

  const tribunalOptions = report?.byTribunal.map((item) => item.tribunal) ?? [];
  const deadlineTotal = report ? report.deadlines.onTime + report.deadlines.missed + report.deadlines.pending + report.deadlines.noDeadline : 0;

  return (
    <div className="publication-report">
      <div className="publication-report-filters card">
        <label>Período<div className="publication-report-period"><input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} aria-label="Data inicial" /><span>até</span><input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} aria-label="Data final" /></div></label>
        <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Todos</option>{Object.entries(operationalLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {canSeeLawyerFilter && <label>Advogado<select value={lawyerId} onChange={(event) => setLawyerId(event.target.value)}><option value="">Todos</option>{lawyers.map((lawyer) => <option key={lawyer.id} value={lawyer.id}>{lawyer.fullName}</option>)}</select></label>}
        <label>Responsável<select value={assignedUserId} onChange={(event) => setAssignedUserId(event.target.value)}><option value="">Todos</option>{teamUsers.map((teamUser) => <option key={teamUser.id} value={teamUser.id}>{teamUser.name}</option>)}</select></label>
        <label>Tribunal<select value={tribunal} onChange={(event) => setTribunal(event.target.value)}><option value="">Todos</option>{tribunalOptions.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      </div>
      {error && <div className="client-notice error" role="status">{error}</div>}
      {loading ? <div className="card empty">Carregando relatório...</div> : report && <>
        <div className="publication-kpis publication-report-kpis">
          <article className="publication-kpi"><FileText size={17} /><strong>{report.total}</strong><span>Intimações no período</span></article>
          <article className="publication-kpi"><CheckCircle2 size={17} /><strong>{report.deadlines.onTime}</strong><span>Prazos cumpridos</span></article>
          <article className="publication-kpi"><AlertTriangle size={17} /><strong>{report.deadlines.missed}</strong><span>Prazos perdidos</span></article>
          <article className="publication-kpi"><Clock3 size={17} /><strong>{report.deadlines.pending}</strong><span>Prazos em aberto</span></article>
        </div>
        <div className="publication-report-grid">
          <ReportBreakdown title="Por status" items={report.byStatus.map((item) => ({ label: operationalLabels[item.status] ?? item.status, total: item.total }))} />
          <ReportBreakdown title="Por advogado responsável" items={report.byLawyer.map((item) => ({ label: item.lawyerName, total: item.total }))} empty="Nenhuma intimação com advogado vinculado no período." />
          <ReportBreakdown title="Por responsável interno" items={report.byAssignee.map((item) => ({ label: item.assignedUserName, total: item.total }))} empty="Nenhuma intimação com responsável interno no período." />
          <ReportBreakdown title="Por tribunal" items={report.byTribunal.map((item) => ({ label: item.tribunal, total: item.total }))} />
        </div>
        {deadlineTotal > 0 && report.deadlines.noDeadline > 0 && <p className="publication-report-note">{report.deadlines.noDeadline} {report.deadlines.noDeadline === 1 ? "intimação" : "intimações"} no período ainda sem prazo legal confirmado — não entram no cálculo de cumprido/perdido.</p>}
      </>}
    </div>
  );
}

function ReportBreakdown({ title, items, empty }: { title: string; items: Array<{ label: string; total: number }>; empty?: string }) {
  const max = Math.max(1, ...items.map((item) => item.total));
  return <div className="card publication-report-breakdown">
    <strong>{title}</strong>
    {items.length === 0 ? <p className="publication-report-empty">{empty ?? "Sem dados no período selecionado."}</p> : <ul>
      {items.map((item) => <li key={item.label}><span>{item.label}</span><div className="publication-report-bar"><div style={{ width: `${(item.total / max) * 100}%` }} /></div><b>{item.total}</b></li>)}
    </ul>}
  </div>;
}

const emptyPublicationFilters = { status: "", lawyerId: "", assignedUserId: "", tribunal: "", communicationType: "" };

function PublicationReportModal({ lawyers, teamUsers, canSeeLawyerFilter, onClose }: { lawyers: MonitoredLawyer[]; teamUsers: Array<{ id: string; name: string }>; canSeeLawyerFilter: boolean; onClose: () => void }) {
  const [from, setFrom] = useState(defaultReportFrom);
  const [to, setTo] = useState(defaultReportTo);
  const [filters, setFilters] = useState(emptyPublicationFilters);
  const [report, setReport] = useState<PublicationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const [includeText, setIncludeText] = useState(false);
  const [building, setBuilding] = useState(false);
  const [itemsData, setItemsData] = useState<ReportItemsResponse | null>(null);
  const { status, lawyerId, assignedUserId, tribunal, communicationType } = filters;
  function setFilter<K extends keyof typeof emptyPublicationFilters>(key: K, value: string) { setFilters((current) => ({ ...current, [key]: value })); }

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ from, to });
      if (status) params.set("status", status);
      if (lawyerId) params.set("lawyerId", lawyerId);
      if (assignedUserId) params.set("assignedUserId", assignedUserId);
      if (tribunal) params.set("tribunal", tribunal);
      if (communicationType) params.set("communicationType", communicationType);
      const result = await api<PublicationReport>("/api/publications/report?" + params.toString());
      setReport(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível carregar o relatório.");
    } finally {
      setLoading(false);
    }
  }, [from, to, status, lawyerId, assignedUserId, tribunal, communicationType]);

  useEffect(() => { void load(); }, [load]);

  async function generate() {
    setError("");
    if (!includeText) { setItemsData(null); setPrinting(true); return; }
    setBuilding(true);
    try {
      const params = new URLSearchParams({ from, to });
      if (status) params.set("status", status);
      if (lawyerId) params.set("lawyerId", lawyerId);
      if (assignedUserId) params.set("assignedUserId", assignedUserId);
      if (tribunal) params.set("tribunal", tribunal);
      if (communicationType) params.set("communicationType", communicationType);
      const data = await api<ReportItemsResponse>("/api/publications/report/items?" + params.toString());
      if (!data || !Array.isArray(data.items)) throw new Error("Resposta inesperada ao montar o PDF.");
      setItemsData(data);
      setPrinting(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível montar o PDF com o texto das intimações.");
    } finally {
      setBuilding(false);
    }
  }

  useEffect(() => {
    if (!printing) return;
    const previousTitle = document.title;
    document.title = `Relatorio de intimacoes ${from} a ${to}`;
    const finish = () => { setPrinting(false); document.title = previousTitle; };
    window.addEventListener("afterprint", finish);
    // Espera o logo carregar (e uma folga curta) antes de abrir a impressão, senão o PDF sai sem imagem.
    let cancelled = false;
    const images = Array.from(document.querySelectorAll<HTMLImageElement>(".publication-report-print img"));
    const ready = Promise.race([Promise.all(images.map((image) => image.complete ? Promise.resolve() : new Promise<void>((resolve) => { image.onload = () => resolve(); image.onerror = () => resolve(); }))), new Promise<void>((resolve) => window.setTimeout(resolve, 2500))]);
    const frame = requestAnimationFrame(() => { void ready.then(() => { if (!cancelled) printLight(); }); });
    return () => { cancelled = true; cancelAnimationFrame(frame); window.removeEventListener("afterprint", finish); document.title = previousTitle; };
  }, [printing, from, to]);

  const tribunalOptions = report?.byTribunal.map((item) => item.tribunal) ?? [];
  const lawyerName = lawyerId ? lawyers.find((lawyer) => lawyer.id === lawyerId)?.fullName ?? null : null;
  const assigneeName = assignedUserId ? teamUsers.find((teamUser) => teamUser.id === assignedUserId)?.name ?? null : null;
  const hasFilters = Boolean(status || lawyerId || assignedUserId || tribunal || communicationType);

  return <>
    <ActionModal className="report-modal" title="Gerar relatório em PDF" subtitle="Escolha o período e refine os filtros. O relatório abre a tela de impressão do navegador para você salvar como PDF." onClose={onClose}>
      <div className="modal-form publication-report-modal-form">
        <section className="modal-form-section modal-form-section-primary">
          <header><div><span>Período</span><small>Define a janela de disponibilização/publicação considerada no relatório.</small></div><CalendarDays size={18} /></header>
          <div className="form-grid thirds">
            <label><span>Data inicial</span><input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label>
            <label><span>Data final</span><input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} /></label>
            <label><span>Tipo de comunicação</span><input value={communicationType} onChange={(event) => setFilter("communicationType", event.target.value)} placeholder="Ex.: Intimação, Citação" /></label>
          </div>
        </section>
        <section className="modal-form-section">
          <header><div><span>Filtros</span><small>Combine quantos filtros precisar antes de gerar o PDF.</small></div><Search size={18} /></header>
          <div className="form-grid thirds">
            <label><span>Status</span><select value={status} onChange={(event) => setFilter("status", event.target.value)}><option value="">Todos</option>{Object.entries(operationalLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            {canSeeLawyerFilter && <label><span>Advogado</span><select value={lawyerId} onChange={(event) => setFilter("lawyerId", event.target.value)}><option value="">Todos</option>{lawyers.map((lawyer) => <option key={lawyer.id} value={lawyer.id}>{lawyer.fullName}</option>)}</select></label>}
            <label><span>Responsável</span><select value={assignedUserId} onChange={(event) => setFilter("assignedUserId", event.target.value)}><option value="">Todos</option>{teamUsers.map((teamUser) => <option key={teamUser.id} value={teamUser.id}>{teamUser.name}</option>)}</select></label>
            <label><span>Tribunal</span><select value={tribunal} onChange={(event) => setFilter("tribunal", event.target.value)}><option value="">Todos</option>{tribunalOptions.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
          </div>
          {hasFilters && <button type="button" className="report-clear-filters" onClick={() => setFilters(emptyPublicationFilters)}><X size={12} /> Limpar filtros</button>}
        </section>
        <section className="modal-form-section report-content-section">
          <header><div><span>Conteúdo do PDF</span><small>O PDF segue o padrão do escritório (cores e logo da Karrer &amp; Advogados).</small></div><FileText size={18} /></header>
          <label className="report-include-text"><input type="checkbox" checked={includeText} onChange={(event) => setIncludeText(event.target.checked)} /><span><strong>Incluir o texto e todos os dados de cada intimação</strong><small>Título, processo, tribunal, partes, advogados, prazos, “do que se trata”, providência sugerida e o texto da intimação. Até 300 intimações por PDF; atas de sessão muito extensas levam só o resumo.</small></span></label>
        </section>
        {error && <p className="message-action-error" role="alert">{error}</p>}
        {!loading && report && <div className="publication-report-preview-box">
          <p className="publication-report-preview"><FileText size={14} /> {report.total} {report.total === 1 ? "intimação encontrada" : "intimações encontradas"} no período selecionado.</p>
          <div className="publication-report-preview-kpis">
            <span className="on-time"><CheckCircle2 size={13} /> {report.deadlines.onTime} cumpridos</span>
            <span className="missed"><AlertTriangle size={13} /> {report.deadlines.missed} perdidos</span>
            <span className="pending"><Clock3 size={13} /> {report.deadlines.pending} em aberto</span>
          </div>
        </div>}
        <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button type="button" className="primary" disabled={loading || !report || building} onClick={() => void generate()}><Printer size={15} /> {building ? "Montando o PDF..." : "Gerar PDF"}</button></div>
      </div>
    </ActionModal>
    {printing && report && createPortal(
      <PublicationReportPrintView report={report} from={from} to={to} statusLabel={status ? operationalLabels[status] ?? status : "Todos"} lawyerName={lawyerName} assigneeName={assigneeName} tribunal={tribunal || "Todos"} communicationType={communicationType || "Todos"} items={itemsData} />,
      document.body,
    )}
  </>;
}

interface ReportItem extends JudicialPublication { text: string | null; textNote: string | null }
interface ReportItemsResponse { total: number; shown: number; truncated: boolean; items: ReportItem[] }

function PublicationReportPrintView({ report, from, to, statusLabel, lawyerName, assigneeName, tribunal, communicationType, items }: { report: PublicationReport; from: string; to: string; statusLabel: string; lawyerName: string | null; assigneeName: string | null; tribunal: string; communicationType: string; items?: ReportItemsResponse | null }) {
  return <div className="publication-report-print">
    <header className="prt-band">
      <img src="/karrer-logo.png" alt="Karrer & Advogados" />
      <div><span>Central de Intimações</span><h1>Relatório de intimações</h1><p>Período: {dateLabel(from)} a {dateLabel(to)}</p></div>
    </header>
    <p className="prt-filters">Filtros — Status: {statusLabel} · Advogado: {lawyerName ?? "Todos"} · Responsável: {assigneeName ?? "Todos"} · Tribunal: {tribunal} · Comunicação: {communicationType} · Gerado em {new Date().toLocaleString("pt-BR")}</p>
    <section className="publication-report-print-kpis">
      <div><strong>{report.total}</strong><span>Intimações no período</span></div>
      <div><strong>{report.deadlines.onTime}</strong><span>Prazos cumpridos</span></div>
      <div><strong>{report.deadlines.missed}</strong><span>Prazos perdidos</span></div>
      <div><strong>{report.deadlines.pending}</strong><span>Prazos em aberto</span></div>
    </section>
    <PublicationReportPrintTable title="Por status" rows={report.byStatus.map((item) => [operationalLabels[item.status] ?? item.status, item.total])} />
    <PublicationReportPrintTable title="Por advogado responsável" rows={report.byLawyer.map((item) => [item.lawyerName, item.total])} />
    <PublicationReportPrintTable title="Por responsável interno" rows={report.byAssignee.map((item) => [item.assignedUserName, item.total])} />
    <PublicationReportPrintTable title="Por tribunal" rows={report.byTribunal.map((item) => [item.tribunal, item.total])} />
    {items && <section className="prt-items">
      <h2 className="prt-items-title">Intimações do período <span>{items.shown}{items.truncated ? ` de ${items.total}` : ""}</span></h2>
      {items.truncated && <p className="prt-note">Este PDF traz as {items.shown} primeiras intimações do período (de {items.total}). Reduza o período ou use filtros para incluir as demais.</p>}
      {items.items.map((item, index) => <PublicationReportPrintItem key={item.id} item={item} index={index + 1} />)}
      {items.items.length === 0 && <p className="prt-note">Nenhuma intimação encontrada com estes filtros.</p>}
    </section>}
    <footer className="prt-footer">Karrer &amp; Advogados — Central de Intimações · ferramenta auxiliar: confira sempre as informações no DJEN e no sistema do tribunal.</footer>
  </div>;
}

function PublicationReportPrintItem({ item, index }: { item: ReportItem; index: number }) {
  const insights = item.insights ?? null;
  const parties = insights?.parties ?? null;
  const deadlines = item.deadlines;
  const deadlineParts = [deadlines?.ideal ? `ideal ${dateLabel(deadlines.ideal)}` : null, deadlines?.critical ? `crítico ${dateLabel(deadlines.critical)}` : null, deadlines?.legal ? `legal ${dateLabel(deadlines.legal)}${deadlines.legalStatus && deadlines.legalStatus !== "confirmed" ? " (sugerido)" : ""}` : null].filter(Boolean);
  const fields: Array<[string, string]> = [
    ["Processo", item.cnjNumber ?? "Não identificado"],
    ["Tribunal / órgão", [item.tribunal, item.courtBody].filter(Boolean).join(" · ") || "Não informado"],
    ["Classe", item.proceduralClass ?? "Não informada"],
    ["Comunicação", [item.communicationType, item.documentType].filter(Boolean).join(" · ") || "Não informada"],
    ["Disponibilizada / publicada", `${dateLabel(item.availableOn)} / ${dateLabel(item.publishedOn)}`],
    ["Situação", operationalLabels[item.operationalStatus] ?? item.operationalStatus],
    ["Partes", parties && (parties.cliente || parties.contraparte) ? `${parties.cliente ?? "—"}${parties.contraparte ? ` × ${parties.contraparte}` : ""}` : "Não informadas"],
    ["Advogado(s)", item.lawyers.length ? item.lawyers.join(", ") : "Não identificado"],
    ["Responsável interno", item.assignedUserName ?? "Sem responsável"],
    ["Prazos", deadlineParts.length ? deadlineParts.join(" · ") : "Sem prazo identificado"],
  ];
  return <article className="prt-item">
    <header><span className="prt-index">{index}</span><h3>{publicationSubject(item)}</h3>{item.isCriminal && <em>Criminal</em>}</header>
    <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {insights?.determination && <div className="prt-about"><b>Do que se trata</b><p>{insights.determination}</p></div>}
    {insights?.suggestedAction && <div className="prt-about"><b>Providência sugerida</b><p>{insights.suggestedAction}</p></div>}
    <div className="prt-text"><b>Texto da intimação</b>
      {item.text ? legalTextParagraphs(item.text).map((paragraph, position) => <p key={position}>{paragraph}</p>) : <p className="prt-muted">{item.textNote ?? "Esta intimação não trouxe texto."}</p>}
      {item.text && item.textNote && <p className="prt-muted">{item.textNote}</p>}
    </div>
  </article>;
}

function PublicationReportPrintTable({ title, rows }: { title: string; rows: Array<[string, number]> }) {
  return <section className="publication-report-print-table">
    <h2>{title}</h2>
    {rows.length === 0 ? <p>Sem dados no período.</p> : <table><tbody>{rows.map(([label, total]) => <tr key={label}><td>{label}</td><td>{total}</td></tr>)}</tbody></table>}
  </section>;
}

