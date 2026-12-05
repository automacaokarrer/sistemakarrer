/**
 * Controladoria › "Processos parados": processos ATIVOS sem movimentação há N dias. "Movimentação" = o que aconteceu no processo de fato:
 * lançamentos da linha do tempo (internos, judiciais e do sistema) e intimações recebidas. Se nada disso existe, conta desde o cadastro.
 * Tarefa aberta NÃO conta como movimentação: ela aparece ao lado para separar "parado e sem ninguém cuidando" de "parado, mas com tarefa".
 */
import { HttpError, json, readJson } from "./http";
import { audit } from "./repository";
import { SITUATIONS, Situation } from "./process-diagnosis";
import { manausDate } from "./publications";
import type { AppEnv, SessionUser } from "./types";

export const STALLED_PAGE_SIZE = 10;
const ALLOWED_DAYS = [15, 30, 60, 90, 180];

export interface StalledProcess {
  id: string; internalCode: string; cnj: string | null; title: string; clientNames: string | null; responsible: string | null; responsibleId: string | null;
  phase: string | null; stage: string | null; situation: string | null; lawyers: string[];
  lastActivityOn: string; lastActivityKind: "linha do tempo" | "intimação" | "cadastro"; stalledDays: number; stalledMonths: number; stalledRestDays: number; neverMoved: boolean;
  openTasks: number; nextTask: { title: string; dueAt: string | null } | null;
  /** Partes, onde corre e o que já se sabe do andamento (tudo do banco; DataJud só se já consultado). */
  activeParties: string[]; passiveParties: string[]; court: string | null; comarca: string | null; lastTitle: string | null;
  movementCount: number; publicationCount: number; classe: string | null; assunto: string | null; orgaoJulgador: string | null;
  /** De onde veio o responsável: cadastro do processo, tarefa aberta ou advogado do processo. */
  responsibleSource: "cadastro" | "tarefa" | "advogado" | null;
  lastDjenOn: string | null; lastDatajudOn: string | null; djenCheckedOn: string | null;
  /** O último lançamento do tribunal é o arquivamento/baixa: não é "processo parado". */
  archived: boolean;
  /** O que está acontecendo, com a prova; nulo enquanto não classificado. */
  diagnosis: { situation: Situation; label: string; confidence: string; source: string | null; date: string | null; evidence: string | null; reviewedBy: string | null; reviewVerdict: string | null; detected: string } | null;
  inSample: boolean;
}

interface Row {
  id: string; internalCode: string; cnj: string | null; title: string; clientNames: string | null; responsible: string | null; responsibleId: string | null;
  phase: string | null; stage: string | null; situation: string | null; lawyerNames: string | null; createdOn: string;
  timelineOn: string | null; publicationOn: string | null; openTasks: number; nextTaskTitle: string | null; nextTaskDueAt: string | null;
  activeNames: string | null; passiveNames: string | null; court: string | null; comarca: string | null; lastTitle: string | null; movementCount: number; publicationCount: number;
  djClasse: string | null; djAssuntos: string | null; djOrgao: string | null;
  dgSituation?: string | null; dgConfidence?: string | null; dgSource?: string | null; dgDate?: string | null; dgEvidence?: string | null; dgSample?: number | null;
  dgVerdict?: string | null; dgReviewOf?: string | null; dgReviewSituation?: string | null; dgReviewer?: string | null;
  taskAssigneeId?: string | null; taskAssigneeName?: string | null; djenOn?: string | null; datajudOn?: string | null; djenCheckedAt?: string | null;
}

const ARCHIVED_TITLE = /^(definitivo|baixa definitiva|arquivado definitivamente|arquivamento definitivo)$/i;
const latest = (...values: Array<string | null | undefined>): string | null => values.filter((value): value is string => Boolean(value)).map((value) => value.slice(0, 10)).sort().at(-1) ?? null;

