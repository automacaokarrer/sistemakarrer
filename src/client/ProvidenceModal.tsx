import { AlertTriangle, BadgeCheck, Calendar, CheckCircle2, ClipboardCheck, Copy, FileSignature, FileText, Gavel, Hourglass, MessageSquareText, Phone, Scale, ScrollText, Search, Send, ShieldCheck, Sparkles, Users, UserRound, XCircle } from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { ModalShell } from "./ui";
import { DateField, DateTimeField, formatBr, todayManaus } from "./ui/DateField";
import "./providence-modal.css";

export interface ProvidenceContext {
  subject: string;
  cnj: string | null;
  court: string;
  publishedOn: string;
  outcome: string | null;
  determination: string | null;
  parties: string | null;
  deadline: { label: string; tone: "ok" | "warn" | "bad" | "idle"; detail: string } | null;
  responsible: string;
}

/** Ciência com encaminhamento: o básico que a advogada sabe na hora da leitura. */
export interface ProvidenceRequest { measureType: string; assigneeId: string; dueOn: string; note: string }

/** Relatório de quem fez a providência (preenchido ao concluir a tarefa). */
export interface ProvidencePayload {
  measureType: string; whatWasDone: string; doneAt: string; situation: string; protocolStatus: "yes" | "no" | "not_applicable";
  protocolNumber: string; protocolDate: string; protocolSystem: string; proofAttached: boolean; returnReceived: string; nextStep: string; followUpOn: string;
}

export const MEASURES: Array<{ id: string; label: string; icon: ReactNode; template: (cnj: string) => string }> = [
  { id: "petition", label: "Petição protocolada", icon: <FileSignature size={16} />, template: (cnj) => `Petição protocolada no processo ${cnj || "(nº do processo)"}, com comprovante anexado.` },
  { id: "appeal", label: "Recurso interposto", icon: <Gavel size={16} />, template: (cnj) => `Recurso interposto no processo ${cnj || "(nº do processo)"} dentro do prazo.` },
  { id: "manifestation", label: "Manifestação nos autos", icon: <MessageSquareText size={16} />, template: () => "Manifestação apresentada nos autos em resposta à intimação." },
  { id: "defense", label: "Contestação / defesa", icon: <ShieldCheck size={16} />, template: () => "Contestação apresentada, com os documentos que a instruem." },
  { id: "compliance", label: "Cumprimento de determinação", icon: <BadgeCheck size={16} />, template: () => "Determinação do juízo cumprida, com a comprovação juntada ao processo." },
  { id: "hearing", label: "Audiência / diligência", icon: <Users size={16} />, template: () => "Audiência/diligência acompanhada. Resultado: " },
  { id: "client_contact", label: "Contato com o cliente", icon: <Phone size={16} />, template: () => "Cliente informado sobre a decisão e orientado sobre os próximos passos." },
  { id: "documents", label: "Juntada de documentos", icon: <FileText size={16} />, template: () => "Documentos juntados ao processo conforme solicitado." },
  { id: "acknowledgement", label: "Apenas ciência", icon: <Search size={16} />, template: () => "Ciência registrada. Nenhuma providência é necessária neste momento." },
  { id: "other", label: "Outra providência", icon: <Sparkles size={16} />, template: () => "" },
];

const SITUATIONS: Array<{ id: string; label: string; hint: string; icon: ReactNode; tone: string }> = [
  { id: "completed", label: "Demanda resolvida", hint: "Nada mais a fazer nesta intimação.", icon: <CheckCircle2 size={18} />, tone: "ok" },
  { id: "action_done", label: "Providência feita, acompanhando", hint: "Foi feito, mas aguardamos retorno.", icon: <ClipboardCheck size={18} />, tone: "info" },
  { id: "action_started", label: "Em andamento", hint: "A providência já começou e ainda não terminou.", icon: <Hourglass size={18} />, tone: "info" },
  { id: "awaiting_documents", label: "Aguardando documentos", hint: "Depende de documentos do cliente.", icon: <ScrollText size={18} />, tone: "warn" },
  { id: "awaiting_guidance", label: "Aguardando orientação", hint: "Depende de decisão do advogado ou do cliente.", icon: <UserRound size={18} />, tone: "warn" },
];

const SYSTEMS = ["PJe", "Projudi", "e-SAJ", "SEEU", "Outro"];

function initials(name: string): string { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join(""); }

