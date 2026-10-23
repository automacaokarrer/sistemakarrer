import { AlertTriangle, Archive, ArchiveRestore, ArrowRightLeft, Bot, BriefcaseBusiness, Building2, Calendar, CheckCircle2, Clock3, FileText, Gavel, History, ListTodo, LoaderCircle, Mail, MapPin, MessageCircle, MessageSquare, Paperclip, Pencil, RefreshCw, Scale, Send, Tag, UserCheck, Users, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { LegalReferral, LegalReferralTimelineItem } from "./types";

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

export function LegalPage({ onOpenLead, onOpenProcess }: { onOpenLead: (conversationId: string) => void; onOpenProcess: (processId: string) => void }) {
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ referrals: LegalReferral[] }>("/api/legal-referrals");
      setReferrals(Array.isArray(result.referrals) ? result.referrals : []);
    } catch (reason) {
      setNotice({ tone: "error", message: reason instanceof Error ? reason.message : "Não foi possível carregar os encaminhamentos." });
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function setStatus(referral: LegalReferral, status: "pending" | "filed") {
    setBusyId(referral.id);
    setNotice(null);
    try {
      await api(`/api/legal-referrals/${referral.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      await load();
      setNotice({ tone: "success", message: status === "filed" ? "Marcado como protocolado." : "Encaminhamento reaberto." });
    } catch (reason) {
      setNotice({ tone: "error", message: reason instanceof Error ? reason.message : "Não foi possível atualizar o encaminhamento." });
    } finally { setBusyId(null); }
  }

  async function saveMessage(referral: LegalReferral) {
    setBusyId(referral.id);
    try {
      await api(`/api/legal-referrals/${referral.id}`, { method: "PATCH", body: JSON.stringify({ message: messageDraft.trim() || null }) });
      setEditingId(null);
      await load();
    } catch (reason) {
      setNotice({ tone: "error", message: reason instanceof Error ? reason.message : "Não foi possível salvar a observação." });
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
      setNotice({ tone: "error", message: reason instanceof Error ? reason.message : "Não foi possível carregar o histórico." });
    } finally { setHistoryLoading(false); }
  }, []);

  useEffect(() => {
    if (detailId && detailTab === "historico" && historyLoadedFor !== detailId) void loadHistory(detailId);
  }, [detailId, detailTab, historyLoadedFor, loadHistory]);

  const pendingCount = referrals.filter((item) => item.status === "pending").length;
  const filedCount = referrals.filter((item) => item.status === "filed").length;
  const detail = detailId ? referrals.find((item) => item.id === detailId) ?? null : null;

  return <section className="page legal-page">
    <header className="legal-hero">
      <div><span className="eyebrow">Operação jurídica</span><h1>Encaminhamentos para o Jurídico</h1><p>Leads com contrato assinado encaminhados para dar entrada no processo, com histórico ligado ao Chat, aos Processos e às Intimações.</p></div>
      <button type="button" className="outline" onClick={() => void load()}><RefreshCw size={14} /> Atualizar</button>
    </header>
    {notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}
    <div className="legal-kpis">
      <div><span>Encaminhamentos</span><strong>{referrals.length}</strong></div>
      <div><span>Aguardando protocolo</span><strong>{pendingCount}</strong></div>
      <div><span>Protocolados</span><strong>{filedCount}</strong></div>
    </div>
    <div className="legal-referral-list">
      {loading ? <div className="card legal-empty"><LoaderCircle className="spin" size={22} /> Carregando encaminhamentos...</div>
        : referrals.length === 0 ? <div className="card legal-empty"><Scale size={28} /><strong>Nenhum encaminhamento ainda</strong><p>Quando um atendente marcar "Contrato assinado" e encaminhar para o jurídico no Chat, o lead aparece aqui.</p></div>
        : referrals.map((referral) => {
          const busy = busyId === referral.id;
          return <article className={`card legal-referral-card${referral.status === "filed" ? " is-filed" : ""}`} key={referral.id} onClick={() => openDetail(referral)} role="button" tabIndex={0} aria-label={`Ver detalhes de ${referral.contactName ?? referral.contactPhone}`} onKeyDown={(event) => { if (event.key === "Enter") openDetail(referral); }}>
            <header className="legal-referral-head">
              <div className="legal-referral-identity"><span className="legal-referral-avatar">{(referral.contactName ?? referral.contactPhone).slice(0, 1).toUpperCase()}</span><div><strong>{referral.contactName ?? referral.contactPhone}</strong><small>{referral.contactPhone}</small></div></div>
              <span className={`legal-referral-status ${referral.status}`}>{referral.status === "filed" ? <><CheckCircle2 size={12} /> Protocolado</> : <><Clock3 size={12} /> Aguardando protocolo</>}</span>
            </header>
            <div className="legal-referral-tags">
              <span className="legal-referral-tag contract"><CheckCircle2 size={12} /> Contrato assinado</span>
              {referral.process && <span className="legal-referral-tag process"><BriefcaseBusiness size={12} /> {referral.process.internalCode}</span>}
              {referral.publicationCount > 0 && <span className={`legal-referral-tag publications${referral.criminalPublicationCount > 0 ? " criminal" : ""}`}>{referral.criminalPublicationCount > 0 ? <AlertTriangle size={12} /> : <Gavel size={12} />} {referral.publicationCount} {referral.publicationCount === 1 ? "intimação" : "intimações"}{referral.criminalPublicationCount > 0 ? " · Criminal" : ""}</span>}
            </div>
            {editingId === referral.id ? <div className="legal-referral-message-edit" onClick={(event) => event.stopPropagation()}>
              <textarea value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} rows={3} placeholder="Observação para a equipe jurídica" disabled={busy} />
              <div className="legal-referral-message-edit-actions"><button type="button" className="outline" onClick={() => setEditingId(null)} disabled={busy}>Cancelar</button><button type="button" className="primary" onClick={() => void saveMessage(referral)} disabled={busy}>{busy ? "Salvando..." : "Salvar"}</button></div>
            </div> : referral.message ? <blockquote className="legal-referral-message"><MessageSquare size={13} /><p>{referral.message}</p><cite>{referral.createdByName} · {formatDateTime(referral.createdAt)}</cite><button type="button" className="legal-referral-message-edit-button" onClick={(event) => { event.stopPropagation(); setEditingId(referral.id); setMessageDraft(referral.message ?? ""); }} disabled={busy}><Pencil size={12} /></button></blockquote>
              : <p className="legal-referral-message-empty">Nenhuma observação enviada pelo atendente. <button type="button" onClick={(event) => { event.stopPropagation(); setEditingId(referral.id); setMessageDraft(""); }} disabled={busy}>Adicionar</button></p>}
            <div className="legal-referral-actions">
              <strong>Ações</strong>
              <div className="legal-referral-actions-row">
                {referral.status === "pending"
                  ? <button type="button" className="primary" onClick={(event) => { event.stopPropagation(); void setStatus(referral, "filed"); }} disabled={busy}>{busy ? "Salvando..." : "Marcar como protocolado"}</button>
                  : <><span className="legal-referral-filed-note"><CheckCircle2 size={13} /> Protocolado em {formatDateTime(referral.filedAt)}</span>
                    {referral.process && <button type="button" className="outline" onClick={(event) => { event.stopPropagation(); onOpenProcess(referral.process!.id); }}><BriefcaseBusiness size={13} /> Ver processo</button>}
                    <button type="button" className="outline" onClick={(event) => { event.stopPropagation(); void setStatus(referral, "pending"); }} disabled={busy}>Reabrir</button></>}
                <button type="button" className="outline" onClick={(event) => { event.stopPropagation(); onOpenLead(referral.conversationId); }}><Send size={13} /> Abrir lead</button>
                <button type="button" className="outline" onClick={(event) => { event.stopPropagation(); openDetail(referral); }}><History size={13} /> Ver detalhes</button>
              </div>
            </div>
          </article>;
        })}
    </div>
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
            <div className="process-detail-grid">
              <section><span><Users size={11} /> Contato</span>
                {detail.contactEmail && <strong className="legal-detail-line"><Mail size={12} /> {detail.contactEmail}</strong>}
                {detail.contactCpf && <small>CPF {detail.contactCpf}</small>}
                {(detail.contactCity || detail.contactState) && <small><MapPin size={11} /> {[detail.contactCity, detail.contactState].filter(Boolean).join("/")}</small>}
                {detail.contactBank && <small><Building2 size={11} /> {detail.contactBank}</small>}
                {!detail.contactEmail && !detail.contactCpf && !detail.contactCity && !detail.contactBank && <small>Sem dados adicionais cadastrados.</small>}
              </section>
              <section><span><UserCheck size={11} /> Atendimento</span>
                <strong>{detail.assigneeName ?? "Sem responsável"}</strong>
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
                  ? <button type="button" className="primary" onClick={() => void setStatus(detail, "filed")} disabled={busyId === detail.id}>{busyId === detail.id ? "Salvando..." : "Marcar como protocolado"}</button>
                  : <><span className="legal-referral-filed-note"><CheckCircle2 size={13} /> Protocolado em {formatDateTime(detail.filedAt)}</span>
                    {detail.process && <button type="button" className="outline" onClick={() => onOpenProcess(detail.process!.id)}><BriefcaseBusiness size={13} /> Ver processo</button>}
                    <button type="button" className="outline" onClick={() => void setStatus(detail, "pending")} disabled={busyId === detail.id}>Reabrir</button></>}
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