/** Dias corridos entre duas datas YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  return Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));
}

/** Meses corridos de calendário e dias que sobram entre duas datas YYYY-MM-DD (ex.: 2259 dias ≈ 74 meses e 9 dias). */
export function monthsAndDays(from: string, to: string): { months: number; days: number } {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (!fy || !ty || from >= to) return { months: 0, days: daysBetween(from, to) };
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  // Marco = "from" + months meses (o dia é limitado ao último dia do mês de chegada).
  const targetIndex = fy * 12 + (fm - 1) + months;
  const anchorYear = Math.floor(targetIndex / 12);
  const anchorMonth = (targetIndex % 12) + 1;
  const lastDay = new Date(Date.UTC(anchorYear, anchorMonth, 0)).getUTCDate();
  const anchor = `${anchorYear}-${String(anchorMonth).padStart(2, "0")}-${String(Math.min(fd, lastDay)).padStart(2, "0")}`;
  return { months: Math.max(0, months), days: daysBetween(anchor, to) };
}

/** "74 meses e 9 dias", "1 mês", "12 dias". */
export function stalledText(months: number, days: number): string {
  const monthPart = months > 0 ? `${months} ${months === 1 ? "mês" : "meses"}` : "";
  const dayPart = days > 0 || months === 0 ? `${days} ${days === 1 ? "dia" : "dias"}` : "";
  return [monthPart, dayPart].filter(Boolean).join(" e ");
}

/** A conferência da equipe vale enquanto a classificação automática continuar sendo a mesma que foi conferida. */
function diagnosisOf(row: Row): StalledProcess["diagnosis"] {
  if (!row.dgSituation || !(row.dgSituation in SITUATIONS)) return null;
  const reviewed = Boolean(row.dgVerdict) && row.dgReviewOf === row.dgSituation;
  const situation = (reviewed && row.dgVerdict === "wrong" && row.dgReviewSituation ? row.dgReviewSituation : row.dgSituation) as Situation;
  return {
    situation, label: SITUATIONS[situation], confidence: reviewed ? "conferido" : row.dgConfidence ?? "nenhuma",
    source: row.dgSource ?? null, date: row.dgDate ?? null, evidence: row.dgEvidence ?? null,
    reviewedBy: reviewed ? row.dgReviewer ?? null : null, reviewVerdict: reviewed ? row.dgVerdict ?? null : null, detected: SITUATIONS[row.dgSituation as Situation],
  };
}

export function toStalled(row: Row, today: string): StalledProcess {
  const diagnosis = diagnosisOf(row);
  const timeline = row.timelineOn?.slice(0, 10) ?? null;
  const publication = row.publicationOn?.slice(0, 10) ?? null;
  let lastActivityOn = row.createdOn.slice(0, 10);
  let kind: StalledProcess["lastActivityKind"] = "cadastro";
  if (timeline && (!publication || timeline >= publication)) { lastActivityOn = timeline; kind = "linha do tempo"; }
  else if (publication) { lastActivityOn = publication; kind = "intimação"; }
  const lawyers = row.lawyerNames ? row.lawyerNames.split("|").filter(Boolean) : [];
  const owner: { name: string | null; id: string | null; source: StalledProcess["responsibleSource"] } = row.responsible ? { name: row.responsible, id: row.responsibleId, source: "cadastro" }
    : row.taskAssigneeName ? { name: row.taskAssigneeName, id: row.taskAssigneeId ?? null, source: "tarefa" }
    : lawyers.length ? { name: lawyers[0], id: `adv:${lawyers[0]}`, source: "advogado" }
    : { name: null, id: null, source: null };
  return {
    id: row.id, internalCode: row.internalCode, cnj: row.cnj, title: row.title, clientNames: row.clientNames, responsible: owner.name, responsibleId: owner.id,
    responsibleSource: owner.source, lastDjenOn: latest(row.djenOn, publication), lastDatajudOn: latest(row.datajudOn), djenCheckedOn: latest(row.djenCheckedAt),
    // Intimação posterior ao arquivamento reabre a questão: aí volta a contar como parado.
    archived: diagnosis?.situation === "arquivado" && diagnosis.confidence !== "provavel" ? true : diagnosis?.confidence === "conferido" ? false : kind === "linha do tempo" && ARCHIVED_TITLE.test((row.lastTitle ?? "").trim()),
    diagnosis, inSample: Boolean(row.dgSample),
    phase: row.phase, stage: row.stage, situation: row.situation, lawyers,
    lastActivityOn, lastActivityKind: kind, stalledDays: daysBetween(lastActivityOn, today), stalledMonths: monthsAndDays(lastActivityOn, today).months, stalledRestDays: monthsAndDays(lastActivityOn, today).days, neverMoved: kind === "cadastro",
    openTasks: Number(row.openTasks ?? 0), nextTask: row.nextTaskTitle ? { title: row.nextTaskTitle, dueAt: row.nextTaskDueAt } : null,
    activeParties: row.activeNames ? row.activeNames.split(" | ").filter(Boolean) : [], passiveParties: row.passiveNames ? row.passiveNames.split(" | ").filter(Boolean) : [],
    court: row.court, comarca: row.comarca, lastTitle: row.lastTitle, movementCount: Number(row.movementCount ?? 0), publicationCount: Number(row.publicationCount ?? 0),
    classe: row.djClasse, assunto: (() => { try { const list = row.djAssuntos ? JSON.parse(row.djAssuntos) as string[] : []; return list[0] ?? null; } catch { return null; } })(), orgaoJulgador: row.djOrgao,
  };
}

