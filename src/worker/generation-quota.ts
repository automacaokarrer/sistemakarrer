/**
 * Cota mensal de gerações por agente (75 iniciais + 50 contestações) e CARTEIRA DE CRÉDITO paga por Pix.
 * A cota renova todo mês. O crédito comprado NÃO expira, é uma carteira única que vale para os dois agentes
 * (7 créditos por peça, R$ 1,50 o crédito): acabou a cota do agente, a peça passa a sair da carteira.
 * Conta cada "Gerar" ACEITO pelo Claude: a vaga é reservada antes do disparo e devolvida se o disparo falhar.
 * Passou do limite, o Gerar trava até haver crédito: o usuário avisa o administrador, que define o pacote e o valor,
 * e confirma o Pix recebido; a confirmação libera as gerações extras.
 */
import { HttpError, json, readJson } from "./http";
import { manausDate } from "./publications";
import { audit } from "./repository";
import { getApiHubSecret } from "./api-hub-secrets";
import { loadPrices, usageStats } from "./generation-cost";
import { sendText } from "./zapi";
import type { AppEnv, SessionUser } from "./types";

export type GenerationAgent = "inicial" | "contestacao" | "assessoria";

interface Billing { monthlyLimit: number; pixKey: string | null; pixHolder: string | null; defaultUnits: number; defaultAmountCents: number | null; limitInicial: number | null; limitContestacao: number | null; limitAssessoria: number | null; creditPriceCents: number; creditsPerGeneration: number }
interface OrderRow { id: string; status: "requested" | "awaiting_payment" | "paid" | "cancelled"; requestedBy: string | null; requestedByName: string | null; requestedAt: string; units: number | null; credits: number | null; amountCents: number | null; quotedAt: string | null; paidAt: string | null; notes: string | null; agent: GenerationAgent | null }

export const QUOTA_PREFIX = "LIMITE DE GERAÇÕES";

export function currentPeriod(date: Date = new Date()): string { return manausDate(date).slice(0, 7); }

async function billing(env: AppEnv): Promise<Billing> {
  const row = await env.DB.prepare(`SELECT monthly_limit AS monthlyLimit, pix_key AS pixKey, pix_holder AS pixHolder, default_units AS defaultUnits,
      default_amount_cents AS defaultAmountCents, monthly_limit_inicial AS limitInicial, monthly_limit_contestacao AS limitContestacao,
      monthly_limit_assessoria AS limitAssessoria,
      credit_price_cents AS creditPriceCents, credits_per_generation AS creditsPerGeneration
    FROM generation_billing WHERE id = 1`).first<Billing>();
  const settings = row ?? { monthlyLimit: 125, pixKey: null, pixHolder: null, defaultUnits: 70, defaultAmountCents: null, limitInicial: 75, limitContestacao: 50, limitAssessoria: 60, creditPriceCents: 150, creditsPerGeneration: 7 };
  // Nunca deixar o preço por geração em zero: dividir por ele é o que diz quantas peças o crédito paga.
  return { ...settings, creditsPerGeneration: settings.creditsPerGeneration > 0 ? settings.creditsPerGeneration : 7, creditPriceCents: settings.creditPriceCents > 0 ? settings.creditPriceCents : 150 };
}

const ORDER_SELECT = `SELECT o.id, o.status, o.requested_by AS requestedBy, u.name AS requestedByName, o.requested_at AS requestedAt, o.units, o.credits, o.amount_cents AS amountCents, o.quoted_at AS quotedAt, o.paid_at AS paidAt, o.notes, o.agent
  FROM generation_credit_orders o LEFT JOIN users u ON u.id = o.requested_by`;

async function openOrder(env: AppEnv): Promise<OrderRow | null> {
  return env.DB.prepare(`${ORDER_SELECT} WHERE o.status IN ('requested', 'awaiting_payment') ORDER BY o.requested_at DESC LIMIT 1`).first<OrderRow>();
}

