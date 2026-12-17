import { HttpError, json, readJson } from "./http";
import { counterpartyOf, summarizeParties } from "./djen-structured";
import { loadDatajudView, refreshDatajudBatch } from "./datajud";
import { courtZone, toManaus } from "./court-timezone";
import { holidaysFromDate } from "./holidays";
import { addCountedDays, isBusinessDay, manausDate, nextBusinessDay, scopeWhere } from "./publications";
import { buildInsights, type InsightInput } from "./publication-insights";
import { similarUser } from "./name-match";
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
/** Tamanho da página dos prazos perdidos (a lista do dia é paginada na tela, com o mesmo tamanho). */
export const PAGE_SIZE = 10;
const DONE_STATUSES = new Set(["completed", "action_done", "acknowledged_no_action"]);
/** Intimações antigas sem prazo escrito só viram prazo sugerido por regra se forem recentes (evita ressuscitar processos encerrados). */
const RULE_WINDOW_DAYS = 45;

export interface Row {
  id: string; cnj: string | null; tribunal: string | null; courtBody: string | null; proceduralClass: string | null; documentType: string | null;
  publishedOn: string | null; availableOn: string | null; createdAt: string; status: string; processId: string | null; partiesJson: string | null; officialUrl: string | null;
  dueOn: string | null; days: number | null; method: string | null; deadlineStatus: string | null; lawyers: string | null;
  docKind: string | null; category: string | null; eventName: string | null; client: string | null; counterparty: string | null; outcome: string | null;
  processCode: string | null; ruleKey: string | null; sourceText: string | null; deadlineOrigin: string | null; hearingOn: string | null; hearingTime: string | null;
}

export interface ControladoriaItem {
  id: string; dueOn: string; businessDays: number; done: boolean;
  titulo: string; tipo: string; categoria: string | null; categoriaLabel: string | null; desfecho: string | null; desfechoLabel: string | null;
  cliente: string | null; contraparte: string | null; cnj: string | null; tribunal: string | null; responsavel: string | null; advogados: string[];
  origem: "texto" | "regra"; baseLegal: string | null; processId: string | null; officialUrl: string | null; audiencia: string | null;
  /** Código interno do processo, tamanho e contagem do prazo, data da publicação e quantas intimações IGUAIS (mesmo processo, mesma data e mesmo prazo) foram reunidas neste item. */
  processCode: string | null; prazoDias: number | null; prazoMetodo: string | null; publicadaEm: string | null; copias: number; ids: string[];
  /** Resumo do DataJud já em cache (nunca consulta o CNJ na abertura da tela). */
  /** Tarefa já ligada a esta intimação (qualquer origem). */
  tarefa?: { id: string; status: string; origem: string | null; responsavel: string | null } | null;
  /** Tarefa concluída no mesmo processo depois da publicação: sinal de que o prazo pode já ter sido cumprido (não dá baixa). */
  indicio?: { titulo: string; em: string; responsavel: string | null } | null;
  andamento?: { classe: string | null; assunto: string | null; ultima: string | null; aguardandoDesde: string | null; sentenca: string | null } | null;
}

/** Versão enxuta do prazo para as listas dentro do cartão de cada advogado (até 100 por lista). */
export interface SlimDeadline { id: string; dueOn: string; businessDays: number; titulo: string; tipo: string; cliente: string | null; contraparte: string | null; cnj: string | null; origem: "texto" | "regra"; processCode: string | null; prazoDias: number | null; prazoMetodo: string | null; publicadaEm: string | null; copias: number }
/** Audiência marcada (data e hora do texto da intimação) com o processo a que pertence. */
export interface SlimHearing { id: string; quando: string; titulo: string; cliente: string | null; contraparte: string | null; cnj: string | null; processCode: string | null; tribunal: string | null }
const PERSON_LIST_CAP = 100;
const slim = (item: ControladoriaItem): SlimDeadline => ({ id: item.id, dueOn: item.dueOn, businessDays: item.businessDays, titulo: item.titulo, tipo: item.tipo, cliente: item.cliente, contraparte: item.contraparte, cnj: item.cnj, origem: item.origem, processCode: item.processCode, prazoDias: item.prazoDias, prazoMetodo: item.prazoMetodo, publicadaEm: item.publicadaEm, copias: item.copias });
const hearingOf = (item: ControladoriaItem): SlimHearing | null => item.audiencia ? { id: item.id, quando: item.audiencia, titulo: item.titulo, cliente: item.cliente, contraparte: item.contraparte, cnj: item.cnj, processCode: item.processCode, tribunal: item.tribunal } : null;

/** Tarefa aberta de um membro da equipe (prazo da tarefa, não da intimação). */
export interface SlimTask { id: string; title: string; dueOn: string | null; status: string; processCode: string | null; client: string | null; priority: string }
interface TeamTasks { abertas: number; vencidas: number; hoje: number; lista: SlimTask[] }
interface ResponsibleEntry { nome: string; abertos: number; hojeAmanha: number; perdidos: number; audiencias: number; tipos: Map<string, number>; proximos: SlimDeadline[]; atrasados: SlimDeadline[]; userId?: string | null; origem?: "advogado" | "equipe"; tarefas?: TeamTasks; audienciasLista: SlimHearing[] }

