import { Check, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { GenerationState } from "../shared/generation";

interface TriggerState { configured: boolean; updatedAt: string | null }

function useTrigger() {
  const [state, setState] = useState<TriggerState | null>(null);
  const load = useCallback(async () => {
    try { const result = await api<TriggerState>("/api/contestation-claude"); if (typeof result?.configured === "boolean") setState(result); } catch { /* opcional */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { state, load };
}

/** Fire URL e token da tarefa na nuvem de QUEM está logado. O token é só de escrita. */
export function ClaudeTaskForm({ onSaved }: { onSaved?: () => void }) {
  const { state, load } = useTrigger();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  async function send(method: "PUT" | "DELETE") {
    setMessage("");
    try {
      await api("/api/contestation-claude", { method, body: method === "PUT" ? JSON.stringify({ url, token }) : undefined });
      setUrl(""); setToken(""); setMessage(method === "PUT" ? "Tarefa salva." : "Tarefa removida."); await load(); onSaved?.();
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível salvar."); }
  }
  if (!state) return null;
  return <div className="claude-task">
    <p><b>Minha tarefa do Claude: {state.configured ? "cadastrada" : "falta cadastrar"}.</b> Cole a Fire URL e o Token da tarefa criada na SUA conta em claude.ai/code/routines. O uso é cobrado na sua assinatura; o token é guardado cifrado e não aparece de novo.</p>
    <div className="ct-my-claude-fields">
      <input aria-label="Fire URL" placeholder="https://api.anthropic.com/v1/claude_code/routines/trig_.../fire" value={url} onChange={(event) => setUrl(event.target.value)} autoComplete="off" />
      <input aria-label="Token da tarefa" type="password" placeholder="Token" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="new-password" />
      <button type="button" className="outline" disabled={!url.trim() || !token.trim()} onClick={() => void send("PUT")}>Salvar tarefa</button>
      {state.configured && <button type="button" className="outline" onClick={() => void send("DELETE")}>Remover</button>}
    </div>
    {message && <p role="status">{message}</p>}
  </div>;
}

/** Na contestação, o cadastro só aparece para quem ainda não tem (ou quando o disparo reclamou dele). */
export function ClaudeTaskIfMissing({ error }: { error: string }) {
  const { state, load } = useTrigger();
  const complained = /Minha tarefa do Claude|recusou o token/i.test(error);
  if (!state || (state.configured && !complained)) return null;
  return <section className="ia-panel"><ClaudeTaskForm onSaved={() => void load()} /><small className="ia-muted">Administradores também alteram isso em API Hub → Claude.</small></section>;
}

const STEPS = [["queued", "Na fila"], ["reading", "Lendo documentos"], ["writing", "Redigindo a peça"], ["done", "Pronta"]] as const;

/** Linha de etapas com o que o sistema viu o Claude fazer. */
export function GenerationSteps({ state, expired }: { state: GenerationState; expired: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const failed = state.stage === "silent" || (expired && state.stage !== "done");
  const active = STEPS.findIndex(([key]) => key === (state.stage === "silent" ? "queued" : state.stage));
  const seconds = state.lastAt ? Math.max(0, Math.round((now - Date.parse(state.lastAt)) / 1000)) : null;
  return <div className="gen-steps-box">
    <ol className={`gen-steps${failed ? " failed" : ""}`} aria-label="Andamento da geração">
      {STEPS.map(([key, label], index) => {
        const done = state.stage === "done" || index < active;
        const current = !done && index === active;
        return <li key={key} className={done ? "done" : current ? "current" : ""} aria-current={current ? "step" : undefined}>
          <span>{done ? <Check size={13} /> : current && !failed ? <LoaderCircle size={13} className="spin" /> : index + 1}</span>{label}</li>;
      })}
    </ol>
    <p role="status" className="gen-detail">
      {failed ? "O Claude não deu sinal. Abra o acompanhamento: pode ter faltado cota ou a execução pode ter parado."
        : state.stage === "queued" ? "Enviado. Aguardando o Claude começar."
        : state.stage === "reading" ? `Página ${state.pagesRead} de ${state.pagesTotal}${state.current ? ` · ${state.current}` : ""}`
        : state.stage === "writing" ? "Leitura concluída. Escrever a peça leva alguns minutos."
        : "Peça recebida."}
      {!failed && state.stage !== "done" && seconds !== null && <em> · última atividade há {seconds < 90 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`}</em>}
    </p>
  </div>;
}
