// Limite de tentativas por janela fixa, guardado no D1 (tabela rate_limits).
// Falha ABERTA de propósito: se o banco recusar a consulta, não trancamos todo mundo para fora; o erro vai para o log.

import { HttpError } from "./http";
import type { AppEnv } from "./types";

export function clientIp(request: Request): string {
  return (request.headers.get("CF-Connecting-IP") ?? request.headers.get("X-Forwarded-For")?.split(",")[0] ?? "unknown").trim().slice(0, 64) || "unknown";
}

function tooMany(windowMs: number): HttpError {
  const minutes = Math.max(1, Math.ceil(windowMs / 60_000));
  return new HttpError(`Muitas tentativas. Aguarde até ${minutes} minuto${minutes === 1 ? "" : "s"} e tente de novo.`, 429);
}

async function currentCount(env: AppEnv, key: string, windowMs: number): Promise<number> {
  const since = new Date(Date.now() - windowMs).toISOString();
  const row = await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ?1 AND window_start > ?2").bind(key, since).first<{ count: number }>();
  return Number(row?.count ?? 0);
}

/** Registra uma ocorrência (falha de login, tentativa de cadastro...) e devolve quantas já há na janela atual. */
export async function recordHit(env: AppEnv, key: string, windowMs: number): Promise<number> {
  const now = new Date();
  const since = new Date(now.getTime() - windowMs).toISOString();
  const row = await env.DB.prepare(`INSERT INTO rate_limits (key, count, window_start) VALUES (?1, 1, ?2)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN rate_limits.window_start <= ?3 THEN 1 ELSE rate_limits.count + 1 END,
      window_start = CASE WHEN rate_limits.window_start <= ?3 THEN ?2 ELSE rate_limits.window_start END
    RETURNING count`).bind(key, now.toISOString(), since).first<{ count: number }>();
  return Number(row?.count ?? 1);
}

/** Lança 429 se a chave já atingiu o limite na janela (não conta nada). */
export async function assertNotLimited(env: AppEnv, key: string, limit: number, windowMs: number): Promise<void> {
  try {
    if ((await currentCount(env, key, windowMs)) >= limit) throw tooMany(windowMs);
  } catch (reason) {
    if (reason instanceof HttpError) throw reason;
    console.error(JSON.stringify({ event: "rate_limit.check_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
}

/** Conta a tentativa e lança 429 quando passa do limite (para ações públicas: cadastro, registro de app). */
export async function consumeHit(env: AppEnv, key: string, limit: number, windowMs: number): Promise<void> {
  try {
    if ((await recordHit(env, key, windowMs)) > limit) throw tooMany(windowMs);
  } catch (reason) {
    if (reason instanceof HttpError) throw reason;
    console.error(JSON.stringify({ event: "rate_limit.consume_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
}

export async function recordFailure(env: AppEnv, key: string, windowMs: number): Promise<void> {
  try {
    await recordHit(env, key, windowMs);
    // Limpeza barata e ocasional das linhas vencidas.
    if (Math.random() < 0.05) await env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(new Date(Date.now() - 86_400_000).toISOString()).run();
  } catch (reason) {
    console.error(JSON.stringify({ event: "rate_limit.record_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
}

export async function clearHits(env: AppEnv, key: string): Promise<void> {
  try { await env.DB.prepare("DELETE FROM rate_limits WHERE key = ?1").bind(key).run(); } catch { /* sem efeito */ }
}