/** Data (Manaus) de um instante ISO. */
function manausDay(iso: string): string { return new Date(Date.parse(iso) - 4 * 3_600_000).toISOString().slice(0, 10); }

/**
 * Equipe além dos advogados monitorados: quem tem tarefas abertas ou processos sob sua responsabilidade mas NÃO é um advogado com OAB
 * monitorada (ex.: o Rodrigo) ganha cartão próprio, com os prazos das intimações dos processos dele e as tarefas dele. Todo cartão cujo
 * advogado casa com um usuário (pelo vínculo ou pelo nome) também mostra as tarefas desse usuário.
 */
async function attachTeam(env: AppEnv, responsibles: Map<string, ResponsibleEntry>, openAll: ControladoriaItem[], today: string, tomorrow: string): Promise<void> {
  try {
    const users = (await env.DB.prepare("SELECT id, name FROM users WHERE active = 1 AND email_verified = 1").all<{ id: string; name: string }>()).results ?? [];
    if (!users.length) return;
    const userById = new Map(users.map((user) => [user.id, user]));
    const lawyerLinks = new Map(((await env.DB.prepare("SELECT lower(trim(full_name)) AS name, user_id AS userId FROM monitored_lawyers WHERE user_id IS NOT NULL").all<{ name: string; userId: string }>()).results ?? []).map((row) => [row.name, row.userId]));
    const cardUser = new Map<string, string>();
    for (const [name, entry] of responsibles) {
      if (name === "Sem responsável") continue;
      const linked = lawyerLinks.get(name.trim().toLowerCase());
      const matched = linked && userById.has(linked) ? linked : similarUser([name], users);
      if (matched) { cardUser.set(name, matched); entry.userId = matched; entry.origem = "advogado"; }
    }
    const tasksRows = (await env.DB.prepare(`SELECT t.id, t.title, t.status, t.priority, t.due_at AS dueAt, t.assignee_id AS assigneeId, lp.internal_code AS processCode,
        (SELECT pp.name FROM process_parties pp WHERE pp.process_id = lp.id AND pp.role = 'client' LIMIT 1) AS client
      FROM tasks t LEFT JOIN legal_processes lp ON lp.id = t.process_id
      WHERE t.status NOT IN ('done', 'cancelled') AND t.assignee_id IS NOT NULL ORDER BY t.due_at IS NULL, t.due_at ASC LIMIT 1500`).all<{ id: string; title: string; status: string; priority: string; dueAt: string | null; assigneeId: string; processCode: string | null; client: string | null }>()).results ?? [];
    const tasksByUser = new Map<string, TeamTasks>();
    for (const row of tasksRows) {
      const dueOn = row.dueAt ? manausDay(row.dueAt) : null;
      const group = tasksByUser.get(row.assigneeId) ?? { abertas: 0, vencidas: 0, hoje: 0, lista: [] };
      group.abertas += 1;
      if (dueOn && dueOn < today) group.vencidas += 1;
      if (dueOn === today) group.hoje += 1;
      if (group.lista.length < PERSON_LIST_CAP) group.lista.push({ id: row.id, title: row.title, dueOn, status: row.status, processCode: row.processCode, client: row.client, priority: row.priority });
      tasksByUser.set(row.assigneeId, group);
    }
    const owners = new Map(((await env.DB.prepare("SELECT id, responsible_user_id AS userId FROM legal_processes WHERE status = 'active' AND responsible_user_id IS NOT NULL LIMIT 5000").all<{ id: string; userId: string }>()).results ?? []).map((row) => [row.id, row.userId]));
    const matchedUsers = new Set(cardUser.values());
    // Cartão de quem não é advogado monitorado, mas tem processo ou tarefa.
    const candidates = new Set<string>([...tasksByUser.keys(), ...owners.values()]);
    for (const userId of candidates) {
      if (matchedUsers.has(userId) || !userById.has(userId)) continue;
      const entry: ResponsibleEntry = { nome: userById.get(userId)!.name, abertos: 0, hojeAmanha: 0, perdidos: 0, audiencias: 0, tipos: new Map(), proximos: [], atrasados: [], userId, origem: "equipe", audienciasLista: [] };
      for (const item of openAll.slice().sort((x, y) => x.dueOn.localeCompare(y.dueOn))) {
        if (!item.processId || owners.get(item.processId) !== userId) continue;
        if (item.dueOn < today) { entry.perdidos += 1; if (entry.atrasados.length < PERSON_LIST_CAP) entry.atrasados.push(slim(item)); } else { entry.abertos += 1; if (entry.proximos.length < PERSON_LIST_CAP) entry.proximos.push(slim(item)); }
        if (item.dueOn === today || item.dueOn === tomorrow) entry.hojeAmanha += 1;
        const hearing = hearingOf(item);
        if (hearing && hearing.quando.slice(0, 10) >= today && entry.audienciasLista.length < 12) entry.audienciasLista.push(hearing);
        entry.tipos.set(item.tipo, (entry.tipos.get(item.tipo) ?? 0) + 1);
      }
      responsibles.set(`equipe:${userId}`, entry);
    }
    for (const entry of responsibles.values()) if (entry.userId) entry.tarefas = tasksByUser.get(entry.userId) ?? { abertas: 0, vencidas: 0, hoje: 0, lista: [] };
    // Só entra cartão de equipe que tem algo para mostrar.
    for (const [key, entry] of [...responsibles]) if (entry.origem === "equipe" && !entry.abertos && !entry.perdidos && !entry.tarefas?.abertas) responsibles.delete(key);
  } catch { /* usuários/tarefas indisponíveis: segue só com os advogados */ }
}


