import { HttpError } from "./http";
import { formatCnj, manausDate, publicationSubject } from "./publications";
import { sendTextDetailed } from "./zapi";
import type { AppEnv } from "./types";
import { getApiHubSecret } from "./api-hub-secrets";

const MANAUS_TIME_ZONE = "America/Manaus";
const MAX_ITEMS_PER_SECTION = 12;
const URGENT_WINDOW_DAYS = 3;

type ProcessReportRow = {
  internalCode: string;
  cnjNumber: string | null;
  title: string;
  createdAt: string;
};

type AttendedClientReportRow = {
  clientName: string | null;
  clientPhone: string;
  messageCount: number;
  attendantNames: string | null;
  lastAt: string;
};

type UnreadPublicationReportRow = {
  cnjNumber: string | null;
  processInternalCode: string | null;
  classification: string | null;
  communicationType: string | null;
  summaryJson: string | null;
  publishedOn: string | null;
  createdAt: string;
};

type UrgentTaskReportRow = {
  title: string;
  priority: string;
  dueAt: string | null;
  contactName: string | null;
  processInternalCode: string | null;
  assigneeName: string | null;
};

type UrgentDeadlineReportRow = {
  kind: "critical" | "legal";
  dueOn: string | null;
  status: string;
  cnjNumber: string | null;
  processInternalCode: string | null;
  summaryJson: string | null;
  classification: string | null;
  communicationType: string | null;
};

export interface DailyReportSnapshot {
  reportDate: string;
  processes: ProcessReportRow[];
  processTotal: number;
  attendedClients: AttendedClientReportRow[];
  attendedTotal: number;
  unreadPublications: UnreadPublicationReportRow[];
  unreadTotal: number;
  urgentTasks: UrgentTaskReportRow[];
  urgentTaskTotal: number;
  urgentDeadlines: UrgentDeadlineReportRow[];
  urgentDeadlineTotal: number;
}

export interface DailyReportDeliverySummary {
  reportDate: string;
  recipientsConfigured: number;
  messagesSent: number;
  messagesSkipped: number;
  messagesFailed: number;
}

type ReportRecipient = {
  key: "karine" | "thiago" | "alysson";
  label: string;
  phone: string | undefined;
};

function parseSummary(value: string | null): { subject?: string } {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" ? parsed as { subject?: string } : {};
  } catch {
    return {};
  }
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return "sem data";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value.slice(0, 10);
}

function dateTimeLabel(value: string | null | undefined): string {
  if (!value) return "sem data";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return dateLabel(value);
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: MANAUS_TIME_ZONE,
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

function cleanLabel(value: string | null | undefined, fallback: string): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text || fallback;
}

function shorten(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function formatList<T>(items: T[], total: number, formatter: (item: T, index: number) => string, empty: string): string[] {
  if (!total) return [empty];
  const lines = items.slice(0, MAX_ITEMS_PER_SECTION).map((item, index) => formatter(item, index + 1));
  const hidden = Math.max(0, total - items.length);
  if (hidden) lines.push(`_${hidden} item${hidden === 1 ? "" : "s"} adicional${hidden === 1 ? "" : "is"} não exibido${hidden === 1 ? "" : "s"}._`);
  return lines;
}

function priorityLabel(priority: string): string {
  return priority === "urgent" ? "URGENTE" : priority === "high" ? "ALTA" : priority.toUpperCase();
}

function deadlineState(dueOn: string | null, reportDate: string): string {
  if (dueOn && dueOn < reportDate) return "VENCIDO";
  return `vence ${dateLabel(dueOn)}`;
}

function publicationSubjectFromRow(row: Pick<UnreadPublicationReportRow, "classification" | "communicationType" | "summaryJson">): string {
  return publicationSubject(row.classification, parseSummary(row.summaryJson).subject, row.communicationType);
}

export function isDailyReportHour(value: Date | number): boolean {
  const date = typeof value === "number" ? new Date(value) : value;
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: MANAUS_TIME_ZONE,
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date).find((part) => part.type === "hour")?.value;
  return hour === "17";
}

