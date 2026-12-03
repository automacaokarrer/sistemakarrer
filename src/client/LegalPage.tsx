import { isValidCnj, maskCnj } from "../shared/cnj";
import { averageDaysToFile, averageLabel, dayLabel, daysToFile, waitingDays } from "./legal-timing";
import { AlertTriangle, Archive, ChevronDown, Search, ArchiveRestore, ArrowRightLeft, Bot, BriefcaseBusiness, Building2, Calendar, CheckCircle2, Clock3, FileText, Gavel, History, ListTodo, LoaderCircle, Mail, MapPin, MessageCircle, MessageSquare, Paperclip, Pencil, RefreshCw, Scale, Send, Tag, UserCheck, Users, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, initials } from "./api";
import "./legal-v2.css";
import type { LegalReferral, LegalReferralTimelineItem, ProcessPrefill } from "./types";

const conversationTimelineLabel: Record<string, string> = {
  "conversation.assign": "Atendimento atribuído",
  "conversation.status.update": "Status do atendimento atualizado",
  "conversation.flow.update": "Status e etapa atualizados",
  "lead.stage.update": "Etapa do lead atualizada",
  "lead.classification.update": "Classificação atualizada",
  "note.create": "Nota interna adicionada",
  "message.send": "Mensagem enviada",
  "message.edit": "Mensagem editada",
  "message.delete_for_everyone": "Mensagem apagada",
  "legal.contract.forward.message": "Encaminhado para o jurídico",
  "task.create": "Tarefa criada",
  "legal.referral.status.update": "Status do encaminhamento atualizado",
  "legal.referral.client_notice": "Aviso de protocolo ao cliente",
  "conversation.archive": "Conversa arquivada",
  "conversation.unarchive": "Conversa reaberta",
  "conversation.luna.enable": "Atendimento automático (Luna) ativado",
  "conversation.luna.disable": "Atendimento automático (Luna) desativado",
  "conversation.tag.add": "Etiqueta adicionada",
  "conversation.tag.remove": "Etiqueta removida",
};

const conversationTimelineIcon: Record<string, typeof MessageSquare> = {
  "conversation.assign": UserCheck,
  "conversation.status.update": Clock3,
  "conversation.flow.update": Clock3,
  "lead.stage.update": Tag,
  "lead.classification.update": Tag,
  "note.create": FileText,
  "message.send": MessageSquare,
  "message.edit": Pencil,
  "message.delete_for_everyone": X,
  "legal.contract.forward.message": Gavel,
  "task.create": CheckCircle2,
  "legal.referral.status.update": Gavel,
  "conversation.archive": Archive,
  "conversation.unarchive": ArchiveRestore,
  "conversation.luna.enable": Bot,
  "conversation.luna.disable": Bot,
  "conversation.tag.add": Tag,
  "conversation.tag.remove": Tag,
};

const processTimelineIcon: Record<string, typeof FileText> = {
  created: FileText,
  updated: Pencil,
  status_changed: CheckCircle2,
  publication_linked: Gavel,
  legal_referral_filed: Gavel,
};

const classificationLabel: Record<string, string> = { hot: "Quente", warm: "Morno", cold: "Frio" };
const taskStatusLabel: Record<string, string> = { todo: "A fazer", in_progress: "Em andamento", done: "Concluída", cancelled: "Cancelada" };
const detailTabs = [["resumo", "Resumo"], ["historico", "Histórico"]] as const;
type DetailTab = typeof detailTabs[number][0];

