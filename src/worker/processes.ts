import { HttpError, cleanText, json, readJson } from "./http";
import { audit } from "./repository";
import { matchContactIdByDocument, parseProcessTypeDetails, processTypeDetailsJson, processTypeValue } from "./process-type";
import { logProcessTimeline, propagateProcessToTasks } from "./process-timeline";
import { isCriminalPublication, publicationUrgencyLevel } from "./publications";
import { repairMojibake } from "./text-normalization";
import type { AppEnv, SessionUser } from "./types";

type ProcessStatus = "active" | "archived" | "closed";
const processStatusLabels: Record<ProcessStatus, string> = { active: "Ativo", archived: "Arquivado", closed: "Encerrado" };
type ProcessNature = "judicial" | "administrative";
type PartyRole = "client" | "active" | "passive" | "third_party" | "representative" | "other";

type ProcessRow = {
  id: string;
  internalCode: string;
  normalizedCnj: string | null;
  cnjNumber: string | null;
  protocolNumber: string | null;
  title: string;
  nature: ProcessNature;
  legalArea: string | null;
  actionGroup: string | null;
  actionType: string | null;
  processType: string | null;
  processTypeDetailsJson: string | null;
  subject: string | null;
  phase: string | null;
  stage: string | null;
  situation: string | null;
  court: string | null;
  branch: string | null;
  comarca: string | null;
  courtDivision: string | null;
  courtBody: string | null;
  instance: string | null;
  distributionDate: string | null;
  filingDate: string | null;
  requestDate: string | null;
  notes: string | null;
  internalNotes: string | null;
  status: ProcessStatus;
  responsibleUserId: string | null;
  responsibleUserName: string | null;
  lawyerNames: string | null;
  partiesCount: number;
  publicationCount: number;
  taskCount: number;
  eventCount: number;
  createdAt: string;
  updatedAt: string;
};

const processColumns = `p.id, p.internal_code AS internalCode, p.normalized_cnj AS normalizedCnj,
  p.cnj_number AS cnjNumber, p.protocol_number AS protocolNumber, p.title, p.nature,
  p.legal_area AS legalArea, p.action_group AS actionGroup, p.action_type AS actionType,
  p.process_type AS processType, p.process_type_details_json AS processTypeDetailsJson,
  p.subject, p.phase, p.stage, p.situation, p.court, p.branch, p.comarca,
  p.court_division AS courtDivision, p.court_body AS courtBody, p.instance,
  p.distribution_date AS distributionDate, p.filing_date AS filingDate, p.request_date AS requestDate,
  p.notes, p.internal_notes AS internalNotes, p.status, p.responsible_user_id AS responsibleUserId,
  responsible.name AS responsibleUserName, GROUP_CONCAT(DISTINCT ml.full_name) AS lawyerNames,
  (SELECT COUNT(*) FROM process_parties pp WHERE pp.process_id = p.id) AS partiesCount,
  (SELECT COUNT(*) FROM judicial_publications jp WHERE jp.process_id = p.id) AS publicationCount,
  (SELECT COUNT(*) FROM tasks t WHERE t.process_id = p.id) AS taskCount,
  (SELECT COUNT(*) FROM calendar_events ce WHERE ce.process_id = p.id) AS eventCount,
  p.created_at AS createdAt, p.updated_at AS updatedAt`;

function normalizeCnj(value: unknown): string | null {
  const text = cleanText(value, 80);
  if (!text) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 20) throw new HttpError("O número CNJ deve conter 20 dígitos.", 422);
  return digits;
}

function formatCnj(value: string | null): string | null {
  if (!value) return null;
  return `${value.slice(0, 7)}-${value.slice(7, 9)}.${value.slice(9, 13)}.${value.slice(13, 14)}.${value.slice(14, 16)}.${value.slice(16)}`;
}

function field(value: unknown, limit: number): string | null {
  return cleanText(value, limit);
}

function dateOnly(value: unknown): string | null {
  const text = cleanText(value, 20);
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(`${text}T12:00:00Z`).getTime())) throw new HttpError("Data de processo inválida.", 422);
  return text;
}

function processStatus(value: unknown, fallback: ProcessStatus = "active"): ProcessStatus {
  if (value === undefined) return fallback;
  if (value !== "active" && value !== "archived" && value !== "closed") throw new HttpError("Situação do processo inválida.", 422);
  return value;
}

