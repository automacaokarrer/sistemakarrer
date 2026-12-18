/**
 * PAINEL DO RESPONSÁVEL por WhatsApp, todo dia às 18h (Manaus), SÓ para o número do administrador
 * (`ADMIN_WHATSAPP_PHONE`). É o relatório novo, em validação: os relatórios antigos (contratos das 16h,
 * diário das 17h, manhã das 8h) continuam indo para a Dra. Karine e o Dr. Alysson sem alteração.
 *
 * Contagem de contratos: a fonte é `contract_events` com `kind = 'signed'`, somando `quantity` — a equipe
 * informa a quantidade ao mover o lead para "contrato assinado", e um registro pode valer mais de um contrato.
 * NÃO usamos `audit_logs` aqui: lá a mesma conversa aparece a cada movimentação de etapa (14 conversas já foram
 * movidas mais de uma vez, 69 eventos para 47 conversas), o que inflava o número.
 * Conversa parada na etapa "assinado" sem registro de quantidade NÃO é contada por conta própria: vai para a
 * seção "conferir", para a equipe completar o dado.
 */
import { getApiHubSecret } from "./api-hub-secrets";
import { manausDate } from "./publications";
import { deliverReportMessages, type ReportDeliverySummary, type ReportRecipient } from "./report-delivery";
import type { AppEnv } from "./types";

const TIME_ZONE = "America/Manaus";
const RULE = "━━━━━━━━━━━━━━━━━━";
/** O WhatsApp quebra a linha por volta de 32 caracteres no celular; os blocos de número respeitam esse limite. */
const COLUMN = 22;
const LABEL_MAX = 18;
const MAX_PENDING_NAMES = 4;

export interface OriginTotals { label: string; clients: number; contracts: number }
export interface PeriodTotals { from: string; to: string; byOrigin: OriginTotals[]; clients: number; contracts: number }
export interface PendingQuantity { client: string; origin: string }

export interface OwnerSnapshot {
  reportDate: string;
  today: PeriodTotals;
  week: PeriodTotals;
  month: PeriodTotals;
  legal: { publications: number; deadlines: number; dueSoon: number; newProcesses: number };
  team: { created: number; done: number; overdue: number };
  service: { newLeads: number; attended: number; messages: number; lost: number };
  pendingQuantity: PendingQuantity[];
}

export function isOwnerReportHour(value: Date | number): boolean {
  const date = typeof value === "number" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).formatToParts(date).find((part) => part.type === "hour")?.value === "18";
}

function noon(day: string): Date { return new Date(`${day}T12:00:00Z`); }
function shortBr(day: string): string { const [, month, date] = day.split("-"); return `${date}/${month}`; }
function weekday(day: string): string { return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short" }).format(noon(day)).replace(".", ""); }
function capitalize(value: string): string { return value.charAt(0).toUpperCase() + value.slice(1); }
/** Segunda-feira da semana de `day`. */
export function weekStartOf(day: string): string {
  const date = noon(day);
  return new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}
export function monthStartOf(day: string): string { return `${day.slice(0, 7)}-01`; }
function addDays(day: string, amount: number): string { return new Date(noon(day).getTime() + amount * 86_400_000).toISOString().slice(0, 10); }

function shorten(value: string, limit: number): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}
/** Uma linha do bloco monoespaçado: rótulo à esquerda, número alinhado à direita. */
function row(label: string, value: number | string): string {
  const name = shorten(label, LABEL_MAX);
  const text = String(value);
  return name + " ".repeat(Math.max(1, COLUMN - name.length - text.length)) + text;
}
function block(lines: string[]): string[] { return lines.length ? ["```", ...lines, "```"] : []; }

interface ContractRow { day: string; origin: string; clients: number; contracts: number }

async function contractRows(env: AppEnv, from: string, to: string): Promise<ContractRow[]> {
  const rows = await env.DB.prepare(`SELECT date(e.created_at, '-4 hours') AS day,
      COALESCE(NULLIF(i.name, ''), CASE WHEN cc.instance_ref = 'env-default' THEN 'Tráfego' ELSE 'Outro número' END) AS origin,
      COUNT(*) AS clients, SUM(e.quantity) AS contracts
    FROM contract_events e
    JOIN conversation_channels cc ON cc.id = e.conversation_id
    LEFT JOIN api_hub_zapi_instances i ON i.id = cc.instance_ref
    WHERE e.kind = 'signed' AND date(e.created_at, '-4 hours') BETWEEN ?1 AND ?2
    GROUP BY day, origin`).bind(from, to).all<ContractRow>();
  return (rows.results ?? []).map((row) => ({ day: row.day, origin: row.origin, clients: Number(row.clients), contracts: Number(row.contracts) }));
}

