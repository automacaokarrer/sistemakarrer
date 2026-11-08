import { digest } from "./auth";
import { HttpError, cleanText, json, readJson } from "./http";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

const DEFAULT_LINK_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_LINK_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
const MANUAL_ACCESS_EXPIRY = "2099-12-31T23:59:59.999Z";
const MAX_ACCESSORY_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ACCESSORY_FILES = 10;
const MAX_ACCESSORY_TOTAL_BYTES = 50 * 1024 * 1024;
const ACCESSORY_FILE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

type AccessoryLinkRow = {
  id: string;
  contactId: string | null;
  companyId: string | null;
  expiresAt: string;
  status: "active" | "revoked";
};

type AccessorySubmissionRow = {
  id: string;
  linkId: string;
  contactId: string | null;
  companyId: string | null;
  status: string;
  clientMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

function tokenValue(): string {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`;
}

function safeFileName(value: string): string {
  const name = value.trim().slice(0, 240).replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^[._-]+|[._-]+$/g, "");
  return name || "documento";
}

async function bufferHash(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function expiryValue(value: unknown): string {
  const now = Date.now();
  const requested = typeof value === "string" && value.trim() ? Date.parse(value) : now + DEFAULT_LINK_LIFETIME_MS;
  if (!Number.isFinite(requested) || requested <= now) throw new HttpError("A validade do link deve estar no futuro.", 422);
  if (requested - now > MAX_LINK_LIFETIME_MS) throw new HttpError("A validade do link não pode ultrapassar 90 dias.", 422);
  return new Date(requested).toISOString();
}

function publicHeaders(request: Request, env: AppEnv): Headers {
  const headers = new Headers();
  const origin = request.headers.get("Origin");
  const allowedOrigin = env.ACCESSORY_PUBLIC_ORIGIN?.trim();
  if (origin && allowedOrigin && origin === allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Vary", "Origin");
  }
  return headers;
}

export function accessoryCorsOptions(request: Request, env: AppEnv): Response {
  return new Response(null, { status: 204, headers: publicHeaders(request, env) });
}

function publicJson(request: Request, env: AppEnv, payload: unknown, init: ResponseInit = {}): Response {
  const headers = publicHeaders(request, env);
  for (const [key, value] of new Headers(init.headers).entries()) headers.set(key, value);
  return json(payload, { ...init, headers });
}

export function accessoryPublicError(request: Request, env: AppEnv, reason: unknown): Response {
  const status = reason instanceof HttpError ? reason.status : 500;
  const message = reason instanceof Error ? reason.message : "Não foi possível processar o envio.";
  return publicJson(request, env, { error: message }, { status });
}

function digitsOnly(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

function validCnpj(value: string): boolean {
  if (value.length !== 14 || /^(\d)\1+$/.test(value)) return false;
  const calculate = (length: number): number => {
    let sum = 0;
    let weight = length - 5;
    for (let index = 0; index < length; index += 1) {
      sum += Number(value[index]) * weight;
      weight -= 1;
      if (weight < 2) weight = 9;
    }
    return (sum * 10) % 11 === 10 ? 0 : (sum * 10) % 11;
  };
  return calculate(12) === Number(value[12]) && calculate(13) === Number(value[13]);
}

function companyLabel(company: { legalName: string; tradeName?: string | null }): string {
  return company.tradeName?.trim() || company.legalName;
}

async function activeLink(env: AppEnv, rawToken: string): Promise<AccessoryLinkRow> {
  const now = new Date().toISOString();
  const token = rawToken.trim();
  const row = token
    ? await env.DB.prepare(`
        SELECT id, contact_id AS contactId, company_id AS companyId, expires_at AS expiresAt, status
        FROM accessory_client_links
        WHERE token_hash = ?1 AND status = 'active' AND expires_at > ?2
      `).bind(await digest(cleanText(token, 240, true)!), now).first<AccessoryLinkRow>()
    : await env.DB.prepare(`
        SELECT id, contact_id AS contactId, company_id AS companyId, expires_at AS expiresAt, status
        FROM accessory_client_links
        WHERE status = 'active'
        ORDER BY created_at DESC LIMIT 1
      `).bind().first<AccessoryLinkRow>();
  if (!row) throw new HttpError("Este link não está disponível ou expirou.", 404);
  return row;
}

export async function listAccessoryCompanies(env: AppEnv): Promise<Response> {
  const result = await env.DB.prepare(`SELECT id, legal_name AS legalName, trade_name AS tradeName,
      cnpj, phone, email, responsible_name AS responsibleName, active,
      created_at AS createdAt, updated_at AS updatedAt
    FROM accessory_companies
    ORDER BY active DESC, COALESCE(trade_name, legal_name) COLLATE NOCASE ASC`).bind().all();
  return json({ companies: (result.results ?? []).map((company) => ({ ...company, active: Boolean(Number((company as { active?: unknown }).active)) })) });
}

export async function createAccessoryCompany(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const body = await readJson<{ legalName?: unknown; tradeName?: unknown; cnpj?: unknown; phone?: unknown; email?: unknown; responsibleName?: unknown }>(request);
  const legalName = cleanText(body.legalName, 180, true)!;
  const tradeName = cleanText(body.tradeName, 180);
  const cnpj = digitsOnly(body.cnpj);
  if (!validCnpj(cnpj)) throw new HttpError("CNPJ inválido.", 422);
  const phone = cleanText(body.phone, 40);
  const email = cleanText(body.email, 180)?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError("E-mail inválido.", 422);
  const responsibleName = cleanText(body.responsibleName, 180);
  const duplicate = await env.DB.prepare("SELECT id FROM accessory_companies WHERE cnpj = ?1").bind(cnpj).first<{ id: string }>();
  if (duplicate) throw new HttpError("Já existe uma Assessoria cadastrada com este CNPJ.", 409);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO accessory_companies
    (id, legal_name, trade_name, cnpj, phone, email, responsible_name, active, created_by, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?9)`)
    .bind(id, legalName, tradeName, cnpj, phone, email, responsibleName, user.id, now).run();
  await audit(env, user, "accessory.company.create", "accessory_company", id, { cnpj });
  return json({ company: { id, legalName, tradeName, cnpj, phone, email, responsibleName, active: true, createdAt: now, updatedAt: now } }, { status: 201 });
}

