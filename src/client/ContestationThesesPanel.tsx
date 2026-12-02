import { BookOpenCheck, CheckCircle2, History, LoaderCircle, Plus, Save, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { FIELD_DEFS } from "../worker/contestation-data";
import { THESIS_CATALOG, type ThesisCatalogEntry } from "../worker/contestation-strategy";
import { MAX_THESIS_BODY, thesisVariables, unknownVariables, type ThesisRito, type ThesisRow } from "../worker/contestation-theses-core";
import { shortDate } from "./InitialAgentPage";

const BASE = "/api/contestation-theses";
const GROUPS: Array<[ThesisCatalogEntry["group"], string]> = [["preliminar", "Preliminares"], ["merito", "Mérito"], ["pedido", "Pedidos"]];
const RITO_LABEL: Record<ThesisRito, string> = { any: "Todos os ritos", juizado: "Juizado", comum: "Rito comum" };
interface ModelReview { available: number; notes: string[]; citations: Array<{ key: string; scopeRito: ThesisRito; scopeEmpreendimento: string | null; citations: string[]; note: string | null }> }
interface VersionRow { version: number; title: string; body: string; status: string; savedAt: string; savedByName: string | null }

const isList = (value: unknown): value is { theses: ThesisRow[] } => typeof value === "object" && value !== null && Array.isArray((value as { theses?: unknown }).theses);
const scopeLabel = (row: Pick<ThesisRow, "scopeRito" | "scopeEmpreendimento">) => [RITO_LABEL[row.scopeRito], row.scopeEmpreendimento].filter(Boolean).join(" · ");

/** Biblioteca de teses: texto fixo do escritório. Nada entra como "aprovado" sem a revisão de um advogado. */
export function ContestationThesesPanel() {
  const [rows, setRows] = useState<ThesisRow[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedKey, setSelectedKey] = useState<string>(THESIS_CATALOG[0].key);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [rito, setRito] = useState<ThesisRito>("any");
  const [empreendimento, setEmpreendimento] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [versions, setVersions] = useState<VersionRow[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [review, setReview] = useState<ModelReview | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<unknown>(BASE);
      if (!isList(data)) throw new Error("Resposta inesperada da biblioteca.");
      setRows(data.theses); setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar a biblioteca."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<ModelReview>(`${BASE}/model-review`).then((data) => { if (data && typeof data.available === "number") setReview(data); }).catch(() => undefined); }, []);

  const entry = THESIS_CATALOG.find((item) => item.key === selectedKey) ?? THESIS_CATALOG[0];
  const variants = (rows ?? []).filter((row) => row.key === entry.key);
  const current = editingId && editingId !== "new" ? variants.find((row) => row.id === editingId) ?? null : null;

  const open = (row: ThesisRow | "new") => {
    setNotice(""); setError(""); setVersions(null); setConfirmDelete(false);
    if (row === "new") { setEditingId("new"); setRito("any"); setEmpreendimento(""); setTitle(entry.title); setBody(""); return; }
    setEditingId(row.id); setRito(row.scopeRito); setEmpreendimento(row.scopeEmpreendimento ?? ""); setTitle(row.title); setBody(row.body);
  };
  useEffect(() => { setEditingId(null); setVersions(null); }, [selectedKey]);

  const dirty = editingId === "new" ? body.trim().length > 0 : current ? current.body !== body.trim() || current.title !== title.trim() : false;
  const unknown = unknownVariables(body);

  async function request(path: string, method: string, payload: Record<string, unknown> | null, okMessage: string): Promise<ThesisRow | null> {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<{ thesis?: ThesisRow }>(`${BASE}${path}`, { method, ...(payload ? { body: JSON.stringify(payload) } : {}) });
      setNotice(okMessage); await load();
      return result?.thesis ?? null;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível salvar."); return null; }
    finally { setBusy(false); }
  }

  async function save() {
    const saved = editingId === "new"
      ? await request("", "POST", { key: entry.key, scopeRito: rito, scopeEmpreendimento: empreendimento.trim() || null, title, body }, "Tese salva como rascunho.")
      : current ? await request(`/${encodeURIComponent(current.id)}`, "PATCH", { title, body }, "Alteração salva (volta a rascunho até a revisão).") : null;
    if (saved) { setEditingId(saved.id); setBody(saved.body); setTitle(saved.title); setRito(saved.scopeRito); setEmpreendimento(saved.scopeEmpreendimento ?? ""); }
  }
  async function toggleReview() {
    if (!current) return;
    const saved = await request(`/${encodeURIComponent(current.id)}`, "PATCH", { reviewed: current.status !== "reviewed" }, current.status === "reviewed" ? "Revisão removida." : "Tese marcada como revisada.");
    if (saved) setEditingId(saved.id);
  }
  async function remove() {
    if (!current) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    await request(`/${encodeURIComponent(current.id)}`, "DELETE", null, "Tese excluída.");
    setEditingId(null); setConfirmDelete(false);
  }
  async function importModels() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<{ created: number; skipped: number }>(`${BASE}/import-models`, { method: "POST", body: JSON.stringify({}) });
      setNotice(`${result.created} rascunho(s) carregado(s) dos modelos do escritório${result.skipped ? ` (${result.skipped} já existiam e foram mantidos)` : ""}. Nenhum está revisado.`);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar os modelos."); }
    finally { setBusy(false); }
  }
  async function showVersions() {
    if (!current) return;
    try { const data = await api<{ versions?: VersionRow[] }>(`${BASE}/${encodeURIComponent(current.id)}/versions`); setVersions(data.versions ?? []); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível ler o histórico."); }
  }
  const insertVariable = (name: string) => {
    if (!name) return;
    const area = bodyRef.current;
    const token = `{{${name}}}`;
    if (!area) { setBody((value) => value + token); return; }
    const start = area.selectionStart ?? body.length, end = area.selectionEnd ?? body.length;
    setBody(body.slice(0, start) + token + body.slice(end));
    window.setTimeout(() => { area.focus(); area.setSelectionRange(start + token.length, start + token.length); }, 0);
  };

  return <section className="ia-panel ct-library">
    <header><div><span className="ia-step">Biblioteca</span><h2><BookOpenCheck size={18} /> Biblioteca de teses</h2><small>Texto fixo do escritório, com versão e revisão. Começa vazia: só entra o que você escrever ou colar.</small></div></header>
    <p className="ct-note">Use <b>{"{{campo}}"}</b> no lugar de nomes, valores e números do caso (ex.: {"{{partes.cliente}}"}). A peça troca pelos dados conferidos. <b>Não cole jurisprudência sem conferir:</b> a minuta só trata como aprovado o texto marcado como revisado.</p>
    {review && review.available > 0 && <div className="ct-import" role="status">
      <div><strong>Modelos do escritório</strong><p>{review.available} bloco(s) extraídos das contestações-modelo, com o texto do escritório preservado e os dados das partes trocados por campos. Entram como <b>rascunho</b>; nada é revisado e nada existente é sobrescrito.</p></div>
      <button type="button" className="primary" disabled={busy} onClick={() => void importModels()}>Carregar rascunhos dos modelos</button>
    </div>}
    {review && review.notes.length > 0 && <details className="ct-section"><summary><strong>Pontos a conferir nos modelos</strong><small>{review.notes.length}</small></summary><ul className="ct-review-notes">{review.notes.map((note, index) => <li key={index}>{note}</li>)}</ul></details>}
    {error && <p className="ia-error" role="alert">{error}</p>}
    {notice && <p className="ia-notice" role="status">{notice}</p>}
    {!rows ? <p className="ia-muted"><LoaderCircle className="spin" size={14} /> Carregando…</p> : <div className="ct-lib-layout">
      <nav className="ct-lib-list" aria-label="Blocos da biblioteca">
        {GROUPS.map(([group, label]) => <div key={group}><h4>{label}</h4><ul>{THESIS_CATALOG.filter((item) => item.group === group).map((item) => {
          const own = rows.filter((row) => row.key === item.key);
          const status = own.some((row) => row.status === "reviewed") ? "ok" : own.some((row) => row.body.trim()) ? "warn" : "none";
          return <li key={item.key}><button type="button" className={item.key === selectedKey ? "active" : ""} onClick={() => setSelectedKey(item.key)}><span className={`ct-dot ${status}`} aria-hidden="true" /><span>{item.title}</span><small>{own.length ? `${own.length} versão(ões)` : "sem texto"}</small></button></li>;
        })}</ul></div>)}
      </nav>
      <div className="ct-lib-editor">
        <h3>{entry.title}</h3>
        <p className="ct-note">{entry.description}</p>
        <div className="ct-variants" role="tablist" aria-label="Versões do bloco por rito e empreendimento">
          {variants.map((row) => <button key={row.id} type="button" role="tab" aria-selected={row.id === editingId} className={row.id === editingId ? "active" : ""} onClick={() => open(row)}>{scopeLabel(row)}<em className={row.status === "reviewed" ? "ok" : "warn"}>{row.status === "reviewed" ? "revisada" : "rascunho"}</em></button>)}
          <button type="button" className="ct-variant-new" onClick={() => open("new")}><Plus size={13} /> Novo texto</button>
        </div>
        {!editingId ? <p className="ia-muted">{variants.length ? "Escolha uma versão acima para ver e editar." : "Este bloco ainda não tem texto. Clique em “Novo texto”."}</p> : <div className="ct-lib-form">
          {editingId === "new" && <div className="ct-grid">
            <label><span>Vale para o rito</span><select value={rito} onChange={(event) => setRito(event.target.value as ThesisRito)}>{(Object.keys(RITO_LABEL) as ThesisRito[]).map((value) => <option key={value} value={value}>{RITO_LABEL[value]}</option>)}</select></label>
            <label><span>Empreendimento (opcional)</span><input value={empreendimento} maxLength={80} onChange={(event) => setEmpreendimento(event.target.value)} placeholder="Deixe em branco para todos" /></label>
          </div>}
          <label><span>Título</span><input value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} /></label>
          <label><span>Texto do bloco ({body.length}/{MAX_THESIS_BODY})</span><textarea ref={bodyRef} rows={14} value={body} maxLength={MAX_THESIS_BODY} onChange={(event) => setBody(event.target.value)} placeholder="Cole ou escreva o texto aprovado pelo escritório." /></label>
          <div className="ct-var-bar">
            <label><span>Inserir campo do caso</span><select value="" onChange={(event) => insertVariable(event.target.value)}><option value="">Escolher campo…</option>{FIELD_DEFS.map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}</select></label>
            {thesisVariables(body).length > 0 && <div className="ct-chips" aria-label="Campos usados">{thesisVariables(body).map((name) => <span key={name} className={FIELD_DEFS.some((field) => field.key === name) ? "" : "bad"}>{`{{${name}}}`}</span>)}</div>}
          </div>
          {unknown.length > 0 && <p className="ct-warning" role="alert">Campo desconhecido: {unknown.map((name) => `{{${name}}}`).join(", ")}. Use “Inserir campo do caso”.</p>}
          {current && (() => { const info = review?.citations.find((item) => item.key === current.key && item.scopeRito === current.scopeRito && item.scopeEmpreendimento === current.scopeEmpreendimento); return info ? <div className="ct-cite">{info.citations.length > 0 && <><strong>Citações deste bloco para conferir</strong><ul>{info.citations.map((cite, index) => <li key={index}>{cite}</li>)}</ul></>}{info.note && <small>{info.note}</small>}</div> : null; })()}
          {current && <p className="ct-note">Versão {current.version} · {current.status === "reviewed" ? `revisada${current.reviewedByName ? ` por ${current.reviewedByName}` : ""}${current.reviewedAt ? ` em ${shortDate(current.reviewedAt)}` : ""}` : "rascunho"}{current.source === "claude" ? " · rascunho vindo do Claude" : ""}</p>}
          <div className="ia-editor-actions ct-actions">
            <button type="button" className="outline" disabled={busy || !dirty || unknown.length > 0 || !body.trim()} onClick={() => void save()}><Save size={14} /> Salvar como rascunho</button>
            {current && <button type="button" className={current.status === "reviewed" ? "outline" : "primary"} disabled={busy || dirty} onClick={() => void toggleReview()}><CheckCircle2 size={15} /> {current.status === "reviewed" ? "Remover revisão" : "Marcar como revisada"}</button>}
            {current && <button type="button" className="outline" onClick={() => void showVersions()}><History size={14} /> Histórico</button>}
            {current && <button type="button" className={`ia-danger${confirmDelete ? " armed" : ""}`} disabled={busy || current.status === "reviewed"} onClick={() => void remove()} onBlur={() => setConfirmDelete(false)}><Trash2 size={14} /> {confirmDelete ? "Confirmar exclusão" : "Excluir"}</button>}
            {dirty && current && <small className="ia-muted">Salve antes de marcar como revisada. Editar uma tese revisada tira a revisão.</small>}
          </div>
          {versions && <div className="ct-history"><strong>Versões anteriores</strong>{versions.length === 0 ? <small>Ainda não há versões anteriores.</small> : <ul>{versions.map((version) => <li key={version.version}><details><summary>v{version.version} · {version.status === "reviewed" ? "revisada" : "rascunho"} · {shortDate(version.savedAt)}{version.savedByName ? ` · ${version.savedByName}` : ""}</summary><pre>{version.body}</pre></details></li>)}</ul>}</div>}
        </div>}
      </div>
    </div>}
  </section>;
}