function totalsBetween(rows: ContractRow[], from: string, to: string): PeriodTotals {
  const inRange = rows.filter((row) => row.day >= from && row.day <= to);
  const byOrigin = new Map<string, OriginTotals>();
  for (const row of inRange) {
    const current = byOrigin.get(row.origin) ?? { label: row.origin, clients: 0, contracts: 0 };
    byOrigin.set(row.origin, { label: row.origin, clients: current.clients + row.clients, contracts: current.contracts + row.contracts });
  }
  const list = [...byOrigin.values()].sort((a, b) => b.contracts - a.contracts || a.label.localeCompare(b.label));
  return { from, to, byOrigin: list, clients: list.reduce((sum, o) => sum + o.clients, 0), contracts: list.reduce((sum, o) => sum + o.contracts, 0) };
}

export async function loadOwnerSnapshot(env: AppEnv, reportDate: string): Promise<OwnerSnapshot> {
  const weekFrom = weekStartOf(reportDate);
  const monthFrom = monthStartOf(reportDate);
  const from = monthFrom < weekFrom ? monthFrom : weekFrom;
  const rows = await contractRows(env, from, reportDate);

  const [publications, deadlines, dueSoon, newProcesses, tasks, service, lost, pending] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS total FROM judicial_publications WHERE cancelled_at IS NULL AND published_on BETWEEN ?1 AND ?2").bind(weekFrom, reportDate).first<{ total: number }>(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM publication_deadlines WHERE date(created_at, '-4 hours') BETWEEN ?1 AND ?2").bind(weekFrom, reportDate).first<{ total: number }>(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM publication_deadlines WHERE status != 'done' AND due_on BETWEEN ?1 AND ?2").bind(reportDate, addDays(reportDate, 7)).first<{ total: number }>(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM legal_processes WHERE date(created_at, '-4 hours') BETWEEN ?1 AND ?2").bind(weekFrom, reportDate).first<{ total: number }>(),
    env.DB.prepare(`SELECT
        (SELECT COUNT(*) FROM tasks WHERE date(created_at, '-4 hours') BETWEEN ?1 AND ?2) AS created,
        (SELECT COUNT(*) FROM tasks WHERE status = 'done' AND date(completed_at, '-4 hours') BETWEEN ?1 AND ?2) AS done,
        (SELECT COUNT(*) FROM tasks WHERE status != 'done' AND due_at IS NOT NULL AND date(due_at, '-4 hours') < ?2) AS overdue`).bind(weekFrom, reportDate).first<{ created: number; done: number; overdue: number }>(),
    env.DB.prepare(`SELECT
        (SELECT COUNT(*) FROM conversations WHERE date(created_at, '-4 hours') BETWEEN ?1 AND ?2) AS newLeads,
        (SELECT COUNT(DISTINCT conversation_id) FROM messages WHERE direction = 'outbound' AND sender_user_id IS NOT NULL AND status != 'failed' AND date(created_at, '-4 hours') BETWEEN ?1 AND ?2) AS attended,
        (SELECT COUNT(*) FROM messages WHERE direction = 'outbound' AND sender_user_id IS NOT NULL AND status != 'failed' AND date(created_at, '-4 hours') BETWEEN ?1 AND ?2) AS messages`).bind(weekFrom, reportDate).first<{ newLeads: number; attended: number; messages: number }>(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM conversation_channels WHERE lost_at IS NOT NULL AND date(lost_at, '-4 hours') BETWEEN ?1 AND ?2").bind(weekFrom, reportDate).first<{ total: number }>(),
    env.DB.prepare(`SELECT COALESCE(NULLIF(ct.name, ''), ct.phone, 'Cliente') AS client,
        COALESCE(NULLIF(i.name, ''), CASE WHEN cc.instance_ref = 'env-default' THEN 'Tráfego' ELSE 'Outro número' END) AS origin
      FROM conversation_channels cc
      LEFT JOIN api_hub_zapi_instances i ON i.id = cc.instance_ref
      LEFT JOIN conversations c ON c.id = cc.conversation_id
      LEFT JOIN contacts ct ON ct.id = COALESCE(cc.contact_id, c.contact_id)
      WHERE cc.stage = 'contract_signed'
        AND NOT EXISTS (SELECT 1 FROM contract_events e WHERE e.conversation_id = cc.id AND e.kind = 'signed')
      ORDER BY cc.updated_at DESC`).all<PendingQuantity>(),
  ]);

  return {
    reportDate,
    today: totalsBetween(rows, reportDate, reportDate),
    week: totalsBetween(rows, weekFrom, reportDate),
    month: totalsBetween(rows, monthFrom, reportDate),
    legal: { publications: Number(publications?.total ?? 0), deadlines: Number(deadlines?.total ?? 0), dueSoon: Number(dueSoon?.total ?? 0), newProcesses: Number(newProcesses?.total ?? 0) },
    team: { created: Number(tasks?.created ?? 0), done: Number(tasks?.done ?? 0), overdue: Number(tasks?.overdue ?? 0) },
    service: { newLeads: Number(service?.newLeads ?? 0), attended: Number(service?.attended ?? 0), messages: Number(service?.messages ?? 0), lost: Number(lost?.total ?? 0) },
    pendingQuantity: (pending.results ?? []).map((row) => ({ client: row.client, origin: row.origin })),
  };
}

