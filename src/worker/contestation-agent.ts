import { generationState, type GenerationProgress } from "../shared/generation";
// Agente de contestação e cálculo (Fase 2): casos com os documentos do processo, páginas lidas e os dados extraídos para conferência.
// A tela envia os arquivos; o Claude (pelo conector MCP) lê as páginas e devolve DADOS com a origem de cada um; o advogado confere na tela.

import { caseCost } from "./generation-cost";
import { HttpError, json, readJson } from "./http";
import { base64, cleanPageText, type McpContentBlock } from "./initial-agent";
import {
  ContestationDataError, DOC_TYPES, FIELD_DEFS, MAX_DRAFT_TEXT, normalizeSource, emptyContestationData, fieldDef, mergeFromClaude, missingDocuments, missingFields, normalizeContestationData,
  type ContestationData,
} from "./contestation-data";
import { CLAUDE_SECTIONS, CLAUDE_SECTION_IDS, calcVariables, computeCalcSnapshot, formatFieldValue, isCalcVariable, pickStyle, CALC_VARIABLES } from "./contestation-draft";
import { STYLE_EXAMPLES } from "./contestation-style-examples";
import { evaluateStrategy } from "./contestation-strategy";
import { thesisVariables } from "./contestation-theses-core";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

export { requireInitialAccess as requireContestationAccess } from "./initial-agent";

const MAX_FILES_PER_CASE = 40;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PAGES_PER_FILE = 150;
const MAX_PAGE_IMAGE_BYTES = 2 * 1024 * 1024;

function asHttp<T>(run: () => T): T {
  try { return run(); } catch (reason) {
    if (reason instanceof ContestationDataError) throw new HttpError(reason.message, reason.status);
    throw reason;
  }
}

async function guarded<T>(label: string, run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (reason) {
    if (reason instanceof HttpError) throw reason;
    const message = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    console.error(JSON.stringify({ event: "contestation_agent.failed", label, message, stack: reason instanceof Error ? reason.stack?.split("\n").slice(0, 6).join(" | ") : undefined }));
    throw new HttpError(`${label} (${message.slice(0, 160)})`, 500);
  }
}

function cleanTitle(value: unknown): string {
  const title = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!title) throw new HttpError("Dê um nome ao caso (por exemplo, o nome do autor da ação).", 422);
  if (title.length > 120) throw new HttpError("O nome do caso deve ter no máximo 120 caracteres.", 422);
  return title;
}

interface CaseRow { id: string; title: string; status: string; createdBy: string; createdByName: string | null; createdAt: string; updatedAt: string; readAt: string | null; reviewedAt: string | null; reviewedByName: string | null; generationAt?: string | null; generationByName?: string | null; generationUrl?: string | null; pieceJson?: string | null; pieceAt?: string | null; files: number }

const CASE_SELECT = `SELECT c.id, c.title, c.status, c.created_by AS createdBy, u.name AS createdByName, c.created_at AS createdAt, c.updated_at AS updatedAt, c.read_at AS readAt,
  c.reviewed_at AS reviewedAt, r.name AS reviewedByName, c.generation_requested_at AS generationAt, c.generation_url AS generationUrl, g.name AS generationByName,
  (SELECT COUNT(*) FROM contest_case_files f WHERE f.case_id = c.id) AS files
  FROM contest_cases c LEFT JOIN users u ON u.id = c.created_by LEFT JOIN users r ON r.id = c.reviewed_by LEFT JOIN users g ON g.id = c.generation_requested_by`;

async function loadCase(env: AppEnv, caseId: string): Promise<CaseRow> {
  const row = await env.DB.prepare(`${CASE_SELECT} WHERE c.id = ?1`).bind(caseId).first<CaseRow>();
  if (!row) throw new HttpError("Caso não encontrado.", 404);
  return row;
}

async function loadData(env: AppEnv, caseId: string): Promise<ContestationData> {
  const row = await env.DB.prepare("SELECT data_json AS dataJson FROM contest_cases WHERE id = ?1").bind(caseId).first<{ dataJson: string | null }>();
  if (!row?.dataJson) return emptyContestationData();
  try { return normalizeContestationData(JSON.parse(row.dataJson), { strict: false }); } catch { return emptyContestationData(); }
}

export async function listContestationCases(env: AppEnv): Promise<Response> {
  const rows = await env.DB.prepare(`${CASE_SELECT} ORDER BY c.updated_at DESC LIMIT 200`).all<CaseRow>();
  return json({ cases: rows.results ?? [] });
}

export async function createContestationCase(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ title?: unknown }>(request);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO contest_cases (id, title, created_by) VALUES (?1, ?2, ?3)").bind(id, cleanTitle(input.title), user.id).run();
  await audit(env, user, "contest_case.create", "contest_case", id, {});
  return json(await getContestationCaseData(env, id), { status: 201 });
}

