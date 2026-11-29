/**
 * Controladoria › "Processos parados": processos ATIVOS sem movimentação há N dias. "Movimentação" = o que aconteceu no processo de fato:
 * lançamentos da linha do tempo (internos, judiciais e do sistema) e intimações recebidas. Se nada disso existe, conta desde o cadastro.
 * Tarefa aberta NÃO conta como movimentação: ela aparece ao lado para separar "parado e sem ninguém cuidando" de "parado, mas com tarefa".
 */
import { json } from "./http";
import { manausDate } from "./publications";
import type { AppEnv, SessionUser } from "./types";

export const STALLED_PAGE_SIZE = 10;
const ALLOWED_DAYS = [15, 30, 60, 90, 180];

export interface StalledProcess {
  id: string; internalCode: string; cnj: string | null; title: string; clientNames: string | null; responsible: string | null; responsibleId: string | null;
  phase: string | null; stage: string | null; situation: string | null; lawyers: string[];
  lastActivityOn: string; lastActivityKind: "linha do tempo" | "intimação" | "cadastro"; stalledDays: number; neverMoved: boolean;
  openTasks: number; nextTask: { title: string; dueAt: string | null } | null;
}

interface Row {
  id: string; internalCode: string; cnj: string | null; title: string; clientNames: string | null; responsible: string | null; responsibleId: string | null;
  phase: string | null; stage: string | null; situation: string | null; lawyerNames: string | null; createdOn: string;
  timelineOn: string | null; publicationOn: string | null; openTasks: number; nextTaskTitle: string | null; nextTaskDueAt: string | null;
}

/** Dias corridos entre duas datas YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  return Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));
}

export function toStalled(row: Row, today: string): StalledProcess {
  const timeline = row.timelineOn?.slice(0, 10) ?? null;
  const publication = row.publicationOn?.slice(0, 10) ?? null;
  let lastActivityOn = row.createdOn.slice(0, 10);
  let kind: StalledProcess["lastActivityKind"] = "cadastro";
  if (timeline && (!publication || timeline >= publication)) { lastActivityOn = timeline; kind = "linha do tempo"; }
  else if (publication) { lastActivityOn = publication; kind = "intimação"; }
  return {
    id: row.id, internalCode: row.internalCode, cnj: row.cnj, title: row.title, clientNames: row.clientNames, responsible: row.responsible, responsibleId: row.responsibleId,
    phase: row.phase, stage: row.stage, situation: row.situation, lawyers: row.lawyerNames ? row.lawyerNames.split("|").filter(Boolean) : [],
    lastActivityOn, lastActivityKind: kind, stalledDays: daysBetween(lastActivityOn, today), neverMoved: kind === "cadastro",
    openTasks: Number(row.openTasks ?? 0), nextTask: row.nextTaskTitle ? { title: row.nextTaskTitle, dueAt: row.nextTaskDueAt } : null,
  };
}

export async function controladoriaStalled(env: AppEnv, _user: SessionUser, url: URL): Promise<Response> {
  const today = manausDate();
  const requested = Number(url.searchParams.get("days") ?? 30);
  const days = ALLOWED_DAYS.includes(requested) ? requested : 30;
  const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const responsibleId = (url.searchParams.get("responsibleId") ?? "").trim();
  const withoutTask = url.searchParams.get("withoutTask") === "1";
  // Em produção (29/11/2026) 2.307 dos 2.628 processos ativos NÃO têm nenhum registro (importados sem histórico): misturá-los esconderia
  // os que de fato pararam. Por padrão só entram os que TÊM histórico; "sem-registro" e "todos" são escolhas explícitas.
  const rawScope = url.searchParams.get("scope");
  const scope = rawScope === "sem-registro" || rawScope === "todos" ? rawScope : "historico";
  const page = Math.max(1, Math.min(Number(url.searchParams.get("page") ?? 1) || 1, 500));

  const rows = await env.DB.prepare(`SELECT p.id, p.internal_code AS internalCode, p.cnj_number AS cnj, p.title, p.phase, p.stage, p.situation,
      p.responsible_user_id AS responsibleId, u.name AS responsible, substr(p.created_at, 1, 10) AS createdOn,
      (SELECT GROUP_CONCAT(pp.name, ', ') FROM process_parties pp WHERE pp.process_id = p.id AND pp.role = 'client') AS clientNames,
      (SELECT GROUP_CONCAT(ml.full_name, '|') FROM process_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.process_id = p.id) AS lawyerNames,
      (SELECT substr(MAX(pt.happened_at), 1, 10) FROM process_timeline pt WHERE pt.process_id = p.id) AS timelineOn,
      (SELECT MAX(COALESCE(jp.published_on, substr(jp.created_at, 1, 10))) FROM judicial_publications jp WHERE jp.process_id = p.id AND jp.cancelled_at IS NULL) AS publicationOn,
      (SELECT COUNT(*) FROM tasks t WHERE t.process_id = p.id AND t.status NOT IN ('done', 'cancelled')) AS openTasks,
      (SELECT t.title FROM tasks t WHERE t.process_id = p.id AND t.status NOT IN ('done', 'cancelled') ORDER BY t.due_at IS NULL, t.due_at ASC LIMIT 1) AS nextTaskTitle,
      (SELECT t.due_at FROM tasks t WHERE t.process_id = p.id AND t.status NOT IN ('done', 'cancelled') ORDER BY t.due_at IS NULL, t.due_at ASC LIMIT 1) AS nextTaskDueAt
    FROM legal_processes p LEFT JOIN users u ON u.id = p.responsible_user_id WHERE p.status = 'active' LIMIT 5000`).all<Row>();

  const everyone = (rows.results ?? []).map((row) => toStalled(row, today)).filter((item) => item.stalledDays >= days);
  const all = everyone.filter((item) => scope === "todos" || (scope === "sem-registro" ? item.neverMoved : !item.neverMoved));
  const byResponsible = new Map<string, { id: string | null; name: string; total: number }>();
  for (const item of all) {
    const key = item.responsibleId ?? "none";
    const entry = byResponsible.get(key) ?? { id: item.responsibleId, name: item.responsible ?? "Sem responsável", total: 0 };
    entry.total += 1;
    byResponsible.set(key, entry);
  }
  const matches = (item: StalledProcess): boolean => {
    if (responsibleId && (responsibleId === "none" ? item.responsibleId : item.responsibleId !== responsibleId)) return false;
    if (withoutTask && item.openTasks > 0) return false;
    if (query && !`${item.internalCode} ${item.cnj ?? ""} ${item.cnj?.replace(/\D/g, "") ?? ""} ${item.title} ${item.clientNames ?? ""}`.toLowerCase().includes(query)) return false;
    return true;
  };
  const filtered = all.filter(matches).sort((a, b) => b.stalledDays - a.stalledDays || a.internalCode.localeCompare(b.internalCode));
  return json({
    today, days, scope,
    kpis: {
      parados: everyone.filter((item) => !item.neverMoved).length,
      semTarefaAberta: all.filter((item) => item.openTasks === 0).length,
      maisDe90: all.filter((item) => item.stalledDays >= 90).length,
      nuncaMovimentados: everyone.filter((item) => item.neverMoved).length,
    },
    byResponsible: [...byResponsible.values()].sort((a, b) => b.total - a.total),
    pagination: { page, limit: STALLED_PAGE_SIZE, total: filtered.length, pages: Math.max(1, Math.ceil(filtered.length / STALLED_PAGE_SIZE)) },
    items: filtered.slice((page - 1) * STALLED_PAGE_SIZE, page * STALLED_PAGE_SIZE),
  });
}