export function buildDailyReportMessages(snapshot: DailyReportSnapshot): [string, string, string] {
  const heading = `🏛️ *KARRER ADVOGADOS*\n📊 *Relatório diário · ${dateLabel(snapshot.reportDate)} · 17h (Manaus)*`;
  const processes = formatList(snapshot.processes, snapshot.processTotal, (process, index) => {
    const number = formatCnj(process.cnjNumber) ?? process.cnjNumber ?? "CNJ não informado";
    return `*${index}. ${shorten(process.internalCode, 32)}*\n${shorten(process.title, 72)}\n📌 CNJ: ${number}\n🕐 Cadastro: ${dateTimeLabel(process.createdAt)}`;
  }, "Nenhum processo cadastrado hoje.");
  const clients = formatList(snapshot.attendedClients, snapshot.attendedTotal, (client, index) => {
    const name = cleanLabel(client.clientName, client.clientPhone);
    const attendants = client.attendantNames ? shorten(client.attendantNames.replace(/,/g, ", "), 48) : "Não identificado";
    return `*${index}. ${shorten(name, 58)}*\n💬 ${client.messageCount} mensagem${client.messageCount === 1 ? "" : "s"}\n👤 Atendente: ${attendants}\n🕐 Último atendimento: ${dateTimeLabel(client.lastAt)}`;
  }, "Nenhum cliente com atendimento humano registrado hoje.");
  const unread = formatList(snapshot.unreadPublications, snapshot.unreadTotal, (publication, index) => {
    const number = formatCnj(publication.cnjNumber) ?? publication.cnjNumber ?? "CNJ não informado";
    const internalCode = publication.processInternalCode ?? "Processo não vinculado";
    const date = dateLabel(publication.publishedOn ?? publication.createdAt);
    return `*${index}. ${shorten(publicationSubjectFromRow(publication), 48)}*\n📌 CNJ: ${number}\n🗂 Processo: ${internalCode}\n📅 Publicação: ${date}`;
  }, "Nenhuma intimação pendente de leitura.");
  const tasks = formatList(snapshot.urgentTasks, snapshot.urgentTaskTotal, (task, index) => {
    const due = task.dueAt && new Date(task.dueAt).toString() !== "Invalid Date" ? dateTimeLabel(task.dueAt) : "sem prazo";
    const context = [task.processInternalCode, task.contactName].filter(Boolean).join(" · ");
    const owner = task.assigneeName ? shorten(task.assigneeName, 32) : "Não atribuído";
    return `*${index}. ${priorityLabel(task.priority)} · ${shorten(task.title, 60)}*\n📅 Prazo: ${due}\n📌 Contexto: ${context ? shorten(context, 44) : "Não informado"}\n👤 Responsável: ${owner}`;
  }, "Nenhuma tarefa urgente ou próxima do vencimento.");
  const deadlines = formatList(snapshot.urgentDeadlines, snapshot.urgentDeadlineTotal, (deadline, index) => {
    const subject = publicationSubjectFromRow(deadline);
    const number = formatCnj(deadline.cnjNumber) ?? deadline.cnjNumber ?? "CNJ não informado";
    const process = deadline.processInternalCode ?? "Processo não vinculado";
    const kind = deadline.kind === "critical" ? "PRAZO FATAL" : "PRAZO LEGAL";
    return `*${index}. ${kind} · ${shorten(subject, 42)}*\n📌 CNJ: ${number}\n🗂 Processo: ${process}\n⏰ ${deadlineState(deadline.dueOn, snapshot.reportDate)}`;
  }, "Nenhum prazo judicial crítico ou legal nos próximos dias.");

  return [
    `${heading}\n\n📁 *PROCESSOS CADASTRADOS HOJE*\nTotal: *${snapshot.processTotal}*\n\n${processes.join("\n\n")}\n\n_1/3 · Processos cadastrados hoje_`,
    `${heading}\n\n💬 *CLIENTES ATENDIDOS NO CHAT*\nTotal: *${snapshot.attendedTotal}*\n\n${clients.join("\n\n")}\n\n_2/3 · Clientes atendidos no chat_`,
    `${heading}\n\n⚖️ *LEITURA E PRAZOS URGENTES*\n\n🔴 *Intimações não lidas: ${snapshot.unreadTotal}*\n\n${unread.join("\n\n")}\n\n⚠️ *Tarefas urgentes/próximas: ${snapshot.urgentTaskTotal}*\n\n${tasks.join("\n\n")}\n\n⚖️ *Prazos judiciais críticos/legais: ${snapshot.urgentDeadlineTotal}*\n\n${deadlines.join("\n\n")}\n\n_3/3 · Leitura e prazos urgentes_`,
  ];
}

