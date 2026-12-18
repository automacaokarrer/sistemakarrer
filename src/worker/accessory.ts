import { digest } from "./auth";
import { HttpError, cleanText, json, readJson } from "./http";
import { audit, getMedia } from "./repository";
import { organizeCardFilesInDrive } from "./accessory-drive";
import type { AppEnv, SessionUser } from "./types";

const DEFAULT_LINK_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_LINK_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
const MANUAL_ACCESS_EXPIRY = "2099-12-31T23:59:59.999Z";
const MAX_ACCESSORY_FILE_BYTES = 95 * 1024 * 1024;
const MAX_ACCESSORY_FILES = 20;
const MAX_ACCESSORY_TOTAL_BYTES = 200 * 1024 * 1024;
const ACCESSORY_FILE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

/**
 * Confere o arquivo pelos PRIMEIROS BYTES, não pelo tipo que o navegador declara — esse o remetente escolhe.
 * Sem isso, qualquer conteúdo entrava rotulado como "application/pdf" e ia parar no Drive do escritório.
 */
function realFileType(buffer: ArrayBuffer): "pdf" | "jpeg" | "png" | "webp" | "heic" | null {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16));
  const starts = (...expected: number[]) => expected.every((byte, index) => bytes[index] === byte);
  if (starts(0x25, 0x50, 0x44, 0x46)) return "pdf";                 // %PDF
  if (starts(0xff, 0xd8, 0xff)) return "jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  // RIFF....WEBP e ....ftypheic/heix/hevc: a marca fica depois dos 4 primeiros bytes.
  const tag = (at: number, text: string) => text.split("").every((char, index) => bytes[at + index] === char.charCodeAt(0));
  if (tag(0, "RIFF") && tag(8, "WEBP")) return "webp";
  if (tag(4, "ftyp") && ["heic", "heix", "hevc", "heim", "heis", "hevm", "mif1", "msf1"].some((brand) => tag(8, brand))) return "heic";
  return null;
}
const TYPE_BY_BRAND: Record<string, string[]> = {
  pdf: ["application/pdf"], jpeg: ["image/jpeg"], png: ["image/png"], webp: ["image/webp"], heic: ["image/heic", "image/heif"],
};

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
  const result = await env.DB.prepare(`SELECT link.id, link.contact_id AS contactId, link.company_id AS companyId,
      COALESCE(company.trade_name, company.legal_name, contact.name) AS contactName,
      company.legal_name AS companyLegalName, company.trade_name AS companyTradeName, company.cnpj AS companyCnpj,
      company.phone AS companyPhone, company.email AS companyEmail,
      link.expires_at AS expiresAt, link.created_at AS createdAt
    FROM accessory_client_links link
    LEFT JOIN contacts contact ON contact.id = link.contact_id
    LEFT JOIN accessory_companies company ON company.id = link.company_id
    WHERE link.status = 'active'
    ORDER BY link.created_at DESC`).all<Record<string, unknown>>();
  const links = result.results;
  const latest = links[0] ?? null;
  // Mantém o campo "access" para compatibilidade com a UI atual que lida com "um só" link.
  // "links" é a lista completa dos ativos em paralelo (Assessorias e clientes diferentes).
  return json({ active: links.length > 0, access: latest, links });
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
  // Múltiplos links ativos em paralelo: só revoga o link prévio da MESMA empresa/contato (evita
  // duplicatas), mas mantém ativos os links de outras empresas/clientes.
  const revokeCondition = selectedCompanyId
    ? "status = 'active' AND company_id = ?1"
    : contactId ? "status = 'active' AND contact_id = ?1 AND company_id IS NULL"
    : "0";
  const revokeBinding = selectedCompanyId ?? contactId ?? "";
  await env.DB.batch([
    env.DB.prepare(`UPDATE accessory_client_links SET status = 'revoked', updated_at = '${now}' WHERE ${revokeCondition}`).bind(revokeBinding),
    env.DB.prepare(`INSERT INTO accessory_client_links
      (id, contact_id, company_id, token_hash, status, expires_at, created_by, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?6, ?7, ?7)`)
      .bind(linkId, contactId, selectedCompanyId, await digest(rawToken), expiresAt, user.id, now),
  ]);
  await audit(env, user, "accessory.access.release", "accessory_client_link", linkId, { companyId: selectedCompanyId, contactId, expiresAt });
  // O token raw só é retornado UMA VEZ, aqui, pois só o hash é persistido. Se perdido,
  // precisa revogar o link e gerar outro — a UI deve mostrar e permitir copiar imediatamente.
  const publicOrigin = env.ACCESSORY_PUBLIC_ORIGIN?.replace(/\/$/, "") ?? "";
  const intakeUrl = publicOrigin ? `${publicOrigin}/intake/${rawToken}` : null;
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
    token: rawToken,
    intakeUrl,
  } }, { status: 201 });
}

