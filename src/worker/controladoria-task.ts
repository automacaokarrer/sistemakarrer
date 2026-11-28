/**
 * Tarefas criadas pela Controladoria: uma tarefa por intimação, com descrição rica (o que é o prazo, de onde veio, o que fazer),
 * já atribuída ao advogado responsável e marcada com origem "controladoria" (cor própria no quadro e na aba do processo).
 * Nada aqui valida prazo: a tarefa nasce para o advogado REVISAR, dar seguimento ou redirecionar.
 */
import { HttpError, json, readJson } from "./http";
import { buildItems, SELECT, type ControladoriaItem, type Row } from "./controladoria";
import { holidaysFromDate } from "./holidays";
import { buildInsights, type InsightInput, type Insights } from "./publication-insights";
import { manausDate, recordAction, scopeWhere } from "./publications";
import { audit } from "./repository";
import { deleteTask } from "./tasks";
import type { AppEnv, SessionUser } from "./types";

export const CONTROLADORIA_ORIGIN = "controladoria";

export interface TaskDraftInput {
  item: ControladoriaItem;
  insights: Insights | null;
  orgao: string | null;
  classe: string | null;
  disponibilizadaEm: string | null;
  responsavelTarefa: string | null;
  today: string;
  /** Observação de quem criou a tarefa (campo do modal "Criar tarefa"). */
  observacao?: { texto: string; autor: string } | null;
}

export interface TaskDraft { title: string; description: string; priority: "normal" | "high" | "urgent"; dueAt: string }

function br(value: string): string {
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

function cnjPretty(value: string | null): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length === 20 ? `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16)}` : value;
}

/** Fim do dia do prazo no horário de Manaus (UTC−4), para a tarefa só aparecer atrasada depois que o prazo de fato passou. */
export function endOfDayManaus(dueOn: string): string {
  return new Date(Date.parse(`${dueOn}T00:00:00.000Z`) + 86_400_000 + 3 * 3_600_000 + 59 * 60_000).toISOString();
}

function whenLabel(item: ControladoriaItem): string {
  const days = item.businessDays;
  if (days < 0) return `VENCIDO há ${-days} ${-days === 1 ? "dia útil" : "dias úteis"}`;
  if (days === 0) return "vence HOJE";
  return `faltam ${days} ${days === 1 ? "dia útil" : "dias úteis"}`;
}

export function buildTaskDraft(input: TaskDraftInput): TaskDraft {
  const { item, insights } = input;
  const who = item.cliente ?? cnjPretty(item.cnj) ?? "processo sem número";
  const priority: TaskDraft["priority"] = item.businessDays <= 1 ? "urgent" : item.businessDays <= 3 ? "high" : "normal";
  const lines: string[] = [];
  lines.push(`PRAZO: ${item.titulo}`);
  lines.push(`Vence em ${br(item.dueOn)} (${whenLabel(item)}).`);
  lines.push(item.origem === "regra"
    ? `Origem do prazo: prazo padrão SUGERIDO pela regra do sistema — NÃO validado${item.baseLegal ? ` (${item.baseLegal})` : ""}. Confira a contagem antes de confiar na data.`
    : "Origem do prazo: escrito na própria intimação (DJEN). Conferir a contagem no processo.");
  if (input.observacao?.texto) { lines.push(""); lines.push(`OBSERVAÇÃO de ${input.observacao.autor}: ${input.observacao.texto}`); }
  lines.push("");
  lines.push(`ATO: ${item.tipo}${item.desfechoLabel ? ` · resultado: ${item.desfechoLabel}` : ""}${item.categoriaLabel ? ` · providência: ${item.categoriaLabel}` : ""}`);
  if (input.disponibilizadaEm) lines.push(`Disponibilizada em ${br(input.disponibilizadaEm)}.`);
  if (item.audiencia) lines.push(`Audiência: ${br(item.audiencia.slice(0, 10))}${item.audiencia.length > 10 ? ` às ${item.audiencia.slice(11)}` : ""}.`);
  if (insights?.determination) lines.push(`O que o tribunal determinou: ${insights.determination}`);
  lines.push("");
  lines.push(`PROCESSO: ${cnjPretty(item.cnj) ?? "sem número"}${item.tribunal ? ` · ${item.tribunal}` : ""}`);
  if (input.orgao) lines.push(`Órgão: ${input.orgao}`);
  if (input.classe) lines.push(`Classe: ${input.classe}`);
  if (item.cliente || item.contraparte) lines.push(`Partes: ${item.cliente ?? "—"}${item.contraparte ? ` × ${item.contraparte}` : ""}`);
  lines.push(`Advogado(s) da intimação: ${item.advogados.length ? item.advogados.join(", ") : "não identificado"}`);
  lines.push(`Responsável pela tarefa: ${input.responsavelTarefa ?? "SEM RESPONSÁVEL — definir ao revisar"}`);
  if (insights?.suggestedAction) { lines.push(""); lines.push(`PROVIDÊNCIA SUGERIDA: ${insights.suggestedAction}`); }
  if (insights?.attention.length) { lines.push(""); lines.push("PONTOS DE ATENÇÃO:"); for (const point of insights.attention) lines.push(`- ${point}`); }
  lines.push("");
  lines.push(`Criada pela Controladoria em ${br(input.today)}. Revise o prazo, dê seguimento ou redirecione a tarefa.`);
  return { title: `Controladoria · ${item.titulo} · ${who}`.slice(0, 240), description: lines.join("\n").slice(0, 4000), priority, dueAt: endOfDayManaus(item.dueOn) };
}

