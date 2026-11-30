/**
 * Relatório da MANHÃ (8h, Manaus) por WhatsApp para a Dra. Kariny, o Dr. Alysson e o administrador: as intimações que CHEGARAM desde
 * o relatório anterior (janela de 8h a 8h), com o processo, as partes, o ato e o PRAZO de cada uma. Usa os mesmos prazos da Controladoria
 * (do texto da intimação ou, na falta dele, o prazo padrão sugerido — sempre dito como sugestão). Sábado e domingo só saem se chegou algo.
 */
import { getApiHubSecret } from "./api-hub-secrets";
import { json } from "./http";
import { audit } from "./repository";
import { buildItems, SELECT, type ControladoriaItem, type Row } from "./controladoria";
import { holidaysFromDate } from "./holidays";
import { manausDate } from "./publications";
import { deliverReportMessages, type ReportDeliverySummary, type ReportRecipient } from "./report-delivery";
import type { AppEnv, SessionUser } from "./types";

const TIME_ZONE = "America/Manaus";
const RULE = "━━━━━━━━━━━━━━━━━━━━";
const ITEMS_PER_MESSAGE = 6;
const MAX_ITEMS = 60;
/** 08:00 em Manaus (UTC−4) = 12:00 UTC. */
const CUTOFF_UTC = "T12:00:00.000Z";

export interface MorningArrival {
  id: string;
  tipo: string;
  tribunal: string | null;
  orgao: string | null;
  cnj: string | null;
  processo: string | null;
  cliente: string | null;
  contraparte: string | null;
  advogados: string[];
  prazo: { dueOn: string; businessDays: number; sugerido: boolean; titulo: string } | null;
}

export interface MorningSnapshot {
  reportDate: string;
  windowStart: string;
  windowEnd: string;
  total: number;
  arrivals: MorningArrival[];
}

export function isMorningReportHour(value: Date | number): boolean {
  const date = typeof value === "number" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).formatToParts(date).find((part) => part.type === "hour")?.value === "08";
}

function noon(day: string): Date { return new Date(`${day}T12:00:00Z`); }
function addDays(day: string, delta: number): string { return new Date(noon(day).getTime() + delta * 86_400_000).toISOString().slice(0, 10); }
function br(day: string): string { const [year, month, date] = day.split("-"); return `${date}/${month}/${year}`; }
function weekday(day: string): string { const text = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long" }).format(noon(day)); return text.charAt(0).toUpperCase() + text.slice(1); }
function isWeekend(day: string): boolean { return [0, 6].includes(noon(day).getUTCDay()); }
function shorten(value: string, max: number): string { const text = value.replace(/\s+/g, " ").trim(); return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text; }
function formatCnj(value: string | null): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 20 ? `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16)}` : value ?? "CNJ não informado";
}

