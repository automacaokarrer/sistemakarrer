import { useEffect } from "react";
import { printLight } from "./theme";
import { createPortal } from "react-dom";

export interface ClientContractReport {
  generatedAt: string;
  contact: { id: string; name: string; phone: string | null };
  leadStage: string | null;
  contracts: { sent: number; signed: number; sentOn: string | null; signedOn: string | null; status: "signed" | "partial" | "awaiting" | "none" };
  referral: { status: "pending" | "filed"; sentOn: string; filedOn: string | null } | null;
  processes: Array<{ id: string; internalCode: string; cnj: string | null; title: string; status: string; phase: string | null; stage: string | null; situation: string | null; court: string | null; comarca: string | null;
    lastMovementOn: string | null; lastMovementTitle: string | null; responsible: string | null; parties: string | null }>;
}

function br(day: string | null): string { if (!day) return "—"; const [year, month, date] = day.slice(0, 10).split("-"); return `${date}/${month}/${year}`; }
function formatCnj(value: string | null): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 20 ? `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16)}` : value ?? "Número do processo ainda não informado";
}
const processStatus: Record<string, string> = { active: "Em andamento", archived: "Arquivado", closed: "Encerrado" };

function contractStatus(report: ClientContractReport): { label: string; tone: "ok" | "partial" | "wait" | "none"; detail: string } {
  const { status, sent, signed } = report.contracts;
  if (status === "signed") return { label: "Assinado", tone: "ok", detail: signed === 1 ? "1 contrato assinado" : `${signed} contratos assinados` };
  if (status === "partial") return { label: "Parcialmente assinado", tone: "partial", detail: `${signed} de ${sent} contratos assinados · faltam ${sent - signed}` };
  if (status === "awaiting") return { label: "Aguardando assinatura", tone: "wait", detail: sent === 1 ? "1 contrato enviado" : `${sent} contratos enviados` };
  return { label: "Sem contrato registrado", tone: "none", detail: "Nenhum contrato registrado até o momento" };
}

/**
 * Relatório do cliente (PDF): situação do contrato, da assinatura e do processo, para mostrar ao cliente em reunião. Fica oculto na tela e
 * aparece só ao imprimir ("Salvar como PDF" na janela de impressão). Mostra apenas o que o sistema tem; nada é inventado.
 */
export function ContractClientPdf({ report, onDone }: { report: ClientContractReport; onDone: () => void }) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `Relatorio - ${report.contact.name}`;
    const finish = () => onDone();
    window.addEventListener("afterprint", finish);
    const frame = requestAnimationFrame(() => printLight());
    return () => { cancelAnimationFrame(frame); window.removeEventListener("afterprint", finish); document.title = previousTitle; };
  }, [report, onDone]);
  const status = contractStatus(report);
  const generated = new Date(report.generatedAt);
  const referral = report.referral;
  return createPortal(<div className="contract-client-print" aria-hidden="true">
    <header>
      <div className="ccp-brand"><img src="/karrer-logo.png" alt="" /><div><strong>Karrer &amp; Advogados</strong><span>Relatório de acompanhamento</span></div></div>
      <div className="ccp-date">Emitido em {generated.toLocaleDateString("pt-BR")}<br />às {generated.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</div>
    </header>
    <section className="ccp-client"><span>Cliente</span><h1>{report.contact.name}</h1></section>

    <section className="ccp-block">
      <h2>1. Contrato e assinatura</h2>
      <div className={`ccp-status ${status.tone}`}><strong>{status.label}</strong><span>{status.detail}</span></div>
      <table><tbody>
        <tr><th>Contratos enviados</th><td>{report.contracts.sent}</td><th>Data do envio</th><td>{br(report.contracts.sentOn)}</td></tr>
        <tr><th>Contratos assinados</th><td>{report.contracts.signed}</td><th>Data da assinatura</th><td>{br(report.contracts.signedOn)}</td></tr>
      </tbody></table>
    </section>

    <section className="ccp-block">
      <h2>2. Encaminhamento ao jurídico</h2>
      {referral ? <div className={`ccp-status ${referral.status === "filed" ? "ok" : "wait"}`}><strong>{referral.status === "filed" ? "Processo protocolado" : "Em preparação para protocolo"}</strong>
        <span>{referral.status === "filed" ? `Protocolado em ${br(referral.filedOn)}` : `Encaminhado à equipe jurídica em ${br(referral.sentOn)}`}</span></div>
        : <div className="ccp-status none"><strong>Ainda não encaminhado</strong><span>O encaminhamento ao jurídico acontece após a assinatura do contrato.</span></div>}
    </section>

    <section className="ccp-block">
      <h2>3. Processo{report.processes.length > 1 ? "s" : ""}</h2>
      {report.processes.length === 0 ? <p className="ccp-empty">Ainda não há processo cadastrado no sistema para este cliente.{referral?.status === "pending" ? " A equipe jurídica está preparando o protocolo." : ""}</p>
        : report.processes.map((process) => <article key={process.id} className="ccp-process">
          <header><strong>{formatCnj(process.cnj)}</strong><span>{processStatus[process.status] ?? process.status}</span></header>
          <p className="ccp-title">{process.title}</p>
          <table><tbody>
            {process.parties && <tr><th>Partes</th><td colSpan={3}>{process.parties}</td></tr>}
            <tr><th>Tribunal</th><td>{[process.court, process.comarca].filter(Boolean).join(" · ") || "—"}</td><th>Fase</th><td>{[process.phase, process.stage].filter(Boolean).join(" · ") || "—"}</td></tr>
            <tr><th>Situação</th><td colSpan={3}>{process.situation || "—"}</td></tr>
            <tr><th>Última movimentação</th><td colSpan={3}>{process.lastMovementTitle ? `${process.lastMovementTitle} — ${br(process.lastMovementOn)}` : "Sem movimentação registrada ainda"}</td></tr>
          </tbody></table>
        </article>)}
    </section>
    <footer>Documento gerado pelo Sistema Karrer com as informações registradas até a data de emissão. Em caso de dúvida, fale com o escritório.</footer>
  </div>, document.body);
}
