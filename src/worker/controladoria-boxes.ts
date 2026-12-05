/** Controladoria › Caixas: a tela só lê o que já foi classificado (consultas leves, sem reprocessar textos). */
import { isBox } from "../shared/boxes";
import { HttpError, json, readJson } from "./http";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

const PAGE = 10;
/** A movimentação manual vale até o tribunal trazer um fato POSTERIOR a ela. */
const EFFECTIVE = "CASE WHEN b.manual_box IS NOT NULL AND (b.evidence_date IS NULL OR b.evidence_date <= substr(b.moved_at, 1, 10)) THEN b.manual_box ELSE COALESCE(b.auto_box, 'sem_dados') END";
const FROM = "FROM legal_processes p LEFT JOIN process_boxes b ON b.process_id = p.id WHERE p.status = 'active'";

export async function controladoriaBoxes(env: AppEnv, url: URL): Promise<Response> {
  const box = url.searchParams.get("box") ?? "";
  const counts = (await env.DB.prepare(`SELECT ${EFFECTIVE} AS box, COUNT(*) AS total ${FROM} GROUP BY 1`).all<{ box: string; total: number }>()).results ?? [];
  const referrals = (await env.DB.prepare("SELECT r.id, c.name, r.created_at AS createdAt FROM legal_referrals r JOIN contacts c ON c.id = r.contact_id WHERE r.status = 'pending' ORDER BY r.created_at DESC LIMIT 100").all<{ id: string; name: string | null; createdAt: string }>()).results ?? [];
  const owners = (await env.DB.prepare("SELECT box, user_id AS userId FROM box_owners").all<{ box: string; userId: string }>()).results ?? [];
  const users = (await env.DB.prepare("SELECT id, name FROM users WHERE active = 1 AND email_verified = 1 ORDER BY name COLLATE NOCASE").all<{ id: string; name: string }>()).results ?? [];
  const totals: Record<string, number> = Object.fromEntries(counts.map((row) => [row.box, Number(row.total)]));
  if (referrals.length) totals.triagem = (totals.triagem ?? 0) + referrals.length;
  const state = await env.DB.prepare("SELECT MAX(computed_at) AS at, COUNT(*) AS n FROM process_boxes").first<{ at: string | null; n: number }>();
  let list = null;
  if (isBox(box)) {
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);
    const query = `%${(url.searchParams.get("q") ?? "").trim().slice(0, 80)}%`;
    const where = `${FROM} AND ${EFFECTIVE} = ?1 AND (p.title LIKE ?2 OR p.internal_code LIKE ?2 OR COALESCE(p.cnj_number, '') LIKE ?2)`;
    // Antigos sem informação: processos de 2019 para trás (ano do número CNJ), os mais antigos primeiro.
    const old = box === "sem_dados" && url.searchParams.get("old") === "1";
    const scoped = old ? `${where} AND length(p.normalized_cnj) = 20 AND substr(p.normalized_cnj, 10, 4) <= '2019'` : where;
    if (url.searchParams.get("export") === "1") {
      const rows = (await env.DB.prepare(`SELECT p.internal_code AS code, p.title, p.cnj_number AS cnj, p.court, p.comarca, substr(p.normalized_cnj, 10, 4) AS year,
          (SELECT u.name FROM users u WHERE u.id = p.responsible_user_id) AS responsible ${scoped} ORDER BY year, p.internal_code LIMIT 3000`).bind(box, query).all()).results ?? [];
      return json({ rows });
    }
    const total = await env.DB.prepare(`SELECT COUNT(*) AS n ${scoped}`).bind(box, query).first<{ n: number }>();
    const items = (await env.DB.prepare(`SELECT p.id, p.internal_code AS code, p.title, p.cnj_number AS cnj, b.auto_box AS autoBox, b.confidence, b.source, b.evidence_date AS date, b.evidence,
        b.last_event AS lastEvent, b.last_event_on AS lastEventOn, b.last_event_source AS lastEventSource, b.manual_box AS manualBox, b.moved_at AS movedAt, (SELECT u.name FROM users u WHERE u.id = b.moved_by) AS movedBy,
        (SELECT u.name FROM users u WHERE u.id = p.responsible_user_id) AS responsible, p.court, p.comarca,
        (SELECT GROUP_CONCAT(pp.name, ', ') FROM process_parties pp WHERE pp.process_id = p.id AND pp.role = 'client') AS clients,
        (SELECT COUNT(*) FROM tasks t WHERE t.process_id = p.id AND t.status IN ('todo', 'in_progress')) AS openTasks,
        (SELECT t.title FROM tasks t WHERE t.process_id = p.id AND t.status IN ('todo', 'in_progress') ORDER BY t.due_at IS NULL, t.due_at LIMIT 1) AS nextTask,
        (SELECT u.name FROM tasks t JOIN users u ON u.id = t.assignee_id WHERE t.process_id = p.id AND t.status IN ('todo', 'in_progress') ORDER BY t.due_at IS NULL, t.due_at LIMIT 1) AS nextTaskOwner,
        (SELECT COUNT(*) FROM judicial_publications jp WHERE jp.process_id = p.id AND jp.cancelled_at IS NULL) AS publications,
        ${EFFECTIVE} AS box ${scoped}
      ORDER BY ${old ? "substr(p.normalized_cnj, 10, 4)," : ""} b.evidence_date IS NULL, b.evidence_date DESC, p.internal_code LIMIT ?3 OFFSET ?4`).bind(box, query, PAGE, (page - 1) * PAGE).all()).results ?? [];
    list = { box, page, limit: PAGE, total: Number(total?.n ?? 0), items, referrals: box === "triagem" ? referrals : [] };
  }
  return json({ totals, total: Object.values(totals).reduce((sum, value) => sum + value, 0), referrals: referrals.length, owners, users, updatedAt: state?.at ?? null, classified: Number(state?.n ?? 0), list });
}

