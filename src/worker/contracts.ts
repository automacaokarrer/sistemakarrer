/**
 * Contratos enviados e assinados (página "Contratos"). Cada vez que a equipe marca "Contrato enviado" ou "Contrato assinado" no chat
 * (etiqueta, Status do atendimento ou ficha), registra-se UMA linha por conversa e tipo, com a QUANTIDADE de contratos daquele cliente
 * (o mesmo cliente costuma ter mais de um). Marcar de novo corrige a quantidade; não duplica. Dia, semana e mês seguem o horário de Manaus.
 */
import { HttpError, json, readJson } from "./http";
import { audit } from "./repository";
import type { ConversationChannelScope } from "./conversation-channels";
import type { AppEnv, SessionUser } from "./types";

export type ContractKind = "sent" | "signed";
const TRAFFIC_REF = "env-default";
const MAX_QUANTITY = 50;

/** Etapa do lead → tipo de contrato que ela representa (encaminhado ao Jurídico implica contrato assinado). */
export function contractKindForStage(stage: string | null | undefined): ContractKind | null {
  // Na prática da equipe, "Aguardando contrato" = contrato já enviado ao cliente, aguardando assinatura.
  if (stage === "contract_sent" || stage === "awaiting_contract") return "sent";
  if (stage === "contract_signed" || stage === "forwarded_legal") return "signed";
  return null;
}

/** Quantidade informada pela equipe: inteiro de 1 a 50; qualquer outra coisa vira "não informada" (mantém a atual, ou 1 se for a primeira vez). */
export function contractQuantity(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > MAX_QUANTITY) return null;
  return number;
}

