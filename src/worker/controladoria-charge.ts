/** Cobrança das tarefas atrasadas no chat da equipe: uma mensagem por pessoa, assinada pela Controladoria, em dia útil. */
import { HttpError, json, readJson } from "./http";
import { holidaysFromDate } from "./holidays";
import { isBusinessDay, manausDate } from "./publications";
import { audit } from "./repository";
import { postControladoriaNotice } from "./team-chat";
import type { AppEnv, SessionUser } from "./types";

const LISTED = 6;

export interface ChargeTask { title: string; code: string | null; due: string; daysLate: number }
export interface Charge { userId: string; name: string; total: number; message: string; tasks: ChargeTask[] }

function shortName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("kari")) return "Dra. Kariny";
  if (lower.startsWith("alyss")) return "Dr. Alysson";
  const first = lower.trim().split(/\s+/)[0] ?? "";
  return first.replace(/^./, (letter) => letter.toUpperCase());
}

/** Só tarefas de fato atrasadas (data de Manaus anterior a hoje), a fazer ou em andamento, com responsável ativo. */
export async function buildCharges(env: AppEnv, today = manausDate()): Promise<Charge[]> {
  const rows = (await env.DB.prepare(`SELECT t.title, t.due_at AS dueAt, u.id AS userId, u.name, lp.internal_code AS code
      FROM tasks t JOIN users u ON u.id = t.assignee_id LEFT JOIN legal_processes lp ON lp.id = t.process_id
      WHERE t.status IN ('todo', 'in_progress') AND t.due_at IS NOT NULL AND u.active = 1 AND u.email_verified = 1 ORDER BY t.due_at`)
    .all<{ title: string; dueAt: string; userId: string; name: string; code: string | null }>()).results ?? [];
  const byUser = new Map<string, { name: string; lines: string[]; tasks: ChargeTask[] }>();
  for (const row of rows) {
    const due = new Date(Date.parse(row.dueAt) - 4 * 3_600_000).toISOString().slice(0, 10);
    if (due >= today) continue;
    const entry = byUser.get(row.userId) ?? { name: row.name, lines: [], tasks: [] };
    entry.tasks.push({ title: row.title, code: row.code, due, daysLate: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000) });
    entry.lines.push(`• ${row.title}${row.code ? ` (${row.code})` : ""} — venceu em ${due.slice(8)}/${due.slice(5, 7)}`);
    byUser.set(row.userId, entry);
  }
  return [...byUser.entries()].map(([userId, entry]) => {
    const total = entry.lines.length;
    const rest = total > LISTED ? `\n… e mais ${total - LISTED}.` : "";
    return {
      userId, name: entry.name, total, tasks: entry.tasks,
      message: `Aqui é a Controladoria. Olá, @${shortName(entry.name)}! Tudo bem?\nPode me contar como ${total === 1 ? "está esta tarefa que passou do prazo" : `estão estas ${total} tarefas que passaram do prazo`}?\n${entry.lines.slice(0, LISTED).join("\n")}${rest}\nSe já foi feito, é só concluir a tarefa. Se precisar de ajuda ou de mais prazo, responda por aqui. Obrigada!`,
    };
  }).sort((a, b) => b.total - a.total);
}

/** Chamada pelo agendamento das :30; só age a partir das 8h30 de Manaus, em dia útil, ligada, e uma vez por dia. */
export async function runDailyCharge(env: AppEnv, now = new Date()): Promise<number> {
  const local = new Date(now.getTime() - 4 * 3_600_000);
  const today = local.toISOString().slice(0, 10);
  if (local.getUTCHours() < 8 || local.getUTCHours() > 11 || !isBusinessDay(today, holidaysFromDate(today))) return 0;
  // Marca o dia antes de enviar: duas execuções ao mesmo tempo não repetem a cobrança.
  const claimed = await env.DB.prepare("UPDATE controladoria_settings SET last_charge_day = ?1 WHERE id = 'default' AND charge_enabled = 1 AND (last_charge_day IS NULL OR last_charge_day <> ?1)").bind(today).run();
  if (!claimed.meta.changes) return 0;
  const charges = await buildCharges(env, today);
  for (const charge of charges) await postControladoriaNotice(env, charge.message, [charge.userId]);
  return charges.length;
}

export async function chargeOverview(env: AppEnv): Promise<Response> {
  const settings = await env.DB.prepare("SELECT charge_enabled AS enabled, last_charge_day AS lastDay FROM controladoria_settings WHERE id = 'default'").first<{ enabled: number; lastDay: string | null }>();
  return json({ enabled: Boolean(settings?.enabled), lastDay: settings?.lastDay ?? null, charges: await buildCharges(env) });
}

export async function setCharge(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  if (user.role !== "admin") throw new HttpError("Apenas o administrador liga ou desliga a cobrança.", 403);
  const input = await readJson<{ enabled?: unknown }>(request);
  if (typeof input.enabled !== "boolean") throw new HttpError("Informe se a cobrança fica ligada.", 422);
  await env.DB.prepare("UPDATE controladoria_settings SET charge_enabled = ?1, updated_by = ?2, updated_at = ?3 WHERE id = 'default'").bind(input.enabled ? 1 : 0, user.id, new Date().toISOString()).run();
  await audit(env, user, "controladoria.charge.toggle", "system", "controladoria", { enabled: input.enabled });
  return json({ ok: true, enabled: input.enabled });
}
