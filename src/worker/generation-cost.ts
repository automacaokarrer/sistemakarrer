/**
 * Custo real de cada geração (Inicial e Contestação).
 *
 * Não existe API que devolva o consumo de uma execução da tarefa do Claude quando ela roda na assinatura
 * (conferido na documentação em 17/12/2026: nem o /fire, nem runs, nem sessions, e a Usage and Cost Analytics
 * cobre só organização do Console/Enterprise). O que existe é o arquivo de sessão do próprio Claude Code, que
 * grava o usage de cada mensagem. Por isso a própria tarefa soma esse arquivo e reporta aqui pela ferramenta
 * registrar_consumo. Sem reporte, a geração fica sem medição — nunca estimada, para não virar número inventado.
 *
 * O raciocínio (thinking) já está DENTRO da saída: entra como informação, não soma no preço.
 */
import { HttpError } from "./http";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

export interface TokenPrices {
  /** Centavos de dólar por MILHÃO de tokens. */
  inputCents: number;
  cacheWriteCents: number;
  cacheReadCents: number;
  outputCents: number;
  /** Câmbio em centavos de real por dólar (540 = R$ 5,40). */
  usdBrlCents: number;
}

export const DEFAULT_PRICES: TokenPrices = { inputCents: 400, cacheWriteCents: 500, cacheReadCents: 20, outputCents: 2_000, usdBrlCents: 540 };

export interface GenerationUsage {
  model: string | null;
  inputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  partial: boolean;
}

const MAX_TOKENS = 2_000_000_000;

export async function loadPrices(env: AppEnv): Promise<TokenPrices> {
  const row = await env.DB.prepare(`SELECT price_input_cents AS inputCents, price_cache_write_cents AS cacheWriteCents,
      price_cache_read_cents AS cacheReadCents, price_output_cents AS outputCents, usd_brl_cents AS usdBrlCents
    FROM generation_billing WHERE id = 1`).first<TokenPrices>().catch(() => null);
  return row ?? DEFAULT_PRICES;
}

/** Custo em micro-dólares. Preço é por milhão de tokens, em centavos: tokens * centavos / 100 = micro-dólares. */
export function costMicros(usage: GenerationUsage, prices: TokenPrices): number {
  const parts =
    usage.inputTokens * prices.inputCents +
    usage.cacheWriteTokens * prices.cacheWriteCents +
    usage.cacheReadTokens * prices.cacheReadCents +
    usage.outputTokens * prices.outputCents;
  return Math.round(parts / 100);
}

function count(value: unknown, label: string): number {
  if (value === undefined || value === null || value === "") return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > MAX_TOKENS) throw new HttpError(`${label}: informe o número de tokens lido do arquivo de sessão (0 ou mais).`, 422);
  return Math.round(n);
}

export function parseUsage(args: Record<string, unknown>): GenerationUsage {
  const usage: GenerationUsage = {
    model: typeof args.modelo === "string" && args.modelo.trim() ? args.modelo.trim().slice(0, 80) : null,
    inputTokens: count(args.entrada, "entrada"),
    cacheWriteTokens: count(args.cache_gravado, "cache_gravado"),
    cacheReadTokens: count(args.cache_lido, "cache_lido"),
    outputTokens: count(args.saida, "saida"),
    thinkingTokens: count(args.raciocinio, "raciocinio"),
    partial: args.parcial !== false,
  };
  if (!usage.inputTokens && !usage.cacheWriteTokens && !usage.cacheReadTokens && !usage.outputTokens) {
    throw new HttpError("Nenhum token informado. Some o usage do seu arquivo de sessão antes de registrar; se não conseguir ler o arquivo, não chame esta ferramenta.", 422);
  }
  // O raciocínio é parte da saída: não pode ser maior que ela.
  if (usage.thinkingTokens > usage.outputTokens) usage.thinkingTokens = usage.outputTokens;
  return usage;
}

/** A tarefa reporta o próprio consumo depois de gravar a peça. Vincula à última geração registrada do caso. */
export async function mcpRecordUsage(env: AppEnv, user: SessionUser, args: Record<string, unknown>): Promise<unknown> {
  const caseId = typeof args.caso_id === "string" ? args.caso_id.trim() : "";
  if (!caseId) throw new HttpError("Informe o caso_id da geração.", 422);
  const row = await env.DB.prepare("SELECT id, agent, measured_at AS measuredAt FROM generation_usage WHERE case_id = ?1 ORDER BY created_at DESC LIMIT 1")
    .bind(caseId).first<{ id: string; agent: string; measuredAt: string | null }>();
  if (!row) throw new HttpError("Não encontrei a geração deste caso para registrar o consumo.", 404);
  const usage = parseUsage(args);
  const prices = await loadPrices(env);
  const micros = costMicros(usage, prices);
  await env.DB.prepare(`UPDATE generation_usage SET model = ?1, input_tokens = ?2, cache_write_tokens = ?3, cache_read_tokens = ?4,
      output_tokens = ?5, thinking_tokens = ?6, cost_usd_micros = ?7, measured_at = ?8, partial = ?9 WHERE id = ?10`)
    .bind(usage.model, usage.inputTokens, usage.cacheWriteTokens, usage.cacheReadTokens, usage.outputTokens, usage.thinkingTokens,
      micros, new Date().toISOString(), usage.partial ? 1 : 0, row.id).run();
  await audit(env, user, "generation_usage.measure", "generation_usage", row.id, { tokens: usage.inputTokens + usage.cacheWriteTokens + usage.cacheReadTokens + usage.outputTokens, costUsdMicros: micros });
  const usd = micros / 1_000_000;
  return {
    ok: true,
    registrado: row.measuredAt ? "medição atualizada" : "medição gravada",
    custo_usd: Number(usd.toFixed(4)),
    custo_brl: Number((usd * prices.usdBrlCents / 100).toFixed(4)),
    observacao: usage.partial ? "Registrado como parcial: o último turno não entra na conta." : null,
  };
}

