import { formatCnj, manausDate, publicationSubject } from "./publications";
import { deliverReportMessages, type ReportRecipient } from "./report-delivery";
import type { AppEnv } from "./types";
import { getApiHubSecret } from "./api-hub-secrets";
import { buildTeamAttendanceText, loadTeamAttendance, type TeamAttendance } from "./team-attendance";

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

type ArrivalReportRow = {
  cnjNumber: string | null;
  tribunal: string | null;
  classification: string | null;
  communicationType: string | null;
  summaryJson: string | null;
  docKind: string | null;
  client: string | null;
  counterparty: string | null;
  dueOn: string | null;
  lawyers: string | null;
};

type MovementReportRow = {
  internalCode: string;
  title: string;
  processTitle: string;
  source: string;
  happenedAt: string;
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
  arrivals?: ArrivalReportRow[];
  arrivalTotal?: number;
  movements?: MovementReportRow[];
  movementTotal?: number;
  tasksDoneToday?: number;
  /** Atendimento da equipe (usuários do sistema, por número). Quando existe, substitui a lista de clientes atendidos na mensagem 4. */
  team?: TeamAttendance;
}

export interface DailyReportDeliverySummary {
  reportDate: string;
  recipientsConfigured: number;
  messagesSent: number;
  messagesSkipped: number;
  messagesFailed: number;
}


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

const RULE = "━━━━━━━━━━━━━━━━━━━━";
const DOC_KIND_LABELS: Record<string, string> = {
  sentenca: "Sentença", acordao: "Acórdão", decisao_monocratica: "Decisão monocrática", decisao: "Decisão", despacho: "Despacho",
  ato_ordinatorio: "Ato ordinatório", notificacao: "Notificação", intimacao: "Intimação", distribuicao: "Distribuição", ata: "Ata de sessão",
};

