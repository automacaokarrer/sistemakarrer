import { cnjDigits, maskCnj } from "../shared/cnj";
import { HttpError } from "./http";
import { audit, sendMessage } from "./repository";
import type { AppEnv, SessionUser } from "./types";

export interface ClientNoticeResult {
  status: "sent" | "failed" | "skipped";
  error: string | null;
}

/** Só entram aqui endereços de consulta pública conferidos no site oficial. Chave = J + TR do número CNJ. */
const PUBLIC_LOOKUP: Record<string, string> = {
  "804": "https://projudi-consulta.tjam.jus.br/publica",
  "511": "https://pje.trt11.jus.br/consultaprocessual/",
};

export function publicLookupUrl(processNumber: string): string | null {
  const digits = cnjDigits(processNumber);
  return digits.length === 20 ? PUBLIC_LOOKUP[digits.slice(13, 16)] ?? null : null;
}

function firstName(name: string | null): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!/^\p{L}{2,}$/u.test(first)) return "";
  return first.charAt(0).toLocaleUpperCase("pt-BR") + first.slice(1).toLocaleLowerCase("pt-BR");
}

export function protocolNoticeText(input: { contactName: string | null; filedOn: string; processNumber: string }): string {
  const name = firstName(input.contactName);
  const [year, month, day] = input.filedOn.split("-");
  const url = publicLookupUrl(input.processNumber);
  return [
    `Olá${name ? `, ${name}` : ""}! 👋`,
    `Temos uma boa notícia: o seu processo foi protocolado em ${day}/${month}/${year}.`,
    `*Número do processo:*\n${maskCnj(input.processNumber)}`,
    url ? `Para acompanhar, acesse a consulta pública do tribunal e cole o número acima:\n${url}` : "Para acompanhar, é só falar com a gente por aqui.",
    "⚠️ Não pedimos pagamento para liberar valores de processo. Desconfiou de alguma mensagem? Fale com a gente por aqui.",
    "Karrer & Silva Advocacia",
  ].join("\n\n");
}

/**
 * Envia ao cliente o aviso de protocolo, pelo canal da própria conversa (fica no histórico do chat).
 * O mesmo número de processo nunca é avisado duas vezes; falha fica registrada para reenvio. Nunca lança.
 */
export async function sendProtocolNotice(env: AppEnv, user: SessionUser, referralId: string): Promise<ClientNoticeResult> {
  try {
    const row = await env.DB.prepare(`SELECT lr.conversation_id AS conversationId, lr.process_number AS processNumber, lr.filed_on AS filedOn, c.name AS contactName
      FROM legal_referrals lr JOIN contacts c ON c.id = lr.contact_id WHERE lr.id = ?1 AND lr.status = 'filed'`)
      .bind(referralId).first<{ conversationId: string; processNumber: string | null; filedOn: string | null; contactName: string | null }>();
    if (!row?.processNumber || !row.filedOn) return { status: "skipped", error: null };
    const digits = cnjDigits(row.processNumber);
    // Reserva atômica: dois cliques (ou duas pessoas) ao mesmo tempo geram um envio só.
    const claim = await env.DB.prepare(`UPDATE legal_referrals SET client_notice_status = 'sending', client_notice_number = ?1, client_notice_error = NULL
      WHERE id = ?2 AND (client_notice_status IS NULL OR client_notice_status = 'failed' OR (client_notice_status = 'sent' AND client_notice_number <> ?1))`)
      .bind(digits, referralId).run();
    if (!claim.meta.changes) return { status: "skipped", error: null };

    let error: string | null = null;
    try {
      const body = protocolNoticeText({ contactName: row.contactName, filedOn: row.filedOn, processNumber: row.processNumber });
      const request = new Request("https://internal/protocol-notice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) });
      const response = await sendMessage(request, env, user, row.conversationId);
      if (!response.ok) error = ((await response.json()) as { error?: string }).error ?? "Falha no envio.";
    } catch (reason) {
      error = reason instanceof HttpError || reason instanceof Error ? reason.message : "Falha no envio.";
    }
    const status = error ? "failed" : "sent";
    await env.DB.prepare("UPDATE legal_referrals SET client_notice_status = ?1, client_notice_at = ?2, client_notice_error = ?3 WHERE id = ?4")
      .bind(status, new Date().toISOString(), error?.slice(0, 500) ?? null, referralId).run();
    await audit(env, user, "legal.referral.client_notice", "conversation", row.conversationId, { status, referralId });
    return { status, error };
  } catch (reason) {
    console.error(JSON.stringify({ event: "legal_referral.client_notice_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
    return { status: "failed", error: "Não foi possível enviar o aviso ao cliente." };
  }
}