export async function getContestationCaseData(env: AppEnv, caseId: string) {
  const base = await loadCase(env, caseId);
  const files = await env.DB.prepare("SELECT id, file_name AS fileName, mime, size, pages, doc_type AS docType, created_at AS createdAt FROM contest_case_files WHERE case_id = ?1 ORDER BY created_at, id").bind(caseId)
    .all<{ id: string; fileName: string; mime: string; size: number; pages: number; docType: string | null; createdAt: string }>();
  const pageRows = await env.DB.prepare(`SELECT p.file_id AS fileId, p.page_number AS pageNumber, CASE WHEN p.image_key IS NULL THEN 0 ELSE 1 END AS hasImage
    FROM contest_case_pages p JOIN contest_case_files f ON f.id = p.file_id WHERE f.case_id = ?1 ORDER BY p.file_id, p.page_number`).bind(caseId).all<{ fileId: string; pageNumber: number; hasImage: number }>();
  const data = await loadData(env, caseId);
  const stored = await env.DB.prepare("SELECT piece_json AS pieceJson, piece_at AS pieceAt, progress_json AS progressJson FROM contest_cases WHERE id = ?1").bind(caseId).first<{ pieceJson: string | null; pieceAt: string | null; progressJson: string | null }>();
  let progress: GenerationProgress | null = null;
  try { progress = stored?.progressJson ? JSON.parse(stored.progressJson) as GenerationProgress : null; } catch { /* sem andamento */ }
  let piece: import("../shared/piece").Piece | null = null;
  try { piece = stored?.pieceJson ? JSON.parse(stored.pieceJson) : null; } catch { /* peça corrompida: gera de novo */ }
  const fileList = (files.results ?? []).map((file) => ({ ...file, readPages: (pageRows.results ?? []).filter((page) => page.fileId === file.id).length }));
  const cost = await caseCost(env, caseId);
  return {
    ...base,
    piece,
    pieceAt: stored?.pieceAt ?? null,
    cost,
    generation: generationState({ requestedAt: base.generationAt ?? null, pieceAt: stored?.pieceAt ?? null, progress, pagesTotal: fileList.reduce((sum, file) => sum + file.pages, 0) }),
    files: fileList,
    data,
    missingFields: missingFields(data),
    missingDocuments: missingDocuments(fileList.map((file) => file.docType)),
  };
}

export async function getContestationCase(env: AppEnv, caseId: string): Promise<Response> {
  return json(await getContestationCaseData(env, caseId));
}

export async function setContestationCaseStatus(request: Request, env: AppEnv, user: SessionUser, caseId: string): Promise<Response> {
  const input = await readJson<{ status?: unknown; title?: unknown }>(request);
  await loadCase(env, caseId);
  if (input.title !== undefined) await env.DB.prepare("UPDATE contest_cases SET title = ?1, updated_at = datetime('now') WHERE id = ?2").bind(cleanTitle(input.title), caseId).run();
  if (input.status !== undefined) {
    if (input.status !== "draft" && input.status !== "awaiting_read") throw new HttpError("Status inválido.", 422);
    if (input.status === "awaiting_read") {
      const files = await env.DB.prepare("SELECT COUNT(*) AS n FROM contest_case_files WHERE case_id = ?1").bind(caseId).first<{ n: number }>();
      if (!files?.n) throw new HttpError("Envie ao menos um documento antes de pedir a leitura.", 422);
    }
    await env.DB.prepare("UPDATE contest_cases SET status = ?1, updated_at = datetime('now') WHERE id = ?2").bind(input.status, caseId).run();
  }
  await audit(env, user, "contest_case.update", "contest_case", caseId, { status: input.status ?? null });
  return json(await getContestationCaseData(env, caseId));
}

async function deleteR2Prefix(env: AppEnv, prefix: string): Promise<void> {
  const listed = await env.MEDIA.list({ prefix, limit: 1000 });
  if (listed.objects.length) await env.MEDIA.delete(listed.objects.map((object) => object.key));
}

export async function deleteContestationCase(env: AppEnv, user: SessionUser, caseId: string): Promise<Response> {
  await loadCase(env, caseId);
  await deleteR2Prefix(env, `contest/${caseId}/`);
  await env.DB.prepare("DELETE FROM contest_case_pages WHERE file_id IN (SELECT id FROM contest_case_files WHERE case_id = ?1)").bind(caseId).run();
  await env.DB.prepare("DELETE FROM contest_case_files WHERE case_id = ?1").bind(caseId).run();
  await env.DB.prepare("DELETE FROM contest_cases WHERE id = ?1").bind(caseId).run();
  await audit(env, user, "contest_case.delete", "contest_case", caseId, {});
  return json({ ok: true });
}