export interface ControladoriaArrival extends Omit<ControladoriaItem, "dueOn" | "businessDays"> {
  dueOn: string | null; businessDays: number | null; capturadaEm: string; publicadaEm: string | null; orgao: string | null; classe: string | null;
  /** Do que se trata (lido do texto) para o cartão; nulo quando o texto não permite concluir. */
  determinacao: string | null; providencia: string | null; atencao: string[];
}

export const SELECT = `SELECT p.id, p.cnj_number AS cnj, p.tribunal, p.court_body AS courtBody, p.procedural_class AS proceduralClass, p.document_type AS documentType,
    p.published_on AS publishedOn, p.available_on AS availableOn, p.created_at AS createdAt, p.operational_status AS status, p.process_id AS processId,
    p.parties_json AS partiesJson, p.official_url AS officialUrl,
    d.due_on AS dueOn, d.days_count AS days, d.counting_method AS method, d.status AS deadlineStatus, (SELECT lp.internal_code FROM legal_processes lp WHERE lp.id = p.process_id) AS processCode, d.rule_key AS ruleKey, d.source_text AS sourceText,
    (SELECT group_concat(ml.full_name, '|') FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.publication_id = p.id) AS lawyers,
    a.doc_kind AS docKind, a.category, a.event_name AS eventName, a.client_name AS client, a.counterparty_name AS counterparty, a.outcome,
    a.deadline_origin AS deadlineOrigin, a.hearing_on AS hearingOn, a.hearing_time AS hearingTime
  FROM judicial_publications p
  LEFT JOIN publication_deadlines d ON d.publication_id = p.id AND d.kind = 'legal' AND d.due_on IS NOT NULL
  LEFT JOIN publication_analysis a ON a.publication_id = p.id
  WHERE p.cancelled_at IS NULL AND p.processing_status <> 'cancelled'`;

/** Dias úteis entre duas datas (positivo = futuro, negativo = passado), sem contar o dia de partida. */
/**
 * O PJe manda UMA comunicação por parte/advogado para o MESMO ato: 34 intimações iguais do mesmo processo, com o mesmo prazo, não são 34 prazos.
 * Reúne as que têm o mesmo processo + mesma data + mesmo título num item só (`copias` e `ids` guardam quantas e quais), para os números e as
 * listas mostrarem prazos de verdade. Sem número de processo, nada é reunido.
 */
export function groupDuplicates(items: ControladoriaItem[]): ControladoriaItem[] {
  const groups = new Map<string, ControladoriaItem>();
  const out: ControladoriaItem[] = [];
  for (const item of items) {
    const digits = (item.cnj ?? "").replace(/\D/g, "");
    if (digits.length !== 20) { out.push(item); continue; }
    const key = `${digits}|${item.dueOn}|${item.titulo}|${item.origem}`;
    const known = groups.get(key);
    if (!known) { groups.set(key, item); out.push(item); continue; }
    known.copias += 1;
    known.ids.push(...item.ids);
    known.done = known.done && item.done;
    for (const lawyer of item.advogados) if (!known.advogados.includes(lawyer)) known.advogados.push(lawyer);
    if (known.advogados.length) known.responsavel = known.advogados.join(", ");
    if (!known.cliente && item.cliente) known.cliente = item.cliente;
    if (!known.contraparte && item.contraparte) known.contraparte = item.contraparte;
    if (!known.audiencia && item.audiencia) known.audiencia = item.audiencia;
  }
  return out;
}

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
  if (row.eventName) return row.eventName;
  // Prazo lido do texto da intimação (ex.: "prazo de 15 dias úteis"), ainda sem a análise gravada.
  if (row.ruleKey === "suggested_from_explicit_text" && row.sourceText) return `Prazo do texto · ${row.sourceText.replace(/\s+/g, " ").trim().slice(0, 60)}`;
  return "Prazo informado pelo DJEN";
}

function lawyersOf(row: Row): string[] {
  return [...new Set((row.lawyers ?? "").split("|").map((name) => name.trim()).filter(Boolean))];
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
    cliente: client, contraparte: counterparty, cnj: row.cnj, tribunal: row.tribunal, responsavel: lawyersOf(row).join(", ") || null, advogados: lawyersOf(row),
    origem: rule ? "regra" : "texto", baseLegal: rule?.basis ?? null, processId: row.processId, officialUrl: row.officialUrl,
    audiencia: row.hearingOn ? `${row.hearingOn}${row.hearingTime ? ` ${row.hearingTime}` : ""}` : null,
    processCode: row.processCode, prazoDias: row.days, prazoMetodo: row.method, publicadaEm: row.publishedOn ?? row.availableOn, copias: 1, ids: [row.id],
  };
}

