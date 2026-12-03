/**
 * Relatório de CONTRATOS por WhatsApp, todo dia às 16h (Manaus), para a Dra. Kariny e o Dr. Alysson:
 * contratos gerados (enviados ao cliente), recebidos de volta e assinados no dia, com o funil atual; na sexta-feira vai também o
 * resumo da semana (contratos + atendimentos no chat + leads). Tudo calculado do banco: etapas gravadas no audit_logs
 * (`conversation.flow.update` e `lead.stage.update`) e mensagens humanas do chat.
 */
import { getApiHubSecret } from "./api-hub-secrets";
import { manausDate } from "./publications";
import { deliverReportMessages, type ReportDeliverySummary, type ReportRecipient } from "./report-delivery";
import type { AppEnv } from "./types";

const TIME_ZONE = "America/Manaus";
const MAX_NAMES = 10;
const RULE = "━━━━━━━━━━━━━━━━━━━━";

export type ContractStage = "contract_sent" | "contract_received" | "contract_signed";
export interface StageEvent { stage: ContractStage; day: string; client: string; at: string; conversationId: string; quantity: number }
/** Um cliente pode ter mais de um contrato: os totais somam a quantidade informada, não a quantidade de clientes. */
const contractsOf = (events: StageEvent[]) => events.reduce((sum, event) => sum + event.quantity, 0);
export interface ContractsFunnel { awaitingContract: number; awaitingDeclaration: number; contractSent: number; contractReceived: number }

export interface ContractsDailySnapshot {
  reportDate: string;
  generated: StageEvent[];
  received: StageEvent[];
  signed: StageEvent[];
  funnel: ContractsFunnel;
  attendedToday: number;
}

export interface ContractsWeekSnapshot {
  from: string;
  to: string;
  days: Array<{ day: string; generated: number; received: number; signed: number }>;
  generated: number;
  received: number;
  signed: number;
  attendedLeads: number;
  humanMessages: number;
  newLeads: number;
  byAttendant: Array<{ name: string; leads: number; messages: number }>;
}

export function isContractsReportHour(value: Date | number): boolean {
  const date = typeof value === "number" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).formatToParts(date).find((part) => part.type === "hour")?.value === "16";
}

function noon(day: string): Date { return new Date(`${day}T12:00:00Z`); }
function br(day: string): string { const [year, month, date] = day.split("-"); return `${date}/${month}/${year}`; }
function shortBr(day: string): string { return br(day).slice(0, 5); }
function weekday(day: string, style: "long" | "short" = "long"): string { return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: style }).format(noon(day)); }
function capitalize(value: string): string { return value.charAt(0).toUpperCase() + value.slice(1); }
function timeOf(iso: string): string {
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(date).replace(":", "h");
}
function clean(value: string | null | undefined, fallback: string): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, 48);
}
/** Segunda-feira da semana de `day` (semana comercial: segunda a domingo). */
export function weekStart(day: string): string {
  const date = noon(day);
  const offset = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - offset * 86_400_000).toISOString().slice(0, 10);
}
export function isFridayInManaus(day: string): boolean { return noon(day).getUTCDay() === 5; }

