import { HttpError, cleanText, json, readJson } from "./http";
import { audit, messageSelect, presentMessage, type StoredMessageRow } from "./repository";
import { INBOX_ROOM } from "./realtime";
import type { AppEnv, SessionUser } from "./types";
import { deleteMessageForEveryone, editTextMessage } from "./zapi";
import { isZApiLid } from "./recipient-safety";

type Action = "edit" | "delete";

interface ActionMessage {
  id: string;
  direction: string;
  type: string;
  body: string | null;
  mediaKey: string | null;
  status: string;
  zapiMessageId: string | null;
  recipientPhone: string | null;
  instanceRef?: string;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  recipientMismatchAt: string | null;
  mutationToken: string | null;
}

const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

export function assertMessageActionAllowed(message: ActionMessage, action: Action, now = Date.now()): void {
  if (message.direction !== "outbound" || message.deletedAt) throw new HttpError("Esta mensagem não pode ser alterada.", 409);
  if (action === "edit" && message.type !== "text") throw new HttpError("Somente mensagens de texto podem ser editadas no WhatsApp.", 409);
  if (!["sent", "delivered", "read"].includes(message.status) || !message.zapiMessageId || !message.recipientPhone) {
    throw new HttpError("A mensagem não tem confirmação e destinatário original suficientes para esta ação.", 409);
  }
  if (message.recipientMismatchAt) throw new HttpError("Destinatário divergente. Verifique a mensagem no WhatsApp antes de agir.", 409);
  if (isZApiLid(message.recipientPhone)) throw new HttpError("A Z-API não confirmou esta ação para identificadores privados.", 409);
  if (message.mutationToken) throw new HttpError("Já existe uma alteração desta mensagem em andamento.", 409);
  const age = now - new Date(message.createdAt).getTime();
  if (!Number.isFinite(age) || age < 0 || age > (action === "edit" ? EDIT_WINDOW_MS : DELETE_WINDOW_MS)) {
    throw new HttpError(action === "edit" ? "O prazo de 15 minutos para editar terminou." : "O prazo de dois dias para apagar para todos terminou.", 409);
  }
}

async function loadMessage(env: AppEnv, conversationId: string, messageId: string): Promise<ActionMessage> {
  const message = await env.DB.prepare(`SELECT id, direction, type, body, media_key AS mediaKey, status,
    zapi_message_id AS zapiMessageId, recipient_phone AS recipientPhone, created_at AS createdAt,
    edited_at AS editedAt, deleted_at AS deletedAt, recipient_mismatch_at AS recipientMismatchAt, mutation_token AS mutationToken,
    zapi_instance_ref AS instanceRef
    FROM messages WHERE channel_id = ?1 AND id = ?2`).bind(conversationId, messageId).first<ActionMessage>();
  if (!message) throw new HttpError("Mensagem não encontrada nesta conversa.", 404);
  return message;
}

async function claimMessage(env: AppEnv, message: ActionMessage): Promise<string> {
  const token = crypto.randomUUID();
  const claimed = await env.DB.prepare(`UPDATE messages SET mutation_token = ?1 WHERE id = ?2
    AND mutation_token IS NULL AND deleted_at IS NULL AND recipient_mismatch_at IS NULL
    AND edited_at IS ?3`)
    .bind(token, message.id, message.editedAt).run();
  if (!claimed.meta.changes) throw new HttpError("A mensagem foi alterada por outra sessão. Atualize a conversa.", 409);
  return token;
}

async function releaseClaim(env: AppEnv, messageId: string, token: string): Promise<void> {
  await env.DB.prepare("UPDATE messages SET mutation_token = NULL WHERE id = ?1 AND mutation_token = ?2").bind(messageId, token).run();
}

/** Marca (ou desmarca) uma mensagem de GRUPO como tarefa concluída. Só existe no CRM: nada é enviado ao WhatsApp. */
export async function setMessageTaskDone(request: Request, env: AppEnv, user: SessionUser, conversationId: string, messageId: string): Promise<Response> {
  const input = await readJson<{ done?: unknown }>(request);
  if (typeof input.done !== "boolean") throw new HttpError("Informe done: true ou false.", 422);
  const row = await env.DB.prepare(`SELECT m.id, m.kind, m.deleted_at AS deletedAt, c.is_group AS isGroup
    FROM messages m JOIN conversation_channels cc ON cc.id = m.channel_id JOIN contacts c ON c.id = cc.contact_id
    WHERE m.channel_id = ?1 AND m.id = ?2`).bind(conversationId, messageId).first<{ id: string; kind: string | null; deletedAt: string | null; isGroup: number }>();
  if (!row) throw new HttpError("Mensagem não encontrada nesta conversa.", 404);
  if (!row.isGroup) throw new HttpError("Marcar tarefa concluída está disponível somente em grupos.", 409);
  if (row.deletedAt || row.kind) throw new HttpError("Esta mensagem não pode ser marcada como tarefa.", 409);
  if (input.done) {
    // Idempotente: se já estava concluída, mantém quem concluiu e quando.
    await env.DB.prepare("UPDATE messages SET task_done_at = ?1, task_done_by = ?2 WHERE id = ?3 AND task_done_at IS NULL").bind(new Date().toISOString(), user.id, messageId).run();
  } else {
    await env.DB.prepare("UPDATE messages SET task_done_at = NULL, task_done_by = NULL WHERE id = ?1").bind(messageId).run();
  }
  await audit(env, user, input.done ? "message.task_done" : "message.task_reopened", "message", messageId, { conversationId });
  return broadcastUpdated(env, conversationId, messageId);
}