/** Dia (AAAA-MM-DD) em Manaus (UTC−4). */
export function manausDay(date: Date = new Date()): string {
  return new Date(date.getTime() - 4 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Registra (ou corrige a quantidade de) um contrato do cliente. `explicitQuantity` nulo = "não mudou": mantém a que já existe, ou 1 na primeira vez.
 * Para "encaminhado ao Jurídico" sem contrato assinado ainda registrado, passa a contar como assinado (1) — nunca sobrescreve uma quantidade já informada.
 */
export async function recordContractEvent(env: AppEnv, user: SessionUser | null, channel: ConversationChannelScope, kind: ContractKind, explicitQuantity: number | null, options: { keepExisting?: boolean } = {}): Promise<number> {
  const existing = await env.DB.prepare("SELECT id, quantity FROM contract_events WHERE channel_id = ?1 AND kind = ?2").bind(channel.channelId, kind).first<{ id: string; quantity: number }>();
  const now = new Date().toISOString();
  if (existing) {
    if (!options.keepExisting && explicitQuantity !== null && explicitQuantity !== existing.quantity) {
      await env.DB.prepare("UPDATE contract_events SET quantity = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4").bind(explicitQuantity, now, user?.id ?? null, existing.id).run();
      await audit(env, user, "contract.quantity.update", "conversation", channel.channelId, { kind, from: existing.quantity, to: explicitQuantity });
      return explicitQuantity;
    }
    return existing.quantity;
  }
  const quantity = explicitQuantity ?? 1;
  await env.DB.prepare(`INSERT INTO contract_events (id, kind, quantity, channel_id, conversation_id, contact_id, instance_ref, created_by, created_at, occurred_on, source)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'chat') ON CONFLICT(channel_id, kind) DO NOTHING`)
    .bind(crypto.randomUUID(), kind, quantity, channel.channelId, channel.conversationId, channel.contactId, channel.instanceRef, user?.id ?? null, now, manausDay(new Date(now))).run();
  await audit(env, user, "contract.recorded", "conversation", channel.channelId, { kind, quantity });
  return quantity;
}

/** Quantidades atuais do cliente nesta conversa (para preencher o campo no chat). */
export async function contractCounts(env: AppEnv, channelId: string): Promise<{ sent: number | null; signed: number | null }> {
  const rows = await env.DB.prepare("SELECT kind, quantity FROM contract_events WHERE channel_id = ?1").bind(channelId).all<{ kind: ContractKind; quantity: number }>();
  const result: { sent: number | null; signed: number | null } = { sent: null, signed: null };
  for (const row of rows.results ?? []) result[row.kind] = row.quantity;
  return result;
}

interface EventRow { stage?: string | null; lostAt?: string | null; id: string; kind: ContractKind; quantity: number; channelId: string; contactId: string | null; instanceRef: string | null; createdAt: string; day: string; clientName: string | null; clientPhone: string | null; byName: string | null; source: string }

function isDay(value: string | null): value is string { return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`))); }
function addDays(day: string, delta: number): string { return new Date(Date.parse(`${day}T12:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10); }
/** Segunda-feira da semana do dia. */
function weekStart(day: string): string { const weekday = new Date(`${day}T12:00:00Z`).getUTCDay(); return addDays(day, -((weekday + 6) % 7)); }

export type ContractOrigin = "all" | "traffic" | "karrer";

export interface ContractsReport {
  range: { from: string; to: string; origin: ContractOrigin; today: string };
  cards: { signedToday: number; signedWeek: number; signedMonth: number; signedPeriod: number; signedClientsPeriod: number; sentPeriod: number; sentClientsPeriod: number; pendingContracts: number; pendingClients: number };
  daily: Array<{ day: string; signed: number; sent: number }>;
  weekly: Array<{ weekStart: string; signed: number; sent: number }>;
  monthly: Array<{ month: string; signed: number; sent: number }>;
  signed: Array<{ id: string; contactId: string | null; createdAt: string; day: string; clientName: string; clientPhone: string | null; quantity: number; origin: "traffic" | "karrer"; byName: string | null; source: string }>;
  pending: Array<{ id: string; contactId: string | null; day: string; clientName: string; clientPhone: string | null; sent: number; signed: number; missing: number; origin: "traffic" | "karrer"; daysWaiting: number }>;
}

export function buildContractsReport(rows: EventRow[], input: { from: string; to: string; origin: ContractOrigin; today: string }): ContractsReport {
  const { from, to, origin, today } = input;
  const originOf = (row: EventRow): "traffic" | "karrer" => row.instanceRef === TRAFFIC_REF ? "traffic" : "karrer";
  const scoped = rows.filter((row) => origin === "all" || (origin === "traffic") === (originOf(row) === "traffic"));
  const sum = (kind: ContractKind, start: string, end: string) => scoped.filter((row) => row.kind === kind && row.day >= start && row.day <= end).reduce((total, row) => total + row.quantity, 0);
  const distinctClients = (kind: ContractKind, start: string, end: string) => new Set(scoped.filter((row) => row.kind === kind && row.day >= start && row.day <= end).map((row) => row.contactId ?? row.channelId)).size;
  const monthStart = `${today.slice(0, 7)}-01`;

  const dailyMap = new Map<string, { signed: number; sent: number }>();
  // O gráfico por dia mostra no máximo os últimos 400 dias do período (em "Todo o período" os mais antigos aparecem por semana e por mês).
  const dailyStart = from < addDays(to, -399) ? addDays(to, -399) : from;
  for (let day = dailyStart; day <= to; day = addDays(day, 1)) dailyMap.set(day, { signed: 0, sent: 0 });
  const weeklyMap = new Map<string, { signed: number; sent: number }>();
  for (const row of scoped) {
    if (row.day < from || row.day > to) continue;
    const bucket = dailyMap.get(row.day);
    if (bucket) bucket[row.kind] += row.quantity;
    const week = weekStart(row.day);
    const w = weeklyMap.get(week) ?? { signed: 0, sent: 0 };
    w[row.kind] += row.quantity;
    weeklyMap.set(week, w);
  }
  // Últimos 12 meses, independentes do período escolhido.
  const monthly: ContractsReport["monthly"] = [];
  const base = new Date(`${monthStart}T12:00:00Z`);
  for (let i = 11; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - i, 1, 12));
    const month = date.toISOString().slice(0, 7);
    const monthRows = scoped.filter((row) => row.day.startsWith(month));
    monthly.push({ month, signed: monthRows.filter((row) => row.kind === "signed").reduce((total, row) => total + row.quantity, 0), sent: monthRows.filter((row) => row.kind === "sent").reduce((total, row) => total + row.quantity, 0) });
  }

  // Enviados e ainda não assinados: por conversa, enviados − assinados (mínimo 0). É a situação de HOJE, não depende do período.
  const byChannel = new Map<string, { sent?: EventRow; signed?: EventRow }>();
  for (const row of scoped) { const entry = byChannel.get(row.channelId) ?? {}; entry[row.kind] = row; byChannel.set(row.channelId, entry); }
  const pending: ContractsReport["pending"] = [];
  for (const [, entry] of byChannel) {
    if (!entry.sent) continue;
    // Lead perdido ou sem viabilidade não está mais aguardando assinatura.
    if (entry.sent.lostAt || entry.sent.stage === "not_viable") continue;
    const signed = entry.signed?.quantity ?? 0;
    const missing = Math.max(0, entry.sent.quantity - signed);
    if (!missing) continue;
    pending.push({ id: entry.sent.id, contactId: entry.sent.contactId, day: entry.sent.day, clientName: entry.sent.clientName ?? entry.sent.clientPhone ?? "Cliente", clientPhone: entry.sent.clientPhone, sent: entry.sent.quantity, signed, missing, origin: originOf(entry.sent),
      daysWaiting: Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${entry.sent.day}T12:00:00Z`)) / 86_400_000)) });
  }
  pending.sort((a, b) => a.day.localeCompare(b.day));

  return {
    range: { from, to, origin, today },
    cards: {
      signedToday: sum("signed", today, today), signedWeek: sum("signed", weekStart(today), today), signedMonth: sum("signed", monthStart, today),
      signedPeriod: sum("signed", from, to), signedClientsPeriod: distinctClients("signed", from, to), sentPeriod: sum("sent", from, to), sentClientsPeriod: distinctClients("sent", from, to),
      pendingContracts: pending.reduce((total, item) => total + item.missing, 0), pendingClients: pending.length,
    },
    daily: [...dailyMap].map(([day, value]) => ({ day, ...value })),
    weekly: [...weeklyMap].map(([week, value]) => ({ weekStart: week, ...value })).sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
    monthly,
    signed: scoped.filter((row) => row.kind === "signed" && row.day >= from && row.day <= to).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 2000)
      .map((row) => ({ id: row.id, contactId: row.contactId, createdAt: row.createdAt, day: row.day, clientName: row.clientName ?? row.clientPhone ?? "Cliente", clientPhone: row.clientPhone, quantity: row.quantity, origin: originOf(row), byName: row.byName, source: row.source })),
    pending,
  };
}

export async function contractsReport(env: AppEnv, url: URL): Promise<Response> {
  const today = manausDay();
  const rawFrom = url.searchParams.get("from");
  const rawTo = url.searchParams.get("to");
  const all = url.searchParams.get("all") === "1";
  let to = isDay(rawTo) ? rawTo : today;
  let from = isDay(rawFrom) ? rawFrom : addDays(to, -29);
  if (from > to) [from, to] = [to, from];
  if (!all && Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`) > 400 * 86_400_000) from = addDays(to, -399);
  const originParam = url.searchParams.get("origin");
  const origin: ContractOrigin = originParam === "traffic" || originParam === "karrer" ? originParam : "all";
  const result = await env.DB.prepare(`SELECT e.id, e.kind, e.quantity, e.channel_id AS channelId, e.contact_id AS contactId, e.instance_ref AS instanceRef, e.created_at AS createdAt,
      e.occurred_on AS day, COALESCE(NULLIF(TRIM(ct.name), ''), ct.phone) AS clientName, ct.phone AS clientPhone, u.name AS byName, e.source, ch.stage AS stage, ch.lost_at AS lostAt
    FROM contract_events e LEFT JOIN contacts ct ON ct.id = e.contact_id LEFT JOIN users u ON u.id = e.created_by LEFT JOIN conversation_channels ch ON ch.id = e.channel_id
    ORDER BY e.created_at DESC LIMIT 6000`).all<EventRow>();
  const rows = result.results ?? [];
  // "Todo o período": começa no primeiro contrato registrado.
  if (all) from = rows.reduce((first, row) => row.day < first ? row.day : first, today);
  return json(buildContractsReport(rows, { from, to: all ? today : to, origin, today }));
}