export async function quotaStatus(env: AppEnv, includePix = true) {
  const period = currentPeriod();
  const settings = await billing(env);
  const usedRows = await env.DB.prepare("SELECT source, COUNT(*) AS n FROM generation_usage WHERE period = ?1 AND discounted_at IS NULL GROUP BY source").bind(period).all<{ source: string; n: number }>();
  const usedMonthly = Number((usedRows.results ?? []).find((row) => row.source === "monthly")?.n ?? 0);
  const usedCreditMonth = Number((usedRows.results ?? []).find((row) => row.source === "credit")?.n ?? 0);
  // CARTEIRA ÚNICA: o crédito comprado vale para os dois agentes e o cliente escolhe onde gastar.
  // O saldo é contado em CRÉDITOS; cada geração tira `creditsPerGeneration` (7) da carteira.
  // O gasto sai de credits_spent, gravado na própria geração, para mudar o preço do crédito não reescrever o passado.
  const granted = await env.DB.prepare("SELECT COALESCE(SUM(COALESCE(credits, units * ?1, 0)), 0) AS n FROM generation_credit_orders WHERE status = 'paid'")
    .bind(settings.creditsPerGeneration).first<{ n: number }>();
  const spent = await env.DB.prepare("SELECT COALESCE(SUM(credits_spent), 0) AS n FROM generation_usage WHERE source = 'credit' AND discounted_at IS NULL").first<{ n: number }>();
  const creditBalance = Math.max(0, Number(granted?.n ?? 0) - Number(spent?.n ?? 0));
  // Quantas peças o saldo ainda paga: é isso que a tela mostra e o que trava o Gerar.
  const creditGenerations = Math.floor(creditBalance / settings.creditsPerGeneration);
  const monthlyRemaining = Math.max(0, settings.monthlyLimit - usedMonthly);
  const remaining = monthlyRemaining + creditGenerations;
  // Cota incluída por agente (75 iniciais, 50 contestações): é ela que renova todo mês. O crédito não expira.
  // Separado por origem de propósito: a VAGA da cota só é consumida por geração 'monthly'. Contar as pagas com
  // crédito junto fazia a vaga não voltar quando o administrador descontava uma peça, e fazia subir a cota não
  // liberar nada (as peças já pagas em crédito comiam as vagas novas).
  const perAgentRows = await env.DB.prepare("SELECT agent, source, COUNT(*) AS n FROM generation_usage WHERE period = ?1 AND discounted_at IS NULL GROUP BY agent, source").bind(period).all<{ agent: string; source: string; n: number }>();
  const countBy = (name: GenerationAgent, source?: string): number => (perAgentRows.results ?? [])
    .filter((row) => row.agent === name && (source === undefined || row.source === source))
    .reduce((sum, row) => sum + Number(row.n ?? 0), 0);
  const agents = (["inicial", "contestacao", "assessoria"] as const).map((name) => {
    const limit = name === "inicial" ? settings.limitInicial : name === "assessoria" ? settings.limitAssessoria : settings.limitContestacao;
    const used = countBy(name);                    // tudo que o agente gerou no mês: é o que a tela mostra
    const usedQuota = countBy(name, "monthly");    // só o que consumiu vaga da cota: é o que decide o bloqueio
    const free = limit === null ? null : Math.max(0, limit - usedQuota);
    // A carteira é a mesma para os dois: acabou a cota deste agente, o crédito comprado continua valendo aqui.
    return { agent: name, limit, used, usedQuota, credit: creditGenerations, remaining: free === null ? null : free + creditGenerations, blocked: limit !== null && free === 0 && creditGenerations === 0 };
  });
  const order = await openOrder(env);
  return {
    period, limit: settings.monthlyLimit, used: usedMonthly + usedCreditMonth, usedMonthly, usedCreditMonth, monthlyRemaining,
    creditBalance, creditGenerations, creditsPerGeneration: settings.creditsPerGeneration, creditPriceCents: settings.creditPriceCents,
    remaining, blocked: remaining <= 0, low: remaining > 0 && remaining <= 10,
    agents,
    packages: await listPackages(env),
    order: order ? { id: order.id, status: order.status, requestedAt: order.requestedAt, requestedByName: order.requestedByName, units: order.units, credits: order.credits, amountCents: order.amountCents, agent: order.agent } : null,
    // A chave Pix só aparece para quem precisa pagar: depois que o administrador definiu o pacote e o valor.
    pix: includePix && order?.status === "awaiting_payment" && settings.pixKey ? { key: settings.pixKey, holder: settings.pixHolder } : null,
  };
}