export async function createAccessoryClientLink(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const body = await readJson<{ contactId?: unknown; expiresAt?: unknown }>(request);
  const contactId = cleanText(body.contactId, 160, true)!;
  const contact = await env.DB.prepare("SELECT id FROM contacts WHERE id = ?1").bind(contactId).first<{ id: string }>();
  if (!contact) throw new HttpError("Cliente não encontrado.", 404);
  const expiresAt = expiryValue(body.expiresAt);
  const rawToken = tokenValue();
  const linkId = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE accessory_client_links SET status = 'revoked', updated_at = ?1 WHERE status = 'active'").bind(now),
    env.DB.prepare(`INSERT INTO accessory_client_links
      (id, contact_id, token_hash, status, expires_at, created_by, created_at, updated_at)
      VALUES (?1, ?2, ?3, 'active', ?4, ?5, ?6, ?6)`)
      .bind(linkId, contactId, await digest(rawToken), expiresAt, user.id, now),
  ]);
  await audit(env, user, "accessory.link.create", "accessory_client_link", linkId, { contactId, expiresAt });
  return json({ linkId, token: rawToken, expiresAt, status: "active" }, { status: 201 });
}

export async function getAccessoryAccess(env: AppEnv): Promise<Response> {
  const row = await env.DB.prepare(`SELECT link.id, link.contact_id AS contactId, link.company_id AS companyId,
      COALESCE(company.trade_name, company.legal_name, contact.name) AS contactName,
      company.legal_name AS companyLegalName, company.trade_name AS companyTradeName, company.cnpj AS companyCnpj,
      company.phone AS companyPhone, company.email AS companyEmail,
      link.expires_at AS expiresAt, link.created_at AS createdAt
    FROM accessory_client_links link
    LEFT JOIN contacts contact ON contact.id = link.contact_id
    LEFT JOIN accessory_companies company ON company.id = link.company_id
    WHERE link.status = 'active'
    ORDER BY link.created_at DESC LIMIT 1`).bind().first<Record<string, unknown>>();
  return json({ active: Boolean(row), access: row ?? null });
}

