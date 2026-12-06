import { Check, CheckCircle2, Eye, EyeOff, KeyRound, LoaderCircle, Pencil, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "./api";
import { GuideBox } from "./ApiHubGuide";
import { useTrigger } from "./ClaudeTask";

/** Cartão de Secrets da tarefa do Claude de UM agente (Fire URL + token). Mesmo padrão visual dos demais secrets. */
export function ClaudeTaskCard({ endpoint, label, usedFor }: { endpoint: string; label: string; usedFor: string }) {
  const { state, load } = useTrigger(endpoint);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [visible, setVisible] = useState(false);
  const [editing, setEditing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!state) return null;
  const configured = state.configured;
  const open = editing ?? !configured;
  const tone = configured ? "ok" : "missing";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!url.trim() || !token.trim()) return;
    setBusy(true); setMessage("");
    try {
      await api(endpoint, { method: "PUT", body: JSON.stringify({ url, token }) });
      setUrl(""); setToken(""); setVisible(false); setEditing(false); setMessage("Tarefa salva."); await load();
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true); setMessage("");
    try { await api(endpoint, { method: "DELETE" }); setMessage("Tarefa removida."); setEditing(null); await load(); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível remover."); }
    finally { setBusy(false); }
  }

  return <form className={`api-hub-secret-card tone-${tone}`} onSubmit={submit} aria-label={label}>
    <header className="api-hub-secret-top">
      <div className="api-hub-secret-top-main">
        <div className="api-hub-secret-top-icon"><KeyRound size={18} /></div>
        <div className="api-hub-secret-top-text"><strong>{label}</strong><code>Fire URL + token da tarefa</code></div>
      </div>
      <div className="api-hub-secret-top-tags">
        <span className={`api-hub-secret-status-pill ${tone}`} role="status">{configured ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {configured ? "Configurado" : "Falta cadastrar"}</span>
      </div>
    </header>
    <p className="api-hub-secret-what">{usedFor}</p>
    <p className="api-hub-secret-where-line"><ShieldCheck size={13} /> <span>Copie a Fire URL e gere o token no gatilho API da tarefa em claude.ai/code/routines. O token é guardado cifrado e não aparece de novo.</span></p>
    <GuideBox link={{ label: "Abrir as tarefas do Claude", url: "https://claude.ai/code/routines" }} sections={[
      { icon: <KeyRound size={13} />, heading: "Para que serve", text: "A Fire URL é o endereço que o botão Gerar chama para iniciar a tarefa na nuvem do Claude. O token autoriza essa chamada. O uso é cobrado na assinatura de quem criou a tarefa." },
      { icon: <ShieldCheck size={13} />, heading: "Onde conseguir", steps: ["Abra claude.ai/code/routines e entre na tarefa deste agente.", "Entre na edição e abra o gatilho API (se não existir, adicione um).", "Copie a Fire URL (https://api.anthropic.com/v1/claude_code/routines/trig_…/fire).", "Clique em gerar token e copie na hora: ele só aparece uma vez. Gerar um novo invalida o antigo."] },
      { icon: <Pencil size={13} />, heading: "Como trocar", steps: ["Gere o novo token na tarefa (passo acima).", "Clique em “Alterar tarefa” aqui, cole a Fire URL e o novo token.", "Clique em Salvar."] },
      { icon: <CheckCircle2 size={13} />, heading: "Como conferir depois", text: "Abra o agente e clique em Gerar em um caso de teste: as etapas aparecem na tela e o link “Acompanhar no Claude” abre a execução." },
      { icon: <XCircle size={13} />, heading: "Se ficar errado", text: "Com token errado, o Gerar avisa “O Claude recusou o token”. Com a URL errada, avisa que a tarefa não foi encontrada. Nada se perde: basta cadastrar de novo." },
    ]} />
    {open ? <div className="api-hub-secret-editor">
      <div className="api-hub-secret-input"><input aria-label={`Fire URL · ${label}`} value={url} onChange={(event) => setUrl(event.target.value)} placeholder="Fire URL: https://api.anthropic.com/v1/claude_code/routines/trig_.../fire" autoComplete="off" /></div>
      <div className="api-hub-secret-input">
        <input aria-label={`Token · ${label}`} type={visible ? "text" : "password"} value={token} onChange={(event) => setToken(event.target.value)} placeholder="Token da tarefa" autoComplete="new-password" />
        <button type="button" onClick={() => setVisible((current) => !current)} aria-label={visible ? "Ocultar o que estou digitando" : "Mostrar o que estou digitando"}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      </div>
      <div className="api-hub-secret-editor-actions">
        <button className="primary" type="submit" disabled={busy || !url.trim() || !token.trim()}>{busy ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />} Salvar</button>
        {configured && <button className="outline" type="button" disabled={busy} onClick={() => { setEditing(false); setUrl(""); setToken(""); }}>Cancelar</button>}
      </div>
    </div> : <div className="api-hub-secret-editor-collapsed">
      <button className="outline" type="button" onClick={() => setEditing(true)}><Pencil size={13} /> Alterar tarefa</button>
      <button className="api-hub-icon-button danger" type="button" onClick={() => void remove()} disabled={busy} aria-label={`Remover ${label}`} title="Remover a tarefa cadastrada"><Trash2 size={14} /></button>
    </div>}
    {message && <small role="status">{message}</small>}
  </form>;
}