export async function loadMorningSnapshot(env: AppEnv, reportDate: string): Promise<MorningSnapshot> {
  const windowStart = `${addDays(reportDate, -1)}${CUTOFF_UTC}`;
  const windowEnd = `${reportDate}${CUTOFF_UTC}`;
  const rows = await env.DB.prepare(`${SELECT} AND p.created_at >= ?1 AND p.created_at < ?2 ORDER BY p.created_at ASC LIMIT 400`).bind(windowStart, windowEnd).all<Row>();
  const list = rows.results ?? [];
  const items = new Map(buildItems(list, reportDate, holidaysFromDate(reportDate)).map((item) => [item.id, item]));
  const codes = new Map<string, string>();
  const processIds = [...new Set(list.map((row) => row.processId).filter((id): id is string => Boolean(id)))];
  for (let i = 0; i < processIds.length; i += 80) {
    const chunk = processIds.slice(i, i + 80);
    const found = await env.DB.prepare(`SELECT id, internal_code AS code FROM legal_processes WHERE id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk).all<{ id: string; code: string }>().catch(() => ({ results: [] as Array<{ id: string; code: string }> }));
    for (const row of found.results ?? []) codes.set(row.id, row.code);
  }
  const arrivals: MorningArrival[] = list.map((row) => {
    const item: ControladoriaItem | undefined = items.get(row.id);
    return {
      id: row.id, tipo: item?.tipo ?? (row.docKind ?? "Intimação"), tribunal: row.tribunal, orgao: row.courtBody, cnj: row.cnj,
      processo: row.processId ? codes.get(row.processId) ?? null : null,
      cliente: item?.cliente ?? row.client, contraparte: item?.contraparte ?? row.counterparty, advogados: item?.advogados ?? (row.lawyers ? row.lawyers.split("|").filter(Boolean) : []),
      prazo: item ? { dueOn: item.dueOn, businessDays: item.businessDays, sugerido: item.origem === "regra", titulo: item.titulo } : null,
    };
  });
  // Quem tem prazo primeiro (do mais próximo ao mais distante); sem prazo no fim.
  arrivals.sort((a, b) => (a.prazo && b.prazo ? a.prazo.dueOn.localeCompare(b.prazo.dueOn) : a.prazo ? -1 : b.prazo ? 1 : 0));
  return { reportDate, windowStart, windowEnd, total: list.length, arrivals: arrivals.slice(0, MAX_ITEMS) };
}

function prazoLine(arrival: MorningArrival): string {
  if (!arrival.prazo) return "⏰ Prazo: não identificado no texto — conferir no processo";
  const days = arrival.prazo.businessDays;
  const when = days < 0 ? `venceu há ${-days} ${-days === 1 ? "dia útil" : "dias úteis"}` : days === 0 ? "vence HOJE" : `${days} ${days === 1 ? "dia útil" : "dias úteis"}`;
  return `${days <= 1 ? "🚨" : days <= 3 ? "🔥" : "⏰"} Prazo: *${br(arrival.prazo.dueOn)}* (${when})${arrival.prazo.sugerido ? " _· sugerido pela regra padrão, conferir_" : ""}`;
}

export function buildMorningMessages(snapshot: MorningSnapshot): string[] {
  const heading = `🏛️ *KARRER ADVOGADOS*\n☀️ *INTIMAÇÕES QUE CHEGARAM*\n📅 ${weekday(snapshot.reportDate)}, ${br(snapshot.reportDate)} · 8h (Manaus)\n${RULE}`;
  const { arrivals } = snapshot;
  if (snapshot.total === 0) return [`${heading}\n\n📭 Nenhuma intimação nova chegou desde o último relatório (ontem às 8h).\n\n${RULE}\n_Gerado automaticamente pelo Sistema Karrer._`];
  const processes = new Set(arrivals.map((a) => a.cnj ?? a.id)).size;
  const withDeadline = arrivals.filter((a) => a.prazo).length;
  const urgent = arrivals.filter((a) => a.prazo && a.prazo.businessDays <= 3).length;
  const summary = [
    "📬 *RESUMO*",
    `   Intimações novas: *${snapshot.total}*`,
    `   Processos envolvidos: *${processes}*`,
    `   ⏰ Com prazo: *${withDeadline}*  ·  sem prazo identificado: *${arrivals.length - withDeadline}*`,
    `   🔥 Vencem em até 3 dias úteis: *${urgent}*`,
  ].join("\n");
  const cards = arrivals.map((arrival, index) => {
    const parties = arrival.cliente ? `${shorten(arrival.cliente, 40)}${arrival.contraparte ? ` × ${shorten(arrival.contraparte, 36)}` : ""}` : "Partes não identificadas";
    const court = [arrival.tribunal, arrival.orgao ? shorten(arrival.orgao, 38) : null].filter(Boolean).join(" · ");
    const process = arrival.processo ? ` · 🗂 ${arrival.processo}` : "";
    const lawyers = arrival.advogados.length ? `\n👤 ${shorten(arrival.advogados.join(", "), 60)}` : "";
    return `*${index + 1}. ${shorten(arrival.prazo?.titulo ?? arrival.tipo, 52)}*${arrival.prazo && arrival.prazo.titulo !== arrival.tipo ? ` _(${arrival.tipo})_` : ""}\n👥 ${parties}\n📌 ${formatCnj(arrival.cnj)}${process}\n🏛 ${court || "Tribunal não informado"}\n${prazoLine(arrival)}${lawyers}`;
  });
  const pages = Math.ceil(cards.length / ITEMS_PER_MESSAGE);
  const messages: string[] = [];
  for (let page = 0; page < pages; page += 1) {
    const chunk = cards.slice(page * ITEMS_PER_MESSAGE, (page + 1) * ITEMS_PER_MESSAGE);
    const more = page === pages - 1 && snapshot.total > arrivals.length ? `\n\n_… e mais ${snapshot.total - arrivals.length} intimações: veja todas na Controladoria._` : "";
    messages.push(`${heading}\n\n${page === 0 ? `${summary}\n\n${RULE}\n\n` : ""}${chunk.join("\n\n")}${more}\n\n${RULE}\n_${page + 1}/${pages} · Gerado automaticamente pelo Sistema Karrer._`);
  }
  return messages;
}

export async function sendMorningReports(env: AppEnv, generatedAt: Date = new Date()): Promise<ReportDeliverySummary | null> {
  const reportDate = manausDate(generatedAt);
  const snapshot = await loadMorningSnapshot(env, reportDate);
  // Fim de semana sem nenhuma intimação nova: não manda mensagem vazia.
  if (snapshot.total === 0 && isWeekend(reportDate)) return null;
  const messages = buildMorningMessages(snapshot);
  const [karinyPhone, alyssonPhone, adminOwn, thiagoPhone] = await Promise.all([getApiHubSecret(env, "KARINY_WHATSAPP_PHONE"), getApiHubSecret(env, "ALYSSON_WHATSAPP_PHONE"), getApiHubSecret(env, "ADMIN_WHATSAPP_PHONE"), getApiHubSecret(env, "THIAGO_WHATSAPP_PHONE")]);
  // O administrador é o Thiago: enquanto o campo "WhatsApp do Administrador" estiver vazio, usa o número já cadastrado dele (THIAGO_WHATSAPP_PHONE).
  const adminPhone = adminOwn || thiagoPhone;
  const recipients: ReportRecipient[] = [
    { key: "karine", label: "Dra. Karine", phone: karinyPhone },
    { key: "alysson", label: "Dr. Alysson", phone: alyssonPhone },
    { key: "admin", label: "Administrador", phone: adminPhone },
  ];
  return deliverReportMessages(env, { kind: "morning", reportDate, recipients, messages, event: "morning_whatsapp_report" });
}

/**
 * "Reenviar relatório das 8h" (administrador mestre): libera as mensagens de HOJE já marcadas como enviadas e manda de novo para todos os
 * destinatários, em segundo plano e com pausa entre as mensagens. Usado quando a pessoa diz que não recebeu (a Z-API aceita, mas o WhatsApp
 * pode descartar). Quem já está na lista continua com a mesma regra: sem telefone cadastrado, não recebe e isso aparece no registro.
 */
export async function resendMorningReport(env: AppEnv, user: SessionUser, ctx?: ExecutionContext, options: { missingOnly?: boolean } = {}): Promise<Response> {
  const reportDate = manausDate();
  // "Só quem falta": não libera nada; o envio normal pula quem já recebeu e manda apenas para quem ainda não tem registro de envio.
  const released = options.missingOnly ? { meta: { changes: 0 } } : await env.DB.prepare("UPDATE daily_whatsapp_report_deliveries SET status = 'failed', error_message = 'Reenvio manual pedido pelo administrador', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE report_kind = 'morning' AND report_date = ?1 AND status IN ('sent', 'uncertain')")
    .bind(reportDate).run();
  const work = sendMorningReports(env).catch((reason) => { console.error(JSON.stringify({ event: "morning_whatsapp_report.resend_failed", reason: reason instanceof Error ? reason.message : "unknown" })); return null; });
  if (ctx) ctx.waitUntil(work); else await work;
  await audit(env, user, "report.morning.resend", "report", reportDate, { released: Number(released.meta?.changes ?? 0), missingOnly: Boolean(options.missingOnly) });
  return json({ queued: true, released: Number(released.meta?.changes ?? 0), reportDate }, { status: 202 });
}