export async function releaseAccessoryAccess(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const body = await readJson<{ companyId?: unknown; contactId?: unknown }>(request);
  const companyId = cleanText(body.companyId, 160);
  const legacyContactId = cleanText(body.contactId, 160);
  if (!companyId && !legacyContactId) throw new HttpError("Selecione uma Assessoria.", 422);
  if (companyId && legacyContactId) throw new HttpError("Informe somente a Assessoria ou o contato legado.", 422);
  const company = companyId
    ? await env.DB.prepare("SELECT id, legal_name AS legalName, trade_name AS tradeName, cnpj, phone, email FROM accessory_companies WHERE id = ?1 AND active = 1").bind(companyId).first<{ id: string; legalName: string; tradeName: string | null; cnpj: string; phone: string | null; email: string | null }>()
    : null;
  const contact = legacyContactId
    ? await env.DB.prepare("SELECT id, name FROM contacts WHERE id = ?1").bind(legacyContactId).first<{ id: string; name: string | null }>()
    : null;
  if (companyId && !company) throw new HttpError("Assessoria não encontrada ou inativa.", 404);
  if (legacyContactId && !contact) throw new HttpError("Cliente não encontrado.", 404);
  const contactId = contact?.id ?? null;
  const selectedCompanyId = company?.id ?? null;
  const expiresAt = MANUAL_ACCESS_EXPIRY;
  const rawToken = tokenValue();
  const linkId = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE accessory_client_links SET status = 'revoked', updated_at = ?1 WHERE status = 'active'").bind(now),
    env.DB.prepare(`INSERT INTO accessory_client_links
      (id, contact_id, company_id, token_hash, status, expires_at, created_by, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?6, ?7, ?7)`)
      .bind(linkId, contactId, selectedCompanyId, await digest(rawToken), expiresAt, user.id, now),
  ]);
  await audit(env, user, "accessory.access.release", "accessory_client_link", linkId, { companyId: selectedCompanyId, contactId, expiresAt });
  return json({ active: true, access: {
    id: linkId,
    contactId,
    companyId: selectedCompanyId,
    contactName: company ? companyLabel(company) : contact?.name ?? null,
    companyLegalName: company?.legalName ?? null,
    companyTradeName: company?.tradeName ?? null,
    companyCnpj: company?.cnpj ?? null,
    expiresAt,
    createdAt: now,
  } }, { status: 201 });
}

export async function revokeAccessoryAccess(env: AppEnv, user: SessionUser): Promise<Response> {
  const now = new Date().toISOString();
  const result = await env.DB.prepare("UPDATE accessory_client_links SET status = 'revoked', updated_at = ?1 WHERE status = 'active'").bind(now).run();
  await audit(env, user, "accessory.access.revoke", "accessory_client_link", "active", { count: Number(result.meta?.changes ?? 0) });
  return json({ active: false });
}

export async function getAccessoryIntake(request: Request, env: AppEnv, rawToken: string): Promise<Response> {
  const link = await activeLink(env, rawToken);
  return publicJson(request, env, { ok: true, linkId: link.id, expiresAt: link.expiresAt, submissionAllowed: true });
}