/** Todos os processos ativos com os dados de movimentação (consulta única, usada pela tela e pelo aviso por WhatsApp). */
export async function loadStalledProcesses(env: AppEnv, today: string): Promise<StalledProcess[]> {
  return (await loadStalledRows(env)).map((row) => toStalled(row, today));
}

async function loadStalledRows(env: AppEnv): Promise<Row[]> {
  const rows = await env.DB.prepare(`SELECT dg.situation AS dgSituation, dg.confidence AS dgConfidence, dg.source AS dgSource, dg.evidence_date AS dgDate, dg.evidence AS dgEvidence, dg.sample AS dgSample,
      dg.review_verdict AS dgVerdict, dg.review_of AS dgReviewOf, dg.review_situation AS dgReviewSituation, (SELECT ru.name FROM users ru WHERE ru.id = dg.reviewed_by) AS dgReviewer,
      p.id, p.internal_code AS internalCode, p.cnj_number AS cnj, p.title, p.phase, p.stage, p.situation,
      p.responsible_user_id AS responsibleId, u.name AS responsible, substr(p.created_at, 1, 10) AS createdOn,
      (SELECT GROUP_CONCAT(pp.name, ', ') FROM process_parties pp WHERE pp.process_id = p.id AND pp.role = 'client') AS clientNames,
      (SELECT GROUP_CONCAT(ml.full_name, '|') FROM process_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.process_id = p.id) AS lawyerNames,
      (SELECT substr(MAX(pt.happened_at), 1, 10) FROM process_timeline pt WHERE pt.process_id = p.id AND pt.event_type NOT IN ('publication_linked', 'created', 'updated', 'status_changed')) AS timelineOn,
      (SELECT MAX(pt.happened_at) FROM process_timeline pt WHERE pt.process_id = p.id AND pt.event_type = 'djen') AS djenOn,
      (SELECT MAX(pt.happened_at) FROM process_timeline pt WHERE pt.process_id = p.id AND pt.event_type = 'datajud') AS datajudOn,
      (SELECT c.checked_at FROM process_djen_check c WHERE c.process_id = p.id) AS djenCheckedAt,
      (SELECT t.assignee_id FROM tasks t JOIN users tu ON tu.id = t.assignee_id WHERE t.process_id = p.id AND t.status NOT IN ('done', 'cancelled') ORDER BY t.due_at IS NULL, t.due_at ASC LIMIT 1) AS taskAssigneeId,
      (SELECT tu.name FROM tasks t JOIN users tu ON tu.id = t.assignee_id WHERE t.process_id = p.id AND t.status NOT IN ('done', 'cancelled') ORDER BY t.due_at IS NULL, t.due_at ASC LIMIT 1) AS taskAssigneeName,
      (SELECT MAX(COALESCE(jp.published_on, substr(jp.created_at, 1, 10))) FROM judicial_publications jp WHERE jp.process_id = p.id AND jp.cancelled_at IS NULL) AS publicationOn,
      (SELECT GROUP_CONCAT(pp.name, ' | ') FROM process_parties pp WHERE pp.process_id = p.id AND pp.role = 'active') AS activeNames,
      (SELECT GROUP_CONCAT(pp.name, ' | ') FROM process_parties pp WHERE pp.process_id = p.id AND pp.role = 'passive') AS passiveNames,
      p.court AS court, p.comarca AS comarca,
      (SELECT pt.title FROM process_timeline pt WHERE pt.process_id = p.id AND pt.event_type NOT IN ('publication_linked', 'created', 'updated', 'status_changed') ORDER BY pt.happened_at DESC LIMIT 1) AS lastTitle,
      (SELECT COUNT(*) FROM process_timeline pt WHERE pt.process_id = p.id) AS movementCount,
      (SELECT COUNT(*) FROM judicial_publications jp WHERE jp.process_id = p.id AND jp.cancelled_at IS NULL) AS publicationCount,
      (SELECT d.classe FROM process_datajud d WHERE d.cnj = p.normalized_cnj ORDER BY d.fetched_at DESC LIMIT 1) AS djClasse,
      (SELECT d.assuntos_json FROM process_datajud d WHERE d.cnj = p.normalized_cnj ORDER BY d.fetched_at DESC LIMIT 1) AS djAssuntos,
      (SELECT d.orgao_julgador FROM process_datajud d WHERE d.cnj = p.normalized_cnj ORDER BY d.fetched_at DESC LIMIT 1) AS djOrgao,
      (SELECT COUNT(*) FROM tasks t WHERE t.process_id = p.id AND t.status NOT IN ('done', 'cancelled')) AS openTasks,
      (SELECT t.title FROM tasks t WHERE t.process_id = p.id AND t.status NOT IN ('done', 'cancelled') ORDER BY t.due_at IS NULL, t.due_at ASC LIMIT 1) AS nextTaskTitle,
      (SELECT t.due_at FROM tasks t WHERE t.process_id = p.id AND t.status NOT IN ('done', 'cancelled') ORDER BY t.due_at IS NULL, t.due_at ASC LIMIT 1) AS nextTaskDueAt
    FROM legal_processes p LEFT JOIN users u ON u.id = p.responsible_user_id LEFT JOIN process_diagnosis dg ON dg.process_id = p.id WHERE p.status = 'active' LIMIT 5000`).all<Row>();
  return rows.results ?? [];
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
  const scope = rawScope === "sem-registro" || rawScope === "todos" || rawScope === "arquivados" || rawScope === "amostra" ? rawScope : "historico";
  const situation = (url.searchParams.get("situation") ?? "").trim();
  const page = Math.max(1, Math.min(Number(url.searchParams.get("page") ?? 1) || 1, 500));

  const everyoneRows = await loadStalledRows(env);


  const classified = everyoneRows.map((row) => toStalled(row, today));
  const sample = classified.filter((item) => item.inSample);
  const everyone = classified.filter((item) => item.stalledDays >= days);
  const stalledOnes = everyone.filter((item) => !item.neverMoved && !item.archived);
  const all = scope === "amostra" ? sample : scope === "todos" ? everyone : scope === "sem-registro" ? everyone.filter((item) => item.neverMoved) : scope === "arquivados" ? everyone.filter((item) => item.archived) : stalledOnes;
  const byResponsible = new Map<string, { id: string | null; name: string; total: number }>();
  for (const item of all) {
    const key = item.responsibleId ?? "none";
    const entry = byResponsible.get(key) ?? { id: item.responsibleId, name: item.responsible ?? "Sem responsável", total: 0 };
    entry.total += 1;
    byResponsible.set(key, entry);
  }
  const situations = (Object.keys(SITUATIONS) as Situation[]).map((key) => ({ key, label: SITUATIONS[key], total: all.filter((item) => item.diagnosis?.situation === key).length })).filter((entry) => entry.total);
  const matches = (item: StalledProcess): boolean => {
    if (situation && item.diagnosis?.situation !== situation) return false;
    if (responsibleId && (responsibleId === "none" ? item.responsibleId : item.responsibleId !== responsibleId)) return false;
    if (withoutTask && item.openTasks > 0) return false;
    if (query && !`${item.internalCode} ${item.cnj ?? ""} ${item.cnj?.replace(/\D/g, "") ?? ""} ${item.title} ${item.clientNames ?? ""}`.toLowerCase().includes(query)) return false;
    return true;
  };
  const filtered = all.filter(matches).sort((a, b) => a.stalledDays - b.stalledDays || a.internalCode.localeCompare(b.internalCode));
  return json({
    today, days, scope,
    kpis: {
      parados: stalledOnes.length,
      arquivados: everyone.filter((item) => item.archived).length,
      conferidosDjen: stalledOnes.filter((item) => item.djenCheckedOn).length,
      semTarefaAberta: all.filter((item) => item.openTasks === 0).length,
      maisDe90: all.filter((item) => item.stalledDays >= 90).length,
      nuncaMovimentados: everyone.filter((item) => item.neverMoved).length,
    },
    situations, options: Object.entries(SITUATIONS).map(([key, label]) => ({ key, label })),
    sample: { total: sample.length, reviewed: sample.filter((item) => item.diagnosis?.reviewVerdict).length, correct: sample.filter((item) => item.diagnosis?.reviewVerdict === "correct").length },
    unclassified: classified.filter((item) => !item.diagnosis).length,
    byResponsible: [...byResponsible.values()].sort((a, b) => b.total - a.total),
    pagination: { page, limit: STALLED_PAGE_SIZE, total: filtered.length, pages: Math.max(1, Math.ceil(filtered.length / STALLED_PAGE_SIZE)) },
    items: filtered.slice((page - 1) * STALLED_PAGE_SIZE, page * STALLED_PAGE_SIZE),
  });
}

