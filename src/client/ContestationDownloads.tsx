import { CheckCircle2, Download, Eye, FileText, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { api } from "./api";
import type { ContestationData } from "../worker/contestation-data";
import { assembleDraft } from "../worker/contestation-draft";
import type { ThesisRow } from "../worker/contestation-theses-core";
import { buildContestationDocx, buildPieceDocx, downloadBlob, loadLetterhead } from "./contestation-export";
import type { Piece } from "../shared/piece";
import { ModalShell } from "./ui/ModalShell";

const slug = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "caso";

/** O que o usuário quer: o Word pronto para ler e corrigir. Os pontos a conferir vão num arquivo à parte, para nunca irem para o protocolo. */
export function ContestationDownloads({ caseId, caseTitle, dataReviewed, data, piece }: { caseId: string; caseTitle: string; dataReviewed: boolean; data: ContestationData; piece?: Piece | null }) {
  const [preview, setPreview] = useState(false);
  const [approval, setApproval] = useState<{ by: string | null; at: string } | null>(null);
  const [approving, setApproving] = useState(false);
  const approved = approval ?? (piece?.approvedAt ? { by: piece.approvedBy ?? null, at: piece.approvedAt } : null);
  async function approve() {
    setApproving(true); setMessage("");
    try {
      const result = await api<{ approvedBy?: string; approvedAt?: string }>(`/api/contestation-cases/${encodeURIComponent(caseId)}/approve`, { method: "POST", body: "{}" });
      if (!result?.approvedAt) throw new Error("Resposta inesperada ao aprovar.");
      setApproval({ by: result.approvedBy ?? null, at: result.approvedAt });
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível aprovar."); }
    finally { setApproving(false); }
  }
  const [busy, setBusy] = useState<"" | "word" | "points">("");
  const [message, setMessage] = useState("");

  async function assemble() {
    const [library, styles] = await Promise.all([
      api<{ theses?: ThesisRow[] }>("/api/contestation-theses"),
      import("../worker/contestation-style-examples"),
    ]);
    return assembleDraft({ data, theses: Array.isArray(library?.theses) ? library.theses : [], styles: styles.STYLE_EXAMPLES });
  }

  async function download(kind: "word" | "points") {
    setBusy(kind); setMessage("");
    try {
      // Peça inteira do Claude: vai direto para o Word. Sem ela, vale a minuta montada em blocos (casos antigos).
      const assembled = piece ? { sections: [], pending: [] as Array<{ heading: string; what: string }> } : await assemble();
      const points = piece ? piece.points : data.pendencies;
      if (kind === "word" && piece) {
        downloadBlob(await buildPieceDocx(`Contestação — ${caseTitle}`, piece.sections, await loadLetterhead()), `contestacao-${slug(caseTitle)}.docx`);
      } else if (kind === "word") {
        const letterhead = await loadLetterhead();
        const subtitle = `${dataReviewed ? "" : "MINUTA NÃO CONFERIDA · "}${caseTitle} · gerada em ${new Date().toLocaleString("pt-BR")}`;
        downloadBlob(await buildContestationDocx({ title: `Contestação — ${caseTitle}`, subtitle, unchecked: !dataReviewed, sections: assembled.sections, reviewedBy: data.draft?.reviewedBy ?? null, letterhead }), `contestacao-${slug(caseTitle)}.docx`);
      } else {
        const { Document, Packer, Paragraph, HeadingLevel } = await import("docx");
        const title = (text: string) => new Paragraph({ text, heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 120 } });
        const bullet = (text: string) => new Paragraph({ text, bullet: { level: 0 }, spacing: { after: 80 } });
        const doc = new Document({ sections: [{ children: [
          new Paragraph({ text: `Pontos a conferir — ${caseTitle}`, heading: HeadingLevel.HEADING_1 }),
          new Paragraph({ text: "Uso interno: não anexar ao processo." }),
          title("O que o Claude não conseguiu confirmar ou achou divergente"),
          ...(points.length ? points.map(bullet) : [bullet("Nada apontado na leitura.")]),
          ...(piece ? [] : [title("O que falta completar na minuta"), ...(assembled.pending.length ? assembled.pending.map((item) => bullet(`${item.heading}: ${item.what}`)) : [bullet("Nada pendente.")])]),
        ] }] });
        downloadBlob(await Packer.toBlob(doc), `pontos-a-conferir-${slug(caseTitle)}.docx`);
      }
      setMessage("Arquivo baixado. Procure na pasta Downloads.");
    } catch (reason) { setMessage(reason instanceof Error ? `Não foi possível gerar o arquivo: ${reason.message}` : "Não foi possível gerar o arquivo."); }
    finally { setBusy(""); }
  }

  const downloads = <>
    <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void download("word")}>{busy === "word" ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />} Baixar contestação (Word)</button>
    <button type="button" className="outline" disabled={Boolean(busy)} onClick={() => void download("points")}><Download size={14} /> Pontos a conferir</button>
  </>;

  return <section className="ia-panel ct-ready" aria-label="Contestação pronta">
    <div><h2><FileText size={18} /> Contestação pronta</h2><p>{!piece ? "Baixe o Word, leia e corrija o que for preciso." : approved ? `Aprovada${approved.by ? ` por ${approved.by}` : ""}.` : "Pré-visualize, confira e aprove para liberar o download."}</p></div>
    <div className="ct-ready-actions">
      {piece ? <button type="button" className="primary" onClick={() => setPreview(true)}><Eye size={16} /> Pré-visualizar</button> : downloads}
    </div>
    {message && !preview && <p role="status">{message}</p>}
    {piece && preview && <ModalShell title="Contestação" subtitle={caseTitle} className="ct-preview-modal" icon={<FileText size={20} />} onClose={() => setPreview(false)}>
      <div className="ct-preview">
        {piece.points.length > 0 && <details className="ct-preview-points"><summary>{piece.points.length} ponto(s) a conferir antes de aprovar</summary><ul>{piece.points.map((point, index) => <li key={index}>{point}</li>)}</ul></details>}
        <div className="ct-piece-sheet" tabIndex={0} aria-label="Texto da contestação gerada">{piece.sections.map((section, index) => <article key={index}>
          {section.titulo && <h3>{section.titulo}</h3>}
          {section.texto.split(/\n\s*\n/).map((block, position) => block.trim().startsWith(">")
            ? <blockquote key={position}>{block.replace(/^>\s?/gm, "")}</blockquote>
            : <p key={position}>{block.replace(/\*\*/g, "")}</p>)}
        </article>)}</div>
        <div className="ct-preview-actions">
          {message && <small role="status">{message}</small>}
          {approved ? <><span className="ct-approved"><CheckCircle2 size={15} /> Aprovada</span>{downloads}</>
            : <><small>Confira a peça e os pontos. O download libera depois da aprovação.</small>
              <button type="button" className="outline" onClick={() => setPreview(false)}>Fechar</button>
              <button type="button" className="primary" disabled={approving} onClick={() => void approve()}>{approving ? <LoaderCircle className="spin" size={16} /> : <CheckCircle2 size={16} />} Aprovar peça</button></>}
        </div>
      </div>
    </ModalShell>}
  </section>;
}