export async function revokeAccessoryAccess(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const body = await readJson<{ linkId?: unknown }>(request).catch(() => ({} as { linkId?: unknown }));
  const linkId = cleanText(body.linkId, 160);
  const now = new Date().toISOString();
  const query = linkId
    ? "UPDATE accessory_client_links SET status = 'revoked', updated_at = ?1 WHERE status = 'active' AND id = ?2"
    : "UPDATE accessory_client_links SET status = 'revoked', updated_at = ?1 WHERE status = 'active'";
  const stmt = linkId ? env.DB.prepare(query).bind(now, linkId) : env.DB.prepare(query).bind(now);
  const result = await stmt.run();
  await audit(env, user, "accessory.access.revoke", "accessory_client_link", linkId ?? "all-active", { count: Number(result.meta?.changes ?? 0) });
  return json({ active: false, revokedCount: Number(result.meta?.changes ?? 0) });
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

export async function uploadAccessoryFile(request: Request, env: AppEnv, rawToken: string, ctx?: ExecutionContext): Promise<Response> {
  const link = await activeLink(env, rawToken);
  const form = await request.formData();
  const submissionId = cleanText(form.get("submissionId"), 160, true)!;
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new HttpError("Selecione um arquivo vÃ¡lido.", 422);
  if (!ACCESSORY_FILE_TYPES.has(file.type.toLowerCase())) throw new HttpError("Envie somente PDF, JPG, PNG, WebP ou imagem HEIC.", 422);
  if (file.size > MAX_ACCESSORY_FILE_BYTES) throw new HttpError(`Cada arquivo deve ter no máximo ${MAX_ACCESSORY_FILE_BYTES / 1024 / 1024} MB.`, 413);

  const submission = await env.DB.prepare("SELECT id FROM accessory_submissions WHERE id = ?1 AND link_id = ?2")
    .bind(submissionId, link.id).first<{ id: string }>();
  if (!submission) throw new HttpError("Envio não encontrado para este link.", 404);
  const totals = await env.DB.prepare("SELECT COUNT(*) AS fileCount, COALESCE(SUM(file_size), 0) AS totalBytes FROM accessory_submission_files WHERE submission_id = ?1 AND status <> 'failed'")
    .bind(submissionId).first<{ fileCount: number; totalBytes: number }>();
  if ((totals?.fileCount ?? 0) >= MAX_ACCESSORY_FILES) throw new HttpError(`Este envio já atingiu o limite de ${MAX_ACCESSORY_FILES} arquivos.`, 413);
  if ((totals?.totalBytes ?? 0) + file.size > MAX_ACCESSORY_TOTAL_BYTES) throw new HttpError(`O envio não pode ultrapassar ${MAX_ACCESSORY_TOTAL_BYTES / 1024 / 1024} MB no total.`, 413);

  const buffer = await file.arrayBuffer();
  // O tipo declarado já passou pelo filtro acima; agora o conteúdo precisa provar que é aquilo mesmo.
  const brand = realFileType(buffer);
  if (!brand) throw new HttpError("Este arquivo não é um PDF nem uma imagem válida. Envie o documento original, em PDF, JPG, PNG, WebP ou HEIC.", 422);
  if (!TYPE_BY_BRAND[brand].includes(file.type.toLowerCase())) {
    throw new HttpError(`O arquivo foi enviado como ${file.type || "tipo desconhecido"}, mas o conteúdo é ${brand.toUpperCase()}. Envie o documento sem renomear a extensão.`, 422);
  }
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
  // Dispara extração em background. Fica isolada para falha não derrubar o upload.
  if (ctx) {
    ctx.waitUntil((async () => {
      try {
        const { extractSubmission } = await import("./accessory-extract");
        await extractSubmission(env, submissionId);
      } catch (reason) {
        try {
          await env.DB.prepare(`INSERT INTO api_hub_events (id, source, event_type, instance_ref, status, detail)
            VALUES (?1, 'accessory', 'accessory.extract', ?2, 'error', ?3)`)
            .bind(crypto.randomUUID(), submissionId, reason instanceof Error ? reason.message.slice(0, 500) : "Falha desconhecida na extração.").run();
        } catch {
          // Monitor opcional.
        }
      }
      // Arquiva no Drive (Assessoria / mês / cliente). Roda mesmo se a extração falhou: o documento não pode ficar só no R2.
      try {
        const { syncAccessoryFilesToDrive } = await import("./accessory-drive");
        await syncAccessoryFilesToDrive(env, submissionId);
      } catch {
        // syncAccessoryFilesToDrive já registra o erro por arquivo; o agendador tenta de novo.
      }
    })());
  }
  return publicJson(request, env, {
    file: { id: fileId, submissionId, originalName, mimeType: file.type, fileSize: file.size, status: "stored" },
    deduplicated: false,
  }, { status: 201 });
}

// Endpoint interno para reprocessar manualmente um submission (admin).
export async function reextractAccessorySubmission(env: AppEnv, submissionId: string, ctx?: ExecutionContext): Promise<Response> {
  const submission = await env.DB.prepare("SELECT id FROM accessory_submissions WHERE id = ?1").bind(submissionId).first<{ id: string }>();
  if (!submission) throw new HttpError("Submission não encontrada.", 404);
  const run = async () => {
    const { extractSubmission } = await import("./accessory-extract");
    await extractSubmission(env, submissionId);
    const { syncAccessoryFilesToDrive } = await import("./accessory-drive");
    await syncAccessoryFilesToDrive(env, submissionId);
  };
  if (ctx) ctx.waitUntil(run().catch(() => undefined));
  else await run();
  return json({ ok: true, submissionId, status: "processing" }, { status: 202 });
}

export async function listAccessoryProcessCards(env: AppEnv, url: URL): Promise<Response> {
  const requestedLimit = Number(url.searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100) : 50;
  const result = await env.DB.prepare(`SELECT card.id, card.submission_id AS submissionId, card.contact_id AS contactId,
      card.company_id AS companyId, COALESCE(company.trade_name, company.legal_name, contact.name) AS contactName,
      company.cnpj AS companyCnpj, card.process_id AS processId, card.status, card.title, card.normalized_cnj AS normalizedCnj,
      card.error_message AS errorMessage, card.created_at AS createdAt, card.updated_at AS updatedAt,
      (SELECT COUNT(*) FROM accessory_card_files cf WHERE cf.card_id = card.id) AS fileCount,
      (SELECT COUNT(*) FROM accessory_extracted_fields ef WHERE ef.card_id = card.id) AS extractedFieldCount,
      -- O que o card precisa mostrar sem ter de ser aberto: de quem e, o que e, o prazo e se ha ponto a conferir.
      (SELECT COALESCE(NULLIF(TRIM(ef.normalized_value), ''), NULLIF(TRIM(ef.raw_value), '')) FROM accessory_extracted_fields ef
        WHERE ef.card_id = card.id AND ef.field_key = 'parte_nome') AS clientName,
      (SELECT COALESCE(NULLIF(TRIM(ef.normalized_value), ''), NULLIF(TRIM(ef.raw_value), '')) FROM accessory_extracted_fields ef
        WHERE ef.card_id = card.id AND ef.field_key = 'tipo_documento') AS documentType,
      (SELECT COALESCE(NULLIF(TRIM(ef.normalized_value), ''), NULLIF(TRIM(ef.raw_value), '')) FROM accessory_extracted_fields ef
        WHERE ef.card_id = card.id AND ef.field_key = 'prazo') AS deadline,
      (SELECT COALESCE(NULLIF(TRIM(ef.normalized_value), ''), NULLIF(TRIM(ef.raw_value), '')) FROM accessory_extracted_fields ef
        WHERE ef.card_id = card.id AND ef.field_key = 'validacao_alertas') AS pointsToCheck,
      (SELECT COUNT(*) FROM accessory_submission_files f WHERE f.submission_id = card.submission_id
        AND f.status = 'stored' AND f.mime_type = 'application/pdf' AND f.pages_ready = 0
        AND COALESCE(f.drive_sync_error, '') <> 'Arquivo ausente no armazenamento.') AS unpreparedFiles,
      (SELECT COUNT(*) FROM accessory_submission_files f WHERE f.submission_id = card.submission_id
        AND f.status = 'stored' AND f.drive_file_id IS NOT NULL) AS filesInDrive,
      (SELECT r.status FROM accessory_analysis_runs r WHERE r.submission_id = card.submission_id
        ORDER BY r.started_at DESC LIMIT 1) AS analysisStatus,
      card.needs_attention AS needsAttention
    FROM accessory_process_cards card
    LEFT JOIN contacts contact ON contact.id = card.contact_id
    LEFT JOIN accessory_companies company ON company.id = card.company_id
    -- Card ja cadastrado some da lista, MENOS quando chega documento novo nele (needs_attention): uma intimacao
    -- nova de um processo antigo nao pode ficar invisivel.
    WHERE (card.status <> 'registered_and_moved' OR card.needs_attention = 1)
    ORDER BY card.needs_attention DESC, card.updated_at DESC, card.id DESC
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
      file.file_size AS fileSize, file.status, file.error_message AS errorMessage, file.created_at AS createdAt,
      file.drive_web_url AS driveWebUrl, file.drive_folder_id AS driveFolderId, file.drive_sync_status AS driveSyncStatus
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

/** Entrega o arquivo recebido da Assessoria à equipe (visualizar ou baixar) com o nome original; fica restrito a quem tem acesso à Assessoria. */
export async function getAccessoryFile(env: AppEnv, fileId: string, url: URL): Promise<Response> {
  const file = await env.DB.prepare("SELECT storage_key AS storageKey, original_name AS originalName FROM accessory_submission_files WHERE id = ?1 AND status = 'stored'")
    .bind(fileId).first<{ storageKey: string; originalName: string }>();
  if (!file) throw new HttpError("Arquivo não encontrado.", 404);
  const target = new URL(url.toString());
  target.searchParams.set("filename", file.originalName);
  return getMedia(env, file.storageKey, target);
}

/** Guarda os arquivos do card na pasta do cliente no Drive. Sem nome informado, usa o cliente extraído do documento. */
export async function organizeAccessoryCardDrive(request: Request, env: AppEnv, user: SessionUser, cardId: string): Promise<Response> {
  const body = await readJson<{ clientName?: unknown }>(request);
  const card = await env.DB.prepare("SELECT id FROM accessory_process_cards WHERE id = ?1").bind(cardId).first<{ id: string }>();
  if (!card) throw new HttpError("Card de Assessoria não encontrado.", 404);
  const typed = cleanText(body.clientName, 120);
  const extracted = typed ? null : await env.DB.prepare(`SELECT COALESCE(NULLIF(TRIM(normalized_value), ''), NULLIF(TRIM(raw_value), '')) AS name
    FROM accessory_extracted_fields WHERE card_id = ?1 AND field_key = 'parte_nome' LIMIT 1`).bind(cardId).first<{ name: string | null }>();
  const clientName = typed ?? extracted?.name ?? null;
  if (!clientName) throw new HttpError("Informe o nome do cliente para criar a pasta.", 422);
  const pending = await env.DB.prepare("SELECT COUNT(*) AS total FROM accessory_card_files link JOIN accessory_submission_files f ON f.id = link.file_id WHERE link.card_id = ?1 AND f.status = 'stored' AND f.drive_file_id IS NULL AND COALESCE(f.drive_sync_error, '') <> 'Arquivo ausente no armazenamento.'").bind(cardId).first<{ total: number }>();
  let result;
  try {
    result = await organizeCardFilesInDrive(env, cardId, clientName);
  } catch (reason) {
    throw new HttpError(reason instanceof Error ? reason.message : "Não foi possível organizar a pasta no Google Drive.", 502);
  }
  await audit(env, user, "accessory.card.drive_folder", "accessory_process_card", cardId, { clientName: result.clientFolder, moved: result.moved });
  return json({ ok: true, clientFolder: result.clientFolder, moved: result.moved, folderId: result.folderId, folderUrl: result.folderId ? `https://drive.google.com/drive/folders/${result.folderId}` : null, waitingUpload: Number(pending?.total ?? 0) });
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

/**
 * Apaga um envio e os arquivos dele. ORDEM IMPORTA: primeiro o banco, só depois o R2.
 *
 * Antes era o contrário, e havia no lote um `DELETE FROM accessory_process_drafts WHERE submission_id`, coluna que
 * NÃO existe (a tabela liga por card_id). Como lote do D1 é transação, o lote inteiro era desfeito DEPOIS de os
 * arquivos já terem sido apagados do R2: em 18/12/2026 isso destruiu 5 documentos de um cliente (envio de 11/11),
 * que ficaram como linhas marcadas 'stored' apontando para nada, e deixou a limpeza de órfãos sem nunca funcionar.
 * A linha era redundante: accessory_process_drafts.card_id já é ON DELETE CASCADE de accessory_process_cards.
 *
 * Com o banco primeiro, uma falha futura deixa arquivo órfão no R2 (recuperável, e a varredura limpa depois) em
 * vez de registro apontando para documento destruído.
 */
async function purgeAccessorySubmission(env: AppEnv, submissionId: string): Promise<{ filesRemoved: number; filesKept: number }> {
  const files = await env.DB.prepare("SELECT storage_key AS storageKey, drive_file_id AS driveFileId FROM accessory_submission_files WHERE submission_id = ?1")
    .bind(submissionId).all<{ storageKey: string | null; driveFileId: string | null }>();
  const rows = files.results ?? [];
  // REGRA DE OURO DA ASSESSORIA: documento do cliente nunca é apagado enquanto não houver SEGUNDA cópia.
  // Sem drive_file_id não há cópia confirmada no Drive, então o envio inteiro fica de pé — apagar só o banco
  // deixaria o arquivo no R2 sem ninguém para encontrá-lo, e apagar os dois perderia o documento.
  // Quem destrava é a sincronização (o cron reprocessa `failed` e `syncing` travado): confirmada a cópia,
  // a varredura seguinte limpa normalmente.
  const semCopia = rows.filter((row) => !row.driveFileId).length;
  if (semCopia > 0) return { filesRemoved: 0, filesKept: semCopia };
  const keys = rows.map((row) => row.storageKey).filter((key): key is string => Boolean(key));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM accessory_submission_files WHERE submission_id = ?1").bind(submissionId),
    env.DB.prepare("DELETE FROM accessory_submissions WHERE id = ?1").bind(submissionId),
  ]);
  let filesRemoved = 0;
  for (const key of keys) {
    await env.MEDIA.delete(key).catch(() => undefined);
    filesRemoved++;
  }
  return { filesRemoved, filesKept: 0 };
}

/**
 * Limpa os envios que ficaram sem card. Envio cujo documento ainda não tem cópia no Drive é PRESERVADO e
 * devolvido em `submissionsKept`, para o administrador ver que existe documento aguardando segunda cópia em vez
 * de a varredura falhar calada. Era isso que faltava: antes ela apagava do R2 sem checar cópia nenhuma.
 */
export async function sweepAccessoryOrphans(env: AppEnv): Promise<{ submissionsRemoved: number; filesRemoved: number; submissionsKept: number; filesKept: number }> {
  const orphans = await env.DB.prepare(`
    SELECT s.id AS id FROM accessory_submissions s
    WHERE NOT EXISTS (SELECT 1 FROM accessory_process_cards c WHERE c.submission_id = s.id)
  `).bind().all<{ id: string }>();
  const result = { submissionsRemoved: 0, filesRemoved: 0, submissionsKept: 0, filesKept: 0 };
  for (const row of orphans.results ?? []) {
    const purge = await purgeAccessorySubmission(env, row.id);
    if (purge.filesKept > 0) { result.submissionsKept++; result.filesKept += purge.filesKept; continue; }
    result.submissionsRemoved++;
    result.filesRemoved += purge.filesRemoved;
  }
  return result;
}

export async function deleteAccessoryProcessCard(env: AppEnv, user: SessionUser, cardId: string): Promise<Response> {
  const card = await env.DB.prepare("SELECT id, submission_id AS submissionId FROM accessory_process_cards WHERE id = ?1").bind(cardId).first<{ id: string; submissionId: string }>();
  if (!card) throw new HttpError("Card de Assessoria não encontrado.", 404);
  const submissionId = card.submissionId;
  const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM accessory_process_cards WHERE submission_id = ?1").bind(submissionId).first<{ n: number }>();
  const isLast = before ? Number(before.n) <= 1 : true;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM accessory_extracted_fields WHERE card_id = ?1").bind(cardId),
    env.DB.prepare("DELETE FROM accessory_card_files WHERE card_id = ?1").bind(cardId),
    env.DB.prepare("DELETE FROM accessory_process_cards WHERE id = ?1").bind(cardId),
  ]);
  // Apagado o card, este envio virou órfão: quem limpa é a varredura, caminho ÚNICO de exclusão. Chamar o purge
  // aqui também fazia o mesmo arquivo ser contado duas vezes (a varredura reprocessava o mesmo envio em seguida).
  const sweep = await sweepAccessoryOrphans(env);
  const aindaExiste = isLast
    ? Boolean(await env.DB.prepare("SELECT 1 FROM accessory_submissions WHERE id = ?1").bind(submissionId).first())
    : true;
  await audit(env, user, "accessory.card.deleted", "accessory_process_card", cardId, { submissionId, filesRemoved: sweep.filesRemoved, filesKept: sweep.filesKept, orphansRemoved: sweep.submissionsRemoved });
  return json({
    ok: true, cardId, submissionId, filesRemoved: sweep.filesRemoved,
    // Era o último card e o envio continua de pé = o documento foi preservado por não ter cópia no Drive.
    submissionRemoved: isLast && !aindaExiste, orphansRemoved: sweep.submissionsRemoved,
    filesKept: sweep.filesKept, submissionsKept: sweep.submissionsKept,
    aviso: sweep.filesKept > 0 ? `${sweep.filesKept} documento(s) foram preservados porque ainda não têm cópia no Google Drive. Eles serão limpos sozinhos assim que a cópia for confirmada.` : null,
  });
}