export async function createAccessorySubmission(request: Request, env: AppEnv, rawToken: string): Promise<Response> {
  const link = await activeLink(env, rawToken);
  const body = await readJson<{ idempotencyKey?: unknown; clientMessage?: unknown }>(request);
  const idempotencyKey = cleanText(body.idempotencyKey, 160) ?? crypto.randomUUID();
  const clientMessage = cleanText(body.clientMessage, 4000);
  const existing = await env.DB.prepare(`SELECT id, link_id AS linkId, contact_id AS contactId, company_id AS companyId, status,
      client_message AS clientMessage, created_at AS createdAt, updated_at AS updatedAt
    FROM accessory_submissions WHERE link_id = ?1 AND idempotency_key = ?2`)
    .bind(link.id, idempotencyKey).first<AccessorySubmissionRow>();
  if (existing) return publicJson(request, env, { submission: existing, deduplicated: true });

  const submissionId = crypto.randomUUID();
  const cardId = crypto.randomUUID();
  const company = link.companyId
    ? await env.DB.prepare("SELECT legal_name AS legalName, trade_name AS tradeName FROM accessory_companies WHERE id = ?1").bind(link.companyId).first<{ legalName: string; tradeName: string | null }>()
    : null;
  const contact = link.contactId
    ? await env.DB.prepare("SELECT name FROM contacts WHERE id = ?1").bind(link.contactId).first<{ name: string | null }>()
    : null;
  const ownerName = company ? companyLabel(company) : contact?.name;
  const cardTitle = ownerName ? `Documentos de ${ownerName}` : "Documentos recebidos";
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO accessory_submissions
      (id, link_id, contact_id, company_id, status, idempotency_key, client_message, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, 'received', ?5, ?6, ?7, ?7)`)
      .bind(submissionId, link.id, link.contactId, link.companyId, idempotencyKey, clientMessage, now),
    env.DB.prepare("UPDATE accessory_client_links SET last_used_at = ?1, updated_at = ?1 WHERE id = ?2")
      .bind(now, link.id),
    env.DB.prepare(`INSERT INTO accessory_process_cards
      (id, submission_id, contact_id, company_id, status, title, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, 'received', ?5, ?6, ?6)`)
      .bind(cardId, submissionId, link.contactId, link.companyId, cardTitle, now),
  ]);
  await audit(env, null, "accessory.submission.received", "accessory_submission", submissionId, { linkId: link.id });
  return publicJson(request, env, {
    submission: { id: submissionId, linkId: link.id, contactId: link.contactId, companyId: link.companyId, cardId, status: "received", clientMessage, createdAt: now, updatedAt: now },
    deduplicated: false,
  }, { status: 201 });
}

export async function uploadAccessoryFile(request: Request, env: AppEnv, rawToken: string): Promise<Response> {
  const link = await activeLink(env, rawToken);
  const form = await request.formData();
  const submissionId = cleanText(form.get("submissionId"), 160, true)!;
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new HttpError("Selecione um arquivo vÃ¡lido.", 422);
  if (!ACCESSORY_FILE_TYPES.has(file.type.toLowerCase())) throw new HttpError("Envie somente PDF, JPG, PNG, WebP ou imagem HEIC.", 422);
  if (file.size > MAX_ACCESSORY_FILE_BYTES) throw new HttpError("Cada arquivo deve ter no mÃ¡ximo 10 MB.", 413);

  const submission = await env.DB.prepare("SELECT id FROM accessory_submissions WHERE id = ?1 AND link_id = ?2")
    .bind(submissionId, link.id).first<{ id: string }>();
  if (!submission) throw new HttpError("Envio nÃ£o encontrado para este link.", 404);
  const totals = await env.DB.prepare("SELECT COUNT(*) AS fileCount, COALESCE(SUM(file_size), 0) AS totalBytes FROM accessory_submission_files WHERE submission_id = ?1 AND status <> 'failed'")
    .bind(submissionId).first<{ fileCount: number; totalBytes: number }>();
  if ((totals?.fileCount ?? 0) >= MAX_ACCESSORY_FILES) throw new HttpError("Este envio jÃ¡ atingiu o limite de 10 arquivos.", 413);
  if ((totals?.totalBytes ?? 0) + file.size > MAX_ACCESSORY_TOTAL_BYTES) throw new HttpError("O envio nÃ£o pode ultrapassar 50 MB no total.", 413);

  const buffer = await file.arrayBuffer();
  const sha256 = await bufferHash(buffer);
  const duplicate = await env.DB.prepare(`SELECT id, original_name AS originalName, mime_type AS mimeType, file_size AS fileSize,
      storage_key AS storageKey, status FROM accessory_submission_files
    WHERE submission_id = ?1 AND sha256 = ?2 AND status <> 'failed'`).bind(submissionId, sha256).first<{
      id: string; originalName: string; mimeType: string; fileSize: number; storageKey: string; status: string;
    }>();
  if (duplicate) return publicJson(request, env, { file: duplicate, deduplicated: true });

  const fileId = crypto.randomUUID();
  const originalName = safeFileName(file.name || "documento");
  const ownerId = link.companyId ?? link.contactId ?? "unknown";
  const storageKey = `accessory-intake/${ownerId}/${submissionId}/${fileId}-${originalName}`;
  const now = new Date().toISOString();
  await env.MEDIA.put(storageKey, buffer, {
    httpMetadata: { contentType: file.type },
    customMetadata: { accessorySubmissionId: submissionId, accessoryOwnerId: ownerId, originalName },
  });
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO accessory_submission_files
        (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'stored', ?8, ?8)`)
        .bind(fileId, submissionId, storageKey, originalName, file.type, file.size, sha256, now),
      env.DB.prepare("UPDATE accessory_submissions SET updated_at = ?1 WHERE id = ?2")
        .bind(now, submissionId),
      env.DB.prepare(`INSERT OR IGNORE INTO accessory_card_files (card_id, file_id)
        SELECT id, ?1 FROM accessory_process_cards WHERE submission_id = ?2`)
        .bind(fileId, submissionId),
      env.DB.prepare("UPDATE accessory_process_cards SET updated_at = ?1 WHERE submission_id = ?2")
        .bind(now, submissionId),
    ]);
  } catch (reason) {
    await env.MEDIA.delete(storageKey).catch(() => undefined);
    throw reason;
  }
  await audit(env, null, "accessory.file.received", "accessory_submission_file", fileId, { submissionId, mimeType: file.type, fileSize: file.size });
  return publicJson(request, env, {
    file: { id: fileId, submissionId, originalName, mimeType: file.type, fileSize: file.size, status: "stored" },
    deduplicated: false,
  }, { status: 201 });
}