export async function loadDailyReportSnapshot(env: AppEnv, reportDate: string): Promise<DailyReportSnapshot> {
  const processWhere = "date(lp.created_at, '-4 hours') = ?1";
  const processCount = await env.DB.prepare(`SELECT COUNT(*) AS total FROM legal_processes lp WHERE ${processWhere}`).bind(reportDate).first<{ total: number }>();
  const processes = await env.DB.prepare(`SELECT lp.internal_code AS internalCode, lp.cnj_number AS cnjNumber,
      COALESCE(NULLIF(lp.title, ''), 'Processo sem título') AS title, lp.created_at AS createdAt
    FROM legal_processes lp WHERE ${processWhere}
    ORDER BY lp.created_at ASC, lp.internal_code ASC LIMIT ${MAX_ITEMS_PER_SECTION}`).bind(reportDate).all<ProcessReportRow>();

  const attendedWhere = `m.direction = 'outbound' AND m.sender_user_id IS NOT NULL AND m.status != 'failed'
    AND date(m.created_at, '-4 hours') = ?1`;
  const attendedCount = await env.DB.prepare(`SELECT COUNT(DISTINCT c.id) AS total
    FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE ${attendedWhere}`).bind(reportDate).first<{ total: number }>();
  const attendedClients = await env.DB.prepare(`SELECT COALESCE(NULLIF(ct.name, ''), ct.phone) AS clientName,
      ct.phone AS clientPhone, COUNT(*) AS messageCount,
      GROUP_CONCAT(DISTINCT u.name) AS attendantNames, MAX(m.created_at) AS lastAt
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    JOIN contacts ct ON ct.id = c.contact_id
    LEFT JOIN users u ON u.id = m.sender_user_id
    WHERE ${attendedWhere}
    GROUP BY c.id, ct.id
    ORDER BY lastAt DESC LIMIT ${MAX_ITEMS_PER_SECTION}`).bind(reportDate).all<AttendedClientReportRow>();

  const unreadWhere = "p.operational_status = 'new'";
  const unreadCount = await env.DB.prepare(`SELECT COUNT(*) AS total FROM judicial_publications p WHERE ${unreadWhere}`).first<{ total: number }>();
  const unreadPublications = await env.DB.prepare(`SELECT p.cnj_number AS cnjNumber, lp.internal_code AS processInternalCode,
      p.classification, p.communication_type AS communicationType, p.summary_json AS summaryJson,
      p.published_on AS publishedOn, p.created_at AS createdAt
    FROM judicial_publications p
    LEFT JOIN legal_processes lp ON lp.id = p.process_id
    WHERE ${unreadWhere}
    ORDER BY p.created_at DESC LIMIT ${MAX_ITEMS_PER_SECTION}`).all<UnreadPublicationReportRow>();

  const dueDate = `date(?1, '+${URGENT_WINDOW_DAYS} day')`;
  const taskWhere = `t.status NOT IN ('done', 'cancelled') AND t.due_at IS NOT NULL
    AND date(t.due_at, '-4 hours') <= ${dueDate}`;
  const urgentTaskCount = await env.DB.prepare(`SELECT COUNT(*) AS total FROM tasks t WHERE ${taskWhere}`).bind(reportDate).first<{ total: number }>();
  const urgentTasks = await env.DB.prepare(`SELECT t.title, t.priority, t.due_at AS dueAt,
      c.name AS contactName, lp.internal_code AS processInternalCode, a.name AS assigneeName
    FROM tasks t
    LEFT JOIN contacts c ON c.id = t.contact_id
    LEFT JOIN legal_processes lp ON lp.id = t.process_id
    LEFT JOIN users a ON a.id = t.assignee_id
    WHERE ${taskWhere}
    ORDER BY CASE t.status WHEN 'in_progress' THEN 1 ELSE 2 END,
      CASE t.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 ELSE 3 END,
      t.due_at ASC LIMIT ${MAX_ITEMS_PER_SECTION}`).bind(reportDate).all<UrgentTaskReportRow>();

  const deadlineWhere = `d.kind IN ('critical', 'legal') AND d.due_on IS NOT NULL
    AND d.due_on <= ${dueDate} AND d.status != 'invalidated'
    AND p.operational_status != 'completed'`;
  const urgentDeadlineCount = await env.DB.prepare(`SELECT COUNT(*) AS total
    FROM publication_deadlines d JOIN judicial_publications p ON p.id = d.publication_id
    WHERE ${deadlineWhere}`).bind(reportDate).first<{ total: number }>();
  const urgentDeadlines = await env.DB.prepare(`SELECT d.kind, d.due_on AS dueOn, d.status,
      p.cnj_number AS cnjNumber, lp.internal_code AS processInternalCode,
      p.summary_json AS summaryJson, p.classification, p.communication_type AS communicationType
    FROM publication_deadlines d
    JOIN judicial_publications p ON p.id = d.publication_id
    LEFT JOIN legal_processes lp ON lp.id = p.process_id
    WHERE ${deadlineWhere}
    ORDER BY d.due_on ASC, CASE d.kind WHEN 'critical' THEN 1 ELSE 2 END
    LIMIT ${MAX_ITEMS_PER_SECTION}`).bind(reportDate).all<UrgentDeadlineReportRow>();

  return {
    reportDate,
    processes: processes.results,
    processTotal: Number(processCount?.total ?? 0),
    attendedClients: attendedClients.results,
    attendedTotal: Number(attendedCount?.total ?? 0),
    unreadPublications: unreadPublications.results,
    unreadTotal: Number(unreadCount?.total ?? 0),
    urgentTasks: urgentTasks.results,
    urgentTaskTotal: Number(urgentTaskCount?.total ?? 0),
    urgentDeadlines: urgentDeadlines.results,
    urgentDeadlineTotal: Number(urgentDeadlineCount?.total ?? 0),
  };
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function reserveMessage(env: AppEnv, reportDate: string, recipientKey: ReportRecipient["key"], messageIndex: number, contentHash: string): Promise<boolean> {
  const id = crypto.randomUUID();
  const inserted = await env.DB.prepare(`INSERT OR IGNORE INTO daily_whatsapp_report_deliveries
    (id, report_date, recipient_key, message_index, content_hash, status)
    VALUES (?1, ?2, ?3, ?4, ?5, 'pending')`)
    .bind(id, reportDate, recipientKey, messageIndex, contentHash).run();
  if (Number(inserted.meta?.changes ?? 0) > 0) return true;
  const retry = await env.DB.prepare(`UPDATE daily_whatsapp_report_deliveries
    SET status = 'pending', content_hash = ?1, error_message = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE report_date = ?2 AND recipient_key = ?3 AND message_index = ?4 AND status = 'failed'`)
    .bind(contentHash, reportDate, recipientKey, messageIndex).run();
  return Number(retry.meta?.changes ?? 0) > 0;
}

async function completeMessage(env: AppEnv, reportDate: string, recipientKey: ReportRecipient["key"], messageIndex: number, result: { messageId: string | null }): Promise<void> {
  await env.DB.prepare(`UPDATE daily_whatsapp_report_deliveries
    SET status = 'sent', provider_message_id = ?1, error_message = NULL,
      sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE report_date = ?2 AND recipient_key = ?3 AND message_index = ?4`)
    .bind(result.messageId, reportDate, recipientKey, messageIndex).run();
}

async function failMessage(env: AppEnv, reportDate: string, recipientKey: ReportRecipient["key"], messageIndex: number, reason: unknown): Promise<void> {
  const status = reason instanceof HttpError && reason.status === 504 ? "uncertain" : "failed";
  const errorMessage = reason instanceof Error ? reason.message.slice(0, 500) : "Falha desconhecida no envio.";
  await env.DB.prepare(`UPDATE daily_whatsapp_report_deliveries
    SET status = ?1, error_message = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE report_date = ?3 AND recipient_key = ?4 AND message_index = ?5`)
    .bind(status, errorMessage, reportDate, recipientKey, messageIndex).run();
}

export async function sendDailyWhatsAppReports(env: AppEnv, generatedAt: Date = new Date()): Promise<DailyReportDeliverySummary> {
  const reportDate = manausDate(generatedAt);
  const snapshot = await loadDailyReportSnapshot(env, reportDate);
  const messages = buildDailyReportMessages(snapshot);
  const [karinyPhone, thiagoPhone, alyssonPhone] = await Promise.all([getApiHubSecret(env, "KARINY_WHATSAPP_PHONE"), getApiHubSecret(env, "THIAGO_WHATSAPP_PHONE"), getApiHubSecret(env, "ALYSSON_WHATSAPP_PHONE")]);
  const recipients: ReportRecipient[] = [
    { key: "karine", label: "Dra. Karine", phone: karinyPhone },
    { key: "thiago", label: "Thiago", phone: thiagoPhone },
    { key: "alysson", label: "Dr. Alysson", phone: alyssonPhone },
  ];
  const summary: DailyReportDeliverySummary = { reportDate, recipientsConfigured: 0, messagesSent: 0, messagesSkipped: 0, messagesFailed: 0 };

  for (const recipient of recipients) {
    if (!recipient.phone) {
      console.error(JSON.stringify({ event: "daily_whatsapp_report.recipient_not_configured", recipient: recipient.key }));
      continue;
    }
    summary.recipientsConfigured += 1;
    for (const [index, message] of messages.entries()) {
      const messageIndex = index + 1;
      const contentHash = await sha256(message);
      const reserved = await reserveMessage(env, reportDate, recipient.key, messageIndex, contentHash);
      if (!reserved) {
        summary.messagesSkipped += 1;
        continue;
      }
      try {
        const result = await sendTextDetailed(env, recipient.phone, message);
        await completeMessage(env, reportDate, recipient.key, messageIndex, result);
        summary.messagesSent += 1;
      } catch (reason) {
        await failMessage(env, reportDate, recipient.key, messageIndex, reason);
        summary.messagesFailed += 1;
        console.error(JSON.stringify({ event: "daily_whatsapp_report.send_failed", recipient: recipient.key, messageIndex, reason: reason instanceof Error ? reason.message : "unknown" }));
      }
    }
  }
  console.log(JSON.stringify({ event: "daily_whatsapp_report.completed", ...summary }));
  return summary;
}
