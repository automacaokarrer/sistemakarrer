/**
 * Botão "Gerar": dispara a tarefa na nuvem do Claude (assinatura do escritório), que lê o caso pelo conector restrito
 * /mcp/contestacao e grava dados e minuta aqui. Só o identificador do caso é enviado no disparo.
 */
import { decryptApiHubValue, encryptApiHubValue } from "./api-hub-secrets";
import { getContestationCaseData } from "./contestation-agent";
import { HttpError, json, readJson } from "./http";
import { releaseGeneration, reserveGeneration } from "./generation-quota";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

const FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9_-]+\/fire$/;
const WAIT_MINUTES = 5;

/** Tarefa do escritório: a do administrador principal vale para todos (conta compartilhada); a da própria pessoa só se não houver a do escritório. */
async function officeTrigger(env: AppEnv, user: SessionUser): Promise<{ url: string; token: string; shared: boolean } | null> {
  const shared = await env.DB.prepare("SELECT t.url_ciphertext AS url, t.token_ciphertext AS token FROM user_claude_triggers t JOIN users u ON u.id = t.user_id WHERE u.is_owner = 1 AND u.active = 1 LIMIT 1").first<{ url: string; token: string }>();
  if (shared) return { ...shared, shared: true };
  const own = await env.DB.prepare("SELECT url_ciphertext AS url, token_ciphertext AS token FROM user_claude_triggers WHERE user_id = ?1").bind(user.id).first<{ url: string; token: string }>();
  return own ? { ...own, shared: false } : null;
}

/** Mostra se há tarefa cadastrada para quem vai gerar (nunca o endereço nem o token). */
export async function getMyTrigger(env: AppEnv, user: SessionUser): Promise<Response> {
  const row = await env.DB.prepare("SELECT t.updated_at AS updatedAt FROM user_claude_triggers t JOIN users u ON u.id = t.user_id WHERE u.is_owner = 1 AND u.active = 1 UNION ALL SELECT updated_at FROM user_claude_triggers WHERE user_id = ?1 LIMIT 1").bind(user.id).first<{ updatedAt: string }>();
  const today = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'contest_case.generate' AND actor_id = ?1 AND date(created_at, '-4 hours') = date('now', '-4 hours')").bind(user.id).first<{ n: number }>().catch(() => null);
  return json({ configured: Boolean(row), updatedAt: row?.updatedAt ?? null, today: Number(today?.n ?? 0) });
}

export async function saveMyTrigger(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ url?: unknown; token?: unknown }>(request);
  const url = typeof input.url === "string" ? input.url.trim() : "";
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!FIRE_URL.test(url)) throw new HttpError("A Fire URL deve ser o endereço de disparo copiado da tarefa (https://api.anthropic.com/v1/claude_code/routines/trig_.../fire).", 422);
  if (token.length < 20 || token.length > 500 || /\s/.test(token)) throw new HttpError("Cole o token completo, sem espaços.", 422);
  await env.DB.prepare(`INSERT INTO user_claude_triggers (user_id, url_ciphertext, token_ciphertext, updated_at) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(user_id) DO UPDATE SET url_ciphertext = excluded.url_ciphertext, token_ciphertext = excluded.token_ciphertext, updated_at = excluded.updated_at`)
    .bind(user.id, await encryptApiHubValue(env, url), await encryptApiHubValue(env, token), new Date().toISOString()).run();
  await audit(env, user, "claude_trigger.save", "user", user.id, {});
  return getMyTrigger(env, user);
}

export async function deleteMyTrigger(env: AppEnv, user: SessionUser): Promise<Response> {
  await env.DB.prepare("DELETE FROM user_claude_triggers WHERE user_id = ?1").bind(user.id).run();
  await audit(env, user, "claude_trigger.delete", "user", user.id, {});
  return getMyTrigger(env, user);
}

/** Libera o botão quando a execução acabou sem entregar a peça. Não interrompe a sessão no Claude. */
export async function cancelGeneration(env: AppEnv, user: SessionUser, caseId: string): Promise<Response> {
  // Lê o estado ANTES de limpar: sem espera em aberto não há geração a devolver. Sem esta guarda, repetir o
  // cancelamento descontava uma geração ANTIGA a cada clique, devolvendo vaga e crédito de peças já entregues.
  const before = await env.DB.prepare("SELECT generation_requested_at AS requestedAt FROM contest_cases WHERE id = ?1").bind(caseId).first<{ requestedAt: string | null }>();
  if (!before) throw new HttpError("Caso não encontrado.", 404);
  await env.DB.prepare("UPDATE contest_cases SET generation_requested_at = NULL, generation_url = NULL, status = CASE WHEN status = 'awaiting_read' THEN 'draft' ELSE status END, updated_at = datetime('now') WHERE id = ?1").bind(caseId).run();
  // A espera foi cancelada sem peça: a vaga do mês volta, porque geração que não entregou não pode contar.
  // Só a geração DESTA espera é devolvida (created_at >= o disparo), nunca uma anterior já entregue.
  if (before.requestedAt) {
    await env.DB.prepare(`UPDATE generation_usage SET discounted_at = ?1, discounted_by = ?2, discount_reason = ?3
      WHERE id = (SELECT id FROM generation_usage WHERE case_id = ?4 AND discounted_at IS NULL AND created_at >= ?5 ORDER BY created_at DESC LIMIT 1)`)
      .bind(new Date().toISOString(), user.id, "Espera cancelada sem peça", caseId, before.requestedAt).run();
  }
  await audit(env, user, "contest_case.generate_cancel", "contest_case", caseId, {});
  return json(await getContestationCaseData(env, caseId));
}