function longDateLabel(reportDate: string): string {
  const date = new Date(`${reportDate}T12:00:00Z`);
  const weekday = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long" }).format(date);
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${dateLabel(reportDate)}`;
}

/** Cinco mensagens em "cartões": painel do dia, intimações que chegaram, processos e movimentações, atendimentos e leitura/prazos urgentes. */
export function buildDailyReportMessages(snapshot: DailyReportSnapshot): string[] {
  const heading = `🏛️ *KARRER ADVOGADOS*\n📊 *RELATÓRIO DIÁRIO*\n📅 ${longDateLabel(snapshot.reportDate)} · 17h (Manaus)\n${RULE}`;
  const total = 5;
  const footer = (index: number, title: string) => `${RULE}\n_${index}/${total} · ${title}_`;
  const arrivals = snapshot.arrivals ?? [];
  const arrivalTotal = snapshot.arrivalTotal ?? arrivals.length;
  const movements = snapshot.movements ?? [];
  const movementTotal = snapshot.movementTotal ?? movements.length;

  const processes = formatList(snapshot.processes, snapshot.processTotal, (process, index) => {
    const number = formatCnj(process.cnjNumber) ?? process.cnjNumber ?? "CNJ não informado";
    return `*${index}. ${shorten(process.internalCode, 32)}*\n${shorten(process.title, 72)}\n📌 CNJ: ${number}\n🕐 Cadastro: ${dateTimeLabel(process.createdAt)}`;
  }, "Nenhum processo cadastrado hoje.");
  const movementLines = formatList(movements, movementTotal, (movement, index) => {
    const origin = movement.source === "judicial" ? "⚖️ Judicial" : movement.source === "system" ? "🤖 Sistema" : "✍️ Equipe";
    return `*${index}. ${shorten(movement.internalCode, 28)}* · ${shorten(movement.title, 56)}\n${origin} · ${dateTimeLabel(movement.happenedAt)}`;
  }, "Nenhuma movimentação registrada nos processos hoje.");
  const clients = formatList(snapshot.attendedClients, snapshot.attendedTotal, (client, index) => {
    const name = cleanLabel(client.clientName, client.clientPhone);
    const attendants = client.attendantNames ? shorten(client.attendantNames.replace(/,/g, ", "), 48) : "Não identificado";
    return `*${index}. ${shorten(name, 58)}*\n💬 ${client.messageCount} mensagem${client.messageCount === 1 ? "" : "s"}\n👤 Atendente: ${attendants}\n🕐 Último atendimento: ${dateTimeLabel(client.lastAt)}`;
  }, "Nenhum cliente com atendimento humano registrado hoje.");
  const arrivalLines = formatList(arrivals, arrivalTotal, (arrival, index) => {
    const kind = (arrival.docKind && DOC_KIND_LABELS[arrival.docKind]) ?? publicationSubjectFromRow({ classification: arrival.classification, communicationType: arrival.communicationType, summaryJson: arrival.summaryJson });
    const number = formatCnj(arrival.cnjNumber) ?? arrival.cnjNumber ?? "CNJ não informado";
    const parties = arrival.client ? `${shorten(arrival.client, 40)}${arrival.counterparty ? ` × ${shorten(arrival.counterparty, 36)}` : ""}` : "Partes não identificadas";
    const due = arrival.dueOn ? `⏰ Prazo: ${dateLabel(arrival.dueOn)}` : "⏰ Sem prazo identificado no texto";
    const lawyers = arrival.lawyers ? `\n👤 ${shorten(arrival.lawyers.replace(/,\s*/g, ", "), 56)}` : "";
    return `*${index}. ${shorten(kind, 40)}* · ${arrival.tribunal ?? "Tribunal não informado"}\n👥 ${parties}\n📌 ${number}\n${due}${lawyers}`;
  }, "Nenhuma intimação nova chegou hoje.");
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

  const panel = [
    "📋 *PAINEL DO DIA*",
    "",
    `📬 Intimações que chegaram hoje: *${arrivalTotal}*`,
    `🔴 Intimações ainda não lidas: *${snapshot.unreadTotal}*`,
    `⚖️ Prazos críticos/legais (próx. ${URGENT_WINDOW_DAYS} dias): *${snapshot.urgentDeadlineTotal}*`,
    "",
    `📁 Processos cadastrados: *${snapshot.processTotal}*`,
    `🧾 Movimentações registradas: *${movementTotal}*`,
    "",
    `💬 Clientes atendidos no chat: *${snapshot.attendedTotal}*`,
    `✅ Tarefas concluídas hoje: *${snapshot.tasksDoneToday ?? 0}*`,
    `⚠️ Tarefas urgentes/próximas: *${snapshot.urgentTaskTotal}*`,
  ].join("\n");

  return [
    `${heading}\n\n${panel}\n\n${footer(1, "Painel do dia")}`,
    `${heading}\n\n📬 *INTIMAÇÕES QUE CHEGARAM HOJE*\nTotal: *${arrivalTotal}*\n\n${arrivalLines.join("\n\n")}\n\n${footer(2, "Intimações que chegaram")}`,
    `${heading}\n\n📁 *PROCESSOS CADASTRADOS HOJE*\nTotal: *${snapshot.processTotal}*\n\n${processes.join("\n\n")}\n\n🧾 *MOVIMENTAÇÕES DOS PROCESSOS HOJE*\nTotal: *${movementTotal}*\n\n${movementLines.join("\n\n")}\n\n${footer(3, "Processos e movimentações")}`,
    snapshot.team
      ? `${heading}\n\n${buildTeamAttendanceText(snapshot.team)}\n\n${footer(4, "Atendimento da equipe")}`
      : `${heading}\n\n💬 *CLIENTES ATENDIDOS NO CHAT*\nTotal: *${snapshot.attendedTotal}*\n\n${clients.join("\n\n")}\n\n${footer(4, "Clientes atendidos no chat")}`,
    `${heading}\n\n⚖️ *LEITURA E PRAZOS URGENTES*\n\n🔴 *Intimações não lidas: ${snapshot.unreadTotal}*\n\n${unread.join("\n\n")}\n\n⚠️ *Tarefas urgentes/próximas: ${snapshot.urgentTaskTotal}*\n\n${tasks.join("\n\n")}\n\n⚖️ *Prazos judiciais críticos/legais: ${snapshot.urgentDeadlineTotal}*\n\n${deadlines.join("\n\n")}\n\n${footer(5, "Leitura e prazos urgentes")}`,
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

  const arrivalWhere = "p.cancelled_at IS NULL AND p.processing_status <> 'cancelled' AND date(p.created_at, '-4 hours') = ?1";
  const arrivalCount = await env.DB.prepare(`SELECT COUNT(*) AS total FROM judicial_publications p WHERE ${arrivalWhere}`).bind(reportDate).first<{ total: number }>().catch(() => null);
  const arrivals = await env.DB.prepare(`SELECT p.cnj_number AS cnjNumber, p.tribunal, p.classification, p.communication_type AS communicationType, p.summary_json AS summaryJson,
      a.doc_kind AS docKind, a.client_name AS client, a.counterparty_name AS counterparty,
      (SELECT d.due_on FROM publication_deadlines d WHERE d.publication_id = p.id AND d.kind = 'legal' AND d.due_on IS NOT NULL LIMIT 1) AS dueOn,
      (SELECT group_concat(ml.full_name, ', ') FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.publication_id = p.id) AS lawyers
    FROM judicial_publications p LEFT JOIN publication_analysis a ON a.publication_id = p.id
    WHERE ${arrivalWhere} ORDER BY p.created_at ASC LIMIT ${MAX_ITEMS_PER_SECTION}`).bind(reportDate).all<ArrivalReportRow>().catch(() => ({ results: [] as ArrivalReportRow[] }));
  const movementWhere = "date(pt.happened_at, '-4 hours') = ?1";
  const movementCount = await env.DB.prepare(`SELECT COUNT(*) AS total FROM process_timeline pt WHERE ${movementWhere}`).bind(reportDate).first<{ total: number }>().catch(() => null);
  const movements = await env.DB.prepare(`SELECT lp.internal_code AS internalCode, pt.title, COALESCE(NULLIF(lp.title, ''), 'Processo') AS processTitle, pt.source, pt.happened_at AS happenedAt
    FROM process_timeline pt JOIN legal_processes lp ON lp.id = pt.process_id WHERE ${movementWhere} ORDER BY pt.happened_at DESC LIMIT 8`).bind(reportDate).all<MovementReportRow>().catch(() => ({ results: [] as MovementReportRow[] }));
  const doneToday = await env.DB.prepare("SELECT COUNT(*) AS total FROM tasks WHERE status = 'done' AND date(completed_at, '-4 hours') = ?1").bind(reportDate).first<{ total: number }>().catch(() => null);

  return {
    reportDate,
    arrivals: arrivals.results,
    arrivalTotal: Number(arrivalCount?.total ?? 0),
    movements: movements.results,
    movementTotal: Number(movementCount?.total ?? 0),
    tasksDoneToday: Number(doneToday?.total ?? 0),
    team: await loadTeamAttendance(env, reportDate).catch((reason) => { console.error(JSON.stringify({ event: "daily_report.team_failed", reason: reason instanceof Error ? reason.message : "unknown" })); return undefined; }),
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
  const result = await deliverReportMessages(env, { kind: "daily", reportDate, recipients, messages, event: "daily_whatsapp_report" });
  return { reportDate, recipientsConfigured: result.recipientsConfigured, messagesSent: result.messagesSent, messagesSkipped: result.messagesSkipped, messagesFailed: result.messagesFailed };
}
