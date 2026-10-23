import { AlertTriangle, BriefcaseBusiness, CheckCircle2, Clock3, FileText, Gavel, History, LoaderCircle, MessageCircle, MessageSquare, Pencil, RefreshCw, Scale, Send, Tag, UserCheck, X } from "lucide-react";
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
};

const processTimelineIcon: Record<string, typeof FileText> = {
  created: FileText,
  updated: Pencil,
  status_changed: CheckCircle2,
  publication_linked: Gavel,
  legal_referral_filed: Gavel,
};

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
  const [historyFor, setHistoryFor] = useState<LegalReferral | null>(null);
  const [historyItems, setHistoryItems] = useState<LegalReferralTimelineItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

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

  async function openHistory(referral: LegalReferral) {
    setHistoryFor(referral);
    setHistoryLoading(true);
    setHistoryItems([]);
    try {
      const result = await api<{ timeline: LegalReferralTimelineItem[] }>(`/api/legal-referrals/${referral.id}/history`);
      setHistoryItems(Array.isArray(result.timeline) ? result.timeline : []);
    } catch (reason) {
      setNotice({ tone: "error", message: reason instanceof Error ? reason.message : "Não foi possível carregar o histórico." });
    } finally { setHistoryLoading(false); }
  }

  const pendingCount = referrals.filter((item) => item.status === "pending").length;
  const filedCount = referrals.filter((item) => item.status === "filed").length;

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
          return <article className={`card legal-referral-card${referral.status === "filed" ? " is-filed" : ""}`} key={referral.id}>
            <header className="legal-referral-head">
              <div className="legal-referral-identity"><span className="legal-referral-avatar">{(referral.contactName ?? referral.contactPhone).slice(0, 1).toUpperCase()}</span><div><strong>{referral.contactName ?? referral.contactPhone}</strong><small>{referral.contactPhone}</small></div></div>
              <span className={`legal-referral-status ${referral.status}`}>{referral.status === "filed" ? <><CheckCircle2 size={12} /> Protocolado</> : <><Clock3 size={12} /> Aguardando protocolo</>}</span>
            </header>
            <div className="legal-referral-tags">
              <span className="legal-referral-tag contract"><CheckCircle2 size={12} /> Contrato assinado</span>
              {referral.process && <span className="legal-referral-tag process"><BriefcaseBusiness size={12} /> {referral.process.internalCode}</span>}
              {referral.publicationCount > 0 && <span className={`legal-referral-tag publications${referral.criminalPublicationCount > 0 ? " criminal" : ""}`}>{referral.criminalPublicationCount > 0 ? <AlertTriangle size={12} /> : <Gavel size={12} />} {referral.publicationCount} {referral.publicationCount === 1 ? "intimação" : "intimações"}{referral.criminalPublicationCount > 0 ? " · Criminal" : ""}</span>}
            </div>
            {editingId === referral.id ? <div className="legal-referral-message-edit">
              <textarea value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} rows={3} placeholder="Observação para a equipe jurídica" disabled={busy} />
              <div className="legal-referral-message-edit-actions"><button type="button" className="outline" onClick={() => setEditingId(null)} disabled={busy}>Cancelar</button><button type="button" className="primary" onClick={() => void saveMessage(referral)} disabled={busy}>{busy ? "Salvando..." : "Salvar"}</button></div>
            </div> : referral.message ? <blockquote className="legal-referral-message"><MessageSquare size={13} /><p>{referral.message}</p><cite>{referral.createdByName} · {formatDateTime(referral.createdAt)}</cite><button type="button" className="legal-referral-message-edit-button" onClick={() => { setEditingId(referral.id); setMessageDraft(referral.message ?? ""); }} disabled={busy}><Pencil size={12} /></button></blockquote>
              : <p className="legal-referral-message-empty">Nenhuma observação enviada pelo atendente. <button type="button" onClick={() => { setEditingId(referral.id); setMessageDraft(""); }} disabled={busy}>Adicionar</button></p>}
            <div className="legal-referral-actions">
              <strong>Ações</strong>
              <div className="legal-referral-actions-row">
                {referral.status === "pending"
                  ? <button type="button" className="primary" onClick={() => void setStatus(referral, "filed")} disabled={busy}>{busy ? "Salvando..." : "Marcar como protocolado"}</button>
                  : <><span className="legal-referral-filed-note"><CheckCircle2 size={13} /> Protocolado em {formatDateTime(referral.filedAt)}</span>
                    {referral.process && <button type="button" className="outline" onClick={() => onOpenProcess(referral.process!.id)}><BriefcaseBusiness size={13} /> Ver processo</button>}
                    <button type="button" className="outline" onClick={() => void setStatus(referral, "pending")} disabled={busy}>Reabrir</button></>}
                <button type="button" className="outline" onClick={() => onOpenLead(referral.conversationId)}><Send size={13} /> Abrir lead</button>
                <button type="button" className="outline" onClick={() => void openHistory(referral)}><History size={13} /> Histórico</button>
              </div>
            </div>
          </article>;
        })}
    </div>
    {historyFor && <div className="legal-history-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setHistoryFor(null)}>
      <section className="legal-history-modal">
        <header><div><span className="eyebrow">Histórico do lead</span><h2>{historyFor.contactName ?? historyFor.contactPhone}</h2><p>Eventos do Chat{historyFor.process ? " e do processo vinculado" : ""}, em ordem cronológica.</p></div><button type="button" className="icon-button" onClick={() => setHistoryFor(null)} aria-label="Fechar"><X size={18} /></button></header>
        <div className="legal-history-body">
          {historyLoading ? <div className="legal-empty"><LoaderCircle className="spin" size={20} /> Carregando histórico...</div>
            : historyItems.length === 0 ? <div className="legal-empty"><MessageCircle size={22} /><p>Nenhum evento registrado ainda.</p></div>
            : <div className="process-timeline-block">{historyItems.map((item) => {
              const Icon = item.kind === "conversation" ? conversationTimelineIcon[item.action] ?? History : processTimelineIcon[item.eventType] ?? History;
              const title = item.kind === "conversation" ? conversationTimelineLabel[item.action] ?? item.action : item.title;
              const description = item.kind === "process" ? item.description : null;
              return <div className="process-timeline-row" key={`${item.kind}-${item.id}`}><span className="process-timeline-icon"><Icon size={14} /></span><div><strong>{title}</strong><time>{item.actorName} · {formatDateTime(item.createdAt)} · {item.kind === "conversation" ? "Chat" : "Processo"}</time>{description && <p>{description}</p>}</div></div>;
            })}</div>}
        </div>
      </section>
    </div>}
  </section>;
}