export async function listAccessoryProcessCards(env: AppEnv, url: URL): Promise<Response> {
  const requestedLimit = Number(url.searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100) : 50;
  const result = await env.DB.prepare(`SELECT card.id, card.submission_id AS submissionId, card.contact_id AS contactId,
      card.company_id AS companyId, COALESCE(company.trade_name, company.legal_name, contact.name) AS contactName,
      company.cnpj AS companyCnpj, card.process_id AS processId, card.status, card.title, card.normalized_cnj AS normalizedCnj,
      card.error_message AS errorMessage, card.created_at AS createdAt, card.updated_at AS updatedAt,
      (SELECT COUNT(*) FROM accessory_card_files cf WHERE cf.card_id = card.id) AS fileCount,
      (SELECT COUNT(*) FROM accessory_extracted_fields ef WHERE ef.card_id = card.id) AS extractedFieldCount
    FROM accessory_process_cards card
    LEFT JOIN contacts contact ON contact.id = card.contact_id
    LEFT JOIN accessory_companies company ON company.id = card.company_id
    WHERE card.status <> 'registered_and_moved'
    ORDER BY card.updated_at DESC, card.id DESC
    LIMIT ?1`).bind(limit).all();
  return json({ cards: result.results ?? [] });
}

export async function getAccessoryProcessCard(env: AppEnv, cardId: string): Promise<Response> {
  const card = await env.DB.prepare(`SELECT card.id, card.submission_id AS submissionId, card.contact_id AS contactId,
      card.company_id AS companyId, COALESCE(company.trade_name, company.legal_name, contact.name) AS contactName,
      COALESCE(company.phone, contact.phone) AS contactPhone, COALESCE(company.email, contact.email) AS contactEmail,
      company.legal_name AS companyLegalName, company.trade_name AS companyTradeName, company.cnpj AS companyCnpj,
      card.process_id AS processId, card.status, card.title, card.normalized_cnj AS normalizedCnj,
      card.error_message AS errorMessage, card.created_at AS createdAt, card.updated_at AS updatedAt
    FROM accessory_process_cards card
    LEFT JOIN contacts contact ON contact.id = card.contact_id
    LEFT JOIN accessory_companies company ON company.id = card.company_id
    WHERE card.id = ?1`).bind(cardId).first<Record<string, unknown>>();
  if (!card) throw new HttpError("Card de Assessoria não encontrado.", 404);
  const files = await env.DB.prepare(`SELECT file.id, file.original_name AS originalName, file.mime_type AS mimeType,
      file.file_size AS fileSize, file.status, file.error_message AS errorMessage, file.created_at AS createdAt
    FROM accessory_card_files link
    JOIN accessory_submission_files file ON file.id = link.file_id
    WHERE link.card_id = ?1 ORDER BY file.created_at ASC`).bind(cardId).all();
  const extractedFields = await env.DB.prepare(`SELECT id, field_key AS fieldKey, raw_value AS rawValue,
      normalized_value AS normalizedValue, confidence, review_status AS reviewStatus, source_file_id AS sourceFileId,
      source_page AS sourcePage, source_snippet AS sourceSnippet, parser_version AS parserVersion,
      created_at AS createdAt, updated_at AS updatedAt
    FROM accessory_extracted_fields WHERE card_id = ?1 ORDER BY field_key ASC`).bind(cardId).all();
  return json({ card: { ...card, files: files.results ?? [], extractedFields: extractedFields.results ?? [] } });
}

export async function registerAccessoryProcessCard(request: Request, env: AppEnv, user: SessionUser, cardId: string): Promise<Response> {
  const body = await readJson<{ processId?: unknown }>(request);
  const processId = cleanText(body.processId, 160, true)!;
  const process = await env.DB.prepare("SELECT id FROM legal_processes WHERE id = ?1").bind(processId).first<{ id: string }>();
  if (!process) throw new HttpError("Processo não encontrado.", 404);
  const card = await env.DB.prepare("SELECT id, status FROM accessory_process_cards WHERE id = ?1").bind(cardId).first<{ id: string; status: string }>();
  if (!card) throw new HttpError("Card de Assessoria não encontrado.", 404);
  if (card.status === "registered_and_moved") return json({ ok: true, cardId, processId, alreadyRegistered: true });
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE accessory_process_cards SET process_id = ?1, status = 'registered_and_moved', updated_at = ?2 WHERE id = ?3")
      .bind(processId, now, cardId),
    env.DB.prepare("UPDATE accessory_submissions SET status = 'registered_and_moved', updated_at = ?1 WHERE id = (SELECT submission_id FROM accessory_process_cards WHERE id = ?2)")
      .bind(now, cardId),
  ]);
  await audit(env, user, "accessory.card.registered", "accessory_process_card", cardId, { processId });
  return json({ ok: true, cardId, processId, alreadyRegistered: false });
}
