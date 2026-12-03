/**
 * Aviso por WhatsApp de PROCESSOS PARADOS para a Dra. Kariny e o Dr. Alysson, às 8h (Manaus) de segunda a sexta: todo processo ativo que
 * COM HISTÓRICO passou de 30, 60, 90 ou 180 dias sem movimentação (linha do tempo ou intimação) é avisado UMA vez por marco. Processos sem
 * nenhum registro não entram (não dá para saber há quanto tempo estão parados); eles saem dessa condição conforme o histórico é preenchido.
 */
import { getApiHubSecret } from "./api-hub-secrets";
import { loadStalledProcesses, stalledText, type StalledProcess } from "./controladoria-stalled";
import { manausDate } from "./publications";
import { deliverReportMessages, type ReportDeliverySummary, type ReportRecipient } from "./report-delivery";
import type { AppEnv } from "./types";

export const STALLED_MILESTONES = [180, 90, 60, 30];
const RULE = "━━━━━━━━━━━━━━━━━━━━";
const PER_MESSAGE = 5;
const MAX_MESSAGES = 6;

export interface StalledAlert { process: StalledProcess; milestone: number }

export function milestoneOf(days: number): number | null { return STALLED_MILESTONES.find((value) => days >= value) ?? null; }

function noon(day: string): Date { return new Date(`${day}T12:00:00Z`); }
function br(day: string): string { const [year, month, date] = day.split("-"); return `${date}/${month}/${year}`; }
function shorten(value: string, max: number): string { const text = value.replace(/\s+/g, " ").trim(); return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text; }
function formatCnj(value: string | null): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 20 ? `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16)}` : value ?? "CNJ não informado";
}
function weekday(day: string): string { const text = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long" }).format(noon(day)); return text.charAt(0).toUpperCase() + text.slice(1); }
export function isWeekdayInManaus(day: string): boolean { return ![0, 6].includes(noon(day).getUTCDay()); }

/** Processos com histórico que cruzaram um marco novo (e ainda não foram avisados nele), do mais parado ao menos. */
export async function loadPendingStalledAlerts(env: AppEnv, today: string): Promise<StalledAlert[]> {
  const all = (await loadStalledProcesses(env, today)).filter((item) => !item.neverMoved && !item.archived && item.stalledDays >= 30);
  if (!all.length) return [];
  const done = new Set(((await env.DB.prepare("SELECT process_id || ':' || milestone AS key FROM process_stalled_alerts").all<{ key: string }>()).results ?? []).map((row) => row.key));
  return all.flatMap((item): StalledAlert[] => {
    const milestone = milestoneOf(item.stalledDays);
    return milestone && !done.has(`${item.id}:${milestone}`) ? [{ process: item, milestone }] : [];
  }).sort((a, b) => b.process.stalledDays - a.process.stalledDays || a.process.internalCode.localeCompare(b.process.internalCode));
}

export function buildStalledMessages(reportDate: string, alerts: StalledAlert[], totalPending: number): string[] {
  const heading = `🏛️ *KARRER ADVOGADOS*\n⏸️ *PROCESSOS PARADOS*\n📅 ${weekday(reportDate)}, ${br(reportDate)} · 8h (Manaus)\n${RULE}`;
  const byMilestone = (min: number) => alerts.filter((alert) => alert.milestone === min).length;
  const summary = [
    "📋 *RESUMO*",
    `   Processos que passaram de um novo prazo sem movimentação: *${totalPending}*`,
    `   🕐 30+ dias: *${byMilestone(30)}*   🟠 60+ dias: *${byMilestone(60)}*   🔴 90+ dias: *${byMilestone(90)}*   ⛔ 180+ dias: *${byMilestone(180)}*`,
  ].join("\n");
  const cards = alerts.map(({ process, milestone }, index) => {
    const icon = milestone >= 180 ? "⛔" : milestone >= 90 ? "🔴" : milestone >= 60 ? "🟠" : "🕐";
    const parties = process.activeParties.length || process.passiveParties.length
      ? `${shorten(process.activeParties.join(", ") || process.clientNames || "Parte não informada", 40)}${process.passiveParties.length ? ` × ${shorten(process.passiveParties.join(", "), 36)}` : ""}`
      : shorten(process.title, 80);
    const where = [process.court, process.comarca].filter(Boolean).join(" · ");
    const last = process.lastActivityKind === "intimação" ? `última intimação em ${br(process.lastActivityOn)}` : `última movimentação${process.lastTitle ? ` (${shorten(process.lastTitle, 34)})` : ""} em ${br(process.lastActivityOn)}`;
    const task = process.openTasks > 0 ? `✅ ${process.openTasks} ${process.openTasks === 1 ? "tarefa aberta" : "tarefas abertas"}${process.nextTask ? ` · próxima: ${shorten(process.nextTask.title, 40)}` : ""}` : "⚠️ *Sem tarefa aberta* — ninguém com providência";
    return `${icon} *${index + 1}. Parado há ${stalledText(process.stalledMonths, process.stalledRestDays)}*\n👥 ${parties}\n📌 ${formatCnj(process.cnj)} · 🗂 ${process.internalCode}${where ? `\n🏛 ${shorten(where, 60)}` : ""}\n🕐 ${last}\n👤 ${process.responsible ?? "Sem responsável"}${process.lawyers.length ? ` · ${shorten(process.lawyers.join(", "), 40)}` : ""}\n${task}`;
  });
  const pages = Math.max(1, Math.ceil(cards.length / PER_MESSAGE));
  return Array.from({ length: pages }, (_, page) => {
    const chunk = cards.slice(page * PER_MESSAGE, (page + 1) * PER_MESSAGE);
    const more = page === pages - 1 && totalPending > alerts.length ? `\n\n_… e mais ${totalPending - alerts.length} processos: aparecem nos próximos avisos (veja todos em Controladoria › Processos parados)._` : "";
    return `${heading}\n\n${page === 0 ? `${summary}\n\n${RULE}\n\n` : ""}${chunk.join("\n\n")}${more}\n\n${RULE}\n_${page + 1}/${pages} · Gerado automaticamente pelo Sistema Karrer._`;
  });
}

export async function sendStalledReports(env: AppEnv, generatedAt: Date = new Date()): Promise<ReportDeliverySummary | null> {
  const reportDate = manausDate(generatedAt);
  if (!isWeekdayInManaus(reportDate)) return null;
  const pending = await loadPendingStalledAlerts(env, reportDate);
  if (!pending.length) return null;
  const batch = pending.slice(0, PER_MESSAGE * MAX_MESSAGES);
  const messages = buildStalledMessages(reportDate, batch, pending.length);
  const [karinyPhone, alyssonPhone] = await Promise.all([getApiHubSecret(env, "KARINY_WHATSAPP_PHONE"), getApiHubSecret(env, "ALYSSON_WHATSAPP_PHONE")]);
  const recipients: ReportRecipient[] = [{ key: "karine", label: "Dra. Karine", phone: karinyPhone }, { key: "alysson", label: "Dr. Alysson", phone: alyssonPhone }];
  const result = await deliverReportMessages(env, { kind: "stalled", reportDate, recipients, messages, event: "stalled_whatsapp_report" });
  // Só marca como avisado quem de fato foi enviado a alguém; se ninguém recebeu, tenta de novo no próximo dia.
  if (result.messagesSent > 0 || result.messagesSkipped > 0) {
    for (const alert of batch) {
      await env.DB.prepare("INSERT OR IGNORE INTO process_stalled_alerts (process_id, milestone, stalled_days) VALUES (?1, ?2, ?3)").bind(alert.process.id, alert.milestone, alert.process.stalledDays).run();
    }
  }
  return result;
}
