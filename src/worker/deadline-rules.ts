/** Regras de prazo por tipo de ato: quem define e valida é a advogada responsável. Regra só vale com active = 1. */
import { HttpError, json, readJson } from "./http";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

const ACT_TYPES = ["sentenca", "acordao", "decisao_monocratica", "despacho", "ato_ordinatorio", "intimacao"] as const;
interface RuleRow { id: string; actType: string; classLike: string | null; courtLike: string | null; days: number; method: string; active: number; validated: number; notes: string | null; createdAt: string }

const SELECT = "SELECT id, act_type AS actType, class_like AS classLike, court_like AS courtLike, days, method, active, validated, notes, created_at AS createdAt FROM publication_deadline_rules";

function present(row: RuleRow) { return { ...row, active: Boolean(row.active), validated: Boolean(row.validated), proposal: row.id.startsWith("prop-") }; }

export async function listDeadlineRules(env: AppEnv): Promise<Response> {
  const rows = (await env.DB.prepare(`${SELECT} ORDER BY active DESC, act_type, court_like`).all<RuleRow>()).results ?? [];
  return json({ rules: rows.map(present) });
}

function clean(value: unknown, max: number): string | null {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
  return text || null;
}

function parse(input: Record<string, unknown>, partial: boolean) {
  const out: { actType?: string; classLike?: string | null; courtLike?: string | null; days?: number; method?: string; notes?: string | null; active?: boolean } = {};
  if (!partial || input.actType !== undefined) { if (!ACT_TYPES.includes(input.actType as typeof ACT_TYPES[number])) throw new HttpError("Tipo de ato inválido.", 422); out.actType = String(input.actType); }
  if (!partial || input.days !== undefined) { const days = Number(input.days); if (!Number.isInteger(days) || days < 1 || days > 365) throw new HttpError("Informe o prazo em dias (1 a 365).", 422); out.days = days; }
  if (!partial || input.method !== undefined) { if (input.method !== "business" && input.method !== "calendar") throw new HttpError("Informe se o prazo é em dias úteis ou corridos.", 422); out.method = String(input.method); }
  if (input.courtLike !== undefined) out.courtLike = clean(input.courtLike, 120);
  if (input.classLike !== undefined) out.classLike = clean(input.classLike, 120);
  if (input.notes !== undefined) out.notes = clean(input.notes, 500);
  if (input.active !== undefined) out.active = input.active === true;
  return out;
}

export async function createDeadlineRule(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const data = parse(await readJson<Record<string, unknown>>(request), false);
  const id = crypto.randomUUID();
  // Regra criada à mão por quem tem acesso já nasce validada; só vale se a pessoa a ativar.
  await env.DB.prepare("INSERT INTO publication_deadline_rules (id, act_type, class_like, court_like, days, method, active, validated, notes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8)")
    .bind(id, data.actType, data.classLike ?? null, data.courtLike ?? null, data.days, data.method, data.active ? 1 : 0, data.notes ?? null).run();
  await audit(env, user, "deadline_rule.create", "deadline_rule", id, { actType: data.actType, days: data.days, active: Boolean(data.active) });
  return listDeadlineRules(env);
}

export async function updateDeadlineRule(request: Request, env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const existing = await env.DB.prepare(`${SELECT} WHERE id = ?1`).bind(id).first<RuleRow>();
  if (!existing) throw new HttpError("Regra não encontrada.", 404);
  const data = parse(await readJson<Record<string, unknown>>(request), true);
  const next = {
    actType: data.actType ?? existing.actType, classLike: data.classLike !== undefined ? data.classLike : existing.classLike, courtLike: data.courtLike !== undefined ? data.courtLike : existing.courtLike,
    days: data.days ?? existing.days, method: data.method ?? existing.method, notes: data.notes !== undefined ? data.notes : existing.notes, active: data.active !== undefined ? data.active : Boolean(existing.active),
  };
  // Ativar é o ato de validar: a regra passa a valer e fica registrada como validada por quem ativou.
  await env.DB.prepare("UPDATE publication_deadline_rules SET act_type = ?1, class_like = ?2, court_like = ?3, days = ?4, method = ?5, notes = ?6, active = ?7, validated = ?8 WHERE id = ?9")
    .bind(next.actType, next.classLike, next.courtLike, next.days, next.method, next.notes, next.active ? 1 : 0, next.active || existing.validated ? 1 : 0, id).run();
  await audit(env, user, data.active !== undefined ? (next.active ? "deadline_rule.activate" : "deadline_rule.deactivate") : "deadline_rule.update", "deadline_rule", id, { actType: next.actType, days: next.days, method: next.method });
  return listDeadlineRules(env);
}

export async function deleteDeadlineRule(env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const result = await env.DB.prepare("DELETE FROM publication_deadline_rules WHERE id = ?1").bind(id).run();
  if (!result.meta.changes) throw new HttpError("Regra não encontrada.", 404);
  await audit(env, user, "deadline_rule.delete", "deadline_rule", id, {});
  return listDeadlineRules(env);
}