/** Reserva uma vaga antes de disparar o Claude. Sem saldo, trava com a mensagem que a tela reconhece. */
export async function reserveGeneration(env: AppEnv, user: SessionUser, agent: GenerationAgent, caseId: string): Promise<string> {
  const status = await quotaStatus(env, false);
  const own = status.agents.find((item) => item.agent === agent);
  const label = agent === "inicial" ? "Inicial" : agent === "assessoria" ? "análise da Assessoria" : "Contestação";
  // O teto do próprio agente vale mesmo havendo saldo no limite geral: é o que segura o custo de quem gera caro.
  if (own?.blocked) throw new HttpError(`${QUOTA_PREFIX} ATINGIDO: o limite de ${own.limit} gerações mensais da ${label} acabou. Peça ao administrador para ajustar o limite ou liberar crédito.`, 402);
  if (status.blocked) throw new HttpError(`${QUOTA_PREFIX} ATINGIDO: o limite de ${status.limit} gerações do mês acabou e não há crédito extra. Peça mais crédito ao administrador para continuar.`, 402);
  const id = crypto.randomUUID();
  // Enquanto houver vaga do mês para este agente, gasta a vaga; só depois a geração passa a consumir a carteira.
  const freeLeft = own ? (own.limit === null ? status.monthlyRemaining : Math.max(0, own.limit - own.usedQuota)) : status.monthlyRemaining;
  const onCredit = freeLeft <= 0;
  // Quanto saiu da carteira fica gravado aqui: devolver a geração (ou tirá-la da conta) devolve exatamente isso.
  await env.DB.prepare("INSERT INTO generation_usage (id, agent, case_id, user_id, source, period, credits_spent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(id, agent, caseId, user.id, onCredit ? "credit" : "monthly", status.period, onCredit ? status.creditsPerGeneration : 0).run();
  return id;
}

/** O disparo não chegou ao Claude: devolve a vaga. */
export async function releaseGeneration(env: AppEnv, id: string | null): Promise<void> {
  if (id) await env.DB.prepare("DELETE FROM generation_usage WHERE id = ?1").bind(id).run().catch(() => undefined);
}

export async function getQuota(env: AppEnv): Promise<Response> { return json(await quotaStatus(env)); }

async function adminPhone(env: AppEnv): Promise<string | null> {
  const [own, thiago] = await Promise.all([getApiHubSecret(env, "ADMIN_WHATSAPP_PHONE"), getApiHubSecret(env, "THIAGO_WHATSAPP_PHONE")]);
  return own || thiago || null;
}

/** O usuário avisa que o crédito acabou: cria (ou reaproveita) o pedido e manda WhatsApp ao administrador. */
export async function requestCredit(env: AppEnv, user: SessionUser, ctx?: ExecutionContext, send: typeof sendText = sendText): Promise<Response> {
  let order = await openOrder(env);
  if (!order) {
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO generation_credit_orders (id, requested_by) VALUES (?1, ?2)").bind(id, user.id).run();
    await audit(env, user, "generation_credit.request", "generation_credit_order", id, {});
    order = (await env.DB.prepare(`${ORDER_SELECT} WHERE o.id = ?1`).bind(id).first<OrderRow>())!;
  }
  const status = await quotaStatus(env);
  // Não repete o aviso em menos de 1 hora para o mesmo pedido.
  const row = await env.DB.prepare("SELECT notified_at AS at FROM generation_credit_orders WHERE id = ?1").bind(order.id).first<{ at: string | null }>();
  const recently = row?.at && Date.now() - Date.parse(row.at) < 3_600_000;
  let notified = Boolean(recently);
  if (!recently) {
    const phone = await adminPhone(env);
    if (phone) {
      const text = `*Karrer · crédito de gerações*\n${user.name} avisou que o limite de ${status.limit} gerações de ${status.period.split("-").reverse().join("/")} acabou (usadas: ${status.used}).\nPara liberar mais: abra o API Hub → Créditos, defina o pacote e o valor, e confirme o Pix quando cair.`;
      const work = send(env, phone, text).then(async () => { await env.DB.prepare("UPDATE generation_credit_orders SET notified_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), order!.id).run(); }).catch((reason) => console.error(JSON.stringify({ event: "generation_credit.notify_failed", reason: reason instanceof Error ? reason.message : "unknown" })));
      if (ctx) ctx.waitUntil(work); else await work;
      notified = true;
    }
  }
  return json({ ...status, notified }, { status: 201 });
}

// ---------------------------------------------------------------- administrador

function money(value: unknown, label: string): number {
  const cents = Number(value);
  if (!Number.isInteger(cents) || cents < 100 || cents > 100_000_000) throw new HttpError(`${label}: informe um valor válido (em centavos, mínimo R$ 1,00).`, 422);
  return cents;
}
function units(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 100_000) throw new HttpError("Informe a quantidade de gerações (1 a 100.000).", 422);
  return n;
}
/** Crédito é a unidade que o cliente compra: 7 créditos pagam uma peça. */
function credits(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new HttpError("Informe a quantidade de créditos (1 a 1.000.000).", 422);
  return n;
}

export async function adminOverview(env: AppEnv): Promise<Response> {
  const period = currentPeriod();
  const settings = await billing(env);
  const orders = (await env.DB.prepare(`${ORDER_SELECT} ORDER BY o.requested_at DESC LIMIT 40`).all<OrderRow>()).results ?? [];
  const byAgent = (await env.DB.prepare("SELECT agent, COUNT(*) AS n FROM generation_usage WHERE period = ?1 AND discounted_at IS NULL GROUP BY agent").bind(period).all<{ agent: string; n: number }>()).results ?? [];
  const byUser = (await env.DB.prepare("SELECT COALESCE(u.name, 'Sem usuário') AS name, COUNT(*) AS n FROM generation_usage g LEFT JOIN users u ON u.id = g.user_id WHERE g.period = ?1 AND g.discounted_at IS NULL GROUP BY g.user_id ORDER BY n DESC LIMIT 10").bind(period).all<{ name: string; n: number }>()).results ?? [];
  const prices = await loadPrices(env);
  const usage = await usageStats(env, period, prices);
  const recent = (await env.DB.prepare(`SELECT g.id, g.agent, g.created_at AS createdAt, g.cost_usd_micros AS costMicros, g.measured_at AS measuredAt,
      g.discounted_at AS discountedAt, g.discount_reason AS discountReason, COALESCE(c.title, i.title) AS caseTitle
    FROM generation_usage g LEFT JOIN contest_cases c ON c.id = g.case_id LEFT JOIN initial_cases i ON i.id = g.case_id
    ORDER BY g.created_at DESC LIMIT 15`).all()).results ?? [];
  return json({ status: await quotaStatus(env), settings, orders, byAgent, byUser, prices, usage, recent, packages: await listPackages(env, false) });
}

export async function saveBilling(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ monthlyLimit?: unknown; pixKey?: unknown; pixHolder?: unknown; defaultUnits?: unknown; defaultAmountCents?: unknown; priceInputCents?: unknown; priceCacheWriteCents?: unknown; priceCacheReadCents?: unknown; priceOutputCents?: unknown; usdBrlCents?: unknown; limitInicial?: unknown; limitContestacao?: unknown; limitAssessoria?: unknown; creditPriceCents?: unknown; creditsPerGeneration?: unknown }>(request);
  const limit = Number(input.monthlyLimit);
  if (!Number.isInteger(limit) || limit < 0 || limit > 100_000) throw new HttpError("Informe o limite mensal (0 a 100.000).", 422);
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "") || null;
  const amount = input.defaultAmountCents === null || input.defaultAmountCents === undefined || input.defaultAmountCents === "" ? null : money(input.defaultAmountCents, "Valor padrão");
  // Preços em centavos de dólar por milhão de tokens e câmbio em centavos por dólar: o administrador atualiza quando mudarem.
  const price = (value: unknown, label: string, fallback: number): number => {
    if (value === null || value === undefined || value === "") return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new HttpError(`${label}: informe o preço em centavos de dólar por milhão de tokens.`, 422);
    return n;
  };
  // Limite por agente: em branco volta ao comportamento de um limite só para os dois somados.
  const agentLimit = (value: unknown, label: string): number | null => {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 100_000) throw new HttpError(`${label}: informe de 0 a 100.000, ou deixe em branco.`, 422);
    return n;
  };
  const current = await loadPrices(env);
  const rate = Number(input.usdBrlCents ?? current.usdBrlCents);
  if (!Number.isInteger(rate) || rate < 1 || rate > 100_000) throw new HttpError("Câmbio: informe quantos centavos de real vale um dólar (540 = R$ 5,40).", 422);
  // Preço do crédito e quantos créditos uma peça consome: é daqui que sai a estimativa de peças que o cliente vê.
  const now = await billing(env);
  const creditPrice = input.creditPriceCents === null || input.creditPriceCents === undefined || input.creditPriceCents === "" ? now.creditPriceCents : money(input.creditPriceCents, "Preço do crédito");
  const perGeneration = input.creditsPerGeneration === null || input.creditsPerGeneration === undefined || input.creditsPerGeneration === "" ? now.creditsPerGeneration : credits(input.creditsPerGeneration);
  await env.DB.prepare(`UPDATE generation_billing SET monthly_limit = ?1, pix_key = ?2, pix_holder = ?3, default_units = ?4, default_amount_cents = ?5, updated_at = ?6,
      price_input_cents = ?7, price_cache_write_cents = ?8, price_cache_read_cents = ?9, price_output_cents = ?10, usd_brl_cents = ?11,
      monthly_limit_inicial = ?12, monthly_limit_contestacao = ?13, credit_price_cents = ?14, credits_per_generation = ?15,
      monthly_limit_assessoria = ?16 WHERE id = 1`)
    .bind(limit, text(input.pixKey, 300), text(input.pixHolder, 120), units(input.defaultUnits ?? 70), amount, new Date().toISOString(),
      price(input.priceInputCents, "Preço de entrada", current.inputCents), price(input.priceCacheWriteCents, "Preço de cache gravado", current.cacheWriteCents),
      price(input.priceCacheReadCents, "Preço de cache lido", current.cacheReadCents), price(input.priceOutputCents, "Preço de saída", current.outputCents), rate,
      agentLimit(input.limitInicial, "Limite da Inicial"), agentLimit(input.limitContestacao, "Limite da Contestação"), creditPrice, perGeneration,
      agentLimit(input.limitAssessoria, "Limite da Assessoria")).run();
  await audit(env, user, "generation_billing.save", "generation_billing", "1", { monthlyLimit: limit });
  return adminOverview(env);
}