/** Quando a etapa do cliente é trocada pela ficha de cadastro: registra o contrato em cada conversa do cliente que ainda não tem (quantidade 1; nunca sobrescreve). */
export async function recordContractsForContact(env: AppEnv, user: SessionUser | null, contactId: string, stage: string | null | undefined): Promise<void> {
  const kind = contractKindForStage(stage);
  if (!kind) return;
  const channels = await env.DB.prepare("SELECT id AS channelId, conversation_id AS conversationId, contact_id AS contactId, instance_ref AS instanceRef FROM conversation_channels WHERE contact_id = ?1").bind(contactId).all<ConversationChannelScope>();
  for (const channel of channels.results ?? []) await recordContractEvent(env, user, channel, kind, null, { keepExisting: true });
}

/** Corrige a quantidade de um contrato já registrado (página Contratos): o mesmo cliente pode ter assinado mais de um. */
export async function updateContractEvent(request: Request, env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const input = await readJson<{ quantity?: unknown }>(request);
  const quantity = contractQuantity(input.quantity);
  if (quantity === null) throw new HttpError("Informe uma quantidade de contratos de 1 a " + MAX_QUANTITY + ".", 422);
  const existing = await env.DB.prepare("SELECT id, kind, quantity, channel_id AS channelId FROM contract_events WHERE id = ?1").bind(id).first<{ id: string; kind: ContractKind; quantity: number; channelId: string }>();
  if (!existing) throw new HttpError("Contrato não encontrado.", 404);
  if (existing.quantity !== quantity) {
    await env.DB.prepare("UPDATE contract_events SET quantity = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4").bind(quantity, new Date().toISOString(), user.id, id).run();
    await audit(env, user, "contract.quantity.update", "conversation", existing.channelId, { kind: existing.kind, from: existing.quantity, to: quantity, via: "contracts_page" });
  }
  return json({ ok: true, id, quantity });
}