/** Tarefa já criada para a intimação (qualquer origem, menos canceladas). Em blocos pequenos: o D1 aceita poucos parâmetros por consulta. */
async function attachTarefas(env: AppEnv, items: Array<{ id: string; tarefa?: ControladoriaItem["tarefa"] }>): Promise<void> {
  const ids = [...new Set(items.map((item) => item.id))];
  const found = new Map<string, NonNullable<ControladoriaItem["tarefa"]>>();
  try {
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      const rows = await env.DB.prepare(`SELECT pt.publication_id AS publicationId, t.id, t.status, pt.origin, u.name AS responsavel FROM publication_tasks pt JOIN tasks t ON t.id = pt.task_id LEFT JOIN users u ON u.id = t.assignee_id WHERE t.status <> 'cancelled' AND pt.publication_id IN (${chunk.map(() => "?").join(",")}) ORDER BY pt.created_at DESC`)
        .bind(...chunk).all<{ publicationId: string; id: string; status: string; origin: string | null; responsavel: string | null }>();
      for (const row of rows.results ?? []) if (!found.has(row.publicationId)) found.set(row.publicationId, { id: row.id, status: row.status, origem: row.origin, responsavel: row.responsavel });
    }
  } catch { /* coluna/tabela ainda não migrada: segue sem o estado da tarefa */ }
  for (const item of items) item.tarefa = found.get(item.id) ?? null;
}

export /** Do que se trata cada intimação do dia (texto + análise já gravada). Um erro aqui nunca derruba a tela. */
async function attachArrivalInsights(env: AppEnv, arrivals: ControladoriaArrival[], rows: Map<string, Row>): Promise<void> {
  const ids = arrivals.map((item) => item.id).slice(0, 60);
  if (!ids.length) return;
  try {
    const marks = ids.map(() => "?").join(",");
    const texts = new Map(((await env.DB.prepare(`SELECT id, original_text AS text FROM judicial_publications WHERE id IN (${marks})`).bind(...ids).all<{ id: string; text: string | null }>()).results ?? []).map((row) => [row.id, row.text ?? ""]));
    const analyses = new Map(((await env.DB.prepare(`SELECT publication_id AS id, doc_kind AS docKind, category, event_name AS eventName, client_name AS clientName, counterparty_name AS counterpartyName,
        deadline_days AS deadlineDays, deadline_method AS deadlineMethod, deadline_method_explicit AS deadlineMethodExplicit, deadline_on AS deadlineOn, deadline_generic AS deadlineGeneric,
        deadline_origin AS deadlineOrigin, outcome, amounts_json AS amountsJson, hearing_on AS hearingOn, hearing_time AS hearingTime, hearing_kind AS hearingKind, session_from AS sessionFrom, session_to AS sessionTo
      FROM publication_analysis WHERE publication_id IN (${marks})`).bind(...ids).all<NonNullable<InsightInput["analysis"]> & { id: string }>()).results ?? []).map((row) => [row.id, row]));
    for (const item of arrivals.slice(0, 60)) {
      const row = rows.get(item.id);
      if (!row) continue;
      try {
        const insights = buildInsights({ text: texts.get(item.id) ?? "", cnj: row.cnj, tribunal: row.tribunal, courtBody: row.courtBody, proceduralClass: row.proceduralClass, partiesJson: row.partiesJson, analysis: analyses.get(item.id) ?? null }, false);
        item.determinacao = insights.determination;
        item.providencia = insights.suggestedAction;
        item.atencao = insights.attention.slice(0, 3);
      } catch { /* sem o resumo, o cartão mostra só os dados estruturados */ }
    }
  } catch { /* idem */ }
}

function digitsOf(value: string): string { return value.replace(/\D/g, ""); }

/** Junta aos itens o resumo do DataJud que já está em cache (uma consulta ao banco; sem chamar o CNJ). */
async function attachAndamento(env: AppEnv, items: ControladoriaItem[]): Promise<void> {
  const cnjs = [...new Set(items.map((item) => digitsOf(item.cnj ?? "")).filter((cnj) => cnj.length === 20))];
  if (!cnjs.length) return;
  try {
    const rows = await env.DB.prepare(`SELECT cnj, classe, assuntos_json AS assuntos, facts_json AS facts FROM process_datajud WHERE status = 'ok' AND cnj IN (${cnjs.map(() => "?").join(",")})`).bind(...cnjs).all<{ cnj: string; classe: string | null; assuntos: string | null; facts: string | null }>();
    const byCnj = new Map((rows.results ?? []).map((row) => [row.cnj, row]));
    const br = (value: string) => value.split("-").reverse().join("/");
    for (const item of items) {
      const row = byCnj.get(digitsOf(item.cnj ?? ""));
      if (!row) continue;
      let facts: { ultimaMovimentacao?: { nome: string; data: string } | null; aguardandoConclusao?: { desde: string } | null; sentenca?: { tipo: string; data: string } | null } = {};
      let assuntos: string[] = [];
      try { facts = row.facts ? JSON.parse(row.facts) : {}; assuntos = row.assuntos ? JSON.parse(row.assuntos) : []; } catch { /* cache corrompido: ignora */ }
      item.andamento = {
        classe: row.classe, assunto: assuntos[0] ?? null,
        ultima: facts.ultimaMovimentacao ? `${facts.ultimaMovimentacao.nome} (${br(facts.ultimaMovimentacao.data)})` : null,
        aguardandoDesde: facts.aguardandoConclusao?.desde ?? null,
        sentenca: facts.sentenca ? `${facts.sentenca.tipo} em ${br(facts.sentenca.data)}` : null,
      };
    }
  } catch { /* tabela ainda não migrada */ }
}