async function loadOrder(env: AppEnv, id: string): Promise<OrderRow> {
  const order = await env.DB.prepare(`${ORDER_SELECT} WHERE o.id = ?1`).bind(id).first<OrderRow>();
  if (!order) throw new HttpError("Pedido não encontrado.", 404);
  return order;
}

/** O administrador define o pacote e o valor: o usuário passa a ver o Pix para pagar. */
export async function quoteOrder(request: Request, env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const input = await readJson<{ credits?: unknown; amountCents?: unknown; notes?: unknown }>(request);
  const order = await loadOrder(env, id);
  if (order.status !== "requested" && order.status !== "awaiting_payment") throw new HttpError("Este pedido já foi encerrado.", 409);
  if (!(await billing(env)).pixKey) throw new HttpError("Cadastre a chave Pix em Créditos antes de enviar a cobrança.", 422);
  await env.DB.prepare("UPDATE generation_credit_orders SET status = 'awaiting_payment', credits = ?1, amount_cents = ?2, quoted_at = ?3, notes = ?4 WHERE id = ?5")
    .bind(credits(input.credits), money(input.amountCents, "Valor"), new Date().toISOString(), typeof input.notes === "string" ? input.notes.trim().slice(0, 300) || null : null, id).run();
  await audit(env, user, "generation_credit.quote", "generation_credit_order", id, {});
  return adminOverview(env);
}

