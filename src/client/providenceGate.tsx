import { useEffect, useState } from "react";
import { api } from "./api";
import { ConcludeProvidenceModal, type ProvidencePayload } from "./ProvidenceModal";

/** Tarefa que pode vir de uma intimação: ao ser concluída, pede o relatório da providência. */
export interface ProvidenceTask { id: string; title: string; status: string; publicationId?: string | null; publicationCnj?: string | null }

type Pending = { task: ProvidenceTask; resolve: (concluded: boolean) => void };
let open: ((pending: Pending) => void) | null = null;

function askTaskProvidence(task: ProvidenceTask): Promise<boolean> {
  if (!open) return Promise.resolve(false);
  return new Promise((resolve) => open?.({ task, resolve }));
}

/**
 * Antes de salvar mudanças numa tarefa: se ela vem de uma intimação e está sendo concluída, abre "Concluir tarefa"
 * (o que foi feito, quando, situação, protocolo). O servidor conclui a tarefa junto com o relatório.
 * Devolve as mudanças que ainda faltam salvar (sem o status), ou null se a pessoa cancelou.
 */
export async function gateTaskCompletion<T extends Record<string, unknown>>(task: ProvidenceTask, changes: T): Promise<Partial<T> | null> {
  if (changes.status !== "done" || task.status === "done" || !task.publicationId) return changes;
  const concluded = await askTaskProvidence(task);
  if (!concluded) return null;
  const rest: Partial<T> = { ...changes };
  delete rest.status;
  return rest;
}

export function hasChanges(changes: Record<string, unknown> | null): changes is Record<string, unknown> { return Boolean(changes && Object.keys(changes).length); }

/** Monte uma vez no App: é quem mostra o modal de conclusão para qualquer tela de tarefas. */
export function ProvidenceGateHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { open = (next) => { setError(""); setPending(next); }; return () => { open = null; }; }, []);
  if (!pending) return null;
  const { task, resolve } = pending;
  function close(concluded: boolean) { resolve(concluded); setPending(null); setBusy(false); }
  async function submit(payload: ProvidencePayload) {
    setBusy(true); setError("");
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}/providence`, { method: "POST", body: JSON.stringify({ ...payload, resolved: payload.situation === "completed" }) });
      window.dispatchEvent(new Event("karrer:tasks-updated"));
      close(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível concluir a tarefa."); setBusy(false); }
  }
  return <ConcludeProvidenceModal title="Concluir tarefa" subtitle={`${task.title} · registre a providência para a intimação`} cnj={task.publicationCnj ?? null} measureHint={task.title} busy={busy} error={error} onClose={() => close(false)} onSubmit={(payload) => void submit(payload)} />;
}
