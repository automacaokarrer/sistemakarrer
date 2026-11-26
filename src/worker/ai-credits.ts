import { HttpError, cleanText, json, readJson } from "./http";
import { audit } from "./repository";
import { deliverEmail, escapeHtml } from "./settings";
import { postTeamNotice } from "./team-chat";
import type { AppEnv, SessionUser } from "./types";

/** Pacotes oferecidos no cartão de crédito de IA (R$). Mude aqui para trocar os valores. */
export const AI_CREDIT_PACKAGES = [50, 100, 200] as const;
const REPEAT_WINDOW_MS = 10 * 60 * 1000;

const money = (value: number) => `R$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`;

/**
 * A equipe escolhe um pacote; o administrador principal recebe um e-mail para recarregar a conta da IA (OpenAI).
 * O pedido fica registrado; repetir o mesmo valor em 10 minutos não reenvia o e-mail.
 */
export async function requestAiCredit(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ amount?: unknown; context?: unknown }>(request);
  const amount = Number(input.amount);
  if (!(AI_CREDIT_PACKAGES as readonly number[]).includes(amount)) throw new HttpError("Escolha um dos pacotes de crédito oferecidos.", 422);
  const context = cleanText(input.context, 200);

  const recent = await env.DB.prepare(`SELECT id, email_sent_at AS emailSentAt FROM ai_credit_requests
    WHERE requested_by = ?1 AND amount_brl = ?2 AND status = 'pending' AND created_at > ?3 ORDER BY created_at DESC LIMIT 1`)
    .bind(user.id, amount, new Date(Date.now() - REPEAT_WINDOW_MS).toISOString()).first<{ id: string; emailSentAt: string | null }>();
  if (recent) return json({ ok: true, requestId: recent.id, emailed: Boolean(recent.emailSentAt), alreadyRequested: true, amount });

  const admin = await env.DB.prepare(`SELECT id, name, email FROM users WHERE role = 'admin' AND active = 1 AND email_verified = 1
    ORDER BY created_at ASC, id ASC LIMIT 1`).first<{ id: string; name: string; email: string }>();
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO ai_credit_requests (id, requested_by, amount_brl, context, email_to) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(id, user.id, amount, context, admin?.email ?? null).run();
  await audit(env, user, "ai.credit.request", "ai_credit_request", id, { amount });

  let emailed = false;
  let failure: string | null = null;
  if (!admin) {
    failure = "Nenhum administrador ativo com e-mail confirmado.";
  } else {
    const origin = (env.APP_BASE_URL || new URL(request.url).origin).replace(/\/$/, "");
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;line-height:1.55">
      <h2 style="margin:0 0 12px">Pedido de crédito para a IA</h2>
      <p><strong>${escapeHtml(user.name)}</strong> pediu uma recarga de <strong>${money(amount)}</strong> na conta da OpenAI (leitura automática dos documentos da Assessoria).</p>
      ${context ? `<p>Contexto: ${escapeHtml(context)}</p>` : ""}
      <p>Para atender: acesse <a href="https://platform.openai.com/settings/organization/billing/overview">platform.openai.com → Billing</a>, clique em "Add to credit balance" e informe o valor.</p>
      <p>Depois, no CRM, abra <a href="${escapeHtml(origin)}/?view=accessory">Processos Assessoria</a> e use "Ler documento de novo" no cartão que falhou.</p>
      <p style="color:#777;font-size:12px">Pedido ${escapeHtml(id)}. Enviado automaticamente pelo Karrer Atendimento.</p></div>`;
    try {
      await deliverEmail(env, `ai-credit-${id}`, admin.email, `Pedido de crédito para a IA — ${money(amount)}`, html);
      emailed = true;
      await env.DB.prepare("UPDATE ai_credit_requests SET email_sent_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), id).run();
    } catch (reason) {
      failure = reason instanceof Error ? reason.message : "Falha no envio do e-mail.";
    }
  }
  if (!emailed) {
    await env.DB.prepare("UPDATE ai_credit_requests SET email_error = ?1 WHERE id = ?2").bind((failure ?? "").slice(0, 300), id).run().catch(() => undefined);
    // Sem e-mail, o pedido não pode se perder: avisa no chat interno, mencionando o administrador.
    await postTeamNotice(env, user, `💳 ${user.name} pediu ${money(amount)} de crédito para a IA, mas o e-mail ao administrador não saiu (${failure ?? "erro"}). Recarregue em platform.openai.com → Billing.`, admin ? [admin.id] : []);
  }
  return json({ ok: true, requestId: id, emailed, amount, ...(failure ? { warning: failure } : {}) }, { status: 201 });
}