function referralStatusFromMetadata(metadataJson: string | null): "pending" | "filed" | null {
  if (!metadataJson) return null;
  try {
    const parsed = JSON.parse(metadataJson) as { status?: unknown };
    return parsed.status === "pending" || parsed.status === "filed" ? parsed.status : null;
  } catch { return null; }
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatDate(value);
  return date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
const referralStatusLabel: Record<"pending" | "filed", string> = { pending: "Aguardando protocolo", filed: "Protocolado" };
type StatusFilter = "all" | "pending" | "filed";

function ReferralStatusBadge({ status, onClick, label }: { status: "pending" | "filed"; onClick?: () => void; label?: string }) {
  const content = <>{status === "filed" ? <CheckCircle2 size={13} /> : <Clock3 size={13} />}<span>{referralStatusLabel[status]}</span>{onClick && <ChevronDown size={14} />}</>;
  if (!onClick) return <span className={`lgl-status ${status}`}>{content}</span>;
  return <button type="button" className={`lgl-status interactive ${status}`} onClick={(event) => { event.stopPropagation(); onClick(); }} aria-label={label ?? `Alterar status: ${referralStatusLabel[status]}`} title="Alterar status">{content}</button>;
}

function StatusModal({ referral, saving, error, onClose, onSave }: { referral: LegalReferral; saving: boolean; error: string; onClose: () => void; onSave: (status: "pending" | "filed") => void }) {
  const [draft, setDraft] = useState<"pending" | "filed">(referral.status === "pending" ? "filed" : referral.status);
  const name = referral.contactName ?? referral.contactPhone;
  const unchanged = draft === referral.status;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);
  return <div className="lgl-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
    <section className="lgl-modal" role="dialog" aria-modal="true" aria-labelledby="lgl-modal-title">
      <header><h2 id="lgl-modal-title">Atualizar status</h2><button type="button" className="lgl-icon-button" onClick={onClose} disabled={saving} aria-label="Fechar"><X size={18} /></button></header>
      <div className="lgl-modal-client"><span className="lgl-avatar">{initials(name)}</span><div><strong>{name}</strong><small>{referral.contactPhone}</small></div></div>
      <div className="lgl-modal-current"><span>Status atual:</span><strong className={referral.status}>{referralStatusLabel[referral.status]}</strong></div>
      <div className="lgl-modal-options" role="radiogroup" aria-label="Novo status">
        {(["pending", "filed"] as const).map((value) => <button type="button" role="radio" aria-checked={draft === value} className={draft === value ? "selected" : ""} key={value} disabled={saving} onClick={() => setDraft(value)}>
          <i aria-hidden="true" /><span>{referralStatusLabel[value]}</span>
        </button>)}
      </div>
      {error && <p className="lgl-modal-error" role="alert">{error}</p>}
      <footer><button type="button" className="lgl-btn ghost" onClick={onClose} disabled={saving}>Cancelar</button><button type="button" className="lgl-btn primary" onClick={() => onSave(draft)} disabled={saving || unchanged}>{saving ? "Salvando…" : "Salvar status"}</button></footer>
    </section>
  </div>;
}

function todayIso(): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Manaus", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return parts;
}

function isoToBr(value: string | null | undefined): string {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "—";
}

type ClientNotice = { status: "sent" | "failed" | "skipped"; error: string | null };

/** Quantidade de contratos assinados pelo cliente; o botão só aparece quando o número muda. */
function ContractCountField({ value, busy, onSave }: { value: number | null; busy: boolean; onSave: (value: number) => void }) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  const number = Number(draft);
  const valid = Number.isInteger(number) && number >= 1 && number <= 50;
  return <form onSubmit={(event) => { event.preventDefault(); if (valid && number !== value) onSave(number); }}>
    <label><span>Quantidade de contratos</span><input type="number" inputMode="numeric" min={1} max={50} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy} /></label>
    {draft !== (value === null ? "" : String(value)) && <button type="submit" className="lgl-btn primary" disabled={busy || !valid}>{busy ? "Salvando…" : "Salvar"}</button>}
  </form>;
}