/** Pix recebido: confirma e libera as gerações do pacote. */
export async function markOrderPaid(env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const order = await loadOrder(env, id);
  if (order.status !== "awaiting_payment" || !order.credits) throw new HttpError("Defina o pacote e o valor antes de confirmar o pagamento.", 409);
  await env.DB.prepare("UPDATE generation_credit_orders SET status = 'paid', paid_at = ?1, confirmed_by = ?2 WHERE id = ?3").bind(new Date().toISOString(), user.id, id).run();
  await audit(env, user, "generation_credit.paid", "generation_credit_order", id, { credits: order.credits, amountCents: order.amountCents });
  return adminOverview(env);
}

export async function cancelOrder(env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const order = await loadOrder(env, id);
  if (order.status === "paid" || order.status === "cancelled") throw new HttpError("Este pedido já foi encerrado.", 409);
  await env.DB.prepare("UPDATE generation_credit_orders SET status = 'cancelled' WHERE id = ?1").bind(id).run();
  await audit(env, user, "generation_credit.cancel", "generation_credit_order", id, {});
  return adminOverview(env);
}

/** Liberação direta (Pix recebido sem pedido, cortesia): já nasce paga. */
export async function grantCredit(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ credits?: unknown; amountCents?: unknown; notes?: unknown }>(request);
  const id = crypto.randomUUID();
  const amount = input.amountCents === null || input.amountCents === undefined || input.amountCents === "" ? null : money(input.amountCents, "Valor");
  await env.DB.prepare("INSERT INTO generation_credit_orders (id, status, requested_by, credits, amount_cents, quoted_at, paid_at, confirmed_by, notes) VALUES (?1, 'paid', ?2, ?3, ?4, ?5, ?5, ?2, ?6)")
    .bind(id, user.id, credits(input.credits), amount, new Date().toISOString(), typeof input.notes === "string" ? input.notes.trim().slice(0, 300) || "Liberação manual" : "Liberação manual").run();
  await audit(env, user, "generation_credit.grant", "generation_credit_order", id, {});
  return adminOverview(env);
}