/** Bloco de uma faixa de tempo: uma linha por número de origem, e o total só quando há mais de um. */
function periodBlock(period: PeriodTotals): string[] {
  if (!period.contracts) return [row("Nenhum", 0)];
  const lines = period.byOrigin.map((origin) => row(origin.label, origin.contracts));
  if (period.byOrigin.length > 1) lines.push(row("Total", period.contracts));
  if (period.clients !== period.contracts) lines.push(row("Clientes", period.clients));
  return lines;
}

export function buildOwnerMessage(snapshot: OwnerSnapshot): string {
  const { legal, team, service } = snapshot;
  const lines: string[] = [
    "🏛️ *KARRER & ADVOGADOS*",
    "📊 *PAINEL DO RESPONSÁVEL*",
    `📅 ${capitalize(weekday(snapshot.reportDate))}, ${shortBr(snapshot.reportDate)} · 18h`,
    RULE,
    "",
    "🎯 *CONTRATOS ASSINADOS*",
    "_hoje_",
    ...block(periodBlock(snapshot.today)),
    `_na semana (${shortBr(snapshot.week.from)} a ${shortBr(snapshot.week.to)})_`,
    ...block(periodBlock(snapshot.week)),
    `_no mês até agora (desde ${shortBr(snapshot.month.from)})_`,
    ...block(periodBlock(snapshot.month)),
  ];

  if (legal.publications || legal.deadlines || legal.dueSoon || legal.newProcesses) {
    lines.push("", "⚖️ *JURÍDICO NA SEMANA*", ...block([
      row("Intimações", legal.publications),
      row("Prazos novos", legal.deadlines),
      row("Vencendo em 7 dias", legal.dueSoon),
      row("Processos novos", legal.newProcesses),
    ]));
  }

  if (team.created || team.done || team.overdue) {
    lines.push("", "✅ *EQUIPE NA SEMANA*", ...block([
      row("Tarefas criadas", team.created),
      row("Concluídas", team.done),
      row("Em atraso", team.overdue),
    ]));
  }

  if (service.newLeads || service.attended || service.messages || service.lost) {
    lines.push("", "💬 *ATENDIMENTO NA SEMANA*", ...block([
      row("Leads novos", service.newLeads),
      row("Leads atendidos", service.attended),
      row("Mensagens", service.messages),
      row("Leads perdidos", service.lost),
    ]));
  }

  if (snapshot.pendingQuantity.length) {
    const names = snapshot.pendingQuantity.slice(0, MAX_PENDING_NAMES).map((item) => `• ${shorten(item.client, 24)}`);
    if (snapshot.pendingQuantity.length > MAX_PENDING_NAMES) names.push(`• e mais ${snapshot.pendingQuantity.length - MAX_PENDING_NAMES}`);
    lines.push("", "⚠️ *CONFERIR*", `Na etapa assinado sem a`, `quantidade informada:`, ...names, "_Não entram na contagem._");
  }

  lines.push("", "_Sistema Karrer_");
  return lines.join("\n");
}

export async function sendOwnerReport(env: AppEnv, generatedAt: Date = new Date()): Promise<ReportDeliverySummary> {
  const reportDate = manausDate(generatedAt);
  const message = buildOwnerMessage(await loadOwnerSnapshot(env, reportDate));
  const recipients: ReportRecipient[] = [{ key: "owner", label: "Responsável", phone: await getApiHubSecret(env, "ADMIN_WHATSAPP_PHONE") }];
  return deliverReportMessages(env, { kind: "owner-panel", reportDate, recipients, messages: [message], event: "owner_whatsapp_report" });
}