export async function cleanupAccessoryOrphans(env: AppEnv, user: SessionUser): Promise<Response> {
  const result = await sweepAccessoryOrphans(env);
  await audit(env, user, "accessory.orphans.cleanup", "accessory", "sweep", result);
  return json({ ok: true, ...result });
}

/** Tamanho máximo da imagem de uma página, igual ao da Inicial. */
const MAX_PAGE_IMAGE_BYTES = 2 * 1024 * 1024;

/**
 * Recebe UMA página já preparada pelo navegador de quem envia (texto + imagem), como a Inicial faz.
 * É o que permite ao agente na nuvem ler o documento pelo MCP, sem precisar baixar nada — a sandbox da tarefa
 * não alcança o nosso domínio. Rota pública: o cliente que envia não tem login.
 */
export async function uploadAccessoryPage(request: Request, env: AppEnv, rawToken: string): Promise<Response> {
  const link = await activeLink(env, rawToken);
  const form = await request.formData();
  const fileId = cleanText(form.get("fileId"), 160, true) ?? "";
  const pageNumber = Math.trunc(Number(form.get("pageNumber")));
  const totalPages = Math.trunc(Number(form.get("totalPages")));
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 2_000) throw new HttpError("Número de página inválido.", 422);
  if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > 2_000 || pageNumber > totalPages) throw new HttpError("Total de páginas inválido.", 422);
  // O arquivo precisa ser deste link: ninguém prepara página de envio alheio.
  const file = await env.DB.prepare(`SELECT f.id FROM accessory_submission_files f
    JOIN accessory_submissions s ON s.id = f.submission_id WHERE f.id = ?1 AND s.link_id = ?2`)
    .bind(fileId, link.id).first<{ id: string }>();
  if (!file) throw new HttpError("Arquivo não encontrado para este link.", 404);
  return publicJson(request, env, await savePreparedPage(env, fileId, pageNumber, totalPages, form));
}