export function uploadContestationFile(request: Request, env: AppEnv, user: SessionUser, caseId: string, url: URL): Promise<Response> {
  return guarded("Não foi possível gravar o arquivo", () => storeFile(request, env, user, caseId, url));
}

async function storeFile(request: Request, env: AppEnv, user: SessionUser, caseId: string, url: URL): Promise<Response> {
  await loadCase(env, caseId);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!request.body || length <= 0) throw new HttpError("Arquivo não enviado.", 422);
  if (length > MAX_FILE_BYTES) throw new HttpError("Cada arquivo deve ter no máximo 20 MB.", 413);
  const wanted = url.searchParams.get("id") ?? "";
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wanted) ? wanted.toLowerCase() : crypto.randomUUID();
  const existing = await env.DB.prepare("SELECT case_id AS caseId FROM contest_case_files WHERE id = ?1").bind(id).first<{ caseId: string }>();
  if (existing && existing.caseId !== caseId) throw new HttpError("Identificador de arquivo já usado em outro caso.", 409);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM contest_case_files WHERE case_id = ?1").bind(caseId).first<{ n: number }>();
  if (!existing && (count?.n ?? 0) >= MAX_FILES_PER_CASE) throw new HttpError(`Cada caso aceita no máximo ${MAX_FILES_PER_CASE} arquivos.`, 422);
  const fileName = (url.searchParams.get("filename") ?? "").replace(/[\u0000-\u001f\u007f"\\/]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!fileName) throw new HttpError("Informe o nome do arquivo.", 422);
  const mime = (request.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim().toLowerCase();
  if (!["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(mime)) throw new HttpError("Envie PDF, Word (.docx), texto (.txt) ou imagem (JPG, PNG, WEBP).", 415);
  const pages = Math.min(Math.max(Math.trunc(Number(url.searchParams.get("pages") ?? "1")) || 1, 1), MAX_PAGES_PER_FILE);
  const key = `contest/${caseId}/${id}/original`;
  await env.MEDIA.put(key, request.body, { httpMetadata: { contentType: mime }, customMetadata: { uploadedBy: user.id, fileName: encodeURIComponent(fileName) } });
  await env.DB.prepare("INSERT INTO contest_case_files (id, case_id, file_name, mime, size, r2_key, pages) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(id) DO UPDATE SET file_name = excluded.file_name, mime = excluded.mime, size = excluded.size, r2_key = excluded.r2_key, pages = excluded.pages")
    .bind(id, caseId, fileName, mime, length, key, pages).run();
  await env.DB.prepare("UPDATE contest_cases SET status = 'draft', updated_at = datetime('now') WHERE id = ?1 AND status = 'awaiting_read'").bind(caseId).run();
  await audit(env, user, "contest_case.file_upload", "contest_case", caseId, { fileId: id, mime, size: length, pages });
  return json({ id, fileName, mime, size: length, pages }, { status: 201 });
}

export function uploadContestationPage(request: Request, env: AppEnv, caseId: string, fileId: string, pageNumber: number): Promise<Response> {
  return guarded(`Não foi possível gravar a página ${pageNumber}`, () => storePage(request, env, caseId, fileId, pageNumber));
}

async function storePage(request: Request, env: AppEnv, caseId: string, fileId: string, pageNumber: number): Promise<Response> {
  const file = await env.DB.prepare("SELECT id, pages FROM contest_case_files WHERE id = ?1 AND case_id = ?2").bind(fileId, caseId).first<{ id: string; pages: number }>();
  if (!file) throw new HttpError("Arquivo não encontrado neste caso.", 404);
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > file.pages) throw new HttpError("Página fora do intervalo do arquivo.", 422);
  const form = await request.formData();
  const text = typeof form.get("text") === "string" ? cleanPageText(String(form.get("text"))) : "";
  const image = form.get("image");
  let imageKey: string | null = null;
  if (image && typeof image !== "string") {
    if (image.size > MAX_PAGE_IMAGE_BYTES) throw new HttpError("Imagem da página grande demais (máximo 2 MB).", 413);
    imageKey = `contest/${caseId}/${fileId}/p${pageNumber}.jpg`;
    await env.MEDIA.put(imageKey, await image.arrayBuffer(), { httpMetadata: { contentType: "image/jpeg" } });
  }
  await env.DB.prepare("INSERT INTO contest_case_pages (file_id, page_number, text, image_key) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(file_id, page_number) DO UPDATE SET text = excluded.text, image_key = excluded.image_key")
    .bind(fileId, pageNumber, text, imageKey).run();
  return json({ ok: true, page: pageNumber });
}

export async function deleteContestationFile(env: AppEnv, user: SessionUser, caseId: string, fileId: string): Promise<Response> {
  const file = await env.DB.prepare("SELECT id FROM contest_case_files WHERE id = ?1 AND case_id = ?2").bind(fileId, caseId).first<{ id: string }>();
  if (!file) throw new HttpError("Arquivo não encontrado neste caso.", 404);
  await deleteR2Prefix(env, `contest/${caseId}/${fileId}/`);
  await env.DB.prepare("DELETE FROM contest_case_pages WHERE file_id = ?1").bind(fileId).run();
  await env.DB.prepare("DELETE FROM contest_case_files WHERE id = ?1").bind(fileId).run();
  await audit(env, user, "contest_case.file_delete", "contest_case", caseId, { fileId });
  return json({ ok: true });
}

/** Original do arquivo ou a imagem de uma página (para a tela mostrar a origem de um dado). */
export async function downloadContestationFile(env: AppEnv, caseId: string, fileId: string, page: number | null): Promise<Response> {
  const file = await env.DB.prepare("SELECT r2_key AS key, mime, file_name AS fileName FROM contest_case_files WHERE id = ?1 AND case_id = ?2").bind(fileId, caseId).first<{ key: string; mime: string; fileName: string }>();
  if (!file) throw new HttpError("Arquivo não encontrado neste caso.", 404);
  let key = file.key;
  let mime = file.mime;
  if (page !== null) {
    const row = await env.DB.prepare("SELECT image_key AS key FROM contest_case_pages WHERE file_id = ?1 AND page_number = ?2").bind(fileId, page).first<{ key: string | null }>();
    if (!row?.key) throw new HttpError("Imagem da página não encontrada.", 404);
    key = row.key;
    mime = "image/jpeg";
  }
  const object = await env.MEDIA.get(key);
  if (!object) throw new HttpError("Arquivo indisponível.", 404);
  return new Response(object.body, { headers: { "Content-Type": mime, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}` } });
}

/** Correção feita pela pessoa na tela: valores inválidos são recusados com o nome do campo. Marca os campos mudados como "manual". */
export async function updateContestationData(request: Request, env: AppEnv, user: SessionUser, caseId: string): Promise<Response> {
  await loadCase(env, caseId);
  const input = await readJson<{ data?: unknown; reviewed?: unknown; draftReviewed?: unknown }>(request);
  if (input.data !== undefined) {
    const fileNames = new Map<string, string>();
    const rows = await env.DB.prepare("SELECT id, file_name AS name FROM contest_case_files WHERE case_id = ?1").bind(caseId).all<{ id: string; name: string }>();
    for (const row of rows.results ?? []) fileNames.set(row.id, row.name);
    const next = asHttp(() => normalizeContestationData(input.data, { strict: true, fileName: (id) => fileNames.get(id) ?? null }));
    const current = await loadData(env, caseId);
    // As partes escritas pelo Claude só mudam pelo conector; a tela edita (edits) e revisa. Mudou o texto: a revisão da minuta cai.
    next.draft.claude = current.draft.claude;
    const editsChanged = JSON.stringify(next.draft.edits) !== JSON.stringify(current.draft.edits);
    next.draft.reviewedBy = editsChanged ? null : current.draft.reviewedBy;
    next.draft.reviewedAt = editsChanged ? null : current.draft.reviewedAt;
    for (const [key, entry] of Object.entries(next.fields)) {
      const before = current.fields[key]?.value ?? null;
      if (entry.value !== before) next.fields[key] = { ...entry, manual: true };
      else if (current.fields[key]?.manual) next.fields[key] = { ...entry, manual: true };
    }
    // Mudou campo ou pedido: a conferência reabre e o advogado confirma de novo. Só cálculo/estratégia não reabre.
    const factual = (value: ContestationData) => JSON.stringify([value.fields, value.requests]);
    const reopen = factual(next) !== factual(current);
    await env.DB.prepare(`UPDATE contest_cases SET data_json = ?1${reopen ? ", reviewed_at = NULL, reviewed_by = NULL" : ""}, updated_at = datetime('now') WHERE id = ?2`).bind(JSON.stringify(next), caseId).run();
  }
  if (input.reviewed !== undefined) {
    if (input.reviewed) await env.DB.prepare("UPDATE contest_cases SET reviewed_at = datetime('now'), reviewed_by = ?1, updated_at = datetime('now') WHERE id = ?2").bind(user.id, caseId).run();
    else await env.DB.prepare("UPDATE contest_cases SET reviewed_at = NULL, reviewed_by = NULL, updated_at = datetime('now') WHERE id = ?1").bind(caseId).run();
  }
  if (input.draftReviewed !== undefined) {
    const current = await loadData(env, caseId);
    current.draft.reviewedBy = input.draftReviewed ? user.name : null;
    current.draft.reviewedAt = input.draftReviewed ? new Date().toISOString() : null;
    await env.DB.prepare("UPDATE contest_cases SET data_json = ?1, updated_at = datetime('now') WHERE id = ?2").bind(JSON.stringify(current), caseId).run();
    await audit(env, user, input.draftReviewed ? "contest_case.draft_review" : "contest_case.draft_unreview", "contest_case", caseId, {});
  }
  await audit(env, user, "contest_case.data_update", "contest_case", caseId, { reviewed: input.reviewed ?? null });
  return json(await getContestationCaseData(env, caseId));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Ferramentas do conector MCP
// ---------------------------------------------------------------------------------------------------------------------------------

export async function mcpContestCases(env: AppEnv, args: Record<string, unknown>): Promise<unknown> {
  const onlyPending = args.apenas_pendentes !== false;
  const rows = await env.DB.prepare(`${CASE_SELECT} ${onlyPending ? "WHERE c.status = 'awaiting_read'" : ""} ORDER BY c.updated_at DESC LIMIT 30`).all<CaseRow>();
  const cases = [];
  for (const row of rows.results ?? []) {
    const files = await env.DB.prepare("SELECT id, file_name AS nome, mime, pages AS paginas, doc_type AS tipo FROM contest_case_files WHERE case_id = ?1 ORDER BY created_at, id").bind(row.id).all<{ id: string; nome: string; mime: string; paginas: number; tipo: string | null }>();
    cases.push({ caso_id: row.id, nome: row.title, situacao: row.status === "awaiting_read" ? "aguardando_leitura" : row.status === "read" ? "lido" : "rascunho", dados_ja_conferidos: Boolean(row.reviewedAt), arquivos: files.results ?? [] });
  }
  return { total: cases.length, casos: cases, proximo_passo: "Para cada arquivo, chame contestacao_ler_arquivo (pagina_inicial/quantidade) até ler todas as páginas; depois chame contestacao_salvar_dados." };
}

const TEXT_BATCH = 20, IMAGE_BATCH = 6, ENOUGH_TEXT = 600, MAX_BATCH_CHARS = 60_000;

/** Andamento para a tela: a maior página entregue de cada arquivo durante a geração em curso. */
async function recordProgress(env: AppEnv, caseId: string, fileId: string, fileName: string, lastPage: number): Promise<void> {
  const row = await env.DB.prepare("SELECT generation_requested_at AS requestedAt, progress_json AS progress FROM contest_cases WHERE id = ?1").bind(caseId).first<{ requestedAt: string | null; progress: string | null }>();
  if (!row?.requestedAt) return;
  let progress: GenerationProgress = { files: {}, current: null, lastAt: null };
  try { if (row.progress) progress = JSON.parse(row.progress) as GenerationProgress; } catch { /* recomeça */ }
  progress.files[fileId] = Math.max(progress.files[fileId] ?? 0, lastPage);
  progress.current = fileName;
  progress.lastAt = new Date().toISOString();
  await env.DB.prepare("UPDATE contest_cases SET progress_json = ?1 WHERE id = ?2").bind(JSON.stringify(progress), caseId).run();
}

export async function mcpReadContestFile(env: AppEnv, args: Record<string, unknown>): Promise<{ summary: Record<string, unknown>; blocks: McpContentBlock[] }> {
  const caseId = typeof args.caso_id === "string" ? args.caso_id : "";
  const fileId = typeof args.arquivo_id === "string" ? args.arquivo_id : "";
  const file = await env.DB.prepare("SELECT id, file_name AS nome, mime, pages FROM contest_case_files WHERE id = ?1 AND case_id = ?2").bind(fileId, caseId).first<{ id: string; nome: string; mime: string; pages: number }>();
  if (!file) throw new HttpError("Arquivo não encontrado neste caso. Use contestacao_casos para ver os ids.", 404);
  const start = Math.max(1, Math.trunc(Number(args.pagina_inicial ?? 1)) || 1);
  // Página com texto vai sem imagem e em lote grande (até 20 por chamada); imagem só onde não há texto (digitalizada) ou se pedida.
  const forceImage = args.incluir_imagem === true;
  const noImage = args.incluir_imagem === false;
  const asked = Math.min(Math.max(Math.trunc(Number(args.quantidade ?? TEXT_BATCH)) || TEXT_BATCH, 1), TEXT_BATCH);
  const limit = forceImage ? Math.min(asked, IMAGE_BATCH) : TEXT_BATCH;
  const pages = await env.DB.prepare("SELECT page_number AS n, text, image_key AS imageKey FROM contest_case_pages WHERE file_id = ?1 AND page_number >= ?2 AND page_number < ?3 ORDER BY page_number")
    .bind(fileId, start, start + limit).all<{ n: number; text: string; imageKey: string | null }>();
  const blocks: McpContentBlock[] = [];
  const delivered: number[] = [];
  let images = 0, chars = 0, stoppedAt: number | null = null;
  for (const page of pages.results ?? []) {
    const text = page.text.trim();
    const needsImage = Boolean(page.imageKey) && !noImage && (forceImage || text.length < ENOUGH_TEXT);
    if ((needsImage && images >= IMAGE_BATCH) || (delivered.length && chars + text.length > MAX_BATCH_CHARS)) { stoppedAt = page.n; break; }
    delivered.push(page.n);
    chars += text.length;
    blocks.push({ type: "text", text: `--- ${file.nome} · página ${page.n} de ${file.pages} (arquivo_id=${file.id}) ---\n${text ? `Texto da página:\n${text}` : "(sem texto extraível: leia pela imagem)"}` });
    if (needsImage) {
      const object = await env.MEDIA.get(page.imageKey!);
      if (object) { blocks.push({ type: "image", data: base64(await object.arrayBuffer()), mimeType: "image/jpeg" }); images += 1; }
    }
  }
  if (delivered.length) await recordProgress(env, caseId, file.id, file.nome, delivered[delivered.length - 1]).catch(() => undefined);
  const following = stoppedAt ?? start + limit;
  const next = following <= file.pages ? following : null;
  return {
    summary: { caso_id: caseId, arquivo_id: file.id, arquivo: file.nome, total_de_paginas: file.pages, paginas_entregues: delivered, proxima_pagina: next, aviso: delivered.length ? undefined : "Nenhuma página lida disponível neste intervalo (o envio da tela pode não ter terminado)." },
    blocks,
  };
}

/** Converte a entrada em português do Claude (valores em reais) para o formato interno. */
export function contestationFromMcp(args: Record<string, unknown>, fileName: (id: string) => string | null): ContestationData {
  const campos = args.campos && typeof args.campos === "object" ? args.campos as Record<string, unknown> : {};
  const fields: Record<string, unknown> = {};
  const pendencies: string[] = [];
  for (const [key, entry] of Object.entries(campos)) {
    const def = fieldDef(key);
    if (!def) { pendencies.push(`Campo desconhecido ignorado: ${key}.`); continue; }
    const item = entry && typeof entry === "object" ? entry as Record<string, unknown> : { valor: entry };
    let value: unknown = item.valor;
    if (def.type === "money" && typeof value === "number") value = Math.round(value * 100);
    fields[key] = { value, source: { fileId: item.arquivo_id, page: item.pagina } };
  }
  const pedidos = Array.isArray(args.pedidos_do_autor) ? args.pedidos_do_autor as Array<Record<string, unknown>> : [];
  const requests = pedidos.map((item) => ({
    text: item?.texto, valueCents: typeof item?.valor === "number" ? Math.round(item.valor * 100) : null, source: { fileId: item?.arquivo_id, page: item?.pagina },
  }));
  const pend = Array.isArray(args.pendencias) ? args.pendencias : [];
  const data = normalizeContestationData({ fields, requests, pendencies: [...pend] }, { strict: false, fileName });
  data.pendencies = [...new Set([...pendencies, ...data.pendencies])].slice(0, 80);
  return data;
}

export async function mcpSaveContestData(env: AppEnv, user: SessionUser, args: Record<string, unknown>): Promise<unknown> {
  const caseId = typeof args.caso_id === "string" ? args.caso_id : "";
  const base = await loadCase(env, caseId);
  if (base.reviewedAt) throw new HttpError("Os dados deste caso já foram conferidos por um advogado. Peça para reabrir a conferência na página Agentes antes de gravar de novo.", 409);
  const fileRows = await env.DB.prepare("SELECT id, file_name AS name FROM contest_case_files WHERE case_id = ?1").bind(caseId).all<{ id: string; name: string }>();
  const names = new Map((fileRows.results ?? []).map((row) => [row.id, row.name] as const));
  const incoming = contestationFromMcp(args, (id) => names.get(id) ?? null);
  // Origem que aponta para um arquivo que não existe neste caso não é aceita.
  for (const entry of Object.values(incoming.fields)) if (entry.source?.fileId && !names.has(entry.source.fileId)) entry.source = { fileId: null, fileName: null, page: entry.source.page };
  const current = await loadData(env, caseId);
  const merged = mergeFromClaude(current, incoming, args.pedidos_do_autor !== undefined);
  const documentos = Array.isArray(args.documentos) ? args.documentos as Array<Record<string, unknown>> : [];
  let classified = 0;
  for (const doc of documentos) {
    const id = typeof doc?.arquivo_id === "string" ? doc.arquivo_id : "";
    const type = typeof doc?.tipo === "string" ? doc.tipo : "";
    if (!names.has(id) || !DOC_TYPES.some(([key]) => key === type)) continue;
    await env.DB.prepare("UPDATE contest_case_files SET doc_type = ?1 WHERE id = ?2 AND case_id = ?3").bind(type, id, caseId).run();
    classified += 1;
  }
  await env.DB.prepare("UPDATE contest_cases SET data_json = ?1, status = 'read', read_at = datetime('now'), updated_at = datetime('now') WHERE id = ?2").bind(JSON.stringify(merged), caseId).run();
  const missing = missingFields(merged);
  await audit(env, user, "contest_case.mcp_save", "contest_case", caseId, { fields: Object.keys(incoming.fields).length, requests: merged.requests.length, classified });
  return {
    ok: true, caso: base.title, campos_gravados: Object.keys(incoming.fields).length, pedidos_gravados: merged.requests.length, documentos_classificados: classified,
    campos_ainda_vazios: missing.length, exemplos_de_campos_vazios: missing.slice(0, 12),
    proximo_passo: "Os dados aparecem na página Agentes → Contestação e cálculo para conferência do advogado. Campo que você não encontrou fica vazio (não invente) e vira pendência na tela.",
  };
}

/** Dados para o Claude escrever as partes próprias do caso: só leitura. Valores em reais vêm do sistema (use {{variáveis}}). */
export async function mcpMinutaData(env: AppEnv, args: Record<string, unknown>): Promise<unknown> {
  const caseId = typeof args.caso_id === "string" ? args.caso_id : "";
  const base = await loadCase(env, caseId);
  const data = await loadData(env, caseId);
  const snapshot = computeCalcSnapshot(data);
  const calc = calcVariables(snapshot);
  const rite = typeof data.fields["processo.rito"]?.value === "string" ? data.fields["processo.rito"].value as string : null;
  const empreendimento = typeof data.fields["partes.empreendimento"]?.value === "string" ? data.fields["partes.empreendimento"].value as string : null;
  const style = pickStyle(STYLE_EXAMPLES, rite, empreendimento);
  const strategy = evaluateStrategy(data, { minimumWageCents: snapshot.minimumWageCents });
  const campos: Record<string, unknown> = {};
  for (const def of FIELD_DEFS) {
    const entry = data.fields[def.key];
    const shown = formatFieldValue(def.key, data);
    if (shown !== null) campos[def.key] = { rotulo: def.label, valor: shown, origem: entry?.source ? { arquivo_id: entry.source.fileId, pagina: entry.source.page } : null };
  }
  return {
    caso: base.title, caso_id: base.id,
    dados_conferidos_por_advogado: Boolean(base.reviewedAt),
    aviso: base.reviewedAt ? null : "Os dados ainda não foram conferidos por um advogado: a minuta pode ser gravada e sairá marcada como NÃO CONFERIDA. Seja especialmente fiel aos documentos.",
    campos,
    pedidos_do_autor: data.requests.map((item) => ({ texto: item.text, valor_em_centavos: item.valueCents })),
    pendencias_da_leitura: data.pendencies,
    valores_calculados_pelo_sistema: Object.fromEntries(CALC_VARIABLES.map(([key, label]) => [key, calc[key] ? { rotulo: label, valor: calc[key] } : { rotulo: label, valor: null, motivo: "sem dados suficientes: use a variável mesmo assim (vira [PREENCHER])" }])),
    blocos_da_peca: strategy.filter((item) => item.included).map((item) => ({ chave: item.key, titulo: item.title, grupo: item.group, motivo: item.reason })),
    proposta_de_acordo_do_advogado: data.strategy.settlement,
    partes_para_escrever: CLAUDE_SECTIONS.map((section) => ({ id: section.id, titulo: section.title, orientacao: section.hint, ja_escrita: Boolean(data.draft.claude[section.id]), edicao_do_advogado: data.draft.edits[section.id] !== undefined })),
    exemplo_de_tom_do_escritorio: style ? { rito: style.rito, empreendimento: style.empreendimento, secoes: style.sections } : null,
    regras: [
      "Escreva só as partes listadas em partes_para_escrever. Os blocos de teses (preliminares e mérito) vêm da biblioteca do escritório: NÃO os reescreva nem invente argumento, lei, súmula ou julgado.",
      "TODO valor em reais, data de prazo e número de contrato/processo deve entrar como {{variável}} (campo do caso ou valor calculado). O sistema troca pelo valor. Texto com 'R$ <número>' direto é recusado.",
      "Afirme só o que os documentos mostram; cite a origem (arquivo_id e pagina) em 'fontes'. Dado que falta: use a variável (vira [PREENCHER]) e deixe o advogado completar.",
      "Não afirme que a contestação é tempestiva sem usar {{calc.prazo_inicio}} e {{calc.prazo_final}}; o prazo é sugestão até o advogado validar.",
      "Não decida proposta de acordo nem percentual de retenção: são do advogado.",
      "Na conclusão (conclusao_pedidos) faça um pedido para cada bloco de blocos_da_peca, na ordem da peça.",
    ],
  };
}

/** Grava as partes escritas pelo Claude (sem conferência prévia, a minuta sai marcada como não conferida). Valida variáveis e recusa valores em reais escritos à mão. */
export async function mcpSaveMinuta(env: AppEnv, user: SessionUser, args: Record<string, unknown>): Promise<unknown> {
  const caseId = typeof args.caso_id === "string" ? args.caso_id : "";
  const base = await loadCase(env, caseId);
  const sections = args.secoes && typeof args.secoes === "object" ? args.secoes as Record<string, unknown> : {};
  const entries = Object.entries(sections);
  if (!entries.length) throw new HttpError("Envie pelo menos uma parte em 'secoes'.", 422);
  const fileRows = await env.DB.prepare("SELECT id, file_name AS name FROM contest_case_files WHERE case_id = ?1").bind(caseId).all<{ id: string; name: string }>();
  const names = new Map((fileRows.results ?? []).map((row) => [row.id, row.name] as const));
  const data = await loadData(env, caseId);
  const saved: string[] = [], kept: string[] = [];
  for (const [id, value] of entries) {
    if (!CLAUDE_SECTION_IDS.includes(id)) throw new HttpError(`Parte desconhecida: ${id.slice(0, 40)}. Use: ${CLAUDE_SECTION_IDS.join(", ")}.`, 422);
    const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const text = typeof item.texto === "string" ? item.texto.replace(/\r\n/g, "\n").trim() : "";
    if (!text) throw new HttpError(`A parte ${id} está sem texto.`, 422);
    if (text.length > MAX_DRAFT_TEXT) throw new HttpError(`A parte ${id} passa de ${MAX_DRAFT_TEXT} caracteres.`, 422);
    const unknown = thesisVariables(text).filter((name) => !fieldDef(name) && !isCalcVariable(name));
    if (unknown.length) throw new HttpError(`Variável desconhecida em ${id}: ${unknown.slice(0, 5).map((name) => `{{${name}}}`).join(", ")}. Use um campo do caso ou um valor calculado.`, 422);
    if (/R\$\s?\d/.test(text)) throw new HttpError(`A parte ${id} traz um valor em reais escrito à mão. Todo valor deve entrar como {{variável}} (campo do caso ou calc.*) para vir do sistema.`, 422);
    const fontes = Array.isArray(item.fontes) ? item.fontes as Array<Record<string, unknown>> : [];
    const sources = fontes.slice(0, 30).map((entry) => normalizeSource({ fileId: entry?.arquivo_id, page: entry?.pagina }, (fileId) => names.get(fileId) ?? null)).filter((entry): entry is NonNullable<typeof entry> => entry !== null && (entry.fileId === null || names.has(entry.fileId)));
    data.draft.claude[id] = { text, sources, savedAt: new Date().toISOString() };
    saved.push(id);
    if (data.draft.edits[id] !== undefined) kept.push(id);
  }
  data.draft.reviewedBy = null; data.draft.reviewedAt = null;
  await env.DB.prepare("UPDATE contest_cases SET data_json = ?1, updated_at = datetime('now') WHERE id = ?2").bind(JSON.stringify(data), caseId).run();
  await audit(env, user, "contest_case.mcp_save_draft", "contest_case", caseId, { sections: saved });
  const missing = CLAUDE_SECTION_IDS.filter((id) => !data.draft.claude[id]);
  return {
    ok: true, caso: base.title, partes_gravadas: saved, partes_ainda_sem_texto: missing,
    partes_com_edicao_do_advogado_mantida: kept,
    proximo_passo: "A minuta aparece na página Agentes → Contestação e cálculo → Minuta, com a biblioteca de teses, o cálculo e as pendências. O advogado revisa, edita e baixa em Word ou PDF.",
  };
}

export const CONTESTATION_FIELD_KEYS = FIELD_DEFS.map((field) => field.key);