export async function generateContestation(env: AppEnv, user: SessionUser, caseId: string, send: typeof fetch = fetch): Promise<Response> {
  const row = await env.DB.prepare("SELECT id, generation_requested_at AS requestedAt FROM contest_cases WHERE id = ?1").bind(caseId).first<{ id: string; requestedAt: string | null }>();
  if (!row) throw new HttpError("Caso não encontrado.", 404);
  const files = await env.DB.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN (SELECT COUNT(*) FROM contest_case_pages p WHERE p.file_id = f.id) < f.pages THEN 1 ELSE 0 END) AS incomplete
    FROM contest_case_files f WHERE f.case_id = ?1`).bind(caseId).first<{ n: number; incomplete: number | null }>();
  if (!files?.n) throw new HttpError("Envie ao menos um documento antes de gerar.", 422);
  if (files.incomplete) throw new HttpError("Há documento que ainda não terminou de enviar. Aguarde ou envie de novo.", 422);
  // O disparo não tem proteção contra repetição: dois cliques criariam duas execuções.
  if (row.requestedAt && Date.now() - Date.parse(row.requestedAt) < WAIT_MINUTES * 60_000) throw new HttpError(`Este caso já foi enviado ao Claude há pouco. Aguarde ${WAIT_MINUTES} minutos antes de gerar de novo.`, 429);
  // Conta do escritório compartilhada: todos disparam a tarefa do administrador principal; o limite mensal vale para todos juntos.
  const own = await officeTrigger(env, user);
  if (!own) throw new HttpError("A tarefa do Claude do escritório ainda não foi cadastrada. Avise o administrador principal (API Hub → Secrets → Claude · Tarefas).", 422);
  const url = await decryptApiHubValue(env, own.url);
  const token = await decryptApiHubValue(env, own.token);
  // O token só pode ir para o endereço oficial de disparo.
  if (!FIRE_URL.test(url)) throw new HttpError("O endereço cadastrado não é um endereço de disparo do Claude.", 422);

  // Limite mensal: reserva a vaga antes do disparo (sem saldo, trava aqui, sem mexer no caso) e devolve se o disparo falhar.
  const reservation = await reserveGeneration(env, user, "contestacao", caseId);
  const stamp = new Date().toISOString();
  await env.DB.prepare("UPDATE contest_cases SET status = 'awaiting_read', generation_requested_at = ?1, generation_requested_by = ?3, generation_url = NULL, progress_json = NULL, updated_at = datetime('now') WHERE id = ?2").bind(stamp, caseId, user.id).run();
  // Partes de uma tentativa anterior não podem entrar nesta peça: a geração começa com a mesa limpa.
  await env.DB.prepare("DELETE FROM contest_piece_parts WHERE case_id = ?1").bind(caseId).run();
  const failed = async (message: string, status = 502): Promise<never> => {
    await releaseGeneration(env, reservation);
    await env.DB.prepare("UPDATE contest_cases SET generation_requested_at = NULL WHERE id = ?1").bind(caseId).run();
    throw new HttpError(message, status);
  };
  let response: Response;
  try {
    response = await send(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01", "Content-Type": "application/json" },
      body: JSON.stringify({ text: `caso: ${caseId}` }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch { return failed("Não consegui falar com o Claude. Tente de novo em instantes."); }
  if (!response.ok) {
    console.error(JSON.stringify({ event: "contestation.fire_failed", status: response.status }));
    if (response.status === 401 || response.status === 403) return failed("O Claude recusou o token. Gere um novo na tarefa e atualize em \"Minha tarefa do Claude\".", 422);
    if (response.status === 404) return failed("A tarefa não foi encontrada no Claude. Confira a Fire URL em \"Minha tarefa do Claude\".", 422);
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      const when = Number.isFinite(seconds) && seconds > 0 ? ` Libera de novo por volta das ${new Date(Date.now() + seconds * 1000).toLocaleTimeString("pt-BR", { timeZone: "America/Manaus", hour: "2-digit", minute: "2-digit" })} (Manaus).` : " Tente mais tarde.";
      return failed(`LIMITE ATINGIDO: a sua assinatura do Claude ou o limite de disparos esgotou por agora.${when}`, 429);
    }
    return failed(`O Claude respondeu com erro (${response.status}). Tente de novo em instantes.`);
  }
  const payload = await response.json().catch(() => null) as { claude_code_session_url?: unknown } | null;
  const session = typeof payload?.claude_code_session_url === "string" && payload.claude_code_session_url.startsWith("https://claude.ai/") ? payload.claude_code_session_url : null;
  await env.DB.prepare("UPDATE contest_cases SET generation_url = ?1 WHERE id = ?2").bind(session, caseId).run();
  await audit(env, user, "contest_case.generate", "contest_case", caseId, {});
  return json(await getContestationCaseData(env, caseId), { status: 202 });
}
