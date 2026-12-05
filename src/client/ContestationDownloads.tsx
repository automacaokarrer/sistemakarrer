import { Download, FileText, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { api } from "./api";
import type { ContestationData } from "../worker/contestation-data";
import { assembleDraft } from "../worker/contestation-draft";
import type { ThesisRow } from "../worker/contestation-theses-core";
import { buildContestationDocx, downloadBlob, loadLetterhead } from "./contestation-export";

const slug = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "caso";

/** O que o usuário quer: o Word pronto para ler e corrigir. Os pontos a conferir vão num arquivo à parte, para nunca irem para o protocolo. */
export function ContestationDownloads({ caseTitle, dataReviewed, data }: { caseTitle: string; dataReviewed: boolean; data: ContestationData }) {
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
      const assembled = await assemble();
      if (kind === "word") {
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
          ...(data.pendencies.length ? data.pendencies.map(bullet) : [bullet("Nada apontado na leitura.")]),
          title("O que falta completar na minuta"),
          ...(assembled.pending.length ? assembled.pending.map((item) => bullet(`${item.heading}: ${item.what}`)) : [bullet("Nada pendente.")]),
        ] }] });
        downloadBlob(await Packer.toBlob(doc), `pontos-a-conferir-${slug(caseTitle)}.docx`);
      }
      setMessage("Arquivo baixado. Procure na pasta Downloads.");
    } catch (reason) { setMessage(reason instanceof Error ? `Não foi possível gerar o arquivo: ${reason.message}` : "Não foi possível gerar o arquivo."); }
    finally { setBusy(""); }
  }

  return <section className="ia-panel ct-ready" aria-label="Contestação pronta">
    <div><h2><FileText size={18} /> Contestação pronta</h2><p>Baixe o Word, leia e corrija o que for preciso. {dataReviewed ? "" : "Ela ainda não foi conferida por um advogado."}</p></div>
    <div className="ct-ready-actions">
      <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void download("word")}>{busy === "word" ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />} Baixar contestação (Word)</button>
      <button type="button" className="outline" disabled={Boolean(busy)} onClick={() => void download("points")}><Download size={14} /> Pontos a conferir</button>
    </div>
    {message && <p role="status">{message}</p>}
  </section>;
}
