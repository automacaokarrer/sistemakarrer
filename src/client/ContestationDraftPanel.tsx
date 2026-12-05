import { CheckCircle2, ClipboardCopy, Download, FileSearch, FileText, Pencil, RotateCcw, Sparkles } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { ContestationData, FieldSource } from "../worker/contestation-data";
import { CLAUDE_SECTIONS, assembleDraft, calcMemo, type DraftSection } from "../worker/contestation-draft";
import type { StyleExample } from "../worker/contestation-style-examples";
import type { ThesisRow } from "../worker/contestation-theses-core";
import { buildContestationDocx, buildContestationPdf, buildMemoPdf, downloadBlob, loadLetterhead, numberedHeadings, sectionNotice } from "./contestation-export";

const MARKER = /(\[(?:PREENCHER|RASCUNHO|SEM TEXTO|TEXTO-BASE)[^\]]*\])/;
const STATE_LABEL: Record<DraftSection["state"], string> = { ok: "Pronta", rascunho: "Rascunho", sem_texto: "Sem texto", pendente: "Com pendência" };
const ORIGIN_LABEL: Record<DraftSection["origin"], string> = { biblioteca: "Biblioteca", claude: "Claude", modelo: "Modelo do escritório", advogado: "Advogado", sistema: "Sistema" };

function Highlighted({ text }: { text: string }) {
  return <>{text.split(MARKER).map((part, index) => MARKER.test(part) ? <mark key={index} className="ct-mark">{part}</mark> : <Fragment key={index}>{part}</Fragment>)}</>;
}

const slug = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "caso";

