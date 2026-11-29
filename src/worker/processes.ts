import { HttpError, cleanText, json, readJson } from "./http";
import { audit } from "./repository";
import { matchContactIdByDocument, parseProcessTypeDetails, processTypeDetailsJson, processTypeValue } from "./process-type";
import { logProcessTimeline, propagateProcessToTasks, propagateSoleProcessContactTasks } from "./process-timeline";
import { isCriminalPublication, publicationUrgencyLevel } from "./publications";
import { repairMojibake } from "./text-normalization";
import { clearProcessDraft } from "./process-drafts";
import type { AppEnv, SessionUser } from "./types";

type ProcessStatus = "active" | "archived" | "closed";
const processStatusLabels: Record<ProcessStatus, string> = { active: "Ativo", archived: "Arquivado", closed: "Encerrado" };
type ProcessNature = "judicial" | "administrative";
type ProcessClientOrigin = "instagram" | "facebook" | "person_referral";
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
  clientNames: string | null;
  status: ProcessStatus;
  responsibleUserId: string | null;
  clientOrigin: ProcessClientOrigin | null;
  clientReferrerName: string | null;
  originProcessId: string | null;
  originProcessInternalCode: string | null;
  originProcessTitle: string | null;
  originProcessCnjNumber: string | null;
  responsibleUserName: string | null;
  lawyerNames: string | null;
  partiesCount: number;
  publicationCount: number;
  taskCount: number;
  eventCount: number;
  childProcessCount: number;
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
  (SELECT GROUP_CONCAT(client_party.name, ', ') FROM (
    SELECT pp_client.name FROM process_parties pp_client
    WHERE pp_client.process_id = p.id AND pp_client.role = 'client'
    ORDER BY pp_client.name COLLATE NOCASE LIMIT 2
  ) AS client_party) AS clientNames,
  p.client_origin AS clientOrigin, p.client_referrer_name AS clientReferrerName,
  p.origin_process_id AS originProcessId,
  origin_process.internal_code AS originProcessInternalCode,
  origin_process.title AS originProcessTitle,
  origin_process.cnj_number AS originProcessCnjNumber,
  responsible.name AS responsibleUserName, GROUP_CONCAT(DISTINCT ml.full_name) AS lawyerNames,
  (SELECT COUNT(*) FROM process_parties pp WHERE pp.process_id = p.id) AS partiesCount,
  (SELECT COUNT(*) FROM judicial_publications jp WHERE jp.process_id = p.id) AS publicationCount,
  (SELECT COUNT(*) FROM tasks t WHERE t.process_id = p.id) AS taskCount,
  (SELECT COUNT(*) FROM calendar_events ce WHERE ce.process_id = p.id) AS eventCount,
  (SELECT COUNT(*) FROM legal_processes child WHERE child.origin_process_id = p.id) AS childProcessCount,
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

function digitsOnlySql(column: string): string {
  return `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${column}, ''), '.', ''), '-', ''), '(', ''), ')', ''), ' ', ''), '+', '')`;
}