async function attachIndicios(env: AppEnv, items: ControladoriaItem[]): Promise<void> {
  const rows = (await env.DB.prepare(`SELECT t.process_id AS processId, t.title, t.completed_at AS at, u.name AS responsavel FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
    WHERE t.status = 'done' AND t.process_id IS NOT NULL AND t.completed_at IS NOT NULL ORDER BY t.completed_at DESC LIMIT 5000`).all<{ processId: string; title: string; at: string; responsavel: string | null }>()
    .catch(() => ({ results: [] as Array<{ processId: string; title: string; at: string; responsavel: string | null }> }))).results ?? [];
  const byProcess = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!byProcess.has(row.processId)) byProcess.set(row.processId, row);
  for (const item of items) {
    const task = item.processId ? byProcess.get(item.processId) : undefined;
    const done = task ? manausDay(task.at.includes("T") ? task.at : `${task.at.replace(" ", "T")}Z`) : null;
    item.indicio = task && done && item.publicadaEm && done >= item.publicadaEm.slice(0, 10) ? { titulo: task.title, em: done, responsavel: task.responsavel } : null;
  }
}

async function cnjOfPublication(env: AppEnv, user: SessionUser, publicationId: string): Promise<string> {
  const values: Array<string | number> = [publicationId];
  const scope = scopeWhere(user, values);
  const row = await env.DB.prepare(`SELECT p.cnj_number AS cnj FROM judicial_publications p WHERE p.id = ?1 AND ${scope}`).bind(...values).first<{ cnj: string | null }>();
  const cnj = digitsOf(row?.cnj ?? "");
  if (!row || cnj.length !== 20) throw new HttpError("Intimação sem número de processo válido.", 404);
  return cnj;
}

/** Andamento do processo (DataJud) em cache, para o modal da Controladoria. */
export async function controladoriaDatajud(env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const cnj = await cnjOfPublication(env, user, (url.searchParams.get("publicationId") ?? "").trim());
  return json({ cnj, datajud: await loadDatajudView(env, cnj) });
}

/** "Atualizar andamento": dispara a consulta ao CNJ em segundo plano (pode levar mais de 1 minuto) e responde na hora. */
export async function requestDatajudRefresh(request: Request, env: AppEnv, user: SessionUser, ctx?: ExecutionContext): Promise<Response> {
  const input = await readJson<{ publicationId?: unknown }>(request);
  const cnj = await cnjOfPublication(env, user, typeof input.publicationId === "string" ? input.publicationId.trim() : "");
  const current = await loadDatajudView(env, cnj);
  if (current?.fetchedAt && Date.now() - Date.parse(current.fetchedAt) < 10 * 60_000) return json({ queued: false, reason: "recent", cnj });
  const work = refreshDatajudBatch(env, { only: [cnj], batchSize: 1 }).catch(() => undefined);
  if (ctx) ctx.waitUntil(work); else await work;
  await audit(env, user, "controladoria.datajud.refresh", "judicial_publication", null, { cnj });
  return json({ queued: true, cnj }, { status: 202 });
}