export interface ProcessMovement { id: string; date: string; kind: "djen" | "datajud" | "intimacao" | "equipe" | "sistema" | "judicial"; title: string; description: string | null }

/** Últimas movimentações do processo para o cartão: linha do tempo (DJEN, DataJud, equipe, sistema) + intimações recebidas, da mais nova para a mais antiga. */
export async function controladoriaProcessMovements(env: AppEnv, url: URL): Promise<Response> {
  const processId = (url.searchParams.get("processId") ?? "").trim();
  const process = await env.DB.prepare("SELECT id, internal_code AS code, title, normalized_cnj AS cnj FROM legal_processes WHERE id = ?1").bind(processId).first<{ id: string; code: string; title: string; cnj: string | null }>();
  if (!process) throw new HttpError("Processo não encontrado.", 404);
  const timeline = (await env.DB.prepare("SELECT id, event_type AS type, source, title, description, happened_at AS at FROM process_timeline WHERE process_id = ?1 ORDER BY happened_at DESC LIMIT 25").bind(processId).all<{ id: string; type: string; source: string; title: string; description: string | null; at: string }>()).results ?? [];
  const publications = (await env.DB.prepare(`SELECT id, COALESCE(published_on, substr(created_at, 1, 10)) AS day, COALESCE(NULLIF(classification, ''), communication_type, 'Intimação') AS title, court_body AS body
    FROM judicial_publications WHERE process_id = ?1 AND cancelled_at IS NULL ORDER BY COALESCE(published_on, created_at) DESC LIMIT 10`).bind(processId).all<{ id: string; day: string; title: string; body: string | null }>()).results ?? [];
  const kindOf = (row: { type: string; source: string }): ProcessMovement["kind"] => row.type === "djen" ? "djen" : row.type === "datajud" ? "datajud" : row.source === "internal" ? "equipe" : row.source === "system" ? "sistema" : "judicial";
  const movements: ProcessMovement[] = [
    ...timeline.map((row) => ({ id: row.id, date: row.at, kind: kindOf(row), title: row.title, description: row.description })),
    ...publications.map((row) => ({ id: `pub-${row.id}`, date: `${row.day.slice(0, 10)}T12:00:00.000Z`, kind: "intimacao" as const, title: `Intimação recebida · ${row.title}`, description: row.body })),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 25);
  const counts = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM process_timeline WHERE process_id = ?1) AS timeline, (SELECT COUNT(*) FROM judicial_publications WHERE process_id = ?1 AND cancelled_at IS NULL) AS publications").bind(processId).first<{ timeline: number; publications: number }>();
  const datajud = process.cnj ? await env.DB.prepare(`SELECT status, classe, assuntos_json AS assuntos, orgao_julgador AS orgao, data_ajuizamento AS ajuizamento, ultima_atualizacao AS atualizacao, fetched_at AS fetchedAt, error_message AS message
    FROM process_datajud WHERE cnj = ?1 ORDER BY CASE grau WHEN 'G2' THEN 0 ELSE 1 END, fetched_at DESC LIMIT 1`).bind(process.cnj).first<Record<string, string | null>>().catch(() => null) : null;
  const sync = await env.DB.prepare("SELECT status, last_try_at AS lastTryAt, error_message AS message, datajud_events AS datajudEvents, djen_events AS djenEvents FROM process_history_sync WHERE process_id = ?1").bind(processId).first<Record<string, string | number | null>>().catch(() => null);
  let assuntos: string[] = [];
  try { assuntos = datajud?.assuntos ? JSON.parse(datajud.assuntos) as string[] : []; } catch { /* cache corrompido */ }
  return json({
    process: { id: process.id, code: process.code, title: process.title, cnj: process.cnj },
    movements, totals: { timeline: Number(counts?.timeline ?? 0), publications: Number(counts?.publications ?? 0) },
    datajud: datajud ? { status: datajud.status, classe: datajud.classe, assuntos, orgao: datajud.orgao, ajuizamento: datajud.ajuizamento, atualizacao: datajud.atualizacao, fetchedAt: datajud.fetchedAt, message: datajud.message } : null,
    sync,
  });
}