function processSearchCondition(query: string, values: string[]): string {
  const text = `%${query.replace(/[%_]/g, "")}%`;
  const textColumns = [
    "p.internal_code", "p.cnj_number", "p.normalized_cnj", "p.protocol_number", "p.title",
    "p.legal_area", "p.action_group", "p.action_type", "p.subject", "p.court", "p.branch",
    "p.comarca", "p.court_division", "p.court_body", "p.instance", "p.phase", "p.stage", "p.situation",
  ];
  const partyTextColumns = ["ps.name", "c.name", "ps.document", "ps.phone", "c.cpf", "c.phone", "c.phone2"];
  const textStart = values.length + 1;
  const textIndexes = textColumns.map((_, offset) => `?${textStart + offset}`);
  const partyTextStart = textStart + textColumns.length;
  const partyTextIndexes = partyTextColumns.map((_, offset) => `?${partyTextStart + offset}`);
  values.push(...Array(textColumns.length + partyTextColumns.length).fill(text));

  const conditions = [
    ...textColumns.map((column, index) => `${column} LIKE ${textIndexes[index]}`),
    `EXISTS (SELECT 1 FROM process_parties ps LEFT JOIN contacts c ON c.id = ps.contact_id WHERE ps.process_id = p.id AND (${partyTextColumns.map((column, index) => `${column} LIKE ${partyTextIndexes[index]}`).join(" OR ")}))`,
  ];

  const digits = query.replace(/\D/g, "");
  if (digits.length >= 3) {
    const digitsPattern = `%${digits}%`;
    const digitsStart = values.length + 1;
    const processDigitColumns = [digitsOnlySql("p.cnj_number"), "p.normalized_cnj"];
    const processDigitIndexes = processDigitColumns.map((_, offset) => `?${digitsStart + offset}`);
    const partyDigitColumns = ["ps.document", "ps.phone", "c.cpf", "c.phone", "c.phone2"].map(digitsOnlySql);
    const partyDigitStart = digitsStart + processDigitColumns.length;
    const partyDigitIndexes = partyDigitColumns.map((_, offset) => `?${partyDigitStart + offset}`);
    values.push(...Array(processDigitColumns.length + partyDigitColumns.length).fill(digitsPattern));
    conditions.push(
      ...processDigitColumns.map((column, index) => `${column} LIKE ${processDigitIndexes[index]}`),
      `EXISTS (SELECT 1 FROM process_parties ps LEFT JOIN contacts c ON c.id = ps.contact_id WHERE ps.process_id = p.id AND (${partyDigitColumns.map((column, index) => `${column} LIKE ${partyDigitIndexes[index]}`).join(" OR ")}))`,
    );
  }

  return `(${conditions.join(" OR ")})`;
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

function processClientOrigin(value: unknown, fallback: ProcessClientOrigin | null = null): ProcessClientOrigin | null {
  if (value === undefined) return fallback;
  if (value === null || value === "") return null;
  if (value === "instagram" || value === "facebook" || value === "person_referral") return value;
  throw new HttpError("Origem do cliente inválida.", 422);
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
    LEFT JOIN legal_processes origin_process ON origin_process.id = p.origin_process_id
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

export async function processAlerts(env: AppEnv, user: SessionUser, teamScope = false): Promise<Response> {
  const rows = await env.DB.prepare(`SELECT p.id AS publicationId, p.cnj_number AS cnjNumber, p.court_body AS courtBody, p.procedural_class AS proceduralClass,
      p.communication_type AS communicationType, p.classification, p.published_on AS publishedOn,
      lp.id AS processId, lp.internal_code AS processInternalCode, lp.title AS processTitle,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalOn,
      (SELECT status FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalStatus,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'critical') AS criticalOn
    FROM judicial_publications p
    JOIN legal_processes lp ON lp.id = p.process_id
    WHERE p.operational_status != 'completed'
      AND (?2 = 1 OR lp.responsible_user_id = ?1 OR EXISTS (
        SELECT 1 FROM process_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
        WHERE pl.process_id = lp.id AND pl.relation_type = 'primary' AND ml.user_id = ?1
      ))
    ORDER BY COALESCE(p.published_on, p.created_at) DESC LIMIT 100`).bind(user.id, teamScope && user.role === "admin" ? 1 : 0).all<{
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

export async function listProcessOptions(env: AppEnv, url: URL = new URL("https://example.test")): Promise<Response> {
  const query = cleanText(url.searchParams.get("q"), 240);
  const values: string[] = [];
  const conditions = ["1 = 1"];
  if (query) {
    const text = `%${query.replace(/[%_]/g, "")}%`;
    conditions.push(`(p.internal_code LIKE ?1 OR p.cnj_number LIKE ?2 OR p.title LIKE ?3 OR EXISTS (SELECT 1 FROM process_parties ps WHERE ps.process_id = p.id AND ps.name LIKE ?4))`);
    values.push(text, text, text, text);
  }
  const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 50));
  const [lawyers, users, processes] = await Promise.all([
    env.DB.prepare("SELECT id, full_name AS fullName, oab_number AS oabNumber, oab_state AS oabState FROM monitored_lawyers WHERE active = 1 ORDER BY full_name COLLATE NOCASE").all(),
    env.DB.prepare("SELECT id, name, professional_role AS professionalRole FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE").all(),
    env.DB.prepare(`SELECT p.id, p.internal_code AS internalCode, p.cnj_number AS cnjNumber, p.title
      FROM legal_processes p WHERE ${conditions.join(" AND ")}
      ORDER BY CASE p.status WHEN 'active' THEN 1 WHEN 'archived' THEN 2 ELSE 3 END, p.updated_at DESC
      LIMIT ?${values.length + 1}`).bind(...values, limit).all(),
  ]);
  return json({ lawyers: lawyers.results, users: users.results, processes: processes.results });
}

export async function listProcesses(env: AppEnv, url: URL): Promise<Response> {
  const values: string[] = [];
  const conditions = ["1 = 1"];
  const query = cleanText(url.searchParams.get("q"), 240);
  const status = cleanText(url.searchParams.get("status"), 30);
  if (query) {
    conditions.push(processSearchCondition(query, values));
  }
  if (status) { conditions.push(`p.status = ?${values.length + 1}`); values.push(status); }
  const page = Math.max(1, Math.min(Number(url.searchParams.get("page") ?? 1) || 1, 500));
  const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 12) || 12, 50));
  const where = conditions.join(" AND ");
  const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM legal_processes p WHERE ${where}`).bind(...values).first<{ total: number }>();
  const offset = (page - 1) * limit;
  const orderBy = status ? "CASE p.status WHEN 'active' THEN 1 WHEN 'archived' THEN 2 ELSE 3 END, p.updated_at DESC" : "p.updated_at DESC";
  const rows = await env.DB.prepare(`SELECT ${processColumns} FROM legal_processes p
    LEFT JOIN legal_processes origin_process ON origin_process.id = p.origin_process_id
    LEFT JOIN users responsible ON responsible.id = p.responsible_user_id
    LEFT JOIN process_lawyers pl ON pl.process_id = p.id
    LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
    WHERE ${where} GROUP BY p.id ORDER BY ${orderBy} LIMIT ?${values.length + 1} OFFSET ?${values.length + 2}`)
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

export async function listTaskProcessOptions(env: AppEnv, url: URL): Promise<Response> {
  const values: string[] = [];
  const conditions = ["1 = 1"];
  const query = cleanText(url.searchParams.get("q"), 240);
  if (query) {
    const text = `%${query.replace(/[%_]/g, "")}%`;
    const index = values.length + 1;
    conditions.push(`(p.internal_code LIKE ?${index} OR p.cnj_number LIKE ?${index + 1} OR p.title LIKE ?${index + 2} OR EXISTS (SELECT 1 FROM process_parties ps WHERE ps.process_id = p.id AND ps.name LIKE ?${index + 3}))`);
    values.push(text, text, text, text);
  }
  const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 50));
  const result = await env.DB.prepare(`SELECT p.id, p.internal_code AS internalCode, p.cnj_number AS cnjNumber, p.title
    FROM legal_processes p WHERE ${conditions.join(" AND ")}
    ORDER BY CASE p.status WHEN 'active' THEN 1 WHEN 'archived' THEN 2 ELSE 3 END, p.updated_at DESC
    LIMIT ?${values.length + 1}`).bind(...values, limit).all<{ id: string; internalCode: string; cnjNumber: string | null; title: string }>();
  return json({ processes: result.results });
}

export async function processesReport(env: AppEnv, url: URL): Promise<Response> {
  const code = cleanText(url.searchParams.get("code"), 120);
  const cnjNumber = cleanText(url.searchParams.get("cnjNumber"), 120);
  const party = cleanText(url.searchParams.get("party"), 160);
  const status = cleanText(url.searchParams.get("status"), 30);
  const processType = cleanText(url.searchParams.get("processType"), 40);
  const phase = cleanText(url.searchParams.get("phase"), 120);
  const stage = cleanText(url.searchParams.get("stage"), 160);
  const situation = cleanText(url.searchParams.get("situation"), 160);
  const responsibleUserId = cleanText(url.searchParams.get("responsibleUserId"), 160);
  const lawyerId = cleanText(url.searchParams.get("lawyerId"), 160);
  const createdFrom = dateOnly(url.searchParams.get("createdFrom"));
  const createdTo = dateOnly(url.searchParams.get("createdTo"));
  const updatedFrom = dateOnly(url.searchParams.get("updatedFrom"));
  const updatedTo = dateOnly(url.searchParams.get("updatedTo"));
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
  if (phase) { conditions.push(`p.phase = ?${values.length + 1}`); values.push(phase); }
  if (stage) { conditions.push(`p.stage = ?${values.length + 1}`); values.push(stage); }
  if (situation) { conditions.push(`p.situation = ?${values.length + 1}`); values.push(situation); }
  if (responsibleUserId) { conditions.push(`p.responsible_user_id = ?${values.length + 1}`); values.push(responsibleUserId); }
  if (lawyerId) { conditions.push(`EXISTS (SELECT 1 FROM process_lawyers pl_r WHERE pl_r.process_id = p.id AND pl_r.lawyer_id = ?${values.length + 1})`); values.push(lawyerId); }
  if (createdFrom) { conditions.push(`date(p.created_at) >= ?${values.length + 1}`); values.push(createdFrom); }
  if (createdTo) { conditions.push(`date(p.created_at) <= ?${values.length + 1}`); values.push(createdTo); }
  if (updatedFrom) { conditions.push(`date(p.updated_at) >= ?${values.length + 1}`); values.push(updatedFrom); }
  if (updatedTo) { conditions.push(`date(p.updated_at) <= ?${values.length + 1}`); values.push(updatedTo); }
  const where = conditions.join(" AND ");

  const [totalRow, rows, byStatus, byProcessType, byResponsible, byPhase, byStage, bySituation, movements] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS total FROM legal_processes p WHERE ${where}`).bind(...values).first<{ total: number }>(),
    env.DB.prepare(`SELECT p.id, p.internal_code AS internalCode, p.cnj_number AS cnjNumber, p.title, p.status, p.process_type AS processType,
        p.nature, p.legal_area AS legalArea, p.action_type AS actionType, p.phase, p.stage, p.situation,
        p.court, p.branch, p.comarca, p.instance, p.distribution_date AS distributionDate,
        p.filing_date AS filingDate, p.request_date AS requestDate, p.client_origin AS clientOrigin,
        p.client_referrer_name AS clientReferrerName, p.origin_process_id AS originProcessId,
        origin_process.internal_code AS originProcessInternalCode,
        COALESCE(responsible.name, 'Sem responsável') AS responsibleUserName, p.updated_at AS updatedAt,
        (SELECT GROUP_CONCAT(pp.name, ', ') FROM process_parties pp WHERE pp.process_id = p.id AND pp.role = 'client') AS clientNames,
        (SELECT COUNT(*) FROM process_parties pp_count WHERE pp_count.process_id = p.id) AS partiesCount,
        (SELECT COUNT(*) FROM judicial_publications jp_count WHERE jp_count.process_id = p.id) AS publicationCount,
        (SELECT COUNT(*) FROM tasks t_count WHERE t_count.process_id = p.id) AS taskCount,
        (SELECT COUNT(*) FROM calendar_events ce_count WHERE ce_count.process_id = p.id) AS eventCount,
        (SELECT COUNT(*) FROM tasks t_open WHERE t_open.process_id = p.id AND t_open.status NOT IN ('done', 'cancelled')) AS openTaskCount,
        (SELECT t_next.title FROM tasks t_next WHERE t_next.process_id = p.id AND t_next.status NOT IN ('done', 'cancelled') ORDER BY t_next.due_at IS NULL, t_next.due_at ASC, t_next.updated_at DESC LIMIT 1) AS nextTaskTitle,
        (SELECT t_next.due_at FROM tasks t_next WHERE t_next.process_id = p.id AND t_next.status NOT IN ('done', 'cancelled') ORDER BY t_next.due_at IS NULL, t_next.due_at ASC, t_next.updated_at DESC LIMIT 1) AS nextTaskDueAt,
        (SELECT pt_latest.title FROM process_timeline pt_latest WHERE pt_latest.process_id = p.id ORDER BY pt_latest.happened_at DESC LIMIT 1) AS latestMovementTitle,
        (SELECT pt_latest.happened_at FROM process_timeline pt_latest WHERE pt_latest.process_id = p.id ORDER BY pt_latest.happened_at DESC LIMIT 1) AS latestMovementAt,
        (SELECT pt_latest.source FROM process_timeline pt_latest WHERE pt_latest.process_id = p.id ORDER BY pt_latest.happened_at DESC LIMIT 1) AS latestMovementSource,
        (SELECT COUNT(*) FROM process_timeline pt_count WHERE pt_count.process_id = p.id) AS movementCount,
        (SELECT COUNT(*) FROM legal_processes child WHERE child.origin_process_id = p.id) AS childProcessCount
      FROM legal_processes p LEFT JOIN users responsible ON responsible.id = p.responsible_user_id
      LEFT JOIN legal_processes origin_process ON origin_process.id = p.origin_process_id
      WHERE ${where} ORDER BY p.updated_at DESC LIMIT 500`).bind(...values).all<{
        id: string; internalCode: string; cnjNumber: string | null; title: string; status: ProcessStatus; processType: string | null;
        nature: ProcessNature; legalArea: string | null; actionType: string | null; phase: string | null; stage: string | null; situation: string | null;
        court: string | null; branch: string | null; comarca: string | null; instance: string | null; distributionDate: string | null; filingDate: string | null; requestDate: string | null;
        clientOrigin: ProcessClientOrigin | null; clientReferrerName: string | null; originProcessId: string | null; originProcessInternalCode: string | null;
        responsibleUserName: string; updatedAt: string; clientNames: string | null; partiesCount: number; publicationCount: number; taskCount: number; eventCount: number;
        openTaskCount: number; nextTaskTitle: string | null; nextTaskDueAt: string | null; latestMovementTitle: string | null; latestMovementAt: string | null; latestMovementSource: string | null; movementCount: number; childProcessCount: number;
      }>(),
    env.DB.prepare(`SELECT p.status, COUNT(*) AS total FROM legal_processes p WHERE ${where} GROUP BY p.status ORDER BY total DESC`).bind(...values).all<{ status: ProcessStatus; total: number }>(),
    env.DB.prepare(`SELECT COALESCE(p.process_type, '') AS processType, COUNT(*) AS total FROM legal_processes p WHERE ${where} GROUP BY COALESCE(p.process_type, '') ORDER BY total DESC`).bind(...values).all<{ processType: string; total: number }>(),
    env.DB.prepare(`SELECT COALESCE(responsible.name, 'Sem responsável') AS responsibleUserName, COUNT(*) AS total
      FROM legal_processes p LEFT JOIN users responsible ON responsible.id = p.responsible_user_id
      WHERE ${where} GROUP BY COALESCE(responsible.name, 'Sem responsável') ORDER BY total DESC`).bind(...values).all<{ responsibleUserName: string; total: number }>(),
    env.DB.prepare(`SELECT COALESCE(p.phase, '') AS phase, COUNT(*) AS total FROM legal_processes p WHERE ${where} GROUP BY COALESCE(p.phase, '') ORDER BY total DESC`).bind(...values).all<{ phase: string; total: number }>(),
    env.DB.prepare(`SELECT COALESCE(p.stage, '') AS stage, COUNT(*) AS total FROM legal_processes p WHERE ${where} GROUP BY COALESCE(p.stage, '') ORDER BY total DESC`).bind(...values).all<{ stage: string; total: number }>(),
    env.DB.prepare(`SELECT COALESCE(p.situation, '') AS situation, COUNT(*) AS total FROM legal_processes p WHERE ${where} GROUP BY COALESCE(p.situation, '') ORDER BY total DESC`).bind(...values).all<{ situation: string; total: number }>(),
    env.DB.prepare(`SELECT pt.id, pt.process_id AS processId, p.internal_code AS internalCode, p.title AS processTitle,
        pt.event_type AS eventType, pt.title, pt.description, pt.source, pt.happened_at AS happenedAt,
        COALESCE(u.name, 'Sistema') AS createdByName
      FROM process_timeline pt JOIN legal_processes p ON p.id = pt.process_id
      LEFT JOIN users u ON u.id = pt.created_by
      WHERE ${where} ORDER BY pt.happened_at DESC LIMIT 1000`).bind(...values).all<{
        id: string; processId: string; internalCode: string; processTitle: string; eventType: string; title: string; description: string | null;
        source: string; happenedAt: string; createdByName: string;
      }>(),
  ]);

  return json({
    total: Number(totalRow?.total ?? 0),
    processes: rows.results.map((row) => ({ ...row, clientNames: row.clientNames ?? null })),
    byStatus: byStatus.results,
    byProcessType: byProcessType.results,
    byResponsible: byResponsible.results,
    byPhase: byPhase.results,
    byStage: byStage.results,
    bySituation: bySituation.results,
    movements: movements.results,
  });
}

