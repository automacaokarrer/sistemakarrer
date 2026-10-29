import { HttpError, json, readJson } from "./http";
import type { AppEnv, SessionUser } from "./types";

const MAX_DRAFT_BYTES = 200_000;

type DraftRow = { id: string; payloadJson: string; updatedAt: string };

function parsePayload(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export async function getProcessDraft(env: AppEnv, user: SessionUser): Promise<Response> {
  const row = await env.DB.prepare("SELECT id, payload_json AS payloadJson, updated_at AS updatedAt FROM process_drafts WHERE user_id = ?1")
    .bind(user.id).first<DraftRow>();
  if (!row) return json({ draft: null });
  const payload = parsePayload(row.payloadJson);
  if (!payload) {
    await clearProcessDraft(env, user.id);
    return json({ draft: null });
  }
  return json({ draft: { id: row.id, payload, updatedAt: row.updatedAt } });
}

export async function saveProcessDraft(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ payload?: unknown }>(request, MAX_DRAFT_BYTES + 10_000);
  if (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) {
    throw new HttpError("Rascunho de processo inválido.", 422);
  }
  const payloadJson = JSON.stringify(input.payload);
  if (!payloadJson || new TextEncoder().encode(payloadJson).byteLength > MAX_DRAFT_BYTES) {
    throw new HttpError("O rascunho do processo excede o limite permitido.", 413);
  }
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO process_drafts (id, user_id, payload_json, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?4)
    ON CONFLICT(user_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`)
    .bind(crypto.randomUUID(), user.id, payloadJson, now).run();
  const row = await env.DB.prepare("SELECT id, updated_at AS updatedAt FROM process_drafts WHERE user_id = ?1")
    .bind(user.id).first<{ id: string; updatedAt: string }>();
  return json({ ok: true, draftId: row?.id ?? null, updatedAt: row?.updatedAt ?? now });
}

export async function clearProcessDraft(env: AppEnv, userId: string): Promise<void> {
  await env.DB.prepare("DELETE FROM process_drafts WHERE user_id = ?1").bind(userId).run();
}

export async function deleteProcessDraft(env: AppEnv, user: SessionUser): Promise<Response> {
  await clearProcessDraft(env, user.id);
  return json({ ok: true });
}