async function stageEvents(env: AppEnv, from: string, to: string): Promise<StageEvent[]> {
  const rows = await env.DB.prepare(`SELECT json_extract(a.metadata_json, '$.stage') AS stage, date(a.created_at, '-4 hours') AS day, a.created_at AS at,
      COALESCE(NULLIF(ct.name, ''), ct.phone, 'Cliente') AS client, COALESCE(c.id, a.entity_id) AS conversationId,
      COALESCE((SELECT SUM(e.quantity) FROM contract_events e WHERE e.conversation_id = COALESCE(c.id, a.entity_id)
        AND e.kind = CASE json_extract(a.metadata_json, '$.stage') WHEN 'contract_signed' THEN 'signed' ELSE 'sent' END), 1) AS quantity
    FROM audit_logs a
    LEFT JOIN conversation_channels cc ON cc.id = a.entity_id
    LEFT JOIN conversations c ON c.id = COALESCE(cc.conversation_id, a.entity_id)
    LEFT JOIN contacts ct ON ct.id = c.contact_id
    WHERE a.action IN ('conversation.flow.update', 'lead.stage.update') AND a.entity_type = 'conversation'
      AND date(a.created_at, '-4 hours') BETWEEN ?1 AND ?2
      AND json_extract(a.metadata_json, '$.stage') IN ('contract_sent', 'contract_received', 'contract_signed')
    ORDER BY a.created_at ASC`).bind(from, to).all<StageEvent>();
  // Mesma conversa na mesma etapa no mesmo dia conta uma vez só (clicar duas vezes não infla o número).
  const seen = new Set<string>();
  return (rows.results ?? []).filter((row) => {
    const key = `${row.stage}|${row.day}|${row.conversationId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function loadContractsDailySnapshot(env: AppEnv, reportDate: string): Promise<ContractsDailySnapshot> {
  const events = await stageEvents(env, reportDate, reportDate);
  const funnelRows = await env.DB.prepare("SELECT stage, COUNT(*) AS total FROM conversation_channels WHERE stage IN ('awaiting_contract', 'awaiting_declaration', 'contract_sent', 'contract_received') GROUP BY stage").all<{ stage: string; total: number }>();
  const funnel = new Map((funnelRows.results ?? []).map((row) => [row.stage, Number(row.total)]));
  const attended = await env.DB.prepare(`SELECT COUNT(DISTINCT m.conversation_id) AS total FROM messages m
    WHERE m.direction = 'outbound' AND m.sender_user_id IS NOT NULL AND m.status != 'failed' AND date(m.created_at, '-4 hours') = ?1`).bind(reportDate).first<{ total: number }>();
  return {
    reportDate,
    generated: events.filter((event) => event.stage === "contract_sent"),
    received: events.filter((event) => event.stage === "contract_received"),
    signed: events.filter((event) => event.stage === "contract_signed"),
    funnel: { awaitingContract: funnel.get("awaiting_contract") ?? 0, awaitingDeclaration: funnel.get("awaiting_declaration") ?? 0, contractSent: funnel.get("contract_sent") ?? 0, contractReceived: funnel.get("contract_received") ?? 0 },
    attendedToday: Number(attended?.total ?? 0),
  };
}

export async function loadContractsWeekSnapshot(env: AppEnv, reportDate: string): Promise<ContractsWeekSnapshot> {
  const from = weekStart(reportDate);
  const events = await stageEvents(env, from, reportDate);
  const days: ContractsWeekSnapshot["days"] = [];
  for (let cursor = from; cursor <= reportDate; cursor = new Date(noon(cursor).getTime() + 86_400_000).toISOString().slice(0, 10)) {
    const of = (stage: ContractStage) => contractsOf(events.filter((e) => e.day === cursor && e.stage === stage));
    days.push({ day: cursor, generated: of("contract_sent"), received: of("contract_received"), signed: of("contract_signed") });
  }
  const human = `m.direction = 'outbound' AND m.sender_user_id IS NOT NULL AND m.status != 'failed' AND date(m.created_at, '-4 hours') BETWEEN ?1 AND ?2`;
  const totals = await env.DB.prepare(`SELECT COUNT(DISTINCT m.conversation_id) AS leads, COUNT(*) AS messages FROM messages m WHERE ${human}`).bind(from, reportDate).first<{ leads: number; messages: number }>();
  const byAttendant = await env.DB.prepare(`SELECT COALESCE(u.name, 'Equipe') AS name, COUNT(DISTINCT m.conversation_id) AS leads, COUNT(*) AS messages
    FROM messages m LEFT JOIN users u ON u.id = m.sender_user_id WHERE ${human} GROUP BY m.sender_user_id ORDER BY leads DESC, messages DESC LIMIT 6`).bind(from, reportDate).all<{ name: string; leads: number; messages: number }>();
  const newLeads = await env.DB.prepare("SELECT COUNT(*) AS total FROM conversations WHERE date(created_at, '-4 hours') BETWEEN ?1 AND ?2").bind(from, reportDate).first<{ total: number }>();
  return {
    from, to: reportDate, days,
    generated: days.reduce((sum, d) => sum + d.generated, 0), received: days.reduce((sum, d) => sum + d.received, 0), signed: days.reduce((sum, d) => sum + d.signed, 0),
    attendedLeads: Number(totals?.leads ?? 0), humanMessages: Number(totals?.messages ?? 0), newLeads: Number(newLeads?.total ?? 0),
    byAttendant: (byAttendant.results ?? []).map((row) => ({ name: row.name, leads: Number(row.leads), messages: Number(row.messages) })),
  };
}

function nameList(events: StageEvent[]): string[] {
  if (!events.length) return ["   —"];
  const lines = events.slice(0, MAX_NAMES).map((event) => `   • ${clean(event.client, "Cliente")} · ${timeOf(event.at)}${event.quantity > 1 ? ` · ${event.quantity} contratos` : ""}`);
  if (events.length > MAX_NAMES) lines.push(`   _… e mais ${events.length - MAX_NAMES}_`);
  return lines;
}

export function buildContractsDailyMessage(snapshot: ContractsDailySnapshot): string {
  const { funnel } = snapshot;
  return [
    "🏛️ *KARRER ADVOGADOS*",
    `📝 *RELATÓRIO DE CONTRATOS*`,
    `📅 ${capitalize(weekday(snapshot.reportDate))}, ${br(snapshot.reportDate)} · 16h (Manaus)`,
    RULE,
    "",
    `📤 *Contratos gerados hoje:* *${contractsOf(snapshot.generated)}*`,
    ...nameList(snapshot.generated),
    "",
    `📥 *Contratos recebidos de volta:* *${contractsOf(snapshot.received)}*`,
    ...nameList(snapshot.received),
    "",
    `✅ *Contratos assinados hoje:* *${contractsOf(snapshot.signed)}*`,
    ...nameList(snapshot.signed),
    "",
    RULE,
    "🔄 *FUNIL AGORA*",
    `   ⏳ Aguardando contrato: *${funnel.awaitingContract}*`,
    `   📋 Aguardando declaração: *${funnel.awaitingDeclaration}*`,
    `   📨 Contrato enviado (aguardando o cliente): *${funnel.contractSent}*`,
    `   📬 Contrato recebido (falta assinar/conferir): *${funnel.contractReceived}*`,
    "",
    `💬 Leads atendidos no chat hoje: *${snapshot.attendedToday}*`,
    "",
    "_Gerado automaticamente pelo Sistema Karrer._",
  ].join("\n");
}

export function buildContractsWeeklyMessage(week: ContractsWeekSnapshot): string {
  const perDay = week.days.map((d) => `   ${capitalize(weekday(d.day, "short")).replace(".", "")} ${shortBr(d.day)}  ·  📤 ${d.generated}   📥 ${d.received}   ✅ ${d.signed}`);
  const attendants = week.byAttendant.length ? week.byAttendant.map((a) => `   • ${clean(a.name, "Equipe")}: *${a.leads}* ${a.leads === 1 ? "lead" : "leads"} (${a.messages} msgs)`) : ["   —"];
  return [
    "🏛️ *KARRER ADVOGADOS*",
    "📊 *RESUMO DA SEMANA*",
    `📅 ${shortBr(week.from)} a ${shortBr(week.to)}/${week.to.slice(0, 4)}`,
    RULE,
    "",
    "📝 *CONTRATOS*",
    `   📤 Gerados: *${week.generated}*`,
    `   📥 Recebidos de volta: *${week.received}*`,
    `   ✅ Assinados: *${week.signed}*`,
    "",
    "🗓️ *Dia a dia*",
    ...perDay,
    "",
    RULE,
    "💬 *ATENDIMENTO NO CHAT*",
    `   👥 Leads atendidos: *${week.attendedLeads}*`,
    `   ✉️ Mensagens enviadas pela equipe: *${week.humanMessages}*`,
    `   🆕 Leads novos na semana: *${week.newLeads}*`,
    "",
    "👤 *Por atendente*",
    ...attendants,
    "",
    "_Gerado automaticamente pelo Sistema Karrer._",
  ].join("\n");
}

export async function sendContractsReports(env: AppEnv, generatedAt: Date = new Date()): Promise<ReportDeliverySummary> {
  const reportDate = manausDate(generatedAt);
  const messages = [buildContractsDailyMessage(await loadContractsDailySnapshot(env, reportDate))];
  if (isFridayInManaus(reportDate)) messages.push(buildContractsWeeklyMessage(await loadContractsWeekSnapshot(env, reportDate)));
  const [karinyPhone, alyssonPhone] = await Promise.all([getApiHubSecret(env, "KARINY_WHATSAPP_PHONE"), getApiHubSecret(env, "ALYSSON_WHATSAPP_PHONE")]);
  const recipients: ReportRecipient[] = [
    { key: "karine", label: "Dra. Karine", phone: karinyPhone },
    { key: "alysson", label: "Dr. Alysson", phone: alyssonPhone },
  ];
  return deliverReportMessages(env, { kind: "contracts", reportDate, recipients, messages, event: "contracts_whatsapp_report" });
}