/**
 * Preparo RETROATIVO, pela tela do CRM: os documentos recebidos antes de 18/12/2026 chegaram sem páginas
 * preparadas, então o agente não consegue lê-los. Aqui quem prepara é o navegador de quem está logado,
 * com o mesmo pdf.js. Confere permissão em vez de link.
 */
export async function uploadAccessoryPageInternal(request: Request, env: AppEnv, fileId: string): Promise<Response> {
  const form = await request.formData();
  const pageNumber = Math.trunc(Number(form.get("pageNumber")));
  const totalPages = Math.trunc(Number(form.get("totalPages")));
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 2_000) throw new HttpError("Número de página inválido.", 422);
  if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > 2_000 || pageNumber > totalPages) throw new HttpError("Total de páginas inválido.", 422);
  if (!await env.DB.prepare("SELECT 1 FROM accessory_submission_files WHERE id = ?1").bind(fileId).first()) throw new HttpError("Arquivo não encontrado.", 404);
  return json(await savePreparedPage(env, fileId, pageNumber, totalPages, form));
}

/** Arquivos que ainda não foram preparados para a leitura automática. */
export async function listAccessoryUnpreparedFiles(env: AppEnv): Promise<Response> {
  const rows = await env.DB.prepare(`SELECT f.id, f.original_name AS originalName, f.file_size AS fileSize, f.pages
    FROM accessory_submission_files f JOIN accessory_submissions s ON s.id = f.submission_id
    WHERE f.status = 'stored' AND f.mime_type = 'application/pdf' AND f.pages_ready = 0
      AND s.status <> 'registered_and_moved'
      -- Arquivo que a exclusao defeituosa destruiu nao tem como ser preparado: nao existe mais no armazenamento.
      AND COALESCE(f.drive_sync_error, '') <> 'Arquivo ausente no armazenamento.'
    ORDER BY f.created_at LIMIT 50`).all();
  return json({ files: rows.results ?? [] });
}

