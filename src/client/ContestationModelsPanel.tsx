import { FileText, LoaderCircle, Trash2, UploadCloud } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { openDocument } from "./initialPdf";

interface Model { id: string; name: string; size: number; createdAt: string }

/** As contestações prontas que o Claude usa como base. Só o texto é guardado. */
export function ContestationModelsPanel() {
  const [models, setModels] = useState<Model[] | null>(null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    try { const result = await api<{ models?: Model[] }>("/api/contestation-models"); setModels(Array.isArray(result?.models) ? result.models : []); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível carregar os modelos."); setModels([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function add(files: File[]) {
    const failed: string[] = [];
    for (const file of files) {
      setBusy(`Lendo ${file.name}…`);
      try {
        const opened = await openDocument(file, { smallerTextPages: true });
        let text = "";
        try { for (let number = 1; number <= opened.pages; number += 1) { setBusy(`Lendo ${file.name}: página ${number} de ${opened.pages}`); text += `${(await opened.page(number)).text}\n`; } }
        finally { opened.close(); }
        await api("/api/contestation-models", { method: "POST", body: JSON.stringify({ name: file.name.replace(/\.(pdf|docx|txt)$/i, ""), text }) });
      } catch (reason) { failed.push(`${file.name}: ${reason instanceof Error ? reason.message : "falhou"}`); }
    }
    setBusy(""); setMessage(failed.join(" · ") || "Modelos salvos."); await load();
  }
  async function remove(model: Model) {
    if (!window.confirm(`Remover o modelo "${model.name}"?`)) return;
    try { await api(`/api/contestation-models/${encodeURIComponent(model.id)}`, { method: "DELETE" }); await load(); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível remover."); }
  }

  return <section className="ia-panel" aria-label="Modelos do escritório">
    <header><div><h2><FileText size={18} /> Modelos do escritório</h2><small>As contestações prontas que o Claude usa como base para redigir. Envie PDF ou Word.</small></div></header>
    <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => input.current?.click()}>{busy ? <LoaderCircle className="spin" size={15} /> : <UploadCloud size={15} />} Adicionar modelos</button>
    <input ref={input} type="file" multiple hidden aria-label="Escolher modelos" accept=".pdf,.docx,.txt" onChange={(event) => { void add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
    {(busy || message) && <p role="status">{busy || message}</p>}
    {models === null ? <p className="ia-muted">Carregando…</p> : models.length === 0 ? <p className="ia-muted">Nenhum modelo ainda. Sem modelos o Claude não redige.</p>
      : <ul className="ia-files">{models.map((model) => <li key={model.id}><FileText size={16} /><div><strong>{model.name}</strong><small>{Math.round(model.size / 1000)} mil caracteres</small></div>
        <button type="button" onClick={() => void remove(model)} aria-label={`Remover ${model.name}`}><Trash2 size={14} /></button></li>)}</ul>}
  </section>;
}