/** Passo 5 — Minuta: biblioteca + partes do Claude + cálculo, com pendências, edição e download em Word e PDF. */
export function ContestationDraftPanel({ caseTitle, dataReviewed, data, onChange, onOpenSource, dirty, busy, onSave, onReview }: {
  caseTitle: string; dataReviewed: boolean; data: ContestationData; onChange: (draft: ContestationData["draft"]) => void; onOpenSource: (source: FieldSource) => void;
  dirty: boolean; busy: boolean; onSave: () => void; onReview: (reviewed: boolean) => void;
}) {
  const [theses, setTheses] = useState<ThesisRow[] | null>(null);
  const [styles, setStyles] = useState<StyleExample[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState<"" | "docx" | "pdf" | "memo">("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    api<{ theses?: ThesisRow[] }>("/api/contestation-theses").then((result) => { if (alive) setTheses(Array.isArray(result?.theses) ? result.theses : []); }).catch(() => { if (alive) setTheses([]); });
    import("../worker/contestation-style-examples").then((module) => { if (alive) setStyles(module.STYLE_EXAMPLES); }).catch(() => { if (alive) setStyles([]); });
    return () => { alive = false; };
  }, []);

  const draftState = data.draft ?? { claude: {}, edits: {}, reviewedBy: null, reviewedAt: null };
  const assembled = useMemo(() => theses && styles ? assembleDraft({ data: { ...data, draft: draftState }, theses, styles }) : null, [data, draftState, theses, styles]);
  const claudeWritten = CLAUDE_SECTIONS.filter((section) => draftState.claude[section.id]).length;
  const request = `Monte a contestação do caso "${caseTitle}". Use contestacao_dados_minuta para ler os dados conferidos e contestacao_salvar_minuta para gravar as partes próprias do caso (tempestividade, síntese dos fatos, realidade dos fatos, conclusão e pedidos, endereçamento, qualificação e fecho), no tom do escritório, com {{variáveis}} para todo valor e as fontes (arquivo e página).`;

  async function copyRequest() {
    try { await navigator.clipboard.writeText(request); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setError("Não foi possível copiar. Selecione o texto e copie manualmente."); }
  }
  const startEdit = (section: DraftSection) => { setEditing(section.id); setEditText(section.text); setError(""); setMessage(""); };
  const applyEdit = (id: string) => { onChange({ ...draftState, edits: { ...draftState.edits, [id]: editText.trim() } }); setEditing(null); };
  const discardEdit = (id: string) => { const edits = { ...draftState.edits }; delete edits[id]; onChange({ ...draftState, edits }); };

  async function exportAs(kind: "docx" | "pdf" | "memo") {
    if (!assembled) return;
    setExporting(kind); setError(""); setMessage("");
    try {
      const base = `contestacao-${slug(caseTitle)}`;
      const subtitle = `${dataReviewed ? "" : "MINUTA NÃO CONFERIDA · "}${caseTitle} · gerada em ${new Date().toLocaleString("pt-BR")}${draftState.reviewedBy ? ` · revisada por ${draftState.reviewedBy}` : " · NÃO revisada"}`;
      if (kind === "memo") {
        const doc = buildMemoPdf(`Memória de cálculo — ${caseTitle}`, subtitle, calcMemo(data));
        downloadBlob(doc.output("blob"), `memoria-de-calculo-${slug(caseTitle)}.pdf`);
      } else {
        const letterhead = await loadLetterhead();
        const input = { title: `Contestação — ${caseTitle}`, subtitle, unchecked: !dataReviewed, sections: assembled.sections, reviewedBy: draftState.reviewedBy, letterhead };
        if (kind === "docx") downloadBlob(await buildContestationDocx(input), `${base}.docx`);
        else downloadBlob(buildContestationPdf(input).output("blob"), `${base}.pdf`);
      }
      setMessage(`${kind === "docx" ? "Word" : kind === "pdf" ? "PDF" : "Memória de cálculo"} gerado e baixado. Procure na pasta de downloads do navegador.`);
    } catch (reason) { setError(reason instanceof Error ? `Não foi possível gerar o arquivo: ${reason.message}` : "Não foi possível gerar o arquivo."); }
    finally { setExporting(""); }
  }

  const headings = assembled ? numberedHeadings(assembled.sections) : [];
  const pendingCount = assembled?.pending.length ?? 0;

  return <section className="ia-panel ct-draft">
    <header><div><span className="ia-step">Passo 5</span><h2><FileText size={18} /> Minuta da contestação</h2><small>{assembled ? `${assembled.sections.length} partes · ${pendingCount} pendência(s) · ${claudeWritten}/${CLAUDE_SECTIONS.length} partes do Claude` : "Montando…"}</small></div>
      <span className={`ct-draft-review${draftState.reviewedAt ? " done" : ""}`}>{draftState.reviewedAt ? `Revisada por ${draftState.reviewedBy ?? "advogado"}` : "Aguardando revisão do advogado"}</span></header>
    <p className="ct-note">A minuta junta o texto fixo do escritório (biblioteca), as partes que o Claude escreve a partir dos documentos e o cálculo do sistema. <b>Todo valor em reais vem dos dados conferidos ou do cálculo.</b> Marcações em destaque mostram o que ainda precisa de você. Nada é protocolado.</p>

    <div className="ia-claude">
      <div><strong>Peça ao Claude as partes do caso</strong>
        <p>{dataReviewed ? "O botão Gerar já pede isto. Para pedir pelo chat, cole o texto abaixo." : "Os dados ainda não foram conferidos: a minuta sai marcada como NÃO CONFERIDA. Confira antes de protocolar."}</p>
        <code>{request}</code></div>
      <div className="ia-claude-actions"><button type="button" className="outline" onClick={() => void copyRequest()}><ClipboardCopy size={15} /> {copied ? "Copiado!" : "Copiar pedido"}</button></div>
    </div>

    {message && <p className="ia-notice" role="status">{message}</p>}
    {error && <p className="ia-error" role="alert">{error}</p>}
    {!assembled ? <p className="ia-muted">Montando a minuta…</p> : <>
      {pendingCount > 0 && <details className="ct-section ct-pending-list">
        <summary><strong>Pendências da minuta</strong><small>{pendingCount}</small></summary>
        <ul>{assembled.pending.map((item, index) => <li key={index}><a href={`#ct-sec-${item.sectionId.replace(/[^a-z0-9_-]/gi, "-")}`}>{item.heading}</a> — {item.what}</li>)}</ul>
      </details>}
      <div className="ct-sections">{headings.map(({ section, label }) => {
        const isEditing = editing === section.id;
        const notice = sectionNotice(section);
        return <article key={section.id} id={`ct-sec-${section.id.replace(/[^a-z0-9_-]/gi, "-")}`} className={`ct-sec ${section.state}`}>
          <header>
            <strong>{label ?? section.heading}</strong>
            <span className={`ct-origin ${section.origin}`}>{section.block ? `Biblioteca · v${section.block.version}${section.block.status === "reviewed" ? " · revisada" : ""}` : ORIGIN_LABEL[section.origin]}</span>
            <em className={`ct-sec-state ${section.state}`}>{STATE_LABEL[section.state]}</em>
            {section.edited && <em className="ct-sec-state edited">editada</em>}
          </header>
          {notice && <p className="ct-notice-line"><Highlighted text={notice} /></p>}
          {section.state !== "sem_texto" && !isEditing && <div className="ct-sec-text"><Highlighted text={section.text} /></div>}
          {isEditing && <div className="ct-sec-edit"><textarea rows={14} value={editText} onChange={(event) => setEditText(event.target.value)} aria-label={`Editar: ${section.heading}`} />
            <div className="ia-editor-actions"><button type="button" className="primary" onClick={() => applyEdit(section.id)}>Aplicar edição</button><button type="button" className="outline" onClick={() => setEditing(null)}>Cancelar</button></div></div>}
          {section.sources.length > 0 && <div className="ct-block-meta">{section.sources.map((source, index) => <button key={index} type="button" className="ct-source" onClick={() => onOpenSource(source)}><FileSearch size={12} /> {source.fileName ?? "Documento"}{source.page ? ` · p. ${source.page}` : ""}</button>)}</div>}
          {section.warning && section.state !== "sem_texto" && <p className="ct-sec-warning">{section.warning}</p>}
          {!isEditing && <div className="ct-sec-actions">
            <button type="button" className="outline" onClick={() => startEdit(section)}><Pencil size={13} /> {section.state === "sem_texto" ? "Escrever" : "Editar"}</button>
            {section.edited && <button type="button" className="outline" onClick={() => discardEdit(section.id)}><RotateCcw size={13} /> Voltar ao texto original</button>}
          </div>}
        </article>;
      })}</div>
      <div className="ia-editor-actions ct-actions">
        <button type="button" className="outline" disabled={!dirty || busy} onClick={onSave}>{dirty ? "Salvar edições" : "Sem edições pendentes"}</button>
        {draftState.reviewedAt
          ? <button type="button" className="outline" disabled={busy || dirty} onClick={() => onReview(false)}>Reabrir revisão</button>
          : <button type="button" className="primary" disabled={busy || dirty} onClick={() => onReview(true)}><CheckCircle2 size={15} /> Marcar minuta como revisada</button>}
        <button type="button" className="outline" disabled={!!exporting} onClick={() => void exportAs("docx")}><Download size={14} /> {exporting === "docx" ? "Gerando…" : "Baixar Word"}</button>
        <button type="button" className="outline" disabled={!!exporting} onClick={() => void exportAs("pdf")}><Download size={14} /> {exporting === "pdf" ? "Gerando…" : "Baixar PDF (timbrado)"}</button>
        <button type="button" className="outline" disabled={!!exporting} onClick={() => void exportAs("memo")}><Sparkles size={14} /> {exporting === "memo" ? "Gerando…" : "Memória de cálculo (PDF)"}</button>
        {dirty && <small className="ia-muted">Salve as edições antes de revisar.</small>}
      </div>
      {pendingCount > 0 && <small className="ct-note">Os arquivos saem com as pendências marcadas ([PREENCHER], [RASCUNHO]). Resolva-as antes de usar a peça.</small>}
    </>}
  </section>;
}