/** `viewer`: quem está abrindo a ficha. Tarefa da Controladoria só aparece para o responsável dela e para administradores. */
export async function getProcess(env: AppEnv, processId: string, viewer?: SessionUser): Promise<Response> {
  const detail = await loadProcessDetail(env, processId, viewer);
  if (!detail) throw new HttpError("Processo não encontrado.", 404);
  return json({ process: detail });
}

/** Ficha completa do processo (partes, advogados, tarefas, intimações, agenda, movimentações...). Usada pela tela e pelo PDF detalhado. */
async function loadProcessDetail(env: AppEnv, processId: string, viewer?: SessionUser): Promise<Record<string, unknown> | null> {
  const process = await processQuery(env, processId);
  if (!process) return null;
  const [parties, lawyers, tasks, publications, events, timeline, childProcesses, deletedTasks] = await Promise.all([
    env.DB.prepare("SELECT id, contact_id AS contactId, name, role, document, email, phone, notes, created_at AS createdAt FROM process_parties WHERE process_id = ?1 ORDER BY CASE role WHEN 'client' THEN 1 WHEN 'active' THEN 2 WHEN 'passive' THEN 3 ELSE 4 END, name COLLATE NOCASE").bind(processId).all(),
    env.DB.prepare("SELECT ml.id, ml.full_name AS fullName, ml.oab_number AS oabNumber, ml.oab_state AS oabState, pl.relation_type AS relationType FROM process_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.process_id = ?1 ORDER BY pl.relation_type, ml.full_name").bind(processId).all(),
    env.DB.prepare("SELECT t.id, t.title, t.description, t.status, t.priority, t.due_at AS dueAt, u.name AS assigneeName, CASE WHEN EXISTS (SELECT 1 FROM legal_referrals lr WHERE lr.task_id = t.id) THEN 'Encaminhamento jurídico' WHEN EXISTS (SELECT 1 FROM publication_tasks pto WHERE pto.task_id = t.id AND pto.origin = 'controladoria') THEN 'Controladoria' ELSE creator.name END AS createdByName, CASE WHEN EXISTS (SELECT 1 FROM legal_referrals lr WHERE lr.task_id = t.id) THEN 'contract_signed' WHEN EXISTS (SELECT 1 FROM publication_tasks pto WHERE pto.task_id = t.id AND pto.origin = 'controladoria') THEN 'controladoria' ELSE NULL END AS creationSource FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN users creator ON creator.id = t.created_by WHERE t.process_id = ?1 AND (?2 = 1 OR NOT EXISTS (SELECT 1 FROM publication_tasks pto WHERE pto.task_id = t.id AND pto.origin = 'controladoria') OR t.assignee_id = ?3) ORDER BY t.status, t.due_at IS NULL, t.due_at ASC, t.updated_at DESC LIMIT 100").bind(processId, !viewer || viewer.role === "admin" ? 1 : 0, viewer?.id ?? "").all(),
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
    env.DB.prepare("SELECT id, internal_code AS internalCode, cnj_number AS cnjNumber, title, status, origin_process_id AS originProcessId FROM legal_processes WHERE origin_process_id = ?1 ORDER BY updated_at DESC LIMIT 100").bind(processId).all(),
    env.DB.prepare("SELECT id, title, description, status, priority, due_at AS dueAt, assignee_name AS assigneeName, created_by_name AS createdByName, completed_at AS completedAt, deleted_at AS deletedAt, deleted_by_name AS deletedByName FROM deleted_tasks WHERE process_id = ?1 ORDER BY deleted_at DESC LIMIT 100").bind(processId).all(),
  ]);
  const { processTypeDetailsJson: processDetailsJson, ...processRest } = process;
  return {
      ...processRest,
      cnjNumber: process.cnjNumber ?? null,
      lawyers: process.lawyerNames ? process.lawyerNames.split(",").filter(Boolean) : [],
      processTypeDetails: parseProcessTypeDetails(processDetailsJson),
      parties: parties.results,
      lawyerDetails: lawyers.results,
      tasks: tasks.results,
      deletedTasks: deletedTasks.results,
      publications: publications.results.map(({ legalOn, legalStatus, criticalOn, ...row }) => ({
        ...row,
        originalText: repairMojibake(row.originalText),
        isCriminal: isCriminalPublication(row.courtBody, row.proceduralClass),
        urgencyLevel: row.status === "completed" ? null : publicationUrgencyLevel(legalStatus === "confirmed" && legalOn ? legalOn : criticalOn ?? legalOn ?? null),
      })),
      events: events.results,
      timeline: timeline.results,
      childProcesses: childProcesses.results,
  };
}