export interface CreatedTask { publicationId: string; status: "created" | "exists" | "skipped"; taskId?: string; reason?: string; assigneeName?: string | null }

interface CreateOptions { assigneeId?: string | null; note?: string | null }

async function createOne(env: AppEnv, user: SessionUser, publicationId: string, today: string, options: CreateOptions = {}): Promise<CreatedTask> {
  const values: Array<string | number> = [publicationId];
  const scope = scopeWhere(user, values);
  const row = await env.DB.prepare(`${SELECT} AND p.id = ?1 AND ${scope}`).bind(...values).first<Row>();
  if (!row) throw new HttpError("Intimação não encontrada.", 404);

  const existing = await env.DB.prepare("SELECT t.id FROM publication_tasks pt JOIN tasks t ON t.id = pt.task_id WHERE pt.publication_id = ?1 AND t.status <> 'cancelled' ORDER BY pt.created_at DESC LIMIT 1").bind(publicationId).first<{ id: string }>();
  if (existing) return { publicationId, status: "exists", taskId: existing.id };

  const item = buildItems([row], today, holidaysFromDate(today))[0];
  if (!item) return { publicationId, status: "skipped", reason: "sem prazo identificado" };
  if (item.done) return { publicationId, status: "skipped", reason: "intimação já cumprida" };

  const extra = await env.DB.prepare("SELECT p.original_text AS text, p.assigned_user_id AS assignedUserId FROM judicial_publications p WHERE p.id = ?1").bind(publicationId).first<{ text: string | null; assignedUserId: string | null }>();
  const analysis = await env.DB.prepare(`SELECT doc_kind AS docKind, category, event_name AS eventName, client_name AS clientName, counterparty_name AS counterpartyName,
      deadline_days AS deadlineDays, deadline_method AS deadlineMethod, deadline_method_explicit AS deadlineMethodExplicit, deadline_on AS deadlineOn, deadline_generic AS deadlineGeneric,
      deadline_origin AS deadlineOrigin, outcome, amounts_json AS amountsJson, hearing_on AS hearingOn, hearing_time AS hearingTime, hearing_kind AS hearingKind, session_from AS sessionFrom, session_to AS sessionTo
    FROM publication_analysis WHERE publication_id = ?1`).bind(publicationId).first<NonNullable<InsightInput["analysis"]>>().catch(() => null);
  let insights: Insights | null = null;
  try { insights = buildInsights({ text: extra?.text ?? "", cnj: row.cnj, tribunal: row.tribunal, courtBody: row.courtBody, proceduralClass: row.proceduralClass, partiesJson: row.partiesJson, analysis }, true); } catch { /* sem o texto enriquecido a tarefa sai só com os dados estruturados */ }

  // Responsável: o primeiro advogado da intimação que tem usuário ativo no sistema; senão, quem já estava atribuído à intimação.
  const chosen = options.assigneeId ? await env.DB.prepare("SELECT id, name FROM users WHERE id = ?1 AND active = 1").bind(options.assigneeId).first<{ id: string; name: string }>() : null;
  if (options.assigneeId && !chosen) throw new HttpError("Responsável não encontrado ou inativo.", 422);
  const assignee = chosen ?? await env.DB.prepare(`SELECT u.id, u.name FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id JOIN users u ON u.id = ml.user_id AND u.active = 1
      WHERE pl.publication_id = ?1 ORDER BY ml.full_name LIMIT 1`).bind(publicationId).first<{ id: string; name: string }>()
    ?? (extra?.assignedUserId ? await env.DB.prepare("SELECT id, name FROM users WHERE id = ?1 AND active = 1").bind(extra.assignedUserId).first<{ id: string; name: string }>() : null);

  const draft = buildTaskDraft({ item, insights, orgao: row.courtBody, classe: row.proceduralClass, disponibilizadaEm: row.availableOn ?? row.publishedOn, responsavelTarefa: assignee?.name ?? null, today, observacao: options.note ? { texto: options.note, autor: user.name } : null });
  const taskId = crypto.randomUUID();
  const stamp = new Date().toISOString();
  const statements = [
    env.DB.prepare("INSERT INTO tasks (id, process_id, title, description, status, priority, assignee_id, due_at, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'todo', ?5, ?6, ?7, ?8, ?9, ?9)")
      .bind(taskId, row.processId, draft.title, draft.description, draft.priority, assignee?.id ?? null, draft.dueAt, user.id, stamp),
    env.DB.prepare("INSERT INTO publication_tasks (publication_id, task_id, idempotency_key, origin) VALUES (?1, ?2, ?3, ?4)").bind(publicationId, taskId, `${CONTROLADORIA_ORIGIN}:prazo`, CONTROLADORIA_ORIGIN),
  ];
  if (row.status === "new") statements.push(env.DB.prepare("UPDATE judicial_publications SET operational_status = 'action_started', updated_at = ?1 WHERE id = ?2").bind(stamp, publicationId));
  try {
    await env.DB.batch(statements);
  } catch (error) {
    const again = await env.DB.prepare("SELECT task_id AS taskId FROM publication_tasks WHERE publication_id = ?1 AND idempotency_key = ?2").bind(publicationId, `${CONTROLADORIA_ORIGIN}:prazo`).first<{ taskId: string }>();
    if (again) return { publicationId, status: "exists", taskId: again.taskId };
    throw error;
  }
  await recordAction(env, user, publicationId, "status", { observation: `Tarefa criada pela Controladoria${assignee ? ` para ${assignee.name}` : " (sem responsável definido)"}.` }).catch(() => undefined);
  return { publicationId, status: "created", taskId, assigneeName: assignee?.name ?? null };
}