function ContextBlock({ context }: { context: ProvidenceContext }) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  async function copyCnj() { if (!context.cnj) return; try { await navigator.clipboard.writeText(context.cnj); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { /* sem permissão da área de transferência */ } }
  const long = (context.determination?.length ?? 0) > 260;
  return <section className="pv-context" aria-label="Sobre esta intimação">
    <div className="pv-context-head">
      <div><span className="pv-kicker">Sobre o quê</span><strong>{context.subject}</strong><small>{context.court} · publicada em {context.publishedOn}</small></div>
      {context.outcome && <span className="pv-outcome"><Scale size={13} /> {context.outcome}</span>}
    </div>
    <div className="pv-facts">
      <div><span>Processo</span><strong>{context.cnj ?? "Não identificado"}</strong>{context.cnj && <button type="button" className="pv-copy" onClick={() => void copyCnj()} aria-label="Copiar número do processo"><Copy size={12} /> {copied ? "Copiado" : "Copiar"}</button>}</div>
      <div><span>Partes</span><strong>{context.parties ?? "Não identificadas"}</strong></div>
      <div><span>Responsável</span><strong>{context.responsible}</strong></div>
      <div><span>Prazo</span>{context.deadline ? <strong className={`pv-deadline ${context.deadline.tone}`}><Calendar size={13} /> {context.deadline.label}<em>{context.deadline.detail}</em></strong> : <strong>Sem prazo identificado</strong>}</div>
    </div>
    {context.determination && <div className="pv-decision"><span><Gavel size={13} /> O que a decisão determina</span><p className={expanded ? "open" : ""}>{context.determination}</p>{long && <button type="button" onClick={() => setExpanded((value) => !value)}>{expanded ? "Mostrar menos" : "Mostrar mais"}</button>}</div>}
  </section>;
}

/**
 * "Registrar providência" na leitura da intimação: só o básico (prazo, se não veio; tipo de providência; para quem é a tarefa).
 * O que foi feito, quando, situação e protocolo ficam para quem concluir a tarefa.
 */
export function ProvidenceModal({ context, team, defaultAssigneeId, busy, onClose, onSubmit }: { context: ProvidenceContext; team: Array<{ id: string; name: string }>; defaultAssigneeId: string | null; busy: boolean; onClose: () => void; onSubmit: (payload: ProvidenceRequest) => void }) {
  const [measure, setMeasure] = useState("petition");
  const [assignee, setAssignee] = useState(defaultAssigneeId && team.some((member) => member.id === defaultAssigneeId) ? defaultAssigneeId : "");
  const [dueOn, setDueOn] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const today = useMemo(() => todayManaus(), []);
  const onlyAcknowledge = measure === "acknowledgement";
  const needsDeadline = !context.deadline && !onlyAcknowledge;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onlyAcknowledge && !assignee) { setError("Escolha para quem é a tarefa."); return; }
    if (needsDeadline && !dueOn) { setError("Esta intimação não trouxe prazo: informe a data do prazo."); return; }
    setError("");
    onSubmit({ measureType: measure, assigneeId: onlyAcknowledge ? "" : assignee, dueOn: needsDeadline ? dueOn : "", note: note.trim() });
  }

  const chosen = team.find((member) => member.id === assignee);
  return <ModalShell eyebrow="Central de intimações" title="Registrar providência" subtitle="Dê ciência e encaminhe: quem fizer a tarefa registra o que foi feito, quando e o protocolo." className="action-modal providence-modal" headerClassName="action-modal-heading" bodyClassName="action-modal-body" icon={<ClipboardCheck size={20} />} onClose={onClose}>
    <ContextBlock context={context} />
    <form className="modal-form pv-form" onSubmit={submit} noValidate>
      {needsDeadline && <section className="pv-step pv-step-deadline">
        <header><b><Calendar size={14} /></b><div><strong>Prazo</strong><small>A intimação não trouxe prazo. Informe a data: ela vira o vencimento da tarefa e fica como prazo confirmado.</small></div></header>
        <DateField value={dueOn} onChange={(value) => { setDueOn(value); setError(""); }} min={today} required placeholder="Escolha a data do prazo" ariaLabel="Data do prazo" shortcuts={[{ label: "Em 5 dias", days: 5 }, { label: "Em 10 dias", days: 10 }, { label: "Em 15 dias", days: 15 }]} />
      </section>}

      <section className="pv-step">
        <header><b>1</b><div><strong>Tipo de providência</strong><small>O que precisa ser feito nesta intimação.</small></div></header>
        <div className="pv-chips" role="radiogroup" aria-label="Tipo de providência">{MEASURES.map((item) => <button key={item.id} type="button" role="radio" aria-checked={measure === item.id} className={measure === item.id ? "on" : ""} onClick={() => { setMeasure(item.id); setError(""); }}>{item.icon}{item.label}</button>)}</div>
        {onlyAcknowledge && <p className="pv-note"><CheckCircle2 size={14} /> Sem tarefa: a intimação é concluída como lida, sem providência.</p>}
      </section>

      {!onlyAcknowledge && <section className="pv-step">
        <header><b>2</b><div><strong>Para quem é a tarefa</strong><small>A pessoa recebe a tarefa com o prazo e registra a conclusão.</small></div></header>
        {team.length ? <div className="pv-people" role="radiogroup" aria-label="Para quem é a tarefa">{team.map((member) => <button key={member.id} type="button" role="radio" aria-checked={assignee === member.id} className={assignee === member.id ? "on" : ""} onClick={() => { setAssignee(member.id); setError(""); }}><i aria-hidden="true">{initials(member.name)}</i><span>{member.name}</span>{member.id === defaultAssigneeId && <small>responsável</small>}</button>)}</div> : <p className="pv-note warn"><AlertTriangle size={14} /> Nenhum integrante da equipe disponível para receber a tarefa.</p>}
        <label className="pv-field"><span>Orientação para quem vai fazer (opcional)</span><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={2000} placeholder="Ex.: Juntar o comprovante de pagamento enviado pelo cliente." /></label>
      </section>}

      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="pv-summary">
        <p>{MEASURES.find((item) => item.id === measure)?.label}{onlyAcknowledge ? " · concluir sem tarefa" : chosen ? ` · tarefa para ${chosen.name}` : ""}{needsDeadline && dueOn ? ` · prazo ${formatBr(dueOn)}` : context.deadline && !onlyAcknowledge ? ` · prazo ${context.deadline.label}` : ""}</p>
        <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button className="primary" disabled={busy}>{onlyAcknowledge ? <CheckCircle2 size={15} /> : <Send size={15} />} {busy ? "Salvando..." : onlyAcknowledge ? "Registrar ciência" : "Salvar e encaminhar"}</button></div>
      </footer>
    </form>
  </ModalShell>;
}

