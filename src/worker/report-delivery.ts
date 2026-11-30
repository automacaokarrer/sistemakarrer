/**
 * Entrega dos relatórios por WhatsApp (diário das 17h, contratos das 16h...). Uma mensagem por (tipo, dia, destinatário, posição):
 * repetir o cron não duplica o envio e uma falha de um destinatário NUNCA impede os outros (foi o que escondeu a falta do Dr. Alysson).
 */
import { HttpError } from "./http";
import { sendTextDetailed } from "./zapi";
import type { AppEnv } from "./types";

export interface ReportRecipient { key: string; label: string; phone: string | undefined }
export interface ReportDeliverySummary { reportDate: string; recipientsConfigured: number; messagesSent: number; messagesSkipped: number; messagesFailed: number; missingRecipients: string[] }

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function reserve(env: AppEnv, kind: string, reportDate: string, recipientKey: string, index: number, contentHash: string): Promise<boolean> {
  const inserted = await env.DB.prepare(`INSERT OR IGNORE INTO daily_whatsapp_report_deliveries (id, report_kind, report_date, recipient_key, message_index, content_hash, status)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending')`).bind(crypto.randomUUID(), kind, reportDate, recipientKey, index, contentHash).run();
  if (Number(inserted.meta?.changes ?? 0) > 0) return true;
  const retry = await env.DB.prepare(`UPDATE daily_whatsapp_report_deliveries SET status = 'pending', content_hash = ?1, error_message = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE report_kind = ?2 AND report_date = ?3 AND recipient_key = ?4 AND message_index = ?5 AND status = 'failed'`).bind(contentHash, kind, reportDate, recipientKey, index).run();
  return Number(retry.meta?.changes ?? 0) > 0;
}

async function complete(env: AppEnv, kind: string, reportDate: string, recipientKey: string, index: number, messageId: string | null): Promise<void> {
  await env.DB.prepare(`UPDATE daily_whatsapp_report_deliveries SET status = 'sent', provider_message_id = ?1, error_message = NULL, sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE report_kind = ?2 AND report_date = ?3 AND recipient_key = ?4 AND message_index = ?5`).bind(messageId, kind, reportDate, recipientKey, index).run();
}

async function fail(env: AppEnv, kind: string, reportDate: string, recipientKey: string, index: number, reason: unknown): Promise<void> {
  const status = reason instanceof HttpError && reason.status === 504 ? "uncertain" : "failed";
  const message = reason instanceof Error ? reason.message.slice(0, 500) : "Falha desconhecida no envio.";
  await env.DB.prepare(`UPDATE daily_whatsapp_report_deliveries SET status = ?1, error_message = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE report_kind = ?3 AND report_date = ?4 AND recipient_key = ?5 AND message_index = ?6`).bind(status, message, kind, reportDate, recipientKey, index).run().catch(() => undefined);
}

/** Pausa entre mensagens do MESMO destinatário (0 nos testes). Rajadas de dezenas de mensagens em poucos segundos podem ser descartadas pelo WhatsApp mesmo quando a Z-API responde "enviada". */
const PAUSE_MS = typeof (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITEST === "string" ? 0 : 1500;
const sleep = (ms: number) => ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

export async function deliverReportMessages(env: AppEnv, options: { kind: string; reportDate: string; recipients: ReportRecipient[]; messages: string[]; event: string }): Promise<ReportDeliverySummary> {
  const summary: ReportDeliverySummary = { reportDate: options.reportDate, recipientsConfigured: 0, messagesSent: 0, messagesSkipped: 0, messagesFailed: 0, missingRecipients: [] };
  for (const recipient of options.recipients) {
    if (!recipient.phone) {
      summary.missingRecipients.push(recipient.key);
      console.error(JSON.stringify({ event: `${options.event}.recipient_not_configured`, recipient: recipient.key }));
      continue;
    }
    summary.recipientsConfigured += 1;
    for (const [position, message] of options.messages.entries()) {
      const index = position + 1;
      if (position > 0) await sleep(PAUSE_MS);
      try {
        if (!await reserve(env, options.kind, options.reportDate, recipient.key, index, await sha256(message))) { summary.messagesSkipped += 1; continue; }
        try {
          const result = await sendTextDetailed(env, recipient.phone, message);
          await complete(env, options.kind, options.reportDate, recipient.key, index, result.messageId);
          summary.messagesSent += 1;
        } catch (reason) {
          await fail(env, options.kind, options.reportDate, recipient.key, index, reason);
          summary.messagesFailed += 1;
          console.error(JSON.stringify({ event: `${options.event}.send_failed`, recipient: recipient.key, messageIndex: index, reason: reason instanceof Error ? reason.message : "unknown" }));
        }
      } catch (reason) {
        // Falha ao reservar (banco): conta, registra e segue para a próxima mensagem/destinatário.
        summary.messagesFailed += 1;
        console.error(JSON.stringify({ event: `${options.event}.reserve_failed`, recipient: recipient.key, messageIndex: index, reason: reason instanceof Error ? reason.message : "unknown" }));
      }
    }
  }
  console.log(JSON.stringify({ event: `${options.event}.completed`, ...summary }));
  return summary;
}
