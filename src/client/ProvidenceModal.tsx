import { AlertTriangle, BadgeCheck, Calendar, CheckCircle2, ClipboardCheck, Copy, FileSignature, FileText, Gavel, Hourglass, MessageSquareText, Phone, Scale, ScrollText, Search, ShieldCheck, Sparkles, Users, UserRound, XCircle } from "lucide-react";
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

export interface ProvidencePayload {
  measureType: string; whatWasDone: string; doneAt: string; situation: string; protocolStatus: "yes" | "no" | "not_applicable";
  protocolNumber: string; protocolDate: string; protocolSystem: string; proofAttached: boolean; returnReceived: string; nextStep: string; followUpOn: string;
}

const MEASURES: Array<{ id: string; label: string; icon: ReactNode; template: (cnj: string) => string }> = [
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
  { id: "acknowledged_no_action", label: "Apenas ciência", hint: "Lida e sem providência necessária.", icon: <Search size={18} />, tone: "idle" },
];

const SYSTEMS = ["PJe", "Projudi", "e-SAJ", "SEEU", "Outro"];

export function ProvidenceModal({ context, busy, onClose, onSubmit }: { context: ProvidenceContext; busy: boolean; onClose: () => void; onSubmit: (payload: ProvidencePayload) => void }) {
  const [measure, setMeasure] = useState("petition");
  const [what, setWhat] = useState("");
  const [situation, setSituation] = useState("completed");
  const [protocol, setProtocol] = useState<"yes" | "no" | "not_applicable">("not_applicable");
  const [system, setSystem] = useState("PJe");
  const [number, setNumber] = useState("");
  const [protocolDate, setProtocolDate] = useState(todayManaus());
  const [proof, setProof] = useState(false);
  const [returned, setReturned] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const acknowledgement = measure === "acknowledgement" || situation === "acknowledged_no_action";
  const today = useMemo(() => todayManaus(), []);

  function chooseMeasure(id: string) {
    setMeasure(id);
    const template = MEASURES.find((item) => item.id === id)?.template(context.cnj ?? "") ?? "";
    // Só troca o texto se o usuário ainda não escreveu nada de próprio (nunca apaga o que ele digitou).
    if (!what.trim() || MEASURES.some((item) => item.template(context.cnj ?? "") === what)) setWhat(template);
    if (id === "acknowledgement") setSituation("acknowledged_no_action");
    else if (situation === "acknowledged_no_action") setSituation("completed");
  }
  async function copyCnj() { if (!context.cnj) return; try { await navigator.clipboard.writeText(context.cnj); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { /* sem permissão da área de transferência */ } }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({ measureType: measure, whatWasDone: what.trim(), doneAt: String(form.get("doneAt") ?? ""), situation, protocolStatus: protocol, protocolNumber: number.trim(), protocolDate: protocol === "yes" ? protocolDate : "", protocolSystem: protocol === "yes" ? system : "", proofAttached: protocol === "yes" && proof, returnReceived: returned.trim(), nextStep: nextStep.trim(), followUpOn: followUp });
  }

  const long = (context.determination?.length ?? 0) > 260;
  return <ModalShell eyebrow="Central de intimações" title="Registrar providência" subtitle="Documente o que foi feito para manter o histórico completo e encerrar a demanda com segurança." className="action-modal providence-modal" headerClassName="action-modal-heading" bodyClassName="action-modal-body" icon={<ClipboardCheck size={20} />} onClose={onClose}>
    <section className="pv-context" aria-label="Sobre esta intimação">
      <div className="pv-context-head">
        <div><span className="pv-kicker">Sobre o quê</span><strong>{context.subject}</strong><small>{context.court} · publicada em {context.publishedOn}</small></div>
        {context.outcome && <span className="pv-outcome"><Scale size={13} /> {context.outcome}</span>}
      </div>
      <div className="pv-facts">
        <div><span>Processo</span><strong>{context.cnj ?? "Não identificado"}</strong>{context.cnj && <button type="button" className="pv-copy" onClick={() => void copyCnj()} aria-label="Copiar número do processo"><Copy size={12} /> {copied ? "Copiado" : "Copiar"}</button>}</div>
        <div><span>Partes</span><strong>{context.parties ?? "Não identificadas"}</strong></div>
        <div><span>Responsável</span><strong>{context.responsible}</strong></div>
        <div><span>Prazo</span>{context.deadline ? <strong className={`pv-deadline ${context.deadline.tone}`}><Calendar size={13} /> {context.deadline.label}<em>{context.deadline.detail}</em></strong> : <strong>Sem prazo legal identificado</strong>}</div>
      </div>
      {context.determination && <div className="pv-decision"><span><Gavel size={13} /> O que a decisão determina</span><p className={expanded ? "open" : ""}>{context.determination}</p>{long && <button type="button" onClick={() => setExpanded((value) => !value)}>{expanded ? "Mostrar menos" : "Mostrar mais"}</button>}</div>}
    </section>

    <form className="modal-form pv-form" onSubmit={submit}>
      <section className="pv-step">
        <header><b>1</b><div><strong>Tipo de providência</strong><small>Escolha o que melhor descreve a atuação.</small></div></header>
        <div className="pv-chips" role="radiogroup" aria-label="Tipo de providência">{MEASURES.map((item) => <button key={item.id} type="button" role="radio" aria-checked={measure === item.id} className={measure === item.id ? "on" : ""} onClick={() => chooseMeasure(item.id)}>{item.icon}{item.label}</button>)}</div>
      </section>

      <section className="pv-step">
        <header><b>2</b><div><strong>O que foi feito?</strong><small>Inclua a medida adotada, a data relevante e qualquer retorno recebido.</small></div></header>
        <textarea name="whatWasDone" value={what} onChange={(event) => setWhat(event.target.value)} required={!acknowledgement} minLength={acknowledgement ? undefined : 3} rows={4} placeholder="Ex.: Petição protocolada e comprovante anexado ao processo…" />
      </section>

      <section className="pv-step">
        <header><b>3</b><div><strong>Quando foi feito?</strong><small>Data e hora da atuação (horário de Manaus).</small></div></header>
        <DateTimeField name="doneAt" required max={today} />
      </section>

      <section className="pv-step">
        <header><b>4</b><div><strong>Situação da demanda</strong><small>Define em que aba a intimação passa a aparecer.</small></div></header>
        <div className="pv-cards" role="radiogroup" aria-label="Situação da demanda">{SITUATIONS.map((item) => <button key={item.id} type="button" role="radio" aria-checked={situation === item.id} className={`${situation === item.id ? "on" : ""} ${item.tone}`} onClick={() => { setSituation(item.id); if (item.id === "acknowledged_no_action") setMeasure("acknowledgement"); }}>{item.icon}<span><strong>{item.label}</strong><small>{item.hint}</small></span></button>)}</div>
      </section>

      <section className="pv-step">
        <header><b>5</b><div><strong>Protocolo</strong><small>Registre o comprovante apenas quando houver protocolo formal.</small></div></header>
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
        <header><b>6</b><div><strong>Retorno e acompanhamento</strong><small>Opcional: registre o que voltou do tribunal e o que vem a seguir.</small></div></header>
        <label className="pv-field"><span>Retorno recebido</span><textarea value={returned} onChange={(event) => setReturned(event.target.value)} rows={2} placeholder="Ex.: Cartório confirmou o recebimento; juiz abriu prazo de 5 dias à parte contrária." /></label>
        <div className="pv-two">
          <label className="pv-field"><span>Próximo passo</span><input value={nextStep} onChange={(event) => setNextStep(event.target.value)} placeholder="Ex.: Aguardar a réplica" /></label>
          <div className="pv-field"><span>Acompanhar em</span><DateField value={followUp} onChange={setFollowUp} min={today} placeholder="Sem data de acompanhamento" ariaLabel="Acompanhar em" shortcuts={[{ label: "Amanhã", days: 1 }, { label: "Em 7 dias", days: 7 }, { label: "Em 15 dias", days: 15 }]} /></div>
        </div>
      </section>

      <footer className="pv-summary">
        <p>{MEASURES.find((item) => item.id === measure)?.label} · {SITUATIONS.find((item) => item.id === situation)?.label}{protocol === "yes" && number ? ` · protocolo ${number}${protocolDate ? ` em ${formatBr(protocolDate)}` : ""}` : ""}</p>
        <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button className="primary" disabled={busy}><CheckCircle2 size={15} /> {busy ? "Salvando..." : "Salvar providência"}</button></div>
      </footer>
    </form>
  </ModalShell>;
}