export interface UsageStats {
  measured: number;
  unmeasured: number;
  /** Gerações que não contaram no limite, mas cujo custo saiu do bolso do mesmo jeito. */
  discounted: number;
  tokens: { input: number; cacheWrite: number; cacheRead: number; output: number; thinking: number; total: number };
  costUsd: number;
  costBrl: number;
  perPieceBrl: { average: number; min: number; max: number } | null;
}

/** Resumo do período: quanto custou, quanto custa cada peça e quantas peças cabem num crédito. */
export async function usageStats(env: AppEnv, period: string, prices: TokenPrices): Promise<UsageStats> {
  const row = await env.DB.prepare(`SELECT
      COUNT(measured_at) AS measured,
      SUM(CASE WHEN measured_at IS NULL THEN 1 ELSE 0 END) AS unmeasured,
      SUM(CASE WHEN discounted_at IS NOT NULL THEN 1 ELSE 0 END) AS discounted,
      COALESCE(SUM(input_tokens), 0) AS input, COALESCE(SUM(cache_write_tokens), 0) AS cacheWrite,
      COALESCE(SUM(cache_read_tokens), 0) AS cacheRead, COALESCE(SUM(output_tokens), 0) AS output,
      COALESCE(SUM(thinking_tokens), 0) AS thinking, COALESCE(SUM(cost_usd_micros), 0) AS micros,
      AVG(cost_usd_micros) AS avgMicros, MIN(cost_usd_micros) AS minMicros, MAX(cost_usd_micros) AS maxMicros
    FROM generation_usage WHERE period = ?1`).bind(period)
    .first<{ measured: number; unmeasured: number; discounted: number; input: number; cacheWrite: number; cacheRead: number; output: number; thinking: number; micros: number; avgMicros: number | null; minMicros: number | null; maxMicros: number | null }>();
  const brl = (micros: number) => Number((micros / 1_000_000 * prices.usdBrlCents / 100).toFixed(2));
  const measured = Number(row?.measured ?? 0);
  return {
    measured,
    unmeasured: Number(row?.unmeasured ?? 0),
    discounted: Number(row?.discounted ?? 0),
    tokens: {
      input: Number(row?.input ?? 0), cacheWrite: Number(row?.cacheWrite ?? 0), cacheRead: Number(row?.cacheRead ?? 0),
      output: Number(row?.output ?? 0), thinking: Number(row?.thinking ?? 0),
      total: Number(row?.input ?? 0) + Number(row?.cacheWrite ?? 0) + Number(row?.cacheRead ?? 0) + Number(row?.output ?? 0),
    },
    costUsd: Number((Number(row?.micros ?? 0) / 1_000_000).toFixed(4)),
    costBrl: brl(Number(row?.micros ?? 0)),
    perPieceBrl: measured ? { average: brl(Number(row?.avgMicros ?? 0)), min: brl(Number(row?.minMicros ?? 0)), max: brl(Number(row?.maxMicros ?? 0)) } : null,
  };
}

/** Custo medido de um caso, para a tela do agente mostrar a peça que acabou de sair. */
export async function caseCost(env: AppEnv, caseId: string): Promise<{ costBrl: number; costUsd: number; tokens: number; partial: boolean; measuredAt: string } | null> {
  const row = await env.DB.prepare(`SELECT cost_usd_micros AS micros, measured_at AS measuredAt, partial,
      COALESCE(input_tokens,0) + COALESCE(cache_write_tokens,0) + COALESCE(cache_read_tokens,0) + COALESCE(output_tokens,0) AS tokens
    FROM generation_usage WHERE case_id = ?1 AND measured_at IS NOT NULL ORDER BY created_at DESC LIMIT 1`)
    .bind(caseId).first<{ micros: number; measuredAt: string; partial: number; tokens: number }>().catch(() => null);
  if (!row) return null;
  const prices = await loadPrices(env);
  const usd = Number(row.micros ?? 0) / 1_000_000;
  return { costUsd: Number(usd.toFixed(4)), costBrl: Number((usd * prices.usdBrlCents / 100).toFixed(2)), tokens: Number(row.tokens ?? 0), partial: row.partial === 1, measuredAt: row.measuredAt };
}
