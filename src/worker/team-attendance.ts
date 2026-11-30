/**
 * Atendimento da EQUIPE no dia (relatório de WhatsApp para a Dra. Kariny e o Dr. Alysson). É sobre os USUÁRIOS DO SISTEMA, não sobre os clientes:
 * quantos leads cada um atendeu, quanto tempo (estimado) gastou, quantos contratos fechou e quais clientes das conversas dele estão pendentes
 * de enviar algo. Tudo separado por número: Tráfego (env-default) e Karrer (demais). Só entram conversas atendidas por usuários do sistema.
 */
import { getApiHubSecret } from "./api-hub-secrets";
import type { AppEnv } from "./types";

const TRAFFIC_REF = "env-default";
/** Mensagens do mesmo usuário na mesma conversa com até 10 min entre elas formam UMA sessão de atendimento. */
const SESSION_GAP_MS = 10 * 60_000;
/** Cada sessão conta no mínimo 1 minuto (uma única mensagem também é trabalho). */
const MIN_SESSION_MS = 60_000;
const MAX_PENDING_PER_USER = 8;

export type Origin = "traffic" | "karrer";

export interface AttendanceMessage { userId: string; userName: string; channelId: string; ref: string; at: string; phone: string }

export interface TeamUserAttendance {
  userId: string; name: string;
  byOrigin: Record<Origin, { leads: number; messages: number; activeMinutes: number; signed: number; signedClients: number; sent: number }>;
  pending: Array<{ clientName: string; origin: Origin; what: string }>;
  pendingTotal: number;
}

export interface TeamAttendance { reportDate: string; users: TeamUserAttendance[]; totals: Record<Origin, { leads: number; messages: number; activeMinutes: number; signed: number }> }

const PENDING_LABEL: Record<string, string> = { awaiting_documents: "documentos", awaiting_declaration: "declaração", awaiting_contract: "assinatura do contrato" };

function originOf(ref: string): Origin { return ref === TRAFFIC_REF ? "traffic" : "karrer"; }
function digits(value: string | null | undefined): string { return (value ?? "").replace(/\D/g, ""); }

/** Minutos estimados de atendimento: soma das sessões (mensagens com até 10 min de intervalo), mínimo de 1 min por sessão. */
export function activeMinutes(timestamps: string[]): number {
  const sorted = timestamps.map((value) => Date.parse(value)).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  let total = 0; let start = -1; let last = -1;
  for (const time of sorted) {
    if (start < 0) { start = time; last = time; continue; }
    if (time - last <= SESSION_GAP_MS) { last = time; continue; }
    total += Math.max(MIN_SESSION_MS, last - start);
    start = time; last = time;
  }
  if (start >= 0) total += Math.max(MIN_SESSION_MS, last - start);
  return Math.round(total / 60_000);
}