async function broadcastUpdated(env: AppEnv, conversationId: string, messageId: string): Promise<Response> {
  const row = await env.DB.prepare(`${messageSelect} WHERE messages.id = ?1 AND channel_id = ?2`)
    .bind(messageId, conversationId).first<StoredMessageRow>();
  if (!row) throw new HttpError("Mensagem não encontrada nesta conversa.", 404);
  const message = presentMessage(row);
  await Promise.all([
    env.CHAT_ROOMS.getByName(conversationId).broadcast({ type: "message.updated", message }),
    env.CHAT_ROOMS.getByName(INBOX_ROOM).broadcast({ type: "conversation.updated", conversationId }),
  ]);
  return json({ message });
}

export async function editMessage(request: Request, env: AppEnv, user: SessionUser, conversationId: string, messageId: string): Promise<Response> {
  const input = await readJson<{ body?: unknown; expectedEditedAt?: unknown }>(request);
  const body = cleanText(input.body, 10_000, true)!;
  const message = await loadMessage(env, conversationId, messageId);
  assertMessageActionAllowed(message, "edit");
  if (input.expectedEditedAt !== message.editedAt) throw new HttpError("A mensagem foi alterada por outra sessão. Atualize a conversa.", 409);
  if (body === message.body) throw new HttpError("Escreva um texto diferente para editar.", 422);
  const token = await claimMessage(env, message);
  try {
    if (!message.instanceRef || message.instanceRef === "env-default") await editTextMessage(env, message.recipientPhone!, message.zapiMessageId!, body);
    else await editTextMessage(env, message.recipientPhone!, message.zapiMessageId!, body, message.instanceRef);
  } catch (reason) {
    await releaseClaim(env, message.id, token);
    throw reason;
  }
  const changed = await env.DB.prepare(`UPDATE messages SET body = ?1, edited_at = ?2, mutation_token = NULL
    WHERE id = ?3 AND mutation_token = ?4`).bind(body, new Date().toISOString(), message.id, token).run();
  if (!changed.meta.changes) throw new HttpError("A edição foi solicitada no WhatsApp, mas o CRM não conseguiu atualizar o histórico. Verifique antes de repetir.", 500);
  await audit(env, user, "message.edit", "message", message.id, { conversationId });
  return broadcastUpdated(env, conversationId, messageId);
}

export async function deleteMessage(env: AppEnv, user: SessionUser, conversationId: string, messageId: string): Promise<Response> {
  const message = await loadMessage(env, conversationId, messageId);
  assertMessageActionAllowed(message, "delete");
  const token = await claimMessage(env, message);
  try {
    if (!message.instanceRef || message.instanceRef === "env-default") await deleteMessageForEveryone(env, message.recipientPhone!, message.zapiMessageId!);
    else await deleteMessageForEveryone(env, message.recipientPhone!, message.zapiMessageId!, message.instanceRef);
  } catch (reason) {
    await releaseClaim(env, message.id, token);
    throw reason;
  }
  const changed = await env.DB.prepare(`UPDATE messages SET body = NULL, media_key = NULL, thumbnail_key = NULL,
    file_name = NULL, mime = NULL, size = NULL, duration = NULL, deleted_at = ?1, mutation_token = NULL
    WHERE id = ?2 AND mutation_token = ?3`).bind(new Date().toISOString(), message.id, token).run();
  if (!changed.meta.changes) throw new HttpError("A exclusão foi solicitada no WhatsApp, mas o CRM não conseguiu atualizar o histórico. Verifique antes de repetir.", 500);
  await audit(env, user, "message.delete_for_everyone", "message", message.id, { conversationId });
  if (message.mediaKey) await env.MEDIA.delete(message.mediaKey).catch(() => undefined);
  return broadcastUpdated(env, conversationId, messageId);
}