/** "Atualizar agora": busca o que o DJEN tem do processo (rápido, na hora) e, em segundo plano, completa com o DataJud. */
export async function refreshProcessMovements(request: Request, env: AppEnv, user: SessionUser, ctx?: ExecutionContext): Promise<Response> {
  const input = await readJson<{ processId?: unknown }>(request);
  const processId = typeof input.processId === "string" ? input.processId.trim() : "";
  const process = await env.DB.prepare("SELECT id, normalized_cnj AS cnj FROM legal_processes WHERE id = ?1").bind(processId).first<{ id: string; cnj: string | null }>();
  if (!process) throw new HttpError("Processo não encontrado.", 404);
  if (!process.cnj || process.cnj.length !== 20) throw new HttpError("Este processo não tem número CNJ válido para consultar o DJEN e o DataJud.", 422);
  const { pullDatajudHistory, pullDjenHistory } = await import("./process-history");
  const candidate = { id: process.id, cnj: process.cnj };
  const recent = await env.DB.prepare("SELECT last_try_at AS at FROM process_history_sync WHERE process_id = ?1").bind(processId).first<{ at: string }>().catch(() => null);
  if (recent?.at && Date.now() - Date.parse(recent.at) < 3 * 60_000) return json({ queued: false, reason: "recent", djenInserted: 0 });
  let djenInserted = 0;
  let djenError: string | null = null;
  try { djenInserted = await Promise.race([pullDjenHistory(env, candidate), new Promise<number>((_, reject) => setTimeout(() => reject(new Error("O DJEN demorou demais para responder.")), 28_000))]); }
  catch (reason) { djenError = reason instanceof Error ? reason.message : "Falha ao consultar o DJEN."; }
  await import("./process-history").then((module) => module.recordDjenCheck(env, processId, djenInserted, djenError)).catch(() => undefined);
  const work = pullDatajudHistory(env, candidate).catch(() => undefined);
  if (ctx) ctx.waitUntil(work); else await work;
  await audit(env, user, "controladoria.process.history_refresh", "legal_process", processId, { djenInserted, djenError });
  return json({ queued: true, djenInserted, djenError, datajudQueued: true }, { status: 202 });
}
