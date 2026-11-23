import { getApiHubSecret } from "./api-hub-secrets";
import { sendTextDetailed } from "./zapi";
import type { AppEnv } from "./types";

type CriminalAlertInput = {
  publicationId: string;
  tribunal: string | null;
  courtBody: string | null;
  cnj: string | null;
  text: string;
  publishedOn: string | null;
  availableOn: string | null;
  proceduralClass: string | null;
};

const BODY_LIMIT = 900;

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, limit: number): string {
  const normalized = normalize(text);
  return normalized.length > limit ? normalized.slice(0, limit - 1).trimEnd() + "…" : normalized;
}

function buildMessage(input: CriminalAlertInput): string {
  const lines: string[] = ["🚨 *INTIMAÇÃO CRIMINAL — AÇÃO IMEDIATA*", ""];
  if (input.cnj) lines.push(`Processo: ${input.cnj}`);
  if (input.proceduralClass) lines.push(`Classe: ${input.proceduralClass}`);
  if (input.tribunal) lines.push(`Tribunal: ${input.tribunal}`);
  if (input.courtBody) lines.push(`Órgão: ${input.courtBody}`);
  const publicationDate = input.publishedOn ?? input.availableOn;
  if (publicationDate) lines.push(`Publicação: ${publicationDate}`);
  lines.push("", truncate(input.text, BODY_LIMIT), "", "Abra a Central de Intimações no CRM para o teor completo e os próximos passos.");
  return lines.join("\n");
}

export async function dispatchCriminalAlert(env: AppEnv, input: CriminalAlertInput): Promise<void> {
  const existing = await env.DB.prepare("SELECT publication_id FROM publication_criminal_alerts WHERE publication_id = ?1").bind(input.publicationId).first<{ publication_id: string }>();
  if (existing) return;
  const [karinyPhone, alyssonPhone] = await Promise.all([
    getApiHubSecret(env, "KARINY_WHATSAPP_PHONE"),
    getApiHubSecret(env, "ALYSSON_WHATSAPP_PHONE"),
  ]);
  const recipients = [
    { label: "Dra. Kariny", phone: karinyPhone },
    { label: "Dr. Alysson", phone: alyssonPhone },
  ].filter((entry): entry is { label: string; phone: string } => Boolean(entry.phone));
  if (!recipients.length) return;
  const message = buildMessage(input);
  const attemptedAt = new Date().toISOString();
  const outcomes: Array<{ label: string; phone: string; status: "sent" | "failed"; messageId?: string | null; error?: string }> = [];
  for (const recipient of recipients) {
    try {
      const result = await sendTextDetailed(env, recipient.phone, message);
      outcomes.push({ label: recipient.label, phone: recipient.phone, status: "sent", messageId: result.messageId });
    } catch (reason) {
      outcomes.push({ label: recipient.label, phone: recipient.phone, status: "failed", error: reason instanceof Error ? reason.message : "unknown" });
    }
  }
  const overallStatus = outcomes.every((entry) => entry.status === "sent")
    ? "sent"
    : outcomes.some((entry) => entry.status === "sent")
      ? "partial"
      : "failed";
  const errorMessage = outcomes.filter((entry) => entry.status === "failed").map((entry) => `${entry.label}: ${entry.error}`).join(" | ") || null;
  await env.DB.prepare("INSERT OR REPLACE INTO publication_criminal_alerts (publication_id, recipients_json, attempted_at, status, error_message) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(input.publicationId, JSON.stringify(outcomes), attemptedAt, overallStatus, errorMessage).run();
}

export async function safeDispatchCriminalAlert(env: AppEnv, input: CriminalAlertInput): Promise<void> {
  try {
    await dispatchCriminalAlert(env, input);
  } catch (reason) {
    console.error(JSON.stringify({ event: "criminal_alert.dispatch_failed", publicationId: input.publicationId, reason: reason instanceof Error ? reason.message : "unknown" }));
  }
}