/**
 * Geração que não entregou peça boa não consome vaga do mês. O custo em dinheiro continua contado,
 * porque os tokens foram gastos de qualquer forma: quem decide é o administrador, caso a caso.
 */
export async function discountGeneration(request: Request, env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const input = await readJson<{ discount?: unknown; reason?: unknown }>(request);
  const row = await env.DB.prepare("SELECT id, discounted_at AS discountedAt FROM generation_usage WHERE id = ?1").bind(id).first<{ id: string; discountedAt: string | null }>();
  if (!row) throw new HttpError("Geração não encontrada.", 404);
  const discount = input.discount !== false;
  if (discount) {
    const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim().slice(0, 300) : "Peça gerada fora do padrão";
    await env.DB.prepare("UPDATE generation_usage SET discounted_at = ?1, discounted_by = ?2, discount_reason = ?3 WHERE id = ?4")
      .bind(new Date().toISOString(), user.id, reason, id).run();
  } else {
    await env.DB.prepare("UPDATE generation_usage SET discounted_at = NULL, discounted_by = NULL, discount_reason = NULL WHERE id = ?1").bind(id).run();
  }
  await audit(env, user, discount ? "generation_usage.discount" : "generation_usage.discount_undo", "generation_usage", id, {});
  return adminOverview(env);
}