export function buildTeamAttendance(input: {
  reportDate: string;
  messages: AttendanceMessage[];
  teamPhones: string[];
  contracts: Array<{ userId: string | null; ref: string; kind: "sent" | "signed"; quantity: number; clients: number }>;
  pending: Array<{ userId: string | null; userName: string | null; clientName: string; ref: string; stage: string }>;
}): TeamAttendance {
  const team = input.teamPhones.map((phone) => digits(phone).slice(-8)).filter((tail) => tail.length >= 8);
  // Mensagens para os próprios advogados (avisos do sistema) não são atendimento de lead.
  const messages = input.messages.filter((message) => !team.includes(digits(message.phone).slice(-8)));
  const users = new Map<string, TeamUserAttendance>();
  const blank = () => ({ leads: 0, messages: 0, activeMinutes: 0, signed: 0, signedClients: 0, sent: 0 });
  const ensure = (userId: string, name: string): TeamUserAttendance => {
    let user = users.get(userId);
    if (!user) { user = { userId, name, byOrigin: { traffic: blank(), karrer: blank() }, pending: [], pendingTotal: 0 }; users.set(userId, user); }
    return user;
  };
  const groups = new Map<string, { userId: string; name: string; origin: Origin; times: string[] }>();
  for (const message of messages) {
    const origin = originOf(message.ref);
    const key = `${message.userId}|${message.channelId}`;
    const group = groups.get(key) ?? { userId: message.userId, name: message.userName, origin, times: [] };
    group.times.push(message.at);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const bucket = ensure(group.userId, group.name).byOrigin[group.origin];
    bucket.leads += 1; bucket.messages += group.times.length; bucket.activeMinutes += activeMinutes(group.times);
  }
  for (const contract of input.contracts) {
    if (!contract.userId) continue;
    const user = users.get(contract.userId);
    if (!user) continue; // quem fechou contrato sem atender nada hoje não entra aqui (o contrato aparece na página Contratos)
    const bucket = user.byOrigin[originOf(contract.ref)];
    if (contract.kind === "signed") { bucket.signed += contract.quantity; bucket.signedClients += contract.clients; } else bucket.sent += contract.quantity;
  }
  for (const item of input.pending) {
    if (!item.userId || !PENDING_LABEL[item.stage]) continue;
    const user = users.get(item.userId) ?? (item.userName ? ensure(item.userId, item.userName) : null);
    if (!user) continue;
    user.pendingTotal += 1;
    if (user.pending.length < MAX_PENDING_PER_USER) user.pending.push({ clientName: item.clientName, origin: originOf(item.ref), what: PENDING_LABEL[item.stage] });
  }
  const list = [...users.values()].filter((user) => user.byOrigin.traffic.leads + user.byOrigin.karrer.leads > 0 || user.pendingTotal > 0)
    .sort((a, b) => (b.byOrigin.traffic.leads + b.byOrigin.karrer.leads) - (a.byOrigin.traffic.leads + a.byOrigin.karrer.leads) || a.name.localeCompare(b.name, "pt-BR"));
  const totals = { traffic: { leads: 0, messages: 0, activeMinutes: 0, signed: 0 }, karrer: { leads: 0, messages: 0, activeMinutes: 0, signed: 0 } };
  for (const user of list) for (const origin of ["traffic", "karrer"] as const) { const b = user.byOrigin[origin]; totals[origin].leads += b.leads; totals[origin].messages += b.messages; totals[origin].activeMinutes += b.activeMinutes; totals[origin].signed += b.signed; }
  return { reportDate: input.reportDate, users: list, totals };
}

function duration(minutes: number): string {
  if (minutes < 1) return "menos de 1 min";
  const hours = Math.floor(minutes / 60); const rest = minutes % 60;
  return hours > 0 ? `${hours}h${String(rest).padStart(2, "0")}` : `${minutes} min`;
}
function short(value: string, max: number): string { const text = value.replace(/\s+/g, " ").trim(); return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text; }
function firstNames(name: string): string { return name.trim().split(/\s+/).slice(0, 2).join(" "); }

/** Texto do WhatsApp (uma mensagem). Vazio de atendimento → avisa que ninguém atendeu. */
export function buildTeamAttendanceText(data: TeamAttendance): string {
  const lines: string[] = ["👥 *ATENDIMENTO DA EQUIPE*", "_Só usuários do sistema · estimativa de tempo ativo no chat_", ""];
  if (data.users.length === 0) return [...lines, "📭 Nenhum atendimento registrado hoje."].join("\n");
  const t = data.totals;
  lines.push("📊 *RESUMO DO DIA*");
  lines.push(`🔴 Tráfego: *${t.traffic.leads}* ${t.traffic.leads === 1 ? "lead atendido" : "leads atendidos"} · ⏱ ${duration(t.traffic.activeMinutes)} · 📄 *${t.traffic.signed}* ${t.traffic.signed === 1 ? "contrato fechado" : "contratos fechados"}`);
  lines.push(`🟡 Karrer: *${t.karrer.leads}* ${t.karrer.leads === 1 ? "lead atendido" : "leads atendidos"} · ⏱ ${duration(t.karrer.activeMinutes)} · 📄 *${t.karrer.signed}* ${t.karrer.signed === 1 ? "contrato fechado" : "contratos fechados"}`);
  for (const user of data.users) {
    lines.push("", "━━━━━━━━━━━━━━━━━━━━", `👤 *${short(firstNames(user.name), 30)}*`);
    for (const [origin, icon, label] of [["traffic", "🔴", "Tráfego"], ["karrer", "🟡", "Karrer"]] as const) {
      const b = user.byOrigin[origin];
      if (b.leads === 0 && b.signed === 0 && b.sent === 0) continue;
      const parts = [`${b.leads} ${b.leads === 1 ? "lead" : "leads"}`, `${b.messages} ${b.messages === 1 ? "mensagem" : "mensagens"}`, `⏱ ${duration(b.activeMinutes)}`];
      if (b.signed > 0) parts.push(`📄 ${b.signed} ${b.signed === 1 ? "contrato assinado" : "contratos assinados"}`);
      if (b.sent > 0) parts.push(`📤 ${b.sent} ${b.sent === 1 ? "enviado" : "enviados"}`);
      lines.push(`${icon} ${label}: ${parts.join(" · ")}`);
    }
    if (user.pendingTotal > 0) {
      lines.push(`⏳ *Pendentes do cliente (${user.pendingTotal}):*`);
      for (const item of user.pending) lines.push(`   • ${short(item.clientName, 34)} — ${item.what} ${item.origin === "traffic" ? "🔴" : "🟡"}`);
      if (user.pendingTotal > user.pending.length) lines.push(`   … e mais ${user.pendingTotal - user.pending.length}`);
    }
  }
  return lines.join("\n");
}