function processNature(value: unknown, fallback: ProcessNature = "judicial"): ProcessNature {
  if (value === undefined) return fallback;
  if (value !== "judicial" && value !== "administrative") throw new HttpError("Natureza do processo inválida.", 422);
  return value;
}

type TaskPriority = "low" | "normal" | "high" | "urgent";

function taskPriority(value: unknown): TaskPriority {
  if (value === undefined || value === null || value === "") return "normal";
  if (value !== "low" && value !== "normal" && value !== "high" && value !== "urgent") throw new HttpError("Prioridade da tarefa inválida.", 422);
  return value;
}

function taskDueAt(value: unknown): string | null {
  const text = cleanText(value, 80);
  if (!text) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw new HttpError("Prazo da tarefa inválido.", 422);
  return date.toISOString();
}

function partyRole(value: unknown): PartyRole {
  if (value === "client" || value === "active" || value === "passive" || value === "third_party" || value === "representative" || value === "other") return value;
  return "other";
}

function parseArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50);
}

async function processQuery(env: AppEnv, processId: string): Promise<ProcessRow | null> {
  return env.DB.prepare(`SELECT ${processColumns} FROM legal_processes p
    LEFT JOIN users responsible ON responsible.id = p.responsible_user_id
    LEFT JOIN process_lawyers pl ON pl.process_id = p.id
    LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
    WHERE p.id = ?1 GROUP BY p.id`).bind(processId).first<ProcessRow>();
}

async function saveParties(env: AppEnv, processId: string, input: unknown): Promise<void> {
  await env.DB.prepare("DELETE FROM process_parties WHERE process_id = ?1").bind(processId).run();
  const parties = parseArray(input);
  for (const item of parties) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const name = cleanText(row.name, 240);
    if (!name) continue;
    const role = partyRole(row.role);
    const document = field(row.document, 80);
    const providedContactId = field(row.contactId, 160);
    const contactId = providedContactId ?? (role === "client" ? await matchContactIdByDocument(env, document) : null);
    await env.DB.prepare(`INSERT INTO process_parties (id, process_id, contact_id, name, role, document, email, phone, notes)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`)
      .bind(crypto.randomUUID(), processId, contactId, name, role, document, field(row.email, 240), field(row.phone, 40), field(row.notes, 1000)).run();
  }
}

async function saveLawyers(env: AppEnv, processId: string, input: unknown): Promise<void> {
  await env.DB.prepare("DELETE FROM process_lawyers WHERE process_id = ?1").bind(processId).run();
  const ids = [...new Set(parseArray(input).map((value) => cleanText(value, 160)).filter((value): value is string => Boolean(value)))].slice(0, 20);
  for (const [index, lawyerId] of ids.entries()) {
    const lawyer = await env.DB.prepare("SELECT id FROM monitored_lawyers WHERE id = ?1 AND active = 1").bind(lawyerId).first();
    if (!lawyer) continue;
    await env.DB.prepare("INSERT INTO process_lawyers (process_id, lawyer_id, relation_type) VALUES (?1, ?2, ?3)").bind(processId, lawyerId, index === 0 ? "primary" : "participant").run();
  }
}

async function connectExistingPublications(env: AppEnv, processId: string, normalizedCnj: string | null): Promise<void> {
  if (!normalizedCnj) return;
  const formatted = formatCnj(normalizedCnj);
  const result = await env.DB.prepare("UPDATE judicial_publications SET process_id = ?1, updated_at = ?2 WHERE process_id IS NULL AND (cnj_number = ?3 OR cnj_number = ?4)")
    .bind(processId, new Date().toISOString(), formatted, normalizedCnj).run();
  const linked = result.meta.changes ?? 0;
  if (linked > 0) {
    await logProcessTimeline(env, processId, "publication_linked", linked === 1 ? "Intimação já existente vinculada ao processo" : `${linked} intimações já existentes vinculadas ao processo`, "Vínculo identificado pelo número CNJ ao salvar o processo.", "judicial", null);
    await propagateProcessToTasks(env, processId);
  }
}