export interface ClientContractReport {
  generatedAt: string;
  contact: { id: string; name: string; phone: string | null };
  leadStage: string | null;
  contracts: { sent: number; signed: number; sentOn: string | null; signedOn: string | null; status: "signed" | "partial" | "awaiting" | "none" };
  referral: { status: "pending" | "filed"; sentOn: string; filedOn: string | null } | null;
  processes: Array<{ id: string; internalCode: string; cnj: string | null; title: string; status: string; phase: string | null; stage: string | null; situation: string | null; court: string | null; comarca: string | null;
    lastMovementOn: string | null; lastMovementTitle: string | null; responsible: string | null; parties: string | null }>;
}

/** Dados do relatório em PDF de um cliente: situação dos contratos (enviados/assinados), encaminhamento ao Jurídico e processos já cadastrados no sistema. */
export async function contractClientReport(env: AppEnv, contactId: string): Promise<Response> {
  const contact = await env.DB.prepare("SELECT id, phone, COALESCE(NULLIF(TRIM(name), ''), phone) AS name FROM contacts WHERE id = ?1").bind(contactId).first<{ id: string; phone: string | null; name: string }>();
  if (!contact) throw new HttpError("Cliente não encontrado.", 404);
  const events = await env.DB.prepare("SELECT kind, quantity, occurred_on AS day FROM contract_events WHERE contact_id = ?1").bind(contactId).all<{ kind: ContractKind; quantity: number; day: string }>();
  const sum = (kind: ContractKind) => (events.results ?? []).filter((row) => row.kind === kind).reduce((total, row) => total + row.quantity, 0);
  const first = (kind: ContractKind) => (events.results ?? []).filter((row) => row.kind === kind).map((row) => row.day).sort()[0] ?? null;
  const sent = sum("sent"); const signed = sum("signed");
  const status: ClientContractReport["contracts"]["status"] = signed > 0 ? (sent > signed ? "partial" : "signed") : sent > 0 ? "awaiting" : "none";
  const stage = await env.DB.prepare("SELECT stage FROM conversation_channels WHERE contact_id = ?1 ORDER BY (stage <> 'Primeiro contato') DESC, updated_at DESC LIMIT 1").bind(contactId).first<{ stage: string }>();
  const referral = await env.DB.prepare("SELECT status, substr(created_at, 1, 10) AS sentOn, filed_on AS filedOn FROM legal_referrals WHERE contact_id = ?1 ORDER BY created_at DESC LIMIT 1").bind(contactId).first<{ status: "pending" | "filed"; sentOn: string; filedOn: string | null }>();
  const processes = await env.DB.prepare(`SELECT DISTINCT p.id, p.internal_code AS internalCode, p.cnj_number AS cnj, p.title, p.status, p.phase, p.stage, p.situation, p.court, p.comarca, u.name AS responsible,
      (SELECT substr(MAX(pt.happened_at), 1, 10) FROM process_timeline pt WHERE pt.process_id = p.id) AS lastMovementOn,
      (SELECT pt.title FROM process_timeline pt WHERE pt.process_id = p.id ORDER BY pt.happened_at DESC LIMIT 1) AS lastMovementTitle,
      (SELECT GROUP_CONCAT(pp2.name, ' × ') FROM process_parties pp2 WHERE pp2.process_id = p.id AND pp2.role IN ('active', 'passive')) AS parties
    FROM legal_processes p JOIN process_parties pp ON pp.process_id = p.id AND pp.contact_id = ?1 AND pp.role = 'client' LEFT JOIN users u ON u.id = p.responsible_user_id
    ORDER BY p.created_at DESC LIMIT 20`).bind(contactId).all<ClientContractReport["processes"][number]>();
  const body: ClientContractReport = {
    generatedAt: new Date().toISOString(), contact, leadStage: stage?.stage ?? null,
    contracts: { sent, signed, sentOn: first("sent"), signedOn: first("signed"), status }, referral: referral ?? null, processes: processes.results ?? [],
  };
  return json(body);
}