/** Conclusão da tarefa que veio de uma intimação: o relatório completo da providência. */
export function ConcludeProvidenceModal({ title, subtitle, cnj, measureHint, submitLabel = "Concluir tarefa", busy, error, onClose, onSubmit }: { title: string; subtitle: string; cnj: string | null; measureHint?: string | null; submitLabel?: string; busy: boolean; error?: string; onClose: () => void; onSubmit: (payload: ProvidencePayload) => void }) {
  const initialMeasure = MEASURES.find((item) => item.id !== "acknowledgement" && measureHint && measureHint.startsWith(item.label))?.id ?? "other";
  const [measure] = useState(initialMeasure);
  const [what, setWhat] = useState(() => MEASURES.find((item) => item.id === initialMeasure)?.template(cnj ?? "") ?? "");
  const [situation, setSituation] = useState("completed");
  const [protocol, setProtocol] = useState<"yes" | "no" | "not_applicable">(initialMeasure === "petition" || initialMeasure === "appeal" || initialMeasure === "defense" || initialMeasure === "manifestation" ? "yes" : "not_applicable");
  const [system, setSystem] = useState("PJe");
  const [number, setNumber] = useState("");
  const [protocolDate, setProtocolDate] = useState(todayManaus());
  const [proof, setProof] = useState(false);
  const [returned, setReturned] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [followUp, setFollowUp] = useState("");
  const today = useMemo(() => todayManaus(), []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({ measureType: measure, whatWasDone: what.trim(), doneAt: String(form.get("doneAt") ?? ""), situation, protocolStatus: protocol, protocolNumber: number.trim(), protocolDate: protocol === "yes" ? protocolDate : "", protocolSystem: protocol === "yes" ? system : "", proofAttached: protocol === "yes" && proof, returnReceived: returned.trim(), nextStep: nextStep.trim(), followUpOn: followUp });
  }

  return <ModalShell eyebrow="Tarefa de intimação" title={title} subtitle={subtitle} className="action-modal providence-modal" headerClassName="action-modal-heading" bodyClassName="action-modal-body" icon={<ClipboardCheck size={20} />} onClose={() => !busy && onClose()}>
    <form className="modal-form pv-form" onSubmit={submit}>
      <section className="pv-step">
        <header><b>1</b><div><strong>O que foi feito?</strong><small>Inclua a medida adotada e qualquer retorno recebido.</small></div></header>
        <textarea name="whatWasDone" value={what} onChange={(event) => setWhat(event.target.value)} required minLength={3} rows={4} placeholder="Ex.: Petição protocolada e comprovante anexado ao processo…" />
      </section>

      <section className="pv-step">
        <header><b>2</b><div><strong>Quando foi feito?</strong><small>Data e hora da atuação (horário de Manaus).</small></div></header>
        <DateTimeField name="doneAt" required max={today} />
      </section>

      <section className="pv-step">
        <header><b>3</b><div><strong>Situação da demanda</strong><small>Só "Demanda resolvida" leva a intimação para Concluídas.</small></div></header>
        <div className="pv-cards" role="radiogroup" aria-label="Situação da demanda">{SITUATIONS.map((item) => <button key={item.id} type="button" role="radio" aria-checked={situation === item.id} className={`${situation === item.id ? "on" : ""} ${item.tone}`} onClick={() => setSituation(item.id)}>{item.icon}<span><strong>{item.label}</strong><small>{item.hint}</small></span></button>)}</div>
      </section>

      <section className="pv-step">
        <header><b>4</b><div><strong>Protocolo</strong><small>Registre o comprovante apenas quando houver protocolo formal.</small></div></header>
        <div className="pv-segment" role="radiogroup" aria-label="Houve protocolo?">
          {([["yes", "Sim, houve protocolo"], ["no", "Não houve"], ["not_applicable", "Não se aplica"]] as const).map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={protocol === id} className={protocol === id ? "on" : ""} onClick={() => setProtocol(id)}>{id === "yes" ? <CheckCircle2 size={15} /> : id === "no" ? <XCircle size={15} /> : <AlertTriangle size={15} />}{label}</button>)}
        </div>
        {protocol === "yes" && <div className="pv-protocol">
          <div className="pv-field"><span>Sistema do protocolo</span><div className="pv-chips small" role="radiogroup" aria-label="Sistema do protocolo">{SYSTEMS.map((item) => <button key={item} type="button" role="radio" aria-checked={system === item} className={system === item ? "on" : ""} onClick={() => setSystem(item)}>{item}</button>)}</div></div>
          <div className="pv-two">
            <label className="pv-field"><span>Número do protocolo</span><input value={number} onChange={(event) => setNumber(event.target.value)} placeholder="Ex.: 1234567" required name="protocolNumber" /></label>
            <div className="pv-field"><span>Data do protocolo</span><DateField value={protocolDate} onChange={setProtocolDate} required max={today} ariaLabel="Data do protocolo" /></div>
          </div>
          <label className="pv-check"><input type="checkbox" checked={proof} onChange={(event) => setProof(event.target.checked)} /><span><strong>Comprovante anexado ao processo</strong><small>Marque se o comprovante de protocolo já foi juntado.</small></span></label>
        </div>}
      </section>

      <section className="pv-step">
        <header><b>5</b><div><strong>Retorno e acompanhamento</strong><small>Opcional: o que voltou do tribunal e o que vem a seguir.</small></div></header>
        <label className="pv-field"><span>Retorno recebido</span><textarea value={returned} onChange={(event) => setReturned(event.target.value)} rows={2} placeholder="Ex.: Cartório confirmou o recebimento; juiz abriu prazo de 5 dias à parte contrária." /></label>
        <div className="pv-two">
          <label className="pv-field"><span>Próximo passo</span><input value={nextStep} onChange={(event) => setNextStep(event.target.value)} placeholder="Ex.: Aguardar a réplica" /></label>
          <div className="pv-field"><span>Acompanhar em</span><DateField value={followUp} onChange={setFollowUp} min={today} placeholder="Sem data de acompanhamento" ariaLabel="Acompanhar em" shortcuts={[{ label: "Amanhã", days: 1 }, { label: "Em 7 dias", days: 7 }, { label: "Em 15 dias", days: 15 }]} /></div>
        </div>
      </section>

      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="pv-summary">
        <p>{SITUATIONS.find((item) => item.id === situation)?.label}{protocol === "yes" && number ? ` · protocolo ${number}${protocolDate ? ` em ${formatBr(protocolDate)}` : ""}` : ""}</p>
        <div className="modal-actions"><button type="button" className="outline" onClick={onClose} disabled={busy}>Cancelar</button><button className="primary" disabled={busy}><CheckCircle2 size={15} /> {busy ? "Salvando..." : submitLabel}</button></div>
      </footer>
    </form>
  </ModalShell>;
}