/** Depois de escolher "Protocolado": quem protocolou e em que dia. Em seguida leva ao cadastro do processo (cliente e dados já preenchidos). */
function ProtocolModal({ referral, team, defaultUserId, saving, error, canRegister, onClose, onSave }: { referral: LegalReferral; team: Array<{ id: string; name: string }>; defaultUserId: string; saving: boolean; error: string; canRegister: boolean; onClose: () => void; onSave: (data: { filedOn: string; filedByUserId: string; processNumber: string }, register: boolean) => void }) {
  const name = referral.contactName ?? referral.contactPhone;
  const [filedOn, setFiledOn] = useState(todayIso());
  const [filedBy, setFiledBy] = useState(defaultUserId);
  const [processNumber, setProcessNumber] = useState(referral.processNumber ?? "");
  const numberOk = isValidCnj(processNumber);
  const numberDigits = processNumber.replace(/\D/g, "").length;
  useEffect(() => { if (!filedBy && team.length) setFiledBy(team.find((person) => person.id === defaultUserId)?.id ?? team[0].id); }, [team, defaultUserId, filedBy]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);
  const valid = Boolean(filedOn) && filedOn <= todayIso() && Boolean(filedBy) && numberOk;
  return <div className="lgl-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
    <section className="lgl-modal lgl-protocol-modal" role="dialog" aria-modal="true" aria-labelledby="lgl-protocol-title">
      <header><h2 id="lgl-protocol-title">Dados do protocolo</h2><button type="button" className="lgl-icon-button" onClick={onClose} disabled={saving} aria-label="Fechar"><X size={18} /></button></header>
      <div className="lgl-modal-client"><span className="lgl-avatar">{initials(name)}</span><div><strong>{name}</strong><small>{referral.contactPhone}</small></div></div>
      <div className="lgl-protocol-fields">
        <label className="lgl-protocol-number"><span>Número do processo</span>
          <input type="text" inputMode="numeric" autoFocus value={processNumber} placeholder="0000000-00.0000.0.00.0000" maxLength={30} onChange={(event) => setProcessNumber(maskCnj(event.target.value))} disabled={saving} aria-label="Número do processo" aria-invalid={numberDigits >= 20 && !numberOk} />
          {numberDigits >= 20 && !numberOk && <small role="alert">Número inválido. Confira os dígitos.</small>}
        </label>
        <label><span>Quem protocolou</span>
          <select value={filedBy} onChange={(event) => setFiledBy(event.target.value)} disabled={saving} aria-label="Quem protocolou">
            {!team.length && <option value="">Carregando...</option>}
            {team.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
        <label><span>Data do protocolo</span>
          <input type="date" value={filedOn} max={todayIso()} onChange={(event) => setFiledOn(event.target.value)} disabled={saving} aria-label="Data do protocolo" />
        </label>
      </div>
      <p className="lgl-protocol-warning"><Send size={13} /> Ao salvar, o cliente recebe na hora, pelo WhatsApp, o número do processo e o link da consulta pública. Confira antes.</p>
      <p className="lgl-register-text">{canRegister ? "Ao continuar, abrimos o cadastro do processo já com o cliente, a data do protocolo e o responsável preenchidos. Você só confere e completa o restante; a equipe é avisada no chat quando o processo for salvo." : "Esses dados ficam registrados no encaminhamento."}</p>
      {error && <p className="lgl-modal-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="lgl-btn ghost" onClick={onClose} disabled={saving}>Cancelar</button>
        <button type="button" className={canRegister ? "lgl-btn ghost" : "lgl-btn primary"} onClick={() => onSave({ filedOn, filedByUserId: filedBy, processNumber }, false)} disabled={saving || !valid}>{saving ? "Salvando…" : "Salvar protocolo"}</button>
        {canRegister && <button type="button" className="lgl-btn primary" onClick={() => onSave({ filedOn, filedByUserId: filedBy, processNumber }, true)} disabled={saving || !valid}><BriefcaseBusiness size={14} /> Salvar e cadastrar processo</button>}
      </footer>
    </section>
  </div>;
}

export function LegalPage({ onOpenLead, onOpenProcess, onRegisterProcess, canRegisterProcess = false, currentUserId = "" }: { currentUserId?: string; onOpenLead: (conversationId: string) => void; onOpenProcess: (processId: string) => void; onRegisterProcess?: (prefill: ProcessPrefill) => void; canRegisterProcess?: boolean }) {
  const [referrals, setReferrals] = useState<LegalReferral[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [messageDraft, setMessageDraft] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("resumo");
  const [historyItems, setHistoryItems] = useState<LegalReferralTimelineItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadedFor, setHistoryLoadedFor] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [statusTargetId, setStatusTargetId] = useState<string | null>(null);
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [protocolTargetId, setProtocolTargetId] = useState<string | null>(null);
  const [protocolSaving, setProtocolSaving] = useState(false);
  const [protocolError, setProtocolError] = useState("");
  const [team, setTeam] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => { void api<{ team: Array<{ id: string; name: string }> }>("/api/legal-referrals/team").then((result) => setTeam(Array.isArray(result.team) ? result.team : [])).catch(() => undefined); }, []);
  function startRegister(referral: LegalReferral, protocol?: { filedOn?: string | null; filedByUserId?: string | null; processNumber?: string | null }) {
    onRegisterProcess?.({ contactId: referral.contactId, contactName: referral.contactName ?? referral.contactPhone, contactCpf: referral.contactCpf ?? null, referralId: referral.id, cnjNumber: protocol?.processNumber ?? referral.processNumber ?? null, filingDate: protocol?.filedOn ?? referral.filedOn ?? null, responsibleUserId: protocol?.filedByUserId ?? referral.filedByUserId ?? null });
  }
  /** Grava quem protocolou e o dia; se pedido, segue para o cadastro do processo com tudo preenchido. */
  async function saveProtocol(data: { filedOn: string; filedByUserId: string; processNumber: string }, register: boolean) {
    const target = referrals.find((item) => item.id === protocolTargetId);
    if (!target || protocolSaving) return;
    setProtocolSaving(true); setProtocolError("");
    try {
      const result = await api<{ clientNotice?: ClientNotice | null }>(`/api/legal-referrals/${target.id}`, { method: "PATCH", body: JSON.stringify({ status: "filed", ...data }) });
      const now = new Date().toISOString();
      const personName = team.find((person) => person.id === data.filedByUserId)?.name ?? null;
      setReferrals((current) => current.map((item) => item.id === target.id ? { ...item, status: "filed", filedAt: now, filedOn: data.filedOn, filedByUserId: data.filedByUserId, filedByName: personName, processNumber: data.processNumber, updatedAt: now } : item));
      setProtocolTargetId(null);
      showClientNotice(result?.clientNotice);
      void load(true);
      if (register && canRegisterProcess && !target.process) startRegister({ ...target, filedOn: data.filedOn, filedByUserId: data.filedByUserId, processNumber: data.processNumber }, data);
    } catch (reason) {
      setProtocolError(reason instanceof Error ? reason.message : "Não foi possível salvar o protocolo. Tente novamente.");
    } finally { setProtocolSaving(false); }
  }
  const noticeTimer = useRef<number | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const result = await api<{ referrals: LegalReferral[] }>("/api/legal-referrals");
      // Pendentes primeiro (o mais novo no topo), depois os protocolados: quem acabou de assinar nunca fica escondido atrás de dezenas de protocolados.
      const list = Array.isArray(result.referrals) ? result.referrals : [];
      setReferrals([...list].sort((a, b) => (a.status === b.status ? 0 : a.status === "pending" ? -1 : 1) || (b.createdAt < a.createdAt ? -1 : b.createdAt > a.createdAt ? 1 : 0)));
    } catch (reason) {
      setNotice({ tone: "error", message: reason instanceof Error ? reason.message : "Não foi possível carregar os encaminhamentos." });
    } finally { if (!silent) setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  // Atualiza sozinho (a cada minuto, com a aba aberta): contrato assinado agora aparece sem apertar "Atualizar".
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") void load(true); };
    const timer = window.setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [load]);
  useEffect(() => () => { if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current); }, []);

  function showNotice(tone: "success" | "error", message: string) {
    setNotice({ tone, message });
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    if (tone === "success") noticeTimer.current = window.setTimeout(() => setNotice(null), 4000);
  }

  function showClientNotice(clientNotice: ClientNotice | null | undefined) {
    if (clientNotice?.status === "failed") showNotice("error", `Protocolo salvo, mas a mensagem ao cliente NÃO foi enviada: ${clientNotice.error ?? "falha no envio"}`);
    else showNotice("success", clientNotice?.status === "sent" ? "Protocolado. Mensagem enviada ao cliente." : "Status atualizado: Protocolado.");
  }

  async function resendNotice(referral: LegalReferral) {
    setBusyId(referral.id);
    try {
      const result = await api<{ clientNotice?: ClientNotice | null }>(`/api/legal-referrals/${referral.id}/client-notice`, { method: "POST" });
      showClientNotice(result?.clientNotice);
      await load(true);
    } catch (reason) {
      showNotice("error", reason instanceof Error ? reason.message : "Não foi possível reenviar a mensagem.");
    } finally { setBusyId(null); }
  }

  function openStatusModal(referral: LegalReferral) { setStatusError(""); setStatusTargetId(referral.id); }

  /** Persiste em PATCH /api/legal-referrals/:id ({ status: "pending" | "filed" }) e atualiza a lista local sem recarregar a página. */
  async function saveStatus(status: "pending" | "filed") {
    const target = referrals.find((item) => item.id === statusTargetId);
    if (!target || statusSaving) return;
    setStatusSaving(true); setStatusError("");
    try {
      await api(`/api/legal-referrals/${target.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      const now = new Date().toISOString();
      setReferrals((current) => current.map((item) => item.id === target.id ? { ...item, status, filedAt: status === "filed" ? now : null, updatedAt: now } : item));
      setStatusTargetId(null);
      showNotice("success", status === "filed" ? "Status atualizado: Protocolado." : "Status atualizado: Aguardando protocolo.");
      void load(true);
    } catch (reason) {
      setStatusError(reason instanceof Error ? reason.message : "Não foi possível salvar o status. Tente novamente.");
    } finally { setStatusSaving(false); }
  }

  async function saveMessage(referral: LegalReferral) {
    setBusyId(referral.id);
    try {
      await api(`/api/legal-referrals/${referral.id}`, { method: "PATCH", body: JSON.stringify({ message: messageDraft.trim() || null }) });
      setEditingId(null);
      await load(true);
    } catch (reason) {
      showNotice("error", reason instanceof Error ? reason.message : "Não foi possível salvar a observação.");
    } finally { setBusyId(null); }
  }

  async function saveContractCount(referral: LegalReferral, contractCount: number) {
    setBusyId(referral.id);
    try {
      await api(`/api/legal-referrals/${referral.id}`, { method: "PATCH", body: JSON.stringify({ contractCount }) });
      setReferrals((current) => current.map((item) => item.id === referral.id ? { ...item, contractCount } : item));
      showNotice("success", "Quantidade de contratos salva.");
    } catch (reason) {
      showNotice("error", reason instanceof Error ? reason.message : "Não foi possível salvar a quantidade de contratos.");
    } finally { setBusyId(null); }
  }

  function openDetail(referral: LegalReferral) {
    setDetailId(referral.id);
    setDetailTab("resumo");
  }

  const loadHistory = useCallback(async (referralId: string) => {
    setHistoryLoading(true);
    setHistoryItems([]);
    try {
      const result = await api<{ timeline: LegalReferralTimelineItem[] }>(`/api/legal-referrals/${referralId}/history`);
      setHistoryItems(Array.isArray(result.timeline) ? result.timeline : []);
      setHistoryLoadedFor(referralId);
    } catch (reason) {
      showNotice("error", reason instanceof Error ? reason.message : "Não foi possível carregar o histórico.");
    } finally { setHistoryLoading(false); }
  }, []);

  useEffect(() => {
    if (detailId && detailTab === "historico" && historyLoadedFor !== detailId) void loadHistory(detailId);
  }, [detailId, detailTab, historyLoadedFor, loadHistory]);

  const pendingCount = referrals.filter((item) => item.status === "pending").length;
  const filedCount = referrals.filter((item) => item.status === "filed").length;
  const detail = detailId ? referrals.find((item) => item.id === detailId) ?? null : null;
  const statusTarget = statusTargetId ? referrals.find((item) => item.id === statusTargetId) ?? null : null;
  const term = search.trim().toLowerCase();
  const visible = referrals.filter((item) => (filter === "all" || item.status === filter)
    && (!term || `${item.contactName ?? ""} ${item.contactPhone} ${item.process?.internalCode ?? ""} ${item.processNumber ?? ""}`.toLowerCase().includes(term)));
  const kpis: Array<{ key: StatusFilter; label: string; value: number }> = [
    { key: "all", label: "Encaminhamentos", value: referrals.length },
    { key: "pending", label: "Aguardando protocolo", value: pendingCount },
    { key: "filed", label: "Protocolados", value: filedCount },
  ];
  const timing = averageDaysToFile(referrals);

  return <section className="page legal-page lgl-page">
    <header className="lgl-hero">
      <div className="lgl-hero-copy">
        <span className="lgl-eyebrow">Operação jurídica</span>
        <h1>Encaminhamentos para o Jurídico</h1>
        <p>Leads com contrato assinado enviados para dar entrada no processo, com histórico ligado ao Chat, Processos e Intimações.</p>
      </div>
      <button type="button" className="lgl-btn ghost" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""} /> Atualizar</button>
    </header>
    {notice && <div className={`lgl-notice ${notice.tone}`} role="status">{notice.tone === "success" ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}<span>{notice.message}</span><button type="button" onClick={() => setNotice(null)} aria-label="Fechar aviso"><X size={14} /></button></div>}
    <div className="lgl-kpis" role="tablist" aria-label="Filtrar por status">
      {kpis.map((item) => <button type="button" role="tab" aria-selected={filter === item.key} className={`lgl-kpi${filter === item.key ? " active" : ""}`} key={item.key} onClick={() => setFilter(item.key)}><span>{item.label}</span><strong>{item.value}</strong></button>)}
      <div className="lgl-kpi lgl-kpi-stat" aria-label="Tempo médio entre a assinatura do contrato e o protocolo"><span>Assinatura → protocolo (média)</span><strong>{timing ? averageLabel(timing.average) : "—"}</strong><small>{timing ? `em ${timing.count} protocolado${timing.count === 1 ? "" : "s"}` : "ainda sem protocolados"}</small></div>
    </div>
    <div className="lgl-toolbar">
      <label className="lgl-search"><Search size={15} /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nome, telefone ou processo" aria-label="Buscar encaminhamento" /></label>
      <span className="lgl-count">{visible.length} {visible.length === 1 ? "encaminhamento" : "encaminhamentos"}</span>
    </div>
    <div className="lgl-list">
      {loading ? <div className="lgl-empty"><LoaderCircle className="spin" size={22} /> Carregando encaminhamentos...</div>
        : referrals.length === 0 ? <div className="lgl-empty"><Scale size={28} /><strong>Nenhum encaminhamento ainda</strong><p>Quando um atendente marcar "Contrato assinado" e encaminhar para o jurídico no Chat, o lead aparece aqui.</p></div>
        : visible.length === 0 ? <div className="lgl-empty"><Search size={26} /><strong>Nada encontrado</strong><p>Nenhum encaminhamento corresponde ao filtro ou à busca atual.</p></div>
        : visible.map((referral) => {
          const busy = busyId === referral.id;
          const name = referral.contactName ?? referral.contactPhone;
          return <article className={`lgl-card${referral.status === "filed" ? " is-filed" : ""}`} key={referral.id} onClick={() => openDetail(referral)} role="button" tabIndex={0} aria-label={`Ver detalhes de ${name}`} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openDetail(referral); } }}>
            <header className="lgl-card-head">
              <div className="lgl-identity"><span className="lgl-avatar">{initials(name)}</span><div><strong>{name}</strong><small>{referral.contactPhone}</small></div></div>
              <ReferralStatusBadge status={referral.status} onClick={() => openStatusModal(referral)} />
            </header>
            <div className="lgl-tags">
              <span className="lgl-tag contract"><CheckCircle2 size={12} /> Contrato assinado</span>
              {referral.process && <span className="lgl-tag process"><BriefcaseBusiness size={12} /> {referral.process.internalCode}</span>}
              {referral.publicationCount > 0 && <span className={`lgl-tag publications${referral.criminalPublicationCount > 0 ? " criminal" : ""}`}>{referral.criminalPublicationCount > 0 ? <AlertTriangle size={12} /> : <Gavel size={12} />} {referral.publicationCount} {referral.publicationCount === 1 ? "intimação" : "intimações"}{referral.criminalPublicationCount > 0 ? " · Criminal" : ""}</span>}
              {Boolean(referral.contractCount) && <span className="lgl-tag contract-count">{referral.contractCount} {referral.contractCount === 1 ? "contrato" : "contratos"}</span>}
              {referral.taskTitle && <span className="lgl-tag task">Ajuizamento: {referral.taskAssigneeName ?? "sem responsável"} · {taskStatusLabel[referral.taskStatus ?? ""] ?? referral.taskStatus ?? "—"}</span>}
              {referral.status === "filed" && (referral.filedOn || referral.filedAt) && <span className="lgl-tag filed">Protocolado em {referral.filedOn ? isoToBr(referral.filedOn) : formatDateTime(referral.filedAt)}{referral.filedByName ? ` por ${referral.filedByName}` : ""}</span>}
              {referral.status === "filed" && referral.processNumber && <span className="lgl-tag process-number">Nº {referral.processNumber}</span>}
              {referral.status === "filed" && referral.clientNoticeStatus === "sent" && <span className="lgl-tag notice-sent"><CheckCircle2 size={12} /> Cliente avisado</span>}
              {referral.status === "filed" && referral.clientNoticeStatus === "failed" && <span className="lgl-tag notice-failed" title={referral.clientNoticeError ?? undefined}><AlertTriangle size={12} /> Mensagem ao cliente não enviada</span>}
              {(() => { const days = daysToFile(referral); return days === null ? null : <span className="lgl-tag timing" title="Da assinatura do contrato até o protocolo do processo"><Clock3 size={12} /> Assinatura → protocolo: {dayLabel(days)}</span>; })()}
              {(() => { const days = waitingDays(referral, todayIso()); return days === null ? null : <span className={`lgl-tag timing waiting${days >= 5 ? " late" : ""}`} title="Dias desde a assinatura do contrato, sem protocolo"><Clock3 size={12} /> Aguardando protocolo há {days === 0 ? "menos de 1 dia" : dayLabel(days)}</span>; })()}
            </div>
            {editingId === referral.id ? <div className="lgl-message-edit" onClick={(event) => event.stopPropagation()}>
              <textarea value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} rows={3} placeholder="Observação para a equipe jurídica" disabled={busy} />
              <div><button type="button" className="lgl-btn ghost" onClick={() => setEditingId(null)} disabled={busy}>Cancelar</button><button type="button" className="lgl-btn primary" onClick={() => void saveMessage(referral)} disabled={busy}>{busy ? "Salvando..." : "Salvar"}</button></div>
            </div> : referral.message ? <blockquote className="lgl-message"><MessageSquare size={14} /><p>{referral.message}</p><cite>{referral.createdByName} · {formatDateTime(referral.createdAt)}</cite><button type="button" className="lgl-icon-button" aria-label="Editar observação" onClick={(event) => { event.stopPropagation(); setEditingId(referral.id); setMessageDraft(referral.message ?? ""); }} disabled={busy}><Pencil size={13} /></button></blockquote>
              : <p className="lgl-message-empty">Nenhuma observação enviada pelo atendente. <button type="button" onClick={(event) => { event.stopPropagation(); setEditingId(referral.id); setMessageDraft(""); }} disabled={busy}>Adicionar</button></p>}
            <footer className="lgl-actions">
              <span className="lgl-actions-label">Ações</span>
              <div>
                {referral.status === "pending" && <button type="button" className="lgl-btn primary" onClick={(event) => { event.stopPropagation(); openStatusModal(referral); }}>Marcar como protocolado</button>}
                {referral.status === "filed" && <button type="button" className="lgl-btn ghost" onClick={(event) => { event.stopPropagation(); openStatusModal(referral); }}><Clock3 size={14} /> Alterar status</button>}
                {referral.status === "filed" && referral.clientNoticeStatus === "failed" && <button type="button" className="lgl-btn primary" disabled={busy} onClick={(event) => { event.stopPropagation(); void resendNotice(referral); }}><Send size={14} /> Reenviar mensagem</button>}
                {referral.status === "filed" && !referral.process && canRegisterProcess && <button type="button" className="lgl-btn primary" onClick={(event) => { event.stopPropagation(); startRegister(referral); }}><BriefcaseBusiness size={14} /> Cadastrar processo</button>}
                {referral.process && <button type="button" className="lgl-btn ghost" onClick={(event) => { event.stopPropagation(); onOpenProcess(referral.process!.id); }}><BriefcaseBusiness size={14} /> Ver processo</button>}
                <button type="button" className="lgl-btn ghost" onClick={(event) => { event.stopPropagation(); onOpenLead(referral.conversationId); }}><Send size={14} /> Abrir lead</button>
                <button type="button" className="lgl-btn ghost" onClick={(event) => { event.stopPropagation(); openDetail(referral); }}><History size={14} /> Ver detalhes</button>
              </div>
            </footer>
          </article>;
        })}
    </div>
    {protocolTargetId && referrals.find((item) => item.id === protocolTargetId) && <ProtocolModal referral={referrals.find((item) => item.id === protocolTargetId)!} team={team} defaultUserId={currentUserId} saving={protocolSaving} error={protocolError} canRegister={canRegisterProcess && !referrals.find((item) => item.id === protocolTargetId)!.process} onClose={() => setProtocolTargetId(null)} onSave={(data, register) => void saveProtocol(data, register)} />}
    {statusTarget && <StatusModal key={statusTarget.id} referral={statusTarget} saving={statusSaving} error={statusError} onClose={() => setStatusTargetId(null)} onSave={(status) => { if (status === "filed" && statusTarget.status === "pending") { setProtocolError(""); setProtocolTargetId(statusTarget.id); setStatusTargetId(null); } else void saveStatus(status); }} />}
    {detail && <div className="legal-history-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setDetailId(null)}>
      <section className="legal-history-modal">
        <header>
          <div><span className="eyebrow">Encaminhamento jurídico</span><h2>{detail.contactName ?? detail.contactPhone}</h2><p>{detail.contactPhone}{detail.contactCity ? ` · ${detail.contactCity}${detail.contactState ? `/${detail.contactState}` : ""}` : ""}</p></div>
          <span className={`legal-referral-status ${detail.status}`}>{detail.status === "filed" ? <><CheckCircle2 size={12} /> Protocolado</> : <><Clock3 size={12} /> Aguardando protocolo</>}</span>
          <button type="button" className="icon-button" onClick={() => setDetailId(null)} aria-label="Fechar"><X size={18} /></button>
        </header>
        <div className="process-detail-tabs">{detailTabs.map(([value, label]) => <button type="button" key={value} className={detailTab === value ? "active" : ""} onClick={() => setDetailTab(value)}>{label}</button>)}</div>
        <div className="legal-history-body">
          {detailTab === "resumo" ? <>
            <div className="legal-referral-tags">
              <span className="legal-referral-tag contract"><CheckCircle2 size={12} /> Contrato assinado</span>
              {detail.process && <span className="legal-referral-tag process"><BriefcaseBusiness size={12} /> {detail.process.internalCode}</span>}
              {detail.publicationCount > 0 && <span className={`legal-referral-tag publications${detail.criminalPublicationCount > 0 ? " criminal" : ""}`}>{detail.criminalPublicationCount > 0 ? <AlertTriangle size={12} /> : <Gavel size={12} />} {detail.publicationCount} {detail.publicationCount === 1 ? "intimação" : "intimações"}{detail.criminalPublicationCount > 0 ? " · Criminal" : ""}</span>}
            </div>
            {detail.message ? <blockquote className="legal-referral-message"><MessageSquare size={13} /><p>{detail.message}</p><cite>{detail.createdByName} · {formatDateTime(detail.createdAt)}</cite></blockquote>
              : <p className="legal-referral-message-empty">Nenhuma observação enviada pelo atendente.</p>}
            <div className="lgl-filing">
              <section><span><Scale size={11} /> Responsável pelo ajuizamento</span><strong>{detail.taskAssigneeName ?? "Sem responsável definido"}</strong></section>
              <ContractCountField key={`${detail.id}-${detail.contractCount ?? ""}`} value={detail.contractCount ?? null} busy={busyId === detail.id} onSave={(value) => void saveContractCount(detail, value)} />
            </div>
            <div className="process-detail-grid">
              <section><span><Users size={11} /> Contato</span>
                {detail.contactEmail && <strong className="legal-detail-line"><Mail size={12} /> {detail.contactEmail}</strong>}
                {detail.contactCpf && <small>CPF {detail.contactCpf}</small>}
                {(detail.contactCity || detail.contactState) && <small><MapPin size={11} /> {[detail.contactCity, detail.contactState].filter(Boolean).join("/")}</small>}
                {detail.contactBank && <small><Building2 size={11} /> {detail.contactBank}</small>}
                {!detail.contactEmail && !detail.contactCpf && !detail.contactCity && !detail.contactBank && <small>Sem dados adicionais cadastrados.</small>}
              </section>
              <section><span><UserCheck size={11} /> Atendente</span>
                <strong>{detail.assigneeName ?? "Sem atendente"}</strong>
                <small>Classificação: {classificationLabel[detail.conversationClassification] ?? detail.conversationClassification}</small>
                <small>Encaminhado por {detail.createdByName} em {formatDateTime(detail.createdAt)}</small>
              </section>
              {detail.taskTitle && <section><span><ListTodo size={11} /> Tarefa jurídica</span>
                <strong>{detail.taskTitle}</strong>
                <small>Status: {taskStatusLabel[detail.taskStatus ?? ""] ?? detail.taskStatus ?? "—"}{detail.taskAssigneeName ? ` · ${detail.taskAssigneeName}` : ""}</small>
                {detail.taskDueAt && <small><Calendar size={11} /> Prazo {formatDateTime(detail.taskDueAt)}</small>}
              </section>}
              {detail.process && <section><span><BriefcaseBusiness size={11} /> Processo vinculado</span>
                <strong>{detail.process.title}</strong>
                <small>{detail.process.internalCode} · {detail.process.status === "active" ? "Ativo" : detail.process.status === "archived" ? "Arquivado" : "Encerrado"}</small>
                {(detail.process.court || detail.process.comarca) && <small>{[detail.process.court, detail.process.comarca].filter(Boolean).join(" · ")}</small>}
              </section>}
            </div>
            <div className="legal-referral-actions">
              <strong>Ações</strong>
              <div className="legal-referral-actions-row">
                {detail.status === "pending"
                  ? <button type="button" className="primary" onClick={() => openStatusModal(detail)}>Marcar como protocolado</button>
                  : <><span className="legal-referral-filed-note"><CheckCircle2 size={13} /> Protocolado em {detail.filedOn ? isoToBr(detail.filedOn) : formatDateTime(detail.filedAt)}{detail.filedByName ? ` por ${detail.filedByName}` : ""}{(() => { const days = daysToFile(detail); return days === null ? "" : ` · ${dayLabel(days)} após a assinatura`; })()}</span>
                    {detail.process && <button type="button" className="outline" onClick={() => onOpenProcess(detail.process!.id)}><BriefcaseBusiness size={13} /> Ver processo</button>}
                    <button type="button" className="outline" onClick={() => openStatusModal(detail)}>Alterar status</button></>}
                <button type="button" className="outline" onClick={() => onOpenLead(detail.conversationId)}><Send size={13} /> Abrir lead</button>
              </div>
            </div>
          </> : historyLoading ? <div className="legal-empty"><LoaderCircle className="spin" size={20} /> Carregando histórico...</div>
            : historyItems.length === 0 ? <div className="legal-empty"><MessageCircle size={22} /><p>Nenhum evento registrado ainda.</p></div>
            : <div className="process-timeline-block">{historyItems.map((item) => {
              const referralStatus = item.kind === "conversation" && item.action === "legal.referral.status.update" ? referralStatusFromMetadata(item.metadataJson) : null;
              const isMilestone = (item.kind === "conversation" && item.stage === "contract_signed") || referralStatus === "filed";
              const Icon = isMilestone ? CheckCircle2
                : item.kind === "conversation" ? conversationTimelineIcon[item.action] ?? History
                : item.kind === "process" ? processTimelineIcon[item.eventType] ?? History
                : item.kind === "assignment" ? ArrowRightLeft
                : Paperclip;
              const title = item.kind === "conversation" && item.stage === "contract_signed" ? "Contrato assinado"
                : referralStatus === "filed" ? "Processo marcado como protocolado"
                : referralStatus === "pending" ? "Encaminhamento reaberto"
                : item.kind === "conversation" ? (item.stageLabel ? `Etapa do lead: ${item.stageLabel}` : conversationTimelineLabel[item.action] ?? item.action)
                : item.kind === "process" ? item.title
                : item.kind === "assignment" ? (item.fromUserName ? `${item.fromUserName} repassou para ${item.toUserName}` : `Atendimento atribuído a ${item.toUserName}`)
                : `Documento enviado: ${item.fileName}`;
              const description = item.kind === "process" ? item.description : null;
              const actorName = item.kind === "assignment" ? item.toUserName : item.actorName;
              const source = item.kind === "conversation" ? "Chat" : item.kind === "assignment" ? "Atendimento" : item.kind === "document" ? "Documentos" : "Processo";
              return <div className={`process-timeline-row${isMilestone ? " is-milestone" : ""}`} key={`${item.kind}-${item.id}`}><span className="process-timeline-icon"><Icon size={14} /></span><div><strong>{title}</strong><time>{actorName} · {formatDateTime(item.createdAt)} · {source}</time>{description && <p>{description}</p>}</div></div>;
            })}</div>}
        </div>
      </section>
    </div>}
  </section>;
}