function generatedCode(): string {
  return `KRR-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

export async function processAlerts(env: AppEnv, user: SessionUser): Promise<Response> {
  const rows = await env.DB.prepare(`SELECT p.id AS publicationId, p.cnj_number AS cnjNumber, p.court_body AS courtBody, p.procedural_class AS proceduralClass,
      p.communication_type AS communicationType, p.classification, p.published_on AS publishedOn,
      lp.id AS processId, lp.internal_code AS processInternalCode, lp.title AS processTitle,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalOn,
      (SELECT status FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalStatus,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'critical') AS criticalOn
    FROM judicial_publications p
    JOIN legal_processes lp ON lp.id = p.process_id
    WHERE p.operational_status != 'completed'
      AND (lp.responsible_user_id = ?1 OR EXISTS (
        SELECT 1 FROM process_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
        WHERE pl.process_id = lp.id AND pl.relation_type = 'primary' AND ml.user_id = ?1
      ))
    ORDER BY COALESCE(p.published_on, p.created_at) DESC LIMIT 100`).bind(user.id).all<{
      publicationId: string; cnjNumber: string | null; courtBody: string | null; proceduralClass: string | null;
      communicationType: string | null; classification: string | null; publishedOn: string | null;
      processId: string; processInternalCode: string; processTitle: string;
      legalOn: string | null; legalStatus: string | null; criticalOn: string | null;
    }>();

  const alerts = rows.results
    .map((row) => ({
      publicationId: row.publicationId,
      cnjNumber: formatCnj(row.cnjNumber),
      isCriminal: isCriminalPublication(row.courtBody, row.proceduralClass),
      subject: row.classification ?? row.communicationType ?? "Intimação",
      processId: row.processId,
      processInternalCode: row.processInternalCode,
      processTitle: row.processTitle,
      dueOn: row.legalStatus === "confirmed" && row.legalOn ? row.legalOn : row.criticalOn ?? row.legalOn ?? null,
      urgencyLevel: publicationUrgencyLevel(row.legalStatus === "confirmed" && row.legalOn ? row.legalOn : row.criticalOn ?? row.legalOn ?? null),
    }))
    .filter((alert) => alert.urgencyLevel !== "medio")
    .sort((left, right) => (left.urgencyLevel === right.urgencyLevel ? 0 : left.urgencyLevel === "prioritario" ? -1 : 1))
    .slice(0, 50);

  return json({ alerts });
}

export async function listProcessOptions(env: AppEnv): Promise<Response> {
  const [lawyers, users] = await Promise.all([
    env.DB.prepare("SELECT id, full_name AS fullName, oab_number AS oabNumber, oab_state AS oabState FROM monitored_lawyers WHERE active = 1 ORDER BY full_name COLLATE NOCASE").all(),
    env.DB.prepare("SELECT id, name, professional_role AS professionalRole FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE").all(),
  ]);
  return json({ lawyers: lawyers.results, users: users.results });
}

export async function listProcesses(env: AppEnv, url: URL): Promise<Response> {
  const values: string[] = [];
  const conditions = ["1 = 1"];
  const query = cleanText(url.searchParams.get("q"), 240);
  const status = cleanText(url.searchParams.get("status"), 30);
  if (query) {
    const text = `%${query.replace(/[%_]/g, "")}%`;
    const index = values.length + 1;
    conditions.push(`(p.internal_code LIKE ?${index} OR p.cnj_number LIKE ?${index + 1} OR p.title LIKE ?${index + 2} OR p.court LIKE ?${index + 3} OR p.comarca LIKE ?${index + 4} OR EXISTS (SELECT 1 FROM process_parties ps WHERE ps.process_id = p.id AND ps.name LIKE ?${index + 5}))`);
    values.push(text, text, text, text, text, text);
  }
  if (status) { conditions.push(`p.status = ?${values.length + 1}`); values.push(status); }
  const page = Math.max(1, Math.min(Number(url.searchParams.get("page") ?? 1) || 1, 500));
  const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 12) || 12, 50));
  const where = conditions.join(" AND ");
  const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM legal_processes p WHERE ${where}`).bind(...values).first<{ total: number }>();
  const offset = (page - 1) * limit;
  const rows = await env.DB.prepare(`SELECT ${processColumns} FROM legal_processes p
    LEFT JOIN users responsible ON responsible.id = p.responsible_user_id
    LEFT JOIN process_lawyers pl ON pl.process_id = p.id
    LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
    WHERE ${where} GROUP BY p.id ORDER BY CASE p.status WHEN 'active' THEN 1 WHEN 'archived' THEN 2 ELSE 3 END, p.updated_at DESC LIMIT ?${values.length + 1} OFFSET ?${values.length + 2}`)
    .bind(...values, limit, offset).all<ProcessRow>();
  const total = Number(count?.total ?? 0);
  return json({
    processes: rows.results.map(({ processTypeDetailsJson: detailsJson, ...row }) => ({
      ...row,
      cnjNumber: row.cnjNumber ?? null,
      lawyers: row.lawyerNames ? row.lawyerNames.split(",").filter(Boolean) : [],
      processTypeDetails: parseProcessTypeDetails(detailsJson),
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
}

export async function processesReport(env: AppEnv, url: URL): Promise<Response> {
  const code = cleanText(url.searchParams.get("code"), 120);
  const cnjNumber = cleanText(url.searchParams.get("cnjNumber"), 120);
  const party = cleanText(url.searchParams.get("party"), 160);
  const status = cleanText(url.searchParams.get("status"), 30);
  const processType = cleanText(url.searchParams.get("processType"), 40);
  const responsibleUserId = cleanText(url.searchParams.get("responsibleUserId"), 160);
  const lawyerId = cleanText(url.searchParams.get("lawyerId"), 160);
  const createdFrom = dateOnly(url.searchParams.get("createdFrom"));
  const createdTo = dateOnly(url.searchParams.get("createdTo"));
  const processIds = (cleanText(url.searchParams.get("processIds"), 4000) ?? "").split(",").map((value) => value.trim()).filter(Boolean).slice(0, 200);

  const values: Array<string | number> = [];
  const conditions = ["1 = 1"];
  if (processIds.length > 0) { conditions.push(`p.id IN (${processIds.map((_, index) => `?${values.length + index + 1}`).join(", ")})`); values.push(...processIds); }
  if (code) { conditions.push(`p.internal_code LIKE ?${values.length + 1}`); values.push(`%${code.replace(/[%_]/g, "")}%`); }
  if (cnjNumber) {
    const digits = cnjNumber.replace(/\D/g, "");
    const index = values.length + 1;
    conditions.push(`(p.cnj_number LIKE ?${index} OR p.normalized_cnj LIKE ?${index + 1})`);
    values.push(`%${cnjNumber.replace(/[%_]/g, "")}%`, digits ? `%${digits}%` : "%%");
  }
  if (party) { conditions.push(`EXISTS (SELECT 1 FROM process_parties pp WHERE pp.process_id = p.id AND pp.name LIKE ?${values.length + 1})`); values.push(`%${party.replace(/[%_]/g, "")}%`); }
  if (status) { conditions.push(`p.status = ?${values.length + 1}`); values.push(status); }
  if (processType) { conditions.push(`p.process_type = ?${values.length + 1}`); values.push(processType); }
  if (responsibleUserId) { conditions.push(`p.responsible_user_id = ?${values.length + 1}`); values.push(responsibleUserId); }
  if (lawyerId) { conditions.push(`EXISTS (SELECT 1 FROM process_lawyers pl_r WHERE pl_r.process_id = p.id AND pl_r.lawyer_id = ?${values.length + 1})`); values.push(lawyerId); }
  if (createdFrom) { conditions.push(`date(p.created_at) >= ?${values.length + 1}`); values.push(createdFrom); }
  if (createdTo) { conditions.push(`date(p.created_at) <= ?${values.length + 1}`); values.push(createdTo); }
  const where = conditions.join(" AND ");

  const [totalRow, rows, byStatus, byProcessType, byResponsible] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS total FROM legal_processes p WHERE ${where}`).bind(...values).first<{ total: number }>(),
    env.DB.prepare(`SELECT p.id, p.internal_code AS internalCode, p.cnj_number AS cnjNumber, p.title, p.status, p.process_type AS processType,
        COALESCE(responsible.name, 'Sem responsável') AS responsibleUserName, p.updated_at AS updatedAt,
        (SELECT GROUP_CONCAT(pp.name, ', ') FROM process_parties pp WHERE pp.process_id = p.id AND pp.role = 'client') AS clientNames
      FROM legal_processes p LEFT JOIN users responsible ON responsible.id = p.responsible_user_id
      WHERE ${where} ORDER BY p.updated_at DESC LIMIT 500`).bind(...values).all<{
        id: string; internalCode: string; cnjNumber: string | null; title: string; status: ProcessStatus; processType: string | null;
        responsibleUserName: string; updatedAt: string; clientNames: string | null;
      }>(),
    env.DB.prepare(`SELECT p.status, COUNT(*) AS total FROM legal_processes p WHERE ${where} GROUP BY p.status ORDER BY total DESC`).bind(...values).all<{ status: ProcessStatus; total: number }>(),
    env.DB.prepare(`SELECT COALESCE(p.process_type, '') AS processType, COUNT(*) AS total FROM legal_processes p WHERE ${where} GROUP BY COALESCE(p.process_type, '') ORDER BY total DESC`).bind(...values).all<{ processType: string; total: number }>(),
    env.DB.prepare(`SELECT COALESCE(responsible.name, 'Sem responsável') AS responsibleUserName, COUNT(*) AS total
      FROM legal_processes p LEFT JOIN users responsible ON responsible.id = p.responsible_user_id
      WHERE ${where} GROUP BY COALESCE(responsible.name, 'Sem responsável') ORDER BY total DESC`).bind(...values).all<{ responsibleUserName: string; total: number }>(),
  ]);

  return json({
    total: Number(totalRow?.total ?? 0),
    processes: rows.results.map((row) => ({ ...row, clientNames: row.clientNames ?? null })),
    byStatus: byStatus.results,
    byProcessType: byProcessType.results,
    byResponsible: byResponsible.results,
  });
}

export async function getProcess(env: AppEnv, processId: string): Promise<Response> {
  const process = await processQuery(env, processId);
  if (!process) throw new HttpError("Processo não encontrado.", 404);
  const [parties, lawyers, tasks, publications, events, timeline] = await Promise.all([
    env.DB.prepare("SELECT id, contact_id AS contactId, name, role, document, email, phone, notes, created_at AS createdAt FROM process_parties WHERE process_id = ?1 ORDER BY CASE role WHEN 'client' THEN 1 WHEN 'active' THEN 2 WHEN 'passive' THEN 3 ELSE 4 END, name COLLATE NOCASE").bind(processId).all(),
    env.DB.prepare("SELECT ml.id, ml.full_name AS fullName, ml.oab_number AS oabNumber, ml.oab_state AS oabState, pl.relation_type AS relationType FROM process_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.process_id = ?1 ORDER BY pl.relation_type, ml.full_name").bind(processId).all(),
    env.DB.prepare("SELECT t.id, t.title, t.description, t.status, t.priority, t.due_at AS dueAt, u.name AS assigneeName, CASE WHEN EXISTS (SELECT 1 FROM legal_referrals lr WHERE lr.task_id = t.id) THEN 'Encaminhamento jurídico' ELSE creator.name END AS createdByName, CASE WHEN EXISTS (SELECT 1 FROM legal_referrals lr WHERE lr.task_id = t.id) THEN 'contract_signed' ELSE NULL END AS creationSource FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN users creator ON creator.id = t.created_by WHERE t.process_id = ?1 ORDER BY t.status, t.due_at IS NULL, t.due_at ASC, t.updated_at DESC LIMIT 100").bind(processId).all(),
    env.DB.prepare(`SELECT p.id, p.cnj_number AS cnjNumber, p.tribunal, p.court_body AS courtBody, p.procedural_class AS proceduralClass,
        p.communication_type AS communicationType, p.operational_status AS status, p.published_on AS publishedOn, p.original_text AS originalText,
        (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalOn,
        (SELECT status FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalStatus,
        (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'critical') AS criticalOn
      FROM judicial_publications p WHERE p.process_id = ?1 ORDER BY COALESCE(p.published_on, p.created_at) DESC LIMIT 100`).bind(processId).all<{
      id: string; cnjNumber: string | null; tribunal: string | null; courtBody: string | null; proceduralClass: string | null;
      communicationType: string | null; status: string; publishedOn: string | null; originalText: string;
      legalOn: string | null; legalStatus: string | null; criticalOn: string | null;
    }>(),
    env.DB.prepare("SELECT id, google_event_id AS googleEventId, title, description, starts_at AS startsAt, ends_at AS endsAt, all_day AS allDay, html_link AS htmlLink FROM calendar_events WHERE process_id = ?1 ORDER BY starts_at ASC LIMIT 100").bind(processId).all(),
    env.DB.prepare("SELECT pt.id, pt.event_type AS eventType, pt.title, pt.description, pt.source, pt.happened_at AS happenedAt, u.name AS createdByName FROM process_timeline pt LEFT JOIN users u ON u.id = pt.created_by WHERE pt.process_id = ?1 ORDER BY pt.happened_at DESC LIMIT 100").bind(processId).all(),
  ]);
  const { processTypeDetailsJson: processDetailsJson, ...processRest } = process;
  return json({
    process: {
      ...processRest,
      cnjNumber: process.cnjNumber ?? null,
      lawyers: process.lawyerNames ? process.lawyerNames.split(",").filter(Boolean) : [],
      processTypeDetails: parseProcessTypeDetails(processDetailsJson),
      parties: parties.results,
      lawyerDetails: lawyers.results,
      tasks: tasks.results,
      publications: publications.results.map(({ legalOn, legalStatus, criticalOn, ...row }) => ({
        ...row,
        originalText: repairMojibake(row.originalText),
        isCriminal: isCriminalPublication(row.courtBody, row.proceduralClass),
        urgencyLevel: row.status === "completed" ? null : publicationUrgencyLevel(legalStatus === "confirmed" && legalOn ? legalOn : criticalOn ?? legalOn ?? null),
      })),
      events: events.results,
      timeline: timeline.results,
    },
  });
}

async function writeProcess(request: Request, env: AppEnv, user: SessionUser, processId: string | null): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request);
  const existing = processId ? await processQuery(env, processId) : null;
  if (processId && !existing) throw new HttpError("Processo não encontrado.", 404);
  const normalizedCnj = input.cnjNumber === undefined && existing ? existing.normalizedCnj : normalizeCnj(input.cnjNumber);
  if (normalizedCnj) {
    const duplicate = await env.DB.prepare("SELECT id FROM legal_processes WHERE normalized_cnj = ?1 AND id != ?2").bind(normalizedCnj, processId ?? "").first();
    if (duplicate) throw new HttpError("Já existe um processo com este número CNJ.", 409);
  }
  const id = processId ?? crypto.randomUUID();
  const internalCode = existing?.internalCode ?? generatedCode();
  const now = new Date().toISOString();
  const title = input.title === undefined && existing ? existing.title : (field(input.title, 300) ?? "Processo sem título");
  const newStatus = processStatus(input.status, existing?.status ?? "active");
  const fields = [
    internalCode, normalizedCnj, formatCnj(normalizedCnj), field(input.protocolNumber, 120) ?? existing?.protocolNumber ?? null,
    title, processNature(input.nature, existing?.nature ?? "judicial"), field(input.legalArea, 120), field(input.actionGroup, 160), field(input.actionType, 240),
    processTypeValue(input.processType), processTypeDetailsJson(input.processTypeDetails),
    field(input.subject, 500), field(input.phase, 120), field(input.stage, 160), field(input.situation, 160), field(input.court, 240), field(input.branch, 160),
    field(input.comarca, 160), field(input.courtDivision, 240), field(input.courtBody, 240), field(input.instance, 80), dateOnly(input.distributionDate), dateOnly(input.filingDate), dateOnly(input.requestDate),
    field(input.notes, 6000), field(input.internalNotes, 6000), newStatus, field(input.responsibleUserId, 160),
  ];
  const initialTaskTitle = !existing ? cleanText(input.initialTaskTitle, 240) : null;
  const initialTaskAssigneeId = initialTaskTitle ? field(input.initialTaskAssigneeId, 160) : null;
  const initialTaskPriority = initialTaskTitle ? taskPriority(input.initialTaskPriority) : null;
  const initialTaskDueAt = initialTaskTitle ? taskDueAt(input.initialTaskDueAt) : null;
  const initialTaskId = initialTaskTitle ? crypto.randomUUID() : null;
  if (initialTaskAssigneeId && !await env.DB.prepare("SELECT id FROM users WHERE id = ?1 AND active = 1").bind(initialTaskAssigneeId).first()) {
    throw new HttpError("Responsável da tarefa não encontrado.", 404);
  }
  if (existing) {
    await env.DB.prepare(`UPDATE legal_processes SET internal_code = ?1, normalized_cnj = ?2, cnj_number = ?3, protocol_number = ?4, title = ?5,
      nature = ?6, legal_area = ?7, action_group = ?8, action_type = ?9, process_type = ?10, process_type_details_json = ?11,
      subject = ?12, phase = ?13, stage = ?14, situation = ?15,
      court = ?16, branch = ?17, comarca = ?18, court_division = ?19, court_body = ?20, instance = ?21, distribution_date = ?22,
      filing_date = ?23, request_date = ?24, notes = ?25, internal_notes = ?26, status = ?27, responsible_user_id = ?28, updated_at = ?29 WHERE id = ?30`).bind(...fields, now, id).run();
    if (existing.status !== newStatus) {
      await logProcessTimeline(env, id, "status_changed", `Status alterado para ${processStatusLabels[newStatus]}`, `Antes: ${processStatusLabels[existing.status]}.`, "internal", user.id);
    } else {
      await logProcessTimeline(env, id, "updated", "Dados do processo atualizados", `Alteração feita por ${user.name}.`, "internal", user.id);
    }
  } else {
    const statements = [
      env.DB.prepare(`INSERT INTO legal_processes (id, internal_code, normalized_cnj, cnj_number, protocol_number, title, nature, legal_area, action_group, action_type, process_type, process_type_details_json, subject, phase, stage, situation, court, branch, comarca, court_division, court_body, instance, distribution_date, filing_date, request_date, notes, internal_notes, status, responsible_user_id, created_by, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32)`)
        .bind(id, ...fields, user.id, now, now),
      env.DB.prepare("INSERT INTO process_timeline (id, process_id, event_type, title, description, source, happened_at, created_by) VALUES (?1, ?2, 'created', 'Processo cadastrado', 'Cadastro inicial do processo no sistema.', 'system', ?3, ?4)").bind(crypto.randomUUID(), id, now, user.id),
    ];
    if (initialTaskId && initialTaskTitle && initialTaskPriority) {
      statements.push(env.DB.prepare(`INSERT INTO tasks (id, process_id, title, description, status, priority, assignee_id, due_at, created_by, created_at, updated_at)
        VALUES (?1, ?2, ?3, NULL, 'todo', ?4, ?5, ?6, ?7, ?8, ?8)`)
        .bind(initialTaskId, id, initialTaskTitle, initialTaskPriority, initialTaskAssigneeId, initialTaskDueAt, user.id, now));
    }
    await env.DB.batch(statements);
  }
  await saveParties(env, id, input.parties);
  await saveLawyers(env, id, input.lawyerIds);
  await connectExistingPublications(env, id, normalizedCnj);
  if (initialTaskId) await audit(env, user, "task.create", "task", initialTaskId, { source: "process.initial", priority: initialTaskPriority });
  const linkedClient = await env.DB.prepare(`SELECT c.id, c.name FROM process_parties pp JOIN contacts c ON c.id = pp.contact_id
    WHERE pp.process_id = ?1 AND pp.role = 'client' AND pp.contact_id IS NOT NULL LIMIT 1`).bind(id).first<{ id: string; name: string | null }>();
  await audit(env, user, processId ? "process.update" : "process.create", "legal_process", id, { hasCnj: Boolean(normalizedCnj), linkedContact: Boolean(linkedClient) });
  return json({ ok: true, processId: id, internalCode, initialTaskCreated: Boolean(initialTaskId), linkedContactId: linkedClient?.id ?? null, linkedContactName: linkedClient?.name ?? null });
}

export async function createProcess(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  return writeProcess(request, env, user, null);
}

export async function updateProcess(request: Request, env: AppEnv, user: SessionUser, processId: string): Promise<Response> {
  return writeProcess(request, env, user, processId);
}

export async function deleteProcess(env: AppEnv, user: SessionUser, processId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT internal_code AS internalCode FROM legal_processes WHERE id = ?1").bind(processId).first<{ internalCode: string }>();
  if (!existing) throw new HttpError("Processo não encontrado.", 404);
  await audit(env, user, "process.delete", "legal_process", processId, { internalCode: existing.internalCode });
  await env.DB.prepare("DELETE FROM legal_processes WHERE id = ?1").bind(processId).run();
  return json({ ok: true });
}