/** Carrega do banco o atendimento do dia (Manaus). */
export async function loadTeamAttendance(env: AppEnv, reportDate: string): Promise<TeamAttendance> {
  const [karine, alysson, admin, thiago] = await Promise.all(["KARINY_WHATSAPP_PHONE", "ALYSSON_WHATSAPP_PHONE", "ADMIN_WHATSAPP_PHONE", "THIAGO_WHATSAPP_PHONE"].map((name) => getApiHubSecret(env, name).catch(() => undefined)));
  const messages = await env.DB.prepare(`SELECT m.sender_user_id AS userId, u.name AS userName, ch.id AS channelId, ch.instance_ref AS ref, m.created_at AS at, ct.phone AS phone
    FROM messages m JOIN conversation_channels ch ON ch.id = COALESCE(m.channel_id, m.conversation_id) JOIN contacts ct ON ct.id = ch.contact_id JOIN users u ON u.id = m.sender_user_id
    WHERE m.direction = 'outbound' AND m.sender_user_id IS NOT NULL AND m.status != 'failed' AND ct.is_group = 0 AND date(m.created_at, '-4 hours') = ?1
    ORDER BY m.created_at ASC LIMIT 20000`).bind(reportDate).all<AttendanceMessage>();
  const contracts = await env.DB.prepare(`SELECT created_by AS userId, COALESCE(instance_ref, '') AS ref, kind, SUM(quantity) AS quantity, COUNT(DISTINCT COALESCE(contact_id, channel_id)) AS clients
    FROM contract_events WHERE occurred_on = ?1 GROUP BY created_by, instance_ref, kind`).bind(reportDate).all<{ userId: string | null; ref: string; kind: "sent" | "signed"; quantity: number; clients: number }>();
  // Pendentes: conversas de quem está no chat (responsável atual, ou quem atendeu hoje) aguardando o cliente enviar algo.
  const pending = await env.DB.prepare(`SELECT COALESCE(ch.assignee_id, (SELECT m2.sender_user_id FROM messages m2 WHERE m2.channel_id = ch.id AND m2.direction = 'outbound' AND m2.sender_user_id IS NOT NULL ORDER BY m2.created_at DESC LIMIT 1)) AS userId,
      (SELECT u2.name FROM users u2 WHERE u2.id = COALESCE(ch.assignee_id, (SELECT m3.sender_user_id FROM messages m3 WHERE m3.channel_id = ch.id AND m3.direction = 'outbound' AND m3.sender_user_id IS NOT NULL ORDER BY m3.created_at DESC LIMIT 1))) AS userName,
      COALESCE(NULLIF(TRIM(ct.name), ''), ct.phone) AS clientName, ch.instance_ref AS ref, ch.stage AS stage
    FROM conversation_channels ch JOIN contacts ct ON ct.id = ch.contact_id
    WHERE ch.stage IN ('awaiting_documents', 'awaiting_declaration', 'awaiting_contract') AND ch.lost_at IS NULL AND ct.is_group = 0
    ORDER BY ch.updated_at DESC LIMIT 400`).all<{ userId: string | null; userName: string | null; clientName: string; ref: string; stage: string }>();
  return buildTeamAttendance({ reportDate, messages: messages.results ?? [], teamPhones: [karine, alysson, admin, thiago].filter((value): value is string => Boolean(value)), contracts: contracts.results ?? [], pending: pending.results ?? [] });
}