/** Grava a página e diz se o arquivo ficou pronto. Compartilhado pela rota pública e pela do CRM. */
async function savePreparedPage(env: AppEnv, fileId: string, pageNumber: number, totalPages: number, form: FormData): Promise<Record<string, unknown>> {
  const text = typeof form.get("text") === "string" ? String(form.get("text")).replace(/\u0000/g, "").slice(0, 60_000) : "";
  const image = form.get("image");
  let imageKey: string | null = null;
  if (image && typeof image !== "string") {
    if (image.size > MAX_PAGE_IMAGE_BYTES) throw new HttpError("Imagem da página grande demais (máximo 2 MB).", 413);
    imageKey = `accessory-pages/${fileId}/p${pageNumber}.jpg`;
    await env.MEDIA.put(imageKey, await image.arrayBuffer(), { httpMetadata: { contentType: "image/jpeg" } });
  }
  await env.DB.prepare(`INSERT INTO accessory_submission_pages (file_id, page_number, text, image_key) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(file_id, page_number) DO UPDATE SET text = excluded.text, image_key = excluded.image_key`)
    .bind(fileId, pageNumber, text, imageKey).run();
  // pages_ready = 1 só quando TODAS as páginas chegaram: é o que libera a análise.
  const done = await env.DB.prepare("SELECT COUNT(*) AS n FROM accessory_submission_pages WHERE file_id = ?1").bind(fileId).first<{ n: number }>();
  const ready = Number(done?.n ?? 0) >= totalPages ? 1 : 0;
  await env.DB.prepare("UPDATE accessory_submission_files SET pages = ?1, pages_ready = ?2, updated_at = ?3 WHERE id = ?4")
    .bind(totalPages, ready, new Date().toISOString(), fileId).run();
  return { ok: true, page: pageNumber, preparadas: Number(done?.n ?? 0), total: totalPages, pronto: ready === 1 };
}
