import { HttpError, json } from "./http";
import { getApiHubSecret } from "./api-hub-secrets";
import { SYSTEM_REPOSITORY } from "./api-hub-github";
import type { AppEnv, SessionUser } from "./types";

/** SHA-256 em hexadecimal: no banco fica só o hash da chave da máquina, nunca a chave. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameText(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return diff === 0;
}

async function logAutomation(env: AppEnv, action: string, keyId: string | null, metadata: Record<string, unknown>): Promise<void> {
  try {
    await env.DB.prepare("INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, metadata_json) VALUES (?1, NULL, ?2, 'automation_key', ?3, ?4)")
      .bind(crypto.randomUUID(), action, keyId, JSON.stringify(metadata)).run();
  } catch { /* o histórico nunca derruba a automação */ }
}

/**
 * Entrega o GITHUB_TOKEN do API Hub ao comando npm run push:github deste computador.
 * Só com a chave da máquina (cabeçalho X-Automation-Key) ativa para "git-push"; nenhum outro secret sai por aqui.
 */
export async function automationGitHubToken(request: Request, env: AppEnv): Promise<Response> {
  const presented = request.headers.get("X-Automation-Key")?.trim() ?? "";
  if (presented.length < 32) { await logAutomation(env, "automation.github_token.denied", null, { reason: "missing" }); throw new HttpError("Chave de automação ausente.", 401); }
  const hash = await sha256Hex(presented);
  const rows = await env.DB.prepare("SELECT id, key_hash AS keyHash FROM automation_keys WHERE purpose = 'git-push' AND revoked_at IS NULL").all<{ id: string; keyHash: string }>();
  const match = (rows.results ?? []).find((row) => sameText(row.keyHash, hash));
  if (!match) { await logAutomation(env, "automation.github_token.denied", null, { reason: "unknown_or_revoked" }); throw new HttpError("Chave de automação inválida ou revogada.", 401); }
  const token = await getApiHubSecret(env, "GITHUB_TOKEN");
  if (!token) throw new HttpError("Cadastre o token do GitHub no API Hub (Secrets → GitHub).", 409);
  await env.DB.prepare("UPDATE automation_keys SET last_used_at = ?1, use_count = use_count + 1 WHERE id = ?2").bind(new Date().toISOString(), match.id).run();
  await logAutomation(env, "automation.github_token.issued", match.id, { repository: SYSTEM_REPOSITORY });
  return new Response(JSON.stringify({ token, repository: SYSTEM_REPOSITORY }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

/** Situação do envio automático (sem nenhum valor de chave) para o cartão do GitHub no API Hub. */
export async function automationGitHubStatus(env: AppEnv): Promise<Response> {
  const rows = await env.DB.prepare("SELECT id, label, created_at AS createdAt, last_used_at AS lastUsedAt, use_count AS useCount FROM automation_keys WHERE purpose = 'git-push' AND revoked_at IS NULL ORDER BY created_at DESC").all<{ id: string; label: string; createdAt: string; lastUsedAt: string | null; useCount: number }>();
  return json({ keys: rows.results ?? [] });
}

/** Revoga na hora a chave de uma máquina: o próximo npm run push:github dela é recusado. */
export async function revokeAutomationKey(env: AppEnv, user: SessionUser, keyId: string): Promise<Response> {
  const result = await env.DB.prepare("UPDATE automation_keys SET revoked_at = ?1, revoked_by = ?2 WHERE id = ?3 AND revoked_at IS NULL").bind(new Date().toISOString(), user.id, keyId).run();
  if (!result.meta.changes) throw new HttpError("Chave não encontrada ou já revogada.", 404);
  await logAutomation(env, "automation.key.revoked", keyId, { by: user.id });
  return json({ ok: true });
}