export async function moveBox(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ processId?: unknown; box?: unknown }>(request);
  const processId = typeof input.processId === "string" ? input.processId : "";
  if (!isBox(input.box)) throw new HttpError("Escolha a caixa.", 422);
  if (!await env.DB.prepare("SELECT 1 FROM legal_processes WHERE id = ?1").bind(processId).first()) throw new HttpError("Processo não encontrado.", 404);
  const stamp = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO process_boxes (process_id, auto_box, confidence, computed_at, manual_box, moved_by, moved_at) VALUES (?1, 'sem_dados', 'nenhuma', ?2, ?3, ?4, ?2)
    ON CONFLICT(process_id) DO UPDATE SET manual_box = excluded.manual_box, moved_by = excluded.moved_by, moved_at = excluded.moved_at`).bind(processId, stamp, input.box, user.id).run();
  await audit(env, user, "controladoria.box.move", "legal_process", processId, { box: input.box });
  return json({ ok: true });
}

export async function setBoxOwner(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ box?: unknown; userId?: unknown }>(request);
  if (!isBox(input.box)) throw new HttpError("Escolha a caixa.", 422);
  const userId = typeof input.userId === "string" ? input.userId : "";
  if (!userId) await env.DB.prepare("DELETE FROM box_owners WHERE box = ?1").bind(input.box).run();
  else {
    if (!await env.DB.prepare("SELECT 1 FROM users WHERE id = ?1 AND active = 1").bind(userId).first()) throw new HttpError("Usuário não encontrado.", 404);
    await env.DB.prepare("INSERT INTO box_owners (box, user_id) VALUES (?1, ?2) ON CONFLICT(box) DO UPDATE SET user_id = excluded.user_id").bind(input.box, userId).run();
  }
  await audit(env, user, "controladoria.box.owner", "legal_process", null, { box: input.box, userId: userId || null });
  return json({ ok: true });
}
