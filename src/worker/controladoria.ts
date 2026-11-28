import { HttpError, json, readJson } from "./http";
import { counterpartyOf, summarizeParties } from "./djen-structured";
import { holidaysFromDate } from "./holidays";
import { addCountedDays, isBusinessDay, manausDate, nextBusinessDay, scopeWhere } from "./publications";
import { suggestRecursalDeadlines } from "./recursal-rules";
import { audit } from "./repository";
import { postSystemNotice } from "./team-chat";
import type { AppEnv, SessionUser } from "./types";
import type { DocumentKind } from "./djen-structured";

export const DOC_LABELS: Record<string, string> = {
  sentenca: "Sentença", acordao: "Acórdão", decisao_monocratica: "Decisão monocrática", decisao: "Decisão", despacho: "Despacho",
  ato_ordinatorio: "Ato ordinatório", notificacao: "Notificação", intimacao: "Intimação", distribuicao: "Distribuição", ata: "Ata de sessão", outros: "Outros",
};
const OUTCOME_LABELS: Record<string, string> = {
  procedente: "Procedente", parcialmente_procedente: "Procedente em parte", improcedente: "Improcedente", extinto: "Extinto", homologado: "Homologado",
  provido: "Provido", parcialmente_provido: "Provido em parte", desprovido: "Desprovido", nao_conhecido: "Não conhecido",
};
const CATEGORY_LABELS: Record<string, string> = { recurso: "Recurso", diligencia: "Diligência", custas: "Custas", defesa: "Defesa", audiencia: "Audiência", ciencia: "Ciência" };
const DONE_STATUSES = new Set(["completed", "action_done", "acknowledged_no_action"]);
/** Intimações antigas sem prazo escrito só viram prazo sugerido por regra se forem recentes (evita ressuscitar processos encerrados). */
const RULE_WINDOW_DAYS = 45;

interface Row {
  id: string; cnj: string | null; tribunal: string | null; courtBody: string | null; proceduralClass: string | null; documentType: string | null;
  publishedOn: string | null; availableOn: string | null; createdAt: string; status: string; processId: string | null; partiesJson: string | null; officialUrl: string | null;
  dueOn: string | null; days: number | null; method: string | null; deadlineStatus: string | null; lawyers: string | null;
  docKind: string | null; category: string | null; eventName: string | null; client: string | null; counterparty: string | null; outcome: string | null;
  deadlineOrigin: string | null; hearingOn: string | null; hearingTime: string | null;
}

export interface ControladoriaItem {
  id: string; dueOn: string; businessDays: number; done: boolean;
  titulo: string; tipo: string; categoria: string | null; categoriaLabel: string | null; desfecho: string | null; desfechoLabel: string | null;
  cliente: string | null; contraparte: string | null; cnj: string | null; tribunal: string | null; responsavel: string | null;
  origem: "texto" | "regra"; baseLegal: string | null; processId: string | null; officialUrl: string | null; audiencia: string | null;
}

const SELECT = `SELECT p.id, p.cnj_number AS cnj, p.tribunal, p.court_body AS courtBody, p.procedural_class AS proceduralClass, p.document_type AS documentType,
    p.published_on AS publishedOn, p.available_on AS availableOn, p.created_at AS createdAt, p.operational_status AS status, p.process_id AS processId,
    p.parties_json AS partiesJson, p.official_url AS officialUrl,
    d.due_on AS dueOn, d.days_count AS days, d.counting_method AS method, d.status AS deadlineStatus,
    (SELECT group_concat(ml.full_name, ', ') FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.publication_id = p.id) AS lawyers,
    a.doc_kind AS docKind, a.category, a.event_name AS eventName, a.client_name AS client, a.counterparty_name AS counterparty, a.outcome,
    a.deadline_origin AS deadlineOrigin, a.hearing_on AS hearingOn, a.hearing_time AS hearingTime
  FROM judicial_publications p
  LEFT JOIN publication_deadlines d ON d.publication_id = p.id AND d.kind = 'legal' AND d.due_on IS NOT NULL
  LEFT JOIN publication_analysis a ON a.publication_id = p.id
  WHERE p.cancelled_at IS NULL AND p.processing_status <> 'cancelled'`;