/** POST /api/controladoria/tasks — {publicationIds: string[]} (até 40). Idempotente: quem já tem tarefa volta como "exists". */
export async function createControladoriaTasks(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ publicationIds?: unknown }>(request);
  const ids = Array.isArray(input.publicationIds) ? [...new Set(input.publicationIds.filter((value): value is string => typeof value === "string" && value.trim().length > 0).map((value) => value.trim()))].slice(0, 40) : [];
  if (!ids.length) throw new HttpError("Informe as intimações.", 422);
  const today = manausDate();
  // Responsável e observação escolhidos no modal só valem para UMA intimação (o lote do dia usa o advogado de cada intimação).
  const single: CreateOptions = ids.length === 1 ? {
    assigneeId: typeof (input as { assigneeId?: unknown }).assigneeId === "string" && (input as { assigneeId: string }).assigneeId.trim() ? (input as { assigneeId: string }).assigneeId.trim() : null,
    note: typeof (input as { note?: unknown }).note === "string" ? (input as { note: string }).note.trim().slice(0, 1000) || null : null,
  } : {};
  const results: CreatedTask[] = [];
  for (const id of ids) {
    try { results.push(await createOne(env, user, id, today, single)); }
    catch (error) {
      if (ids.length === 1) throw error;
      results.push({ publicationId: id, status: "skipped", reason: error instanceof HttpError ? error.message : "erro inesperado" });
    }
  }
  const created = results.filter((item) => item.status === "created").length;
  if (created) await audit(env, user, "controladoria.tasks.create", "judicial_publication", null, { created, total: ids.length });
  return json({ created, existing: results.filter((item) => item.status === "exists").length, skipped: results.filter((item) => item.status === "skipped").length, results }, { status: created ? 201 : 200 });
}

/**
 * POST /api/controladoria/tasks/undo — {publicationId}. Desfaz a tarefa criada pela Controladoria: só a que ainda está "a fazer" e
 * que nasceu aqui (nunca mexe em tarefa manual nem em tarefa já iniciada/concluída). A cópia vai para o histórico do processo
 * (mesmo caminho de "Excluir tarefa") e o prazo volta a ficar pendente para criar a tarefa de novo.
 */