// ---------------------------------------------------------------- pacotes de crédito

export interface CreditPackage { id: string; credits: number; amountCents: number; position: number; active: number }

/** O que o cliente vê: quantos créditos o pacote dá, quanto custa e quantas peças aquilo gera. Nunca o custo. */
export async function listPackages(env: AppEnv, onlyActive = true): Promise<CreditPackage[]> {
  const rows = await env.DB.prepare(`SELECT id, credits, amount_cents AS amountCents, position, active
    FROM generation_credit_packages ${onlyActive ? "WHERE active = 1" : ""} ORDER BY position`).all<CreditPackage>();
  return rows.results ?? [];
}

/** O cliente escolheu um pacote: cria o pedido e avisa o administrador, que confirma e envia o Pix. */
export async function requestPackage(request: Request, env: AppEnv, user: SessionUser, ctx?: ExecutionContext, send: typeof sendText = sendText): Promise<Response> {
  const input = await readJson<{ packageId?: unknown }>(request);
  const id = typeof input.packageId === "string" ? input.packageId : "";
  const pack = (await listPackages(env)).find((item) => item.id === id);
  if (!pack) throw new HttpError("Pacote não encontrado.", 404);
  const existing = await openOrder(env);
  if (existing) throw new HttpError("Já existe um pedido em aberto. Conclua ou cancele o atual antes de pedir outro.", 409);
  const orderId = crypto.randomUUID();
  const perGeneration = (await billing(env)).creditsPerGeneration;
  await env.DB.prepare("INSERT INTO generation_credit_orders (id, requested_by, package_id, credits, amount_cents) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(orderId, user.id, pack.id, pack.credits, pack.amountCents).run();
  await audit(env, user, "generation_credit.request_package", "generation_credit_order", orderId, { credits: pack.credits });
  const phone = await adminPhone(env);
  let notified = false;
  if (phone) {
    const pieces = Math.floor(pack.credits / perGeneration);
    const text = `*Karrer · pedido de crédito*\n${user.name} pediu o pacote de ${pack.credits} créditos (${pieces} ${pieces === 1 ? "peça" : "peças"}) por ${(pack.amountCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.\nAbra o API Hub → Créditos para enviar o Pix.`;
    const work = send(env, phone, text).then(async () => { await env.DB.prepare("UPDATE generation_credit_orders SET notified_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), orderId).run(); }).catch((reason) => console.error(JSON.stringify({ event: "generation_credit.notify_failed", reason: reason instanceof Error ? reason.message : "unknown" })));
    if (ctx) ctx.waitUntil(work); else await work;
    notified = true;
  }
  return json({ ...await quotaStatus(env), notified }, { status: 201 });
}

/** Administrador ajusta preço, quantidade de créditos ou desliga um pacote. */
export async function savePackage(request: Request, env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const input = await readJson<{ credits?: unknown; amountCents?: unknown; active?: unknown }>(request);
  const row = await env.DB.prepare("SELECT id FROM generation_credit_packages WHERE id = ?1").bind(id).first<{ id: string }>();
  if (!row) throw new HttpError("Pacote não encontrado.", 404);
  await env.DB.prepare("UPDATE generation_credit_packages SET credits = ?1, amount_cents = ?2, active = ?3, updated_at = ?4 WHERE id = ?5")
    .bind(credits(input.credits), money(input.amountCents, "Valor do pacote"), input.active === false ? 0 : 1, new Date().toISOString(), id).run();
  await audit(env, user, "generation_credit_package.save", "generation_credit_package", id, {});
  return adminOverview(env);
}