async function validateOriginProcess(env: AppEnv, processId: string, originProcessId: string | null): Promise<void> {
  if (!originProcessId) return;
  const visited = new Set<string>([processId]);
  let currentId = originProcessId;
  for (let depth = 0; depth < 100; depth += 1) {
    if (visited.has(currentId)) throw new HttpError("O processo principal criaria um ciclo na hierarquia.", 422);
    visited.add(currentId);
    const current = await env.DB.prepare("SELECT id, origin_process_id AS originProcessId FROM legal_processes WHERE id = ?1")
      .bind(currentId).first<{ id: string; originProcessId: string | null }>();
    if (!current) throw new HttpError("Processo principal não encontrado.", 404);
    if (!current.originProcessId) return;
    currentId = current.originProcessId;
  }
  throw new HttpError("A hierarquia de processos excede o limite permitido.", 422);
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
  const clientOrigin = processClientOrigin(input.clientOrigin, existing?.clientOrigin ?? null);
  const clientReferrerName = clientOrigin === "person_referral"
    ? (input.clientReferrerName === undefined && existing ? field(existing.clientReferrerName, 120) : field(input.clientReferrerName, 120))
    : null;
  if (clientOrigin === "person_referral" && !clientReferrerName) throw new HttpError("Informe o nome da pessoa que indicou o cliente.", 422);
  const originProcessId = input.originProcessId === undefined && existing
    ? existing.originProcessId
    : field(input.originProcessId, 160);
  await validateOriginProcess(env, id, originProcessId);
  const fields = [
    internalCode, normalizedCnj, formatCnj(normalizedCnj), input.protocolNumber === undefined && existing ? existing.protocolNumber : field(input.protocolNumber, 120),
    title, processNature(input.nature, existing?.nature ?? "judicial"), field(input.legalArea, 120), field(input.actionGroup, 160), field(input.actionType, 240),
    processTypeValue(input.processType), processTypeDetailsJson(input.processTypeDetails),
    field(input.subject, 500), field(input.phase, 120), field(input.stage, 160), field(input.situation, 160), field(input.court, 240), field(input.branch, 160),
    field(input.comarca, 160), field(input.courtDivision, 240), field(input.courtBody, 240), field(input.instance, 80), dateOnly(input.distributionDate), dateOnly(input.filingDate), dateOnly(input.requestDate),
    field(input.notes, 6000), field(input.internalNotes, 6000), newStatus, field(input.responsibleUserId, 160), clientOrigin, clientReferrerName, originProcessId,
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
      filing_date = ?23, request_date = ?24, notes = ?25, internal_notes = ?26, status = ?27, responsible_user_id = ?28, client_origin = ?29, client_referrer_name = ?30, origin_process_id = ?31, updated_at = ?32 WHERE id = ?33`).bind(...fields, now, id).run();
    if (existing.status !== newStatus) {
      await logProcessTimeline(env, id, "status_changed", `Status alterado para ${processStatusLabels[newStatus]}`, `Antes: ${processStatusLabels[existing.status]}.`, "internal", user.id);
    } else {
      await logProcessTimeline(env, id, "updated", "Dados do processo atualizados", `Alteração feita por ${user.name}.`, "internal", user.id);
    }
  } else {
    const statements = [
      env.DB.prepare(`INSERT INTO legal_processes (id, internal_code, normalized_cnj, cnj_number, protocol_number, title, nature, legal_area, action_group, action_type, process_type, process_type_details_json, subject, phase, stage, situation, court, branch, comarca, court_division, court_body, instance, distribution_date, filing_date, request_date, notes, internal_notes, status, responsible_user_id, client_origin, client_referrer_name, origin_process_id, created_by, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35)`)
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
  if (linkedClient) await propagateSoleProcessContactTasks(env, id, linkedClient.id);
  await audit(env, user, processId ? "process.update" : "process.create", "legal_process", id, { hasCnj: Boolean(normalizedCnj), linkedContact: Boolean(linkedClient) });
  if (!processId) {
    try { await clearProcessDraft(env, user.id); } catch { /* o processo já foi salvo; a limpeza pode ser repetida pela interface */ }
  }
  if (!processId && typeof input.legalReferralId === "string" && input.legalReferralId.trim()) {
    const { onProcessRegisteredFromReferral } = await import("./legal-referrals");
    await onProcessRegisteredFromReferral(env, user, input.legalReferralId.trim().slice(0, 100), { id, internalCode, cnj: normalizedCnj });
  }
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

type ImportProcessPayload = {
  title: string;
  cnjNumber?: string | null;
  legalArea?: string | null;
  actionType?: string | null;
  subject?: string | null;
  situation?: string | null;
  comarca?: string | null;
  courtDivision?: string | null;
  instance?: string | null;
  distributionDate?: string | null;
  notes?: string | null;
  internalNotes?: string | null;
  tags?: Array<{ kind: string; value: string }> | null;
  financial?: Record<string, string> | null;
  parties?: Array<{ name: string; role: string; label?: string; polo?: string }> | null;
  status?: "active" | "closed" | "archived" | null;
  importSource?: string | null;
};

function normalizeCnjDigits(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = String(value).replace(/\D/g, "");
  return digits.length === 20 ? digits : null;
}

function formatCnjFromDigits(digits: string | null): string | null {
  if (!digits || digits.length !== 20) return null;
  return `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16, 20)}`;
}

function cleanImportField(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

const COURT_BY_CNJ_SEGMENT: Record<string, string> = {
  "8.01": "TJAC", "8.02": "TJAL", "8.03": "TJAP", "8.04": "TJAM", "8.05": "TJBA",
  "8.06": "TJCE", "8.07": "TJDF", "8.08": "TJES", "8.09": "TJGO", "8.10": "TJMA",
  "8.11": "TJMT", "8.12": "TJMS", "8.13": "TJMG", "8.14": "TJPA", "8.15": "TJPB",
  "8.16": "TJPR", "8.17": "TJPE", "8.18": "TJPI", "8.19": "TJRJ", "8.20": "TJRN",
  "8.21": "TJRS", "8.22": "TJRO", "8.23": "TJRR", "8.24": "TJSC", "8.25": "TJSE",
  "8.26": "TJSP", "8.27": "TJTO",
};

export function inferCourtFromCnj(digits: string | null): string | null {
  if (!digits || digits.length !== 20) return null;
  const j = digits.slice(13, 14);
  const tr = digits.slice(14, 16);
  const key = `${j}.${tr}`;
  if (COURT_BY_CNJ_SEGMENT[key]) return COURT_BY_CNJ_SEGMENT[key];
  if (j === "5") return `TRT${parseInt(tr, 10)}`;
  if (j === "4") return `TRF${parseInt(tr, 10)}`;
  if (j === "1") return "STF";
  if (j === "2") return "CNJ";
  if (j === "3") return "STJ";
  if (j === "6") return "STM";
  if (j === "7") return "Justiça Eleitoral";
  if (j === "9") return "Justiça Militar Estadual";
  return null;
}

export function inferLegalArea(actionType: string | null, courtDivision: string | null): string | null {
  const text = `${actionType ?? ""} ${courtDivision ?? ""}`.toLowerCase();
  if (/criminal|penal|habeas corpus|j[úu]ri|viol[êe]ncia dom[ée]stica/.test(text)) return "Criminal";
  if (/trabalh/.test(text)) return "Trabalhista";
  if (/fam[íi]lia|infan|idoso|uni[ãa]o est[áa]vel|div[óo]rcio|al[ii]mentos|guarda/.test(text)) return "Família e Sucessões";
  if (/tribut[áa]ri|fiscal|iss |icms|ipva|iptu/.test(text)) return "Tributária";
  if (/fazend|administrat/.test(text)) return "Fazenda Pública";
  if (/previd[êe]nci|inss/.test(text)) return "Previdenciária";
  if (/consumidor/.test(text)) return "Consumidor";
  if (/empresarial|falimentar|recupera[çc][ãa]o judicial/.test(text)) return "Empresarial";
  if (/c[íi]vel|cumprimento|execu[çc][ãa]o|apela[çc][ãa]o|despacho|procedimento comum|juizado especial/.test(text)) return "Cível";
  return null;
}

const PARTY_ROLE_MAP: Record<string, "client" | "active" | "passive" | "third_party" | "representative" | "other"> = {
  client: "client",
  opponent: "passive",
  passive: "passive",
  active: "active",
  lawyer_other: "representative",
  judge: "other",
  third_party: "third_party",
  representative: "representative",
  other: "other",
};

function mapPartyRole(value: unknown): "client" | "active" | "passive" | "third_party" | "representative" | "other" {
  if (typeof value !== "string") return "other";
  return PARTY_ROLE_MAP[value.toLowerCase()] ?? "other";
}

export async function importProcesses(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const payload = await readJson<{ processes?: unknown; source?: unknown }>(request);
  if (!payload.processes || !Array.isArray(payload.processes)) throw new HttpError("Envie um array 'processes' no corpo da requisição.", 422);
  const sourceTag = cleanImportField(payload.source, 50) ?? "import";
  const raw = payload.processes as unknown[];
  if (raw.length > 5000) throw new HttpError("Importação máxima: 5000 processos por chamada.", 422);
  const now = new Date().toISOString();
  const seenCnj = new Set<string>();
  const statements = [];
  const previewSample: Array<{ title: string; cnj: string | null }> = [];
  let imported = 0;
  let skippedNoTitle = 0;
  let skippedDupPayload = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as ImportProcessPayload;
    const title = cleanImportField(row.title, 500);
    if (!title) { skippedNoTitle++; continue; }
    const cnjDigits = normalizeCnjDigits(row.cnjNumber ?? null);
    if (cnjDigits && seenCnj.has(cnjDigits)) { skippedDupPayload++; continue; }
    if (cnjDigits) seenCnj.add(cnjDigits);
    const id = crypto.randomUUID();
    const seqOut = String(imported + 1).padStart(5, "0");
    const internalCode = `${sourceTag.toUpperCase().slice(0, 6)}-${seqOut}`;
    const status: "active" | "closed" | "archived" = row.status === "closed" ? "closed" : row.status === "archived" ? "archived" : "active";
    const parties = row.parties && Array.isArray(row.parties) ? row.parties.filter((p) => p && typeof p === "object" && typeof p.name === "string").slice(0, 50) : null;
    const tags = row.tags && Array.isArray(row.tags) ? row.tags.filter((t) => t && typeof t === "object").slice(0, 50) : null;
    const internalNotesParts = [cleanImportField(row.internalNotes, 4000), `Importado via ${sourceTag} em ${now.slice(0, 10)}`].filter(Boolean);
    const actionTypeClean = cleanImportField(row.actionType, 180);
    const courtDivisionClean = cleanImportField(row.courtDivision, 300);
    const inferredCourt = inferCourtFromCnj(cnjDigits);
    const inferredLegalArea = cleanImportField(row.legalArea, 120) ?? inferLegalArea(actionTypeClean, courtDivisionClean);
    statements.push(env.DB.prepare(`INSERT OR IGNORE INTO legal_processes (id, internal_code, normalized_cnj, cnj_number, title, nature, legal_area, action_type, subject, situation, court, comarca, court_division, instance, distribution_date, notes, internal_notes, tags_json, financial_json, status, parties_json, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 'judicial', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)`)
      .bind(id, internalCode, cnjDigits, cnjDigits ? formatCnjFromDigits(cnjDigits) : cleanImportField(row.cnjNumber, 40),
        title,
        inferredLegalArea,
        actionTypeClean,
        cleanImportField(row.subject, 2000),
        cleanImportField(row.situation, 500),
        inferredCourt,
        cleanImportField(row.comarca, 180),
        courtDivisionClean,
        cleanImportField(row.instance, 20),
        cleanImportField(row.distributionDate, 12),
        cleanImportField(row.notes, 10000),
        internalNotesParts.join("\n"),
        tags && tags.length ? JSON.stringify(tags) : null,
        row.financial && typeof row.financial === "object" ? JSON.stringify(row.financial) : null,
        status,
        parties && parties.length ? JSON.stringify(parties) : null,
        user.id,
        now,
        now));
    if (parties && parties.length) {
      for (const party of parties.slice(0, 50)) {
        const pname = cleanImportField(party.name, 250);
        if (!pname) continue;
        statements.push(env.DB.prepare(`INSERT INTO process_parties (id, process_id, name, role, notes, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`)
          .bind(crypto.randomUUID(), id, pname, mapPartyRole(party.role), party.label ? `Função Astrea: ${party.label}` : null, now));
      }
    }
    imported++;
    if (previewSample.length < 5) previewSample.push({ title, cnj: cnjDigits });
  }
  const BATCH_SIZE = 60;
  let actualImported = 0;
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    const batch = statements.slice(i, i + BATCH_SIZE);
    const results = await env.DB.batch(batch);
    for (const r of results) actualImported += Number(r.meta?.changes ?? 0);
  }
  await audit(env, user, "process.import", "legal_process", null, { source: sourceTag, candidatos: raw.length, pularamSemTitulo: skippedNoTitle, duplicadosNoPayload: skippedDupPayload, inseridos: actualImported });
  let linkedPublications = 0;
  if (actualImported > 0) {
    const linkResult = await env.DB.prepare(`UPDATE judicial_publications SET process_id = (SELECT lp.id FROM legal_processes lp WHERE lp.normalized_cnj = REPLACE(REPLACE(REPLACE(judicial_publications.cnj_number, '.', ''), '-', ''), '/', '')) WHERE process_id IS NULL AND cnj_number IS NOT NULL AND EXISTS (SELECT 1 FROM legal_processes lp2 WHERE lp2.normalized_cnj = REPLACE(REPLACE(REPLACE(judicial_publications.cnj_number, '.', ''), '-', ''), '/', ''))`).run();
    linkedPublications = Number(linkResult.meta?.changes ?? 0);
  }
  return json({ ok: true, candidatos: raw.length, inseridos: actualImported, pularamSemTitulo: skippedNoTitle, duplicadosNoPayload: skippedDupPayload, intimacoesVinculadas: linkedPublications, preview: previewSample });
}

export async function backfillImportedProcesses(env: AppEnv, user: SessionUser): Promise<Response> {
  if (user.role !== "admin") throw new HttpError("Apenas o administrador pode rodar o backfill.", 403);
  const rows = await env.DB.prepare(`
    SELECT lp.id, lp.normalized_cnj AS cnj, lp.parties_json AS partiesJson, lp.action_type AS actionType, lp.court_division AS courtDivision, lp.court AS court, lp.legal_area AS legalArea
    FROM legal_processes lp
    LEFT JOIN process_parties pp ON pp.process_id = lp.id
    WHERE lp.internal_code LIKE 'ASTR-%' AND lp.parties_json IS NOT NULL AND pp.id IS NULL
    GROUP BY lp.id
    LIMIT 600
  `).all<{ id: string; cnj: string | null; partiesJson: string | null; actionType: string | null; courtDivision: string | null; court: string | null; legalArea: string | null }>();
  const now = new Date().toISOString();
  let partiesInserted = 0;
  let processesTouched = 0;
  const statements: Array<ReturnType<typeof env.DB.prepare>> = [];
  for (const row of rows.results ?? []) {
    let parsed: Array<{ name: string; role: string; label?: string }> = [];
    try { const p = JSON.parse(row.partiesJson ?? "[]"); if (Array.isArray(p)) parsed = p; } catch { continue; }
    const courtTarget = row.court ?? inferCourtFromCnj(row.cnj);
    const legalAreaTarget = row.legalArea ?? inferLegalArea(row.actionType, row.courtDivision);
    if ((courtTarget && !row.court) || (legalAreaTarget && !row.legalArea)) {
      statements.push(env.DB.prepare("UPDATE legal_processes SET court = COALESCE(court, ?1), legal_area = COALESCE(legal_area, ?2), updated_at = ?3 WHERE id = ?4").bind(courtTarget, legalAreaTarget, now, row.id));
    }
    for (const party of parsed.slice(0, 50)) {
      const pname = cleanImportField(party.name, 250);
      if (!pname) continue;
      statements.push(env.DB.prepare("INSERT INTO process_parties (id, process_id, name, role, notes, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)")
        .bind(crypto.randomUUID(), row.id, pname, mapPartyRole(party.role), party.label ? `Função Astrea: ${party.label}` : null, now));
      partiesInserted++;
    }
    processesTouched++;
  }
  const BATCH = 60;
  for (let i = 0; i < statements.length; i += BATCH) {
    await env.DB.batch(statements.slice(i, i + BATCH));
  }
  const pendingCheck = await env.DB.prepare(`SELECT COUNT(DISTINCT lp.id) AS pending FROM legal_processes lp LEFT JOIN process_parties pp ON pp.process_id = lp.id WHERE lp.internal_code LIKE 'ASTR-%' AND lp.parties_json IS NOT NULL AND pp.id IS NULL`).first<{ pending: number }>();
  await audit(env, user, "process.import.backfill", "legal_process", null, { processesTouched, partiesInserted, aindaPendentes: Number(pendingCheck?.pending ?? 0) });
  return json({ ok: true, processesTouched, partiesInserted, aindaPendentes: Number(pendingCheck?.pending ?? 0), batchedStatements: statements.length });
}

const REPORT_DETAILS_LIMIT = 40;
const REPORT_PUBLICATION_EXCERPT = 700;

/**
 * GET /api/processes/report/details?processIds=a,b,c — a ficha COMPLETA de cada processo (até 40) para o PDF detalhado:
 * dados, partes, advogados, tarefas (inclusive as excluídas), intimações (com trecho do texto), agenda, processos vinculados e TODAS as movimentações.
 */
export async function processesReportDetails(env: AppEnv, url: URL, viewer?: SessionUser): Promise<Response> {
  const ids = [...new Set((cleanText(url.searchParams.get("processIds"), 6000) ?? "").split(",").map((value) => value.trim()).filter(Boolean))];
  const limited = ids.slice(0, REPORT_DETAILS_LIMIT);
  const items: Array<Record<string, unknown>> = [];
  for (const id of limited) {
    const detail = await loadProcessDetail(env, id, viewer);
    if (!detail) continue;
    const timeline = (detail.timeline as unknown[]) ?? [];
    let fullTimeline = timeline;
    if (timeline.length >= 100) {
      fullTimeline = (await env.DB.prepare("SELECT pt.id, pt.event_type AS eventType, pt.title, pt.description, pt.source, pt.happened_at AS happenedAt, u.name AS createdByName FROM process_timeline pt LEFT JOIN users u ON u.id = pt.created_by WHERE pt.process_id = ?1 ORDER BY pt.happened_at DESC LIMIT 600").bind(id).all()).results ?? timeline;
    }
    const publications = ((detail.publications as Array<Record<string, unknown>>) ?? []).map(({ originalText, ...row }) => ({ ...row, excerpt: typeof originalText === "string" ? originalText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, REPORT_PUBLICATION_EXCERPT) : "" }));
    items.push({ ...detail, publications, timeline: fullTimeline });
  }
  return json({ total: ids.length, shown: items.length, truncated: ids.length > REPORT_DETAILS_LIMIT, items });
}