export async function undoControladoriaTask(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ publicationId?: unknown }>(request);
  const publicationId = typeof input.publicationId === "string" ? input.publicationId.trim() : "";
  if (!publicationId) throw new HttpError("Informe a intimação.", 422);
  const values: Array<string | number> = [publicationId];
  const scope = scopeWhere(user, values);
  const publication = await env.DB.prepare(`SELECT p.id, p.operational_status AS status FROM judicial_publications p WHERE p.id = ?1 AND ${scope}`).bind(...values).first<{ id: string; status: string }>();
  if (!publication) throw new HttpError("Intimação não encontrada.", 404);
  const task = await env.DB.prepare(`SELECT t.id, t.status FROM publication_tasks pt JOIN tasks t ON t.id = pt.task_id WHERE pt.publication_id = ?1 AND pt.origin = ?2 ORDER BY pt.created_at DESC LIMIT 1`)
    .bind(publicationId, CONTROLADORIA_ORIGIN).first<{ id: string; status: string }>();
  if (!task) throw new HttpError("Esta intimação não tem tarefa criada pela Controladoria.", 404);
  if (task.status !== "todo") throw new HttpError("A tarefa já foi iniciada ou concluída. Para mexer nela, use a página Tarefas.", 409);
  await deleteTask(env, user, task.id);
  await env.DB.prepare("DELETE FROM publication_tasks WHERE publication_id = ?1 AND task_id = ?2").bind(publicationId, task.id).run();
  const remaining = await env.DB.prepare("SELECT COUNT(*) AS n FROM publication_tasks WHERE publication_id = ?1").bind(publicationId).first<{ n: number }>();
  if (publication.status === "action_started" && !Number(remaining?.n ?? 0)) {
    await env.DB.prepare("UPDATE judicial_publications SET operational_status = 'new', updated_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), publicationId).run();
  }
  await recordAction(env, user, publicationId, "status", { observation: "Tarefa da Controladoria desfeita. O prazo voltou a ficar pendente para criação da tarefa." }).catch(() => undefined);
  await audit(env, user, "controladoria.tasks.undo", "judicial_publication", publicationId, { taskId: task.id });
  return json({ undone: true, taskId: task.id });
}

/** GET /api/controladoria/assignees?publicationId= — quem pode receber a tarefa (advogados com usuário primeiro) e o sugerido para esta intimação. */
export async function controladoriaAssignees(env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const publicationId = (url.searchParams.get("publicationId") ?? "").trim();
  const values: Array<string | number> = [publicationId];
  const scope = scopeWhere(user, values);
  if (!await env.DB.prepare(`SELECT p.id FROM judicial_publications p WHERE p.id = ?1 AND ${scope}`).bind(...values).first()) throw new HttpError("Intimação não encontrada.", 404);
  const users = await env.DB.prepare(`SELECT u.id, u.name, CASE WHEN EXISTS (SELECT 1 FROM monitored_lawyers ml WHERE ml.user_id = u.id AND ml.active = 1) THEN 1 ELSE 0 END AS lawyer
      FROM users u WHERE u.active = 1 AND u.email_verified = 1 ORDER BY lawyer DESC, u.name COLLATE NOCASE`).all<{ id: string; name: string; lawyer: number }>();
  const suggested = await env.DB.prepare(`SELECT u.id FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id JOIN users u ON u.id = ml.user_id AND u.active = 1 WHERE pl.publication_id = ?1 ORDER BY ml.full_name LIMIT 1`).bind(publicationId).first<{ id: string }>();
  // Sem vínculo advogado→usuário cadastrado: sugere (só no modal, quem confirma é a pessoa) o usuário com nome parecido com o do advogado da intimação.
  let suggestedId = suggested?.id ?? null;
  if (!suggestedId) {
    const names = ((await env.DB.prepare("SELECT ml.full_name AS name FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.publication_id = ?1").bind(publicationId).all<{ name: string }>()).results ?? []).map((row) => row.name);
    suggestedId = similarUser(names, users.results ?? []);
  }
  return json({ suggestedId, users: (users.results ?? []).map((row) => ({ id: row.id, name: row.name, lawyer: Boolean(row.lawyer) })) });
}

const NAME_NOISE = new Set(["de", "da", "do", "das", "dos", "e", "dr", "dra"]);
function nameTokens(value: string): string[] {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z]+/).filter((token) => token.length > 1 && !NAME_NOISE.has(token));
}

const sameName = (a: string, b: string): boolean => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a)));

/** Usuário cujo nome divide pelo menos 2 palavras com o do advogado (ou é só o primeiro nome dele) — se houver empate, não sugere nada. */
export function similarUser(lawyerNames: string[], users: Array<{ id: string; name: string }>): string | null {
  let best: { id: string; score: number } | null = null;
  let tie = false;
  for (const lawyer of lawyerNames.map(nameTokens)) {
    for (const user of users) {
      const tokens = nameTokens(user.name);
      const shared = tokens.filter((token) => lawyer.some((other) => sameName(token, other))).length;
      const score = shared >= 2 || (tokens.length === 1 && shared === 1 && sameName(lawyer[0] ?? "", tokens[0])) ? shared : 0;
      if (!score) continue;
      if (!best || score > best.score) { best = { id: user.id, score }; tie = false; } else if (score === best.score && best.id !== user.id) tie = true;
    }
  }
  return best && !tie ? best.id : null;
}