/** Transforma as linhas do banco nos prazos da Controladoria: prazo escrito (texto/DJEN) ou, na falta dele, o prazo recursal padrão sugerido. */
export function buildItems(rows: Row[], today: string, holidays: ReadonlySet<string>): ControladoriaItem[] {
  const items: ControladoriaItem[] = [];
  const noDeadline: Row[] = [];
  for (const row of rows) {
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
  return items;
}

export interface CourtAgendaItem {
  tipo: "julgamento" | "audiência";
  data: string; dataFim: string | null; hora: string | null; especie: string | null;
  cnj: string | null; codigo: string | null; processId: string | null; cliente: string | null;
  tribunal: string | null; orgao: string | null;
  avisadoEm: string | null; diasAteOAto: number; diasDeAviso: number | null;
  publicationId: string;
  /** Onde o ato acontece e como a hora publicada fica no relógio de Manaus. */
  uf: string | null; estado: string | null; mesmoFusoDeManaus: boolean | null;
  dataManaus: string | null; horaManaus: string | null; mudouDeDia: boolean;
}

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/**
 * Agenda do tribunal: julgamento e audiência JÁ marcados, lidos do texto das intimações que o tribunal
 * mandou com antecedência. É previsão de ATO, não prazo — o prazo continua nascendo da intimação do resultado.
 * O mesmo ato chega em várias intimações (uma por parte): fica só uma, a do aviso mais antigo.
 */
export async function loadCourtAgenda(env: AppEnv, user: SessionUser, today: string): Promise<{ total: number; itens: CourtAgendaItem[] }> {
  const values: Array<string | number> = [today, today];
  const scope = scopeWhere(user, values);
  const rows = await env.DB.prepare(`SELECT p.id AS publicationId, p.cnj_number AS cnj, p.tribunal, p.court_body AS orgao, p.available_on AS avisadoEm,
      a.session_from AS sessionFrom, a.session_to AS sessionTo, a.hearing_on AS hearingOn, a.hearing_time AS hearingTime, a.hearing_kind AS hearingKind,
      a.client_name AS cliente, lp.internal_code AS codigo, lp.id AS processId
    FROM publication_analysis a
    JOIN judicial_publications p ON p.id = a.publication_id
    LEFT JOIN legal_processes lp ON lp.id = p.process_id
    WHERE p.cancelled_at IS NULL AND p.processing_status <> 'cancelled'
      AND (a.session_from >= ?1 OR a.hearing_on >= ?2) AND ${scope}
    ORDER BY COALESCE(a.session_from, a.hearing_on) ASC LIMIT 200`)
    .bind(...values).all<{
      publicationId: string; cnj: string | null; tribunal: string | null; orgao: string | null; avisadoEm: string | null;
      sessionFrom: string | null; sessionTo: string | null; hearingOn: string | null; hearingTime: string | null; hearingKind: string | null;
      cliente: string | null; codigo: string | null; processId: string | null;
    }>().catch(() => ({ results: [] }));

  const byAct = new Map<string, CourtAgendaItem>();
  for (const row of rows.results ?? []) {
    const entries: Array<{ tipo: CourtAgendaItem["tipo"]; data: string; dataFim: string | null; hora: string | null; especie: string | null }> = [];
    if (row.sessionFrom && row.sessionFrom >= today) entries.push({ tipo: "julgamento", data: row.sessionFrom, dataFim: row.sessionTo && row.sessionTo !== row.sessionFrom ? row.sessionTo : null, hora: null, especie: null });
    if (row.hearingOn && row.hearingOn >= today) entries.push({ tipo: "audiência", data: row.hearingOn, dataFim: null, hora: row.hearingTime, especie: row.hearingKind });
    for (const entry of entries) {
      const key = `${row.cnj ?? row.publicationId}|${entry.tipo}|${entry.data}`;
      const current = byAct.get(key);
      // o mesmo ato vem numa intimação por parte: fica a que avisou primeiro
      if (current && (current.avisadoEm ?? "9999") <= (row.avisadoEm ?? "9999")) continue;
      // O horário publicado é o do tribunal. Se ele não estiver no fuso de Manaus, converte para o relógio daqui.
      const zone = courtZone(row.tribunal, row.orgao);
      const emManaus = zone && entry.hora && !zone.mesmoFusoDeManaus ? toManaus(entry.data, entry.hora, zone.zone) : null;
      byAct.set(key, {
        ...entry,
        cnj: row.cnj, codigo: row.codigo, processId: row.processId, cliente: row.cliente,
        tribunal: row.tribunal, orgao: row.orgao, avisadoEm: row.avisadoEm,
        diasAteOAto: daysBetween(today, entry.data),
        diasDeAviso: row.avisadoEm ? daysBetween(row.avisadoEm, entry.data) : null,
        publicationId: row.publicationId,
        uf: zone?.uf ?? null, estado: zone?.estado ?? null, mesmoFusoDeManaus: zone ? zone.mesmoFusoDeManaus : null,
        dataManaus: emManaus?.data ?? null, horaManaus: emManaus?.hora ?? null, mudouDeDia: emManaus?.mudouDeDia ?? false,
      });
    }
  }
  const itens = [...byAct.values()].sort((a, b) => a.data.localeCompare(b.data) || a.tipo.localeCompare(b.tipo));
  return { total: itens.length, itens: itens.slice(0, 60) };
}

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

  const rawItems = buildItems(rows.results ?? [], today, holidays);
  const items = groupDuplicates(rawItems);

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
  await attachIndicios(env, lost);
  const evidence = url.searchParams.get("lostEvidence");
  const lostShown = evidence === "com" ? lost.filter((item) => item.indicio) : evidence === "sem" ? lost.filter((item) => !item.indicio) : lost;
  const comIndicio = lost.filter((item) => item.indicio).length;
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

  // Um cartão por ADVOGADO (uma intimação com dois advogados conta para os dois). Tudo calculado dos prazos reais acima.
  const responsibles = new Map<string, ResponsibleEntry>();
  for (const item of openAll.slice().sort((x, y) => x.dueOn.localeCompare(y.dueOn))) {
    for (const name of item.advogados.length ? item.advogados : ["Sem responsável"]) {
      const entry: ResponsibleEntry = responsibles.get(name) ?? { nome: name, abertos: 0, hojeAmanha: 0, perdidos: 0, audiencias: 0, tipos: new Map(), proximos: [], atrasados: [], audienciasLista: [] };
      if (item.dueOn < today) { entry.perdidos += 1; if (entry.atrasados.length < PERSON_LIST_CAP) entry.atrasados.push(slim(item)); } else { entry.abertos += 1; if (entry.proximos.length < PERSON_LIST_CAP) entry.proximos.push(slim(item)); }
      if (item.dueOn === today || item.dueOn === tomorrow) entry.hojeAmanha += 1;
      if (item.audiencia && item.audiencia.slice(0, 10) >= today && item.audiencia.slice(0, 10) <= weekEnd) entry.audiencias += 1;
      const hearing = hearingOf(item);
      if (hearing && hearing.quando.slice(0, 10) >= today && entry.audienciasLista.length < 12) entry.audienciasLista.push(hearing);
      entry.tipos.set(item.tipo, (entry.tipos.get(item.tipo) ?? 0) + 1);
      responsibles.set(name, entry);
    }
  }

  await attachTeam(env, responsibles, openAll, today, tomorrow);

  // "Intimações do dia": as capturadas hoje; se hoje ainda não chegou nada, as do último dia com captura (a data vem junto).
  const arrivalListValues: Array<string | number> = [];
  const arrivalListScope = scopeWhere(user, arrivalListValues);
  const wantedParam = url.searchParams.get("arrivalDay") ?? "";
  const wantedDay = /^\d{4}-\d{2}-\d{2}$/.test(wantedParam) ? wantedParam : null;
  const dayFilter = wantedDay ? ` AND substr(datetime(p.created_at, '-4 hours'), 1, 10) = ?${arrivalListValues.length + 1}` : "";
  if (wantedDay) arrivalListValues.push(wantedDay);
  const recent = await env.DB.prepare(`${SELECT} AND ${arrivalListScope}${dayFilter} ORDER BY p.created_at DESC LIMIT ${wantedDay ? 150 : 100}`).bind(...arrivalListValues).all<Row>().catch(() => ({ results: [] as Row[] }));
  const dayValues: Array<string | number> = [];
  const dayScope = scopeWhere(user, dayValues);
  const arrivalDays = (await env.DB.prepare(`SELECT substr(datetime(p.created_at, '-4 hours'), 1, 10) AS day, COUNT(*) AS total FROM judicial_publications p WHERE p.cancelled_at IS NULL AND p.processing_status <> 'cancelled' AND ${dayScope} GROUP BY day ORDER BY day DESC LIMIT 10`).bind(...dayValues).all<{ day: string; total: number }>().catch(() => ({ results: [] as Array<{ day: string; total: number }> }))).results ?? [];
  const recentRows = recent.results ?? [];
  const captureDay = (value: string): string => new Date(Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`) - 4 * 3_600_000).toISOString().slice(0, 10);
  const arrivalDay = wantedDay ?? (recentRows.length ? captureDay(recentRows[0].createdAt) : today);
  const itemById = new Map(rawItems.map((item) => [item.id, item]));
  const arrivalItems: ControladoriaArrival[] = recentRows.filter((row) => captureDay(row.createdAt) === arrivalDay).map((row) => {
    const known = itemById.get(row.id);
    const base = known ?? toItem(row, row.dueOn ?? today, today, holidays, null);
    const hasDeadline = Boolean(known || row.dueOn);
    return { ...base, dueOn: hasDeadline ? base.dueOn : null, businessDays: hasDeadline ? base.businessDays : null, titulo: hasDeadline ? base.titulo : row.eventName ?? base.tipo, capturadaEm: row.createdAt, publicadaEm: row.publishedOn, orgao: row.courtBody, classe: row.proceduralClass, determinacao: null, providencia: null, atencao: [] };
  });
  await attachArrivalInsights(env, arrivalItems, new Map(recentRows.map((row) => [row.id, row])));

  await attachTarefas(env, [...dayItems, ...lostShown.slice(lostOffset, lostOffset + PAGE_SIZE), ...arrivalItems]);

  await attachAndamento(env, [...dayItems, ...lostShown.slice(lostOffset, lostOffset + PAGE_SIZE)]);
  const tribunais = [...new Set(items.map((item) => item.tribunal).filter((value): value is string => Boolean(value)))].sort();
  const tipos = [...new Set(items.map((item) => item.tipo))].sort();
  const agenda = await loadCourtAgenda(env, user, today);

  return json({
    today,
    agenda,
    kpis: {
      intimacoesDoDia: Number(arrivals?.total ?? 0),
      venceHoje: openAll.filter((item) => item.dueOn === today).length,
      venceAmanha: openAll.filter((item) => item.dueOn === tomorrow).length,
      abertos: openAll.filter((item) => item.dueOn >= today).length,
      perdidos: openAll.filter((item) => item.dueOn < today).length,
      // De onde vem o número: prazos lidos do texto da intimação, prazos padrão sugeridos por regra e quantas intimações iguais foram reunidas.
      perdidosDetalhe: (() => {
        const lostAll = openAll.filter((item) => item.dueOn < today);
        return { texto: lostAll.filter((item) => item.origem === "texto").length, regra: lostAll.filter((item) => item.origem === "regra").length, copiasReunidas: lostAll.reduce((sum, item) => sum + item.copias - 1, 0) };
      })(),
      audiencias7d: Number(hearings?.total ?? 0),
    },
    month: { ref: month, total: [...monthDays.values()].reduce((sum, entry) => sum + entry.open, 0), days: [...monthDays.entries()].map(([date, entry]) => ({ date, ...entry })).sort((a, b) => a.date.localeCompare(b.date)) },
    selectedDay: { date: defaultDay, items: dayItems },
    lost: { total: lostShown.length, items: lostShown.slice(lostOffset, lostOffset + PAGE_SIZE), comIndicio, semIndicio: lost.length - comIndicio },
    responsaveis: [...responsibles.values()].sort((a, b) => b.perdidos + b.abertos + (b.tarefas?.abertas ?? 0) - (a.perdidos + a.abertos + (a.tarefas?.abertas ?? 0))).map((entry) => ({ ...entry, tipos: [...entry.tipos.entries()].map(([tipo, total]) => ({ tipo, total })).sort((x, y) => y.total - x.total).slice(0, 4) })),
    chegadas: { dia: arrivalDay, hoje: arrivalDay === today, total: arrivalItems.length, itens: arrivalItems, dias: arrivalDays.map((entry) => ({ dia: entry.day, total: Number(entry.total) })) },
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

const PUBLICATION_TEXT_CAP = 150_000;

/**
 * Leitura RÁPIDA de uma intimação para o modal da Controladoria: uma consulta só para o texto e os dados, a análise já gravada e o resumo
 * (sem tarefas, histórico, agenda nem varredura de ata de sessão). Texto gigante é cortado e avisado.
 */
export async function controladoriaPublication(env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const id = (url.searchParams.get("id") ?? "").trim();
  const values: Array<string | number> = [id];
  const scope = scopeWhere(user, values);
  const row = await env.DB.prepare(`SELECT p.id, p.original_text AS text, length(p.original_text) AS size, p.official_url AS officialUrl, p.cnj_number AS cnj, p.tribunal, p.court_body AS courtBody,
      p.procedural_class AS proceduralClass, p.communication_type AS communicationType, p.published_on AS publishedOn, p.available_on AS availableOn, p.parties_json AS partiesJson,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'ideal' LIMIT 1) AS ideal,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'critical' LIMIT 1) AS critical,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal' LIMIT 1) AS legal,
      (SELECT status FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal' LIMIT 1) AS legalStatus
    FROM judicial_publications p WHERE p.id = ?1 AND ${scope}`).bind(...values).first<{ id: string; text: string | null; size: number | null; officialUrl: string | null; cnj: string | null; tribunal: string | null; courtBody: string | null; proceduralClass: string | null; communicationType: string | null; publishedOn: string | null; availableOn: string | null; partiesJson: string | null; ideal: string | null; critical: string | null; legal: string | null; legalStatus: string | null }>();
  if (!row) throw new HttpError("Intimação não encontrada.", 404);
  const analysis = await env.DB.prepare(`SELECT doc_kind AS docKind, category, event_name AS eventName, client_name AS clientName, counterparty_name AS counterpartyName,
      deadline_days AS deadlineDays, deadline_method AS deadlineMethod, deadline_method_explicit AS deadlineMethodExplicit, deadline_on AS deadlineOn, deadline_generic AS deadlineGeneric,
      deadline_origin AS deadlineOrigin, outcome, amounts_json AS amountsJson, hearing_on AS hearingOn, hearing_time AS hearingTime, hearing_kind AS hearingKind, session_from AS sessionFrom, session_to AS sessionTo
    FROM publication_analysis WHERE publication_id = ?1`).bind(id).first<NonNullable<InsightInput["analysis"]>>().catch(() => null);
  const fullText = row.text ?? "";
  const text = fullText.length > PUBLICATION_TEXT_CAP ? fullText.slice(0, PUBLICATION_TEXT_CAP) : fullText;
  let insights: ReturnType<typeof buildInsights> | null = null;
  try { insights = buildInsights({ text: text.slice(0, 60_000), cnj: row.cnj, tribunal: row.tribunal, courtBody: row.courtBody, proceduralClass: row.proceduralClass, partiesJson: row.partiesJson, analysis }, false); } catch { /* sem o resumo, o modal mostra os dados e o texto */ }
  return json({ publication: {
    originalText: text, truncated: fullText.length > PUBLICATION_TEXT_CAP, textLength: Number(row.size ?? fullText.length), officialUrl: row.officialUrl, courtBody: row.courtBody, proceduralClass: row.proceduralClass,
    communicationType: row.communicationType, publishedOn: row.publishedOn, availableOn: row.availableOn,
    deadlines: { ideal: row.ideal, critical: row.critical, legal: row.legal, legalStatus: row.legalStatus }, insights,
  } });
}