/** Dias úteis entre duas datas (positivo = futuro, negativo = passado), sem contar o dia de partida. */
export function businessDaysBetween(from: string, to: string, holidays: ReadonlySet<string>): number {
  if (from === to) return 0;
  const sign = to > from ? 1 : -1;
  const cursor = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`).getTime();
  let count = 0;
  while ((sign === 1 && cursor.getTime() < end) || (sign === -1 && cursor.getTime() > end)) {
    cursor.setUTCDate(cursor.getUTCDate() + sign);
    if (isBusinessDay(cursor.toISOString().slice(0, 10), holidays)) count += 1;
  }
  return sign * count;
}

function titleOf(row: Row, rule: { label: string } | null): string {
  if (rule) return rule.label;
  if (row.deadlineOrigin === "stub" || row.deadlineOrigin === "texto") return row.eventName ? `Prazo do texto · ${row.eventName}` : "Prazo do texto";
  return row.eventName ?? "Prazo informado pelo DJEN";
}

function toItem(row: Row, dueOn: string, today: string, holidays: ReadonlySet<string>, rule: { label: string; basis: string } | null): ControladoriaItem {
  const parties = summarizeParties(row.partiesJson);
  const client = row.client ?? (parties.ativo.length === 1 && parties.passivo.length >= 1 ? parties.ativo[0] : null);
  const counterparty = row.counterparty ?? counterpartyOf(parties, client) ?? (client ? null : parties.passivo.join(" e ") || null);
  const kind = row.docKind ?? "outros";
  return {
    id: row.id, dueOn, businessDays: businessDaysBetween(today, dueOn, holidays), done: DONE_STATUSES.has(row.status),
    titulo: titleOf(row, rule), tipo: DOC_LABELS[kind] ?? "Intimação", categoria: row.category, categoriaLabel: row.category ? CATEGORY_LABELS[row.category] ?? null : null,
    desfecho: row.outcome, desfechoLabel: row.outcome ? OUTCOME_LABELS[row.outcome] ?? null : null,
    cliente: client, contraparte: counterparty, cnj: row.cnj, tribunal: row.tribunal, responsavel: row.lawyers,
    origem: rule ? "regra" : "texto", baseLegal: rule?.basis ?? null, processId: row.processId, officialUrl: row.officialUrl,
    audiencia: row.hearingOn ? `${row.hearingOn}${row.hearingTime ? ` ${row.hearingTime}` : ""}` : null,
  };
}

function digitsOf(value: string): string { return value.replace(/\D/g, ""); }

export async function controladoriaOverview(env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const today = manausDate();
  const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") ?? "") ? (url.searchParams.get("month") as string) : today.slice(0, 7);
  const dayParam = url.searchParams.get("day");
  const selectedDay = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) ? dayParam : null;
  const query = (url.searchParams.get("q") ?? "").trim();
  const tribunal = (url.searchParams.get("tribunal") ?? "").trim();
  const tipo = (url.searchParams.get("tipo") ?? "").trim();
  const desfecho = (url.searchParams.get("desfecho") ?? "").trim();
  const lostOffset = Math.max(0, Number(url.searchParams.get("lostOffset") ?? 0) || 0);

  const values: Array<string | number> = [];
  const scope = scopeWhere(user, values);
  const rows = await env.DB.prepare(`${SELECT} AND ${scope} ORDER BY COALESCE(d.due_on, p.published_on) DESC LIMIT 3000`).bind(...values).all<Row>();
  const holidays = holidaysFromDate(today);

  const items: ControladoriaItem[] = [];
  const noDeadline: Row[] = [];
  for (const row of rows.results ?? []) {
    if (row.dueOn) items.push(toItem(row, row.dueOn, today, holidays, null));
    else noDeadline.push(row);
  }
  // Prazo recursal PADRÃO sugerido (sentença/acórdão/monocrática sem prazo escrito): só recentes e ainda não cumpridos.
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - RULE_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  for (const row of noDeadline) {
    if (!row.publishedOn || row.publishedOn < cutoff || DONE_STATUSES.has(row.status)) continue;
    const kind = (row.docKind ?? "outros") as DocumentKind;
    if (!["sentenca", "acordao", "decisao_monocratica"].includes(kind)) continue;
    const first = suggestRecursalDeadlines({ docKind: kind, tribunal: row.tribunal, classe: row.proceduralClass, courtBody: row.courtBody })[0];
    if (!first) continue;
    const start = nextBusinessDay(row.publishedOn, holidaysFromDate(row.publishedOn));
    const due = addCountedDays(start, first.days, first.method, holidaysFromDate(start));
    items.push(toItem(row, due, today, holidays, { label: `${first.label} (sugerido)`, basis: `${first.basis} — prazo padrão, não validado` }));
  }

  const matches = (item: ControladoriaItem): boolean => {
    if (tribunal && item.tribunal !== tribunal) return false;
    if (tipo && item.tipo !== tipo) return false;
    if (desfecho && item.desfecho !== desfecho) return false;
    if (query) {
      const needle = query.toLowerCase();
      const digits = digitsOf(query);
      const text = `${item.cliente ?? ""} ${item.contraparte ?? ""} ${item.titulo}`.toLowerCase();
      if (!(digits.length >= 4 && digitsOf(item.cnj ?? "").includes(digits)) && !text.includes(needle)) return false;
    }
    return true;
  };
  const filtered = items.filter(matches);
  const open = filtered.filter((item) => !item.done);
  const lost = open.filter((item) => item.dueOn < today).sort((a, b) => b.dueOn.localeCompare(a.dueOn));
  const upcoming = open.filter((item) => item.dueOn >= today);
  const tomorrow = nextBusinessDay(today, holidays);

  // KPIs sempre sobre o conjunto SEM filtros de busca (os números do topo não mudam ao filtrar a lista).
  const openAll = items.filter((item) => !item.done);
  const arrivalValues: Array<string | number> = [today];
  const arrivalScope = scopeWhere(user, arrivalValues);
  const arrivals = await env.DB.prepare(`SELECT COUNT(*) AS total FROM judicial_publications p WHERE p.cancelled_at IS NULL AND p.processing_status <> 'cancelled' AND substr(datetime(p.created_at, '-4 hours'), 1, 10) = ?1 AND ${arrivalScope}`)
    .bind(...arrivalValues).first<{ total: number }>().catch(() => ({ total: 0 }));
  const weekEnd = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const hearingValues: Array<string | number> = [today, weekEnd];
  const hearingScope = scopeWhere(user, hearingValues);
  const hearings = await env.DB.prepare(`SELECT COUNT(*) AS total FROM publication_analysis a JOIN judicial_publications p ON p.id = a.publication_id WHERE a.hearing_on BETWEEN ?1 AND ?2 AND p.cancelled_at IS NULL AND ${hearingScope}`)
    .bind(...hearingValues).first<{ total: number }>().catch(() => ({ total: 0 }));

  const monthDays = new Map<string, { open: number; done: number }>();
  for (const item of filtered) {
    if (!item.dueOn.startsWith(month)) continue;
    const entry = monthDays.get(item.dueOn) ?? { open: 0, done: 0 };
    if (item.done) entry.done += 1; else entry.open += 1;
    monthDays.set(item.dueOn, entry);
  }
  const defaultDay = selectedDay ?? (upcoming.length ? upcoming.map((item) => item.dueOn).sort()[0] : today);
  const dayItems = open.filter((item) => item.dueOn === defaultDay).sort((a, b) => (a.cnj ?? "").localeCompare(b.cnj ?? ""));

  const responsibles = new Map<string, { nome: string; abertos: number; hojeAmanha: number; perdidos: number; audiencias: number }>();
  for (const item of openAll) {
    const name = item.responsavel ?? "Sem responsável";
    const entry = responsibles.get(name) ?? { nome: name, abertos: 0, hojeAmanha: 0, perdidos: 0, audiencias: 0 };
    if (item.dueOn < today) entry.perdidos += 1; else entry.abertos += 1;
    if (item.dueOn === today || item.dueOn === tomorrow) entry.hojeAmanha += 1;
    if (item.audiencia && item.audiencia.slice(0, 10) >= today && item.audiencia.slice(0, 10) <= weekEnd) entry.audiencias += 1;
    responsibles.set(name, entry);
  }

  const tribunais = [...new Set(items.map((item) => item.tribunal).filter((value): value is string => Boolean(value)))].sort();
  const tipos = [...new Set(items.map((item) => item.tipo))].sort();
  return json({
    today,
    kpis: {
      intimacoesDoDia: Number(arrivals?.total ?? 0),
      venceHoje: openAll.filter((item) => item.dueOn === today).length,
      venceAmanha: openAll.filter((item) => item.dueOn === tomorrow).length,
      abertos: openAll.filter((item) => item.dueOn >= today).length,
      perdidos: openAll.filter((item) => item.dueOn < today).length,
      audiencias7d: Number(hearings?.total ?? 0),
    },
    month: { ref: month, total: [...monthDays.values()].reduce((sum, entry) => sum + entry.open, 0), days: [...monthDays.entries()].map(([date, entry]) => ({ date, ...entry })).sort((a, b) => a.date.localeCompare(b.date)) },
    selectedDay: { date: defaultDay, items: dayItems },
    lost: { total: lost.length, items: lost.slice(lostOffset, lostOffset + 25) },
    responsaveis: [...responsibles.values()].sort((a, b) => b.perdidos + b.abertos - (a.perdidos + a.abertos)),
    filtros: { tribunais, tipos },
    regras: { sugeridasNaoValidadas: items.filter((item) => item.origem === "regra" && !item.done).length },
  });
}

/** "Pedir redistribuição": avisa a equipe no chat interno (mensagem do sistema) e registra no histórico da intimação. */
export async function requestRedistribution(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ publicationId?: unknown; reason?: unknown }>(request);
  const publicationId = typeof input.publicationId === "string" ? input.publicationId.trim() : "";
  if (!publicationId) throw new HttpError("Informe a intimação.", 422);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  const values: Array<string | number> = [publicationId];
  const scope = scopeWhere(user, values);
  const row = await env.DB.prepare(`SELECT p.id, p.cnj_number AS cnj, (SELECT group_concat(ml.full_name, ', ') FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.publication_id = p.id) AS lawyers
    FROM judicial_publications p WHERE p.id = ?1 AND ${scope}`).bind(...values).first<{ id: string; cnj: string | null; lawyers: string | null }>();
  if (!row) throw new HttpError("Intimação não encontrada.", 404);
  const admins = await env.DB.prepare("SELECT id FROM users WHERE active = 1 AND email_verified = 1 AND role = 'admin' AND (lower(name) LIKE '%karin%' OR lower(email) LIKE '%karin%') LIMIT 3").all<{ id: string }>();
  const lines = ["🔁 PEDIDO DE REDISTRIBUIÇÃO DE PRAZO", `Processo: ${row.cnj ?? "sem número"}`, `Responsável atual: ${row.lawyers ?? "sem responsável"}`, `Pedido por: ${user.name}`, reason ? `Motivo: ${reason}` : ""].filter(Boolean);
  await postSystemNotice(env, lines.join("\n"), (admins.results ?? []).map((admin) => admin.id));
  await audit(env, user, "controladoria.redistribution.request", "judicial_publication", publicationId, { reason: reason || null });
  return json({ ok: true });
}
