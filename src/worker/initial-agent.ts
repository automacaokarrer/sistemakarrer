// Agente de petição inicial (venda casada): casos com os documentos do cliente, páginas lidas (texto + imagem) e as petições por banco.
// A tela envia os arquivos; o Claude (pelo conector MCP) lê as páginas e devolve os DADOS; a tela monta o PDF no papel timbrado.

import { generationState, type GenerationProgress } from "../shared/generation";
import { caseCost } from "./generation-cost";
import { HttpError, json, readJson } from "./http";
import { normalizePetitionData as normalizeData, PetitionDataError, type PetitionData } from "./initial-petition-data";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

const MAX_FILES_PER_CASE = 25;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PAGES_PER_FILE = 80;
const MAX_PAGE_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_PAGE_TEXT = 40_000;

/** Agentes (Inicial e Contestação): página com interruptor próprio ("agents"); a conta do Claude é a do escritório e o limite mensal é o mesmo para todos. */
export function requireInitialAccess(user: SessionUser): void {
  if (!user?.id) throw new HttpError("Faça login para usar os agentes.", 401);
  if (!user.permissions?.agents) throw new HttpError("Você não tem acesso à página Agentes. Peça ao administrador principal.", 403);
}

function normalizePetitionData(input: unknown): PetitionData {
  try { return normalizeData(input); } catch (reason) {
    if (reason instanceof PetitionDataError) throw new HttpError(reason.message, 422);
    throw reason;
  }
}

/** Erros inesperados (D1/R2) viram uma mensagem com o motivo (e vão para o log com a pilha): antes eram só "Erro interno do servidor". */
async function guarded<T>(label: string, run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (reason) {
    if (reason instanceof HttpError) throw reason;
    const message = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    console.error(JSON.stringify({ event: "initial_agent.failed", label, message, stack: reason instanceof Error ? reason.stack?.split("\n").slice(0, 6).join(" | ") : undefined }));
    throw new HttpError(`${label} (${message.slice(0, 160)})`, 500);
  }
}

/** Remove caracteres de controle e substitutos soltos que quebram a gravação do texto da página. */
export function cleanPageText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, " ").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").slice(0, MAX_PAGE_TEXT);
}

function cleanTitle(value: unknown): string {
  const title = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!title) throw new HttpError("Dê um nome ao caso (por exemplo, o nome do cliente).", 422);
  if (title.length > 120) throw new HttpError("O nome do caso deve ter no máximo 120 caracteres.", 422);
  return title;
}

interface CaseRow { id: string; title: string; status: string; createdBy: string; createdByName: string | null; createdAt: string; updatedAt: string; readAt: string | null; generationAt: string | null; generationUrl: string | null; generationByName: string | null; progressJson: string | null; files: number; petitions: number }

const CASE_SELECT = `SELECT c.id, c.title, c.status, c.created_by AS createdBy, u.name AS createdByName, c.created_at AS createdAt, c.updated_at AS updatedAt, c.read_at AS readAt, c.generation_requested_at AS generationAt, c.generation_url AS generationUrl, c.progress_json AS progressJson, g.name AS generationByName,
  (SELECT COUNT(*) FROM initial_case_files f WHERE f.case_id = c.id) AS files,
  (SELECT COUNT(*) FROM initial_petitions p WHERE p.case_id = c.id) AS petitions
  FROM initial_cases c LEFT JOIN users u ON u.id = c.created_by LEFT JOIN users g ON g.id = c.generation_requested_by`;

async function loadCase(env: AppEnv, caseId: string): Promise<CaseRow> {
  const row = await env.DB.prepare(`${CASE_SELECT} WHERE c.id = ?1`).bind(caseId).first<CaseRow>();
  if (!row) throw new HttpError("Caso não encontrado.", 404);
  return row;
}

export async function listInitialCases(env: AppEnv): Promise<Response> {
  const rows = await env.DB.prepare(`${CASE_SELECT} ORDER BY c.updated_at DESC LIMIT 200`).all<CaseRow>();
  return json({ cases: rows.results ?? [] });
}

export async function createInitialCase(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ title?: unknown }>(request);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO initial_cases (id, title, created_by) VALUES (?1, ?2, ?3)").bind(id, cleanTitle(input.title), user.id).run();
  await audit(env, user, "initial_case.create", "initial_case", id, {});
  return json(await getInitialCaseData(env, id), { status: 201 });
}

export async function getInitialCaseData(env: AppEnv, caseId: string) {
  const base = await loadCase(env, caseId);
  const files = await env.DB.prepare("SELECT id, file_name AS fileName, mime, size, pages, created_at AS createdAt FROM initial_case_files WHERE case_id = ?1 ORDER BY created_at, id").bind(caseId).all<{ id: string; fileName: string; mime: string; size: number; pages: number; createdAt: string }>();
  const pageRows = await env.DB.prepare(`SELECT p.file_id AS fileId, p.page_number AS pageNumber, CASE WHEN p.image_key IS NULL THEN 0 ELSE 1 END AS hasImage, LENGTH(p.text) AS textLength
    FROM initial_case_pages p JOIN initial_case_files f ON f.id = p.file_id WHERE f.case_id = ?1 ORDER BY p.file_id, p.page_number`).bind(caseId).all<{ fileId: string; pageNumber: number; hasImage: number; textLength: number }>();
  const petitions = await env.DB.prepare("SELECT id, position, bank_name AS bankName, bank_cnpj AS bankCnpj, data_json AS dataJson, cause_value_cents AS causeValueCents, reviewed, updated_at AS updatedAt FROM initial_petitions WHERE case_id = ?1 ORDER BY position, created_at")
    .bind(caseId).all<{ id: string; position: number; bankName: string; bankCnpj: string | null; dataJson: string; causeValueCents: number | null; reviewed: number; updatedAt: string }>();
  const { progressJson, ...visible } = base;
  let progress: GenerationProgress | null = null;
  try { if (progressJson) progress = JSON.parse(progressJson) as GenerationProgress; } catch { /* sem andamento */ }
  const cost = await caseCost(env, caseId);
  return {
    ...visible,
    cost,
    generation: generationState({ requestedAt: base.generationAt, pieceAt: base.readAt, progress, pagesTotal: (files.results ?? []).reduce((sum, file) => sum + file.pages, 0) }),
    files: (files.results ?? []).map((file) => ({ ...file, readPages: (pageRows.results ?? []).filter((page) => page.fileId === file.id).length, pageList: (pageRows.results ?? []).filter((page) => page.fileId === file.id) })),
    petitions: (petitions.results ?? []).map((row) => ({ id: row.id, position: row.position, bankName: row.bankName, bankCnpj: row.bankCnpj, data: JSON.parse(row.dataJson) as PetitionData, causeValueCents: row.causeValueCents, reviewed: Boolean(row.reviewed), updatedAt: row.updatedAt })),
  };
}

export async function getInitialCase(env: AppEnv, caseId: string): Promise<Response> {
  return json(await getInitialCaseData(env, caseId));
}

export async function setInitialCaseStatus(request: Request, env: AppEnv, user: SessionUser, caseId: string): Promise<Response> {
  const input = await readJson<{ status?: unknown; title?: unknown }>(request);
  await loadCase(env, caseId);
  if (input.title !== undefined) await env.DB.prepare("UPDATE initial_cases SET title = ?1, updated_at = datetime('now') WHERE id = ?2").bind(cleanTitle(input.title), caseId).run();
  if (input.status !== undefined) {
    if (input.status !== "draft" && input.status !== "awaiting_read") throw new HttpError("Status inválido.", 422);
    if (input.status === "awaiting_read") {
      const files = await env.DB.prepare("SELECT COUNT(*) AS n FROM initial_case_files WHERE case_id = ?1").bind(caseId).first<{ n: number }>();
      if (!files?.n) throw new HttpError("Envie ao menos um documento antes de pedir a leitura.", 422);
    }
    await env.DB.prepare("UPDATE initial_cases SET status = ?1, updated_at = datetime('now') WHERE id = ?2").bind(input.status, caseId).run();
  }
  await audit(env, user, "initial_case.update", "initial_case", caseId, { status: input.status ?? null });
  return json(await getInitialCaseData(env, caseId));
}

async function deleteR2Prefix(env: AppEnv, prefix: string): Promise<void> {
  const listed = await env.MEDIA.list({ prefix, limit: 1000 });
  if (listed.objects.length) await env.MEDIA.delete(listed.objects.map((object) => object.key));
}

export async function deleteInitialCase(env: AppEnv, user: SessionUser, caseId: string): Promise<Response> {
  await loadCase(env, caseId);
  await deleteR2Prefix(env, `initial/${caseId}/`);
  await env.DB.prepare("DELETE FROM initial_case_pages WHERE file_id IN (SELECT id FROM initial_case_files WHERE case_id = ?1)").bind(caseId).run();
  await env.DB.prepare("DELETE FROM initial_case_files WHERE case_id = ?1").bind(caseId).run();
  await env.DB.prepare("DELETE FROM initial_petitions WHERE case_id = ?1").bind(caseId).run();
  await env.DB.prepare("DELETE FROM initial_cases WHERE id = ?1").bind(caseId).run();
  await audit(env, user, "initial_case.delete", "initial_case", caseId, {});
  return json({ ok: true });
}

export function uploadInitialFile(request: Request, env: AppEnv, user: SessionUser, caseId: string, url: URL): Promise<Response> {
  return guarded("Não foi possível gravar o arquivo", () => storeInitialFile(request, env, user, caseId, url));
}

async function storeInitialFile(request: Request, env: AppEnv, user: SessionUser, caseId: string, url: URL): Promise<Response> {
  await loadCase(env, caseId);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!request.body || length <= 0) throw new HttpError("Arquivo não enviado.", 422);
  if (length > MAX_FILE_BYTES) throw new HttpError("Cada arquivo deve ter no máximo 20 MB.", 413);
  // O navegador manda o id (UUID) para poder repetir o envio sem duplicar o arquivo.
  const wanted = url.searchParams.get("id") ?? "";
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wanted) ? wanted.toLowerCase() : crypto.randomUUID();
  const existing = await env.DB.prepare("SELECT case_id AS caseId FROM initial_case_files WHERE id = ?1").bind(id).first<{ caseId: string }>();
  if (existing && existing.caseId !== caseId) throw new HttpError("Identificador de arquivo já usado em outro caso.", 409);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM initial_case_files WHERE case_id = ?1").bind(caseId).first<{ n: number }>();
  if (!existing && (count?.n ?? 0) >= MAX_FILES_PER_CASE) throw new HttpError(`Cada caso aceita no máximo ${MAX_FILES_PER_CASE} arquivos.`, 422);
  const fileName = (url.searchParams.get("filename") ?? "").replace(/[\u0000-\u001f\u007f"\\/]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!fileName) throw new HttpError("Informe o nome do arquivo.", 422);
  const mime = (request.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim().toLowerCase();
  if (!["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(mime)) throw new HttpError("Envie PDF, Word (.docx), texto (.txt) ou imagem (JPG, PNG, WEBP).", 415);
  const pages = Math.min(Math.max(Math.trunc(Number(url.searchParams.get("pages") ?? "1")) || 1, 1), MAX_PAGES_PER_FILE);
  const key = `initial/${caseId}/${id}/original`;
  await env.MEDIA.put(key, request.body, { httpMetadata: { contentType: mime }, customMetadata: { uploadedBy: user.id, fileName: encodeURIComponent(fileName) } });
  await env.DB.prepare("INSERT INTO initial_case_files (id, case_id, file_name, mime, size, r2_key, pages) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(id) DO UPDATE SET file_name = excluded.file_name, mime = excluded.mime, size = excluded.size, r2_key = excluded.r2_key, pages = excluded.pages")
    .bind(id, caseId, fileName, mime, length, key, pages).run();
  await env.DB.prepare("UPDATE initial_cases SET status = 'draft', updated_at = datetime('now') WHERE id = ?1 AND status = 'awaiting_read'").bind(caseId).run();
  await audit(env, user, "initial_case.file_upload", "initial_case", caseId, { fileId: id, mime, size: length, pages });
  return json({ id, fileName, mime, size: length, pages }, { status: 201 });
}

/** Uma página lida no navegador: imagem JPEG (opcional) + texto extraído do PDF. Multipart: campos "image" e "text". */
export function uploadInitialPage(request: Request, env: AppEnv, caseId: string, fileId: string, pageNumber: number): Promise<Response> {
  return guarded(`Não foi possível gravar a página ${pageNumber}`, () => storeInitialPage(request, env, caseId, fileId, pageNumber));
}

async function storeInitialPage(request: Request, env: AppEnv, caseId: string, fileId: string, pageNumber: number): Promise<Response> {
  const file = await env.DB.prepare("SELECT id, pages FROM initial_case_files WHERE id = ?1 AND case_id = ?2").bind(fileId, caseId).first<{ id: string; pages: number }>();
  if (!file) throw new HttpError("Arquivo não encontrado neste caso.", 404);
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > file.pages) throw new HttpError("Página fora do intervalo do arquivo.", 422);
  const form = await request.formData();
  const text = typeof form.get("text") === "string" ? cleanPageText(String(form.get("text"))) : "";
  const image = form.get("image");
  let imageKey: string | null = null;
  if (image && typeof image !== "string") {
    if (image.size > MAX_PAGE_IMAGE_BYTES) throw new HttpError("Imagem da página grande demais (máximo 2 MB).", 413);
    imageKey = `initial/${caseId}/${fileId}/p${pageNumber}.jpg`;
    await env.MEDIA.put(imageKey, await image.arrayBuffer(), { httpMetadata: { contentType: "image/jpeg" } });
  }
  await env.DB.prepare("INSERT INTO initial_case_pages (file_id, page_number, text, image_key) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(file_id, page_number) DO UPDATE SET text = excluded.text, image_key = excluded.image_key")
    .bind(fileId, pageNumber, text, imageKey).run();
  return json({ ok: true, page: pageNumber });
}

export async function deleteInitialFile(env: AppEnv, user: SessionUser, caseId: string, fileId: string): Promise<Response> {
  const file = await env.DB.prepare("SELECT id FROM initial_case_files WHERE id = ?1 AND case_id = ?2").bind(fileId, caseId).first<{ id: string }>();
  if (!file) throw new HttpError("Arquivo não encontrado neste caso.", 404);
  await deleteR2Prefix(env, `initial/${caseId}/${fileId}/`);
  await env.DB.prepare("DELETE FROM initial_case_pages WHERE file_id = ?1").bind(fileId).run();
  await env.DB.prepare("DELETE FROM initial_case_files WHERE id = ?1").bind(fileId).run();
  await audit(env, user, "initial_case.file_delete", "initial_case", caseId, { fileId });
  return json({ ok: true });
}

/** Original do arquivo ou a imagem de uma página (para a tela mostrar e recortar). */
export async function downloadInitialFile(env: AppEnv, caseId: string, fileId: string, page: number | null): Promise<Response> {
  const file = await env.DB.prepare("SELECT r2_key AS key, mime, file_name AS fileName FROM initial_case_files WHERE id = ?1 AND case_id = ?2").bind(fileId, caseId).first<{ key: string; mime: string; fileName: string }>();
  if (!file) throw new HttpError("Arquivo não encontrado neste caso.", 404);
  let key = file.key;
  let mime = file.mime;
  if (page !== null) {
    const row = await env.DB.prepare("SELECT image_key AS key FROM initial_case_pages WHERE file_id = ?1 AND page_number = ?2").bind(fileId, page).first<{ key: string | null }>();
    if (!row?.key) throw new HttpError("Imagem da página não encontrada.", 404);
    key = row.key;
    mime = "image/jpeg";
  }
  const object = await env.MEDIA.get(key);
  if (!object) throw new HttpError("Arquivo indisponível.", 404);
  return new Response(object.body, { headers: { "Content-Type": mime, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}` } });
}

export async function updateInitialPetition(request: Request, env: AppEnv, user: SessionUser, caseId: string, petitionId: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT id FROM initial_petitions WHERE id = ?1 AND case_id = ?2").bind(petitionId, caseId).first<{ id: string }>();
  if (!existing) throw new HttpError("Petição não encontrada.", 404);
  const input = await readJson<{ data?: unknown; causeValueCents?: unknown; reviewed?: unknown }>(request);
  if (input.data !== undefined) {
    const data = normalizePetitionData(input.data);
    await env.DB.prepare("UPDATE initial_petitions SET data_json = ?1, bank_name = ?2, bank_cnpj = ?3, updated_at = datetime('now') WHERE id = ?4").bind(JSON.stringify(data), data.bank.name, data.bank.cnpj, petitionId).run();
  }
  if (input.causeValueCents !== undefined) {
    const cents = input.causeValueCents;
    if (cents !== null && (typeof cents !== "number" || !Number.isInteger(cents) || cents <= 0 || cents > 1_000_000_000)) throw new HttpError("Valor da causa inválido.", 422);
    await env.DB.prepare("UPDATE initial_petitions SET cause_value_cents = ?1, updated_at = datetime('now') WHERE id = ?2").bind(cents, petitionId).run();
  }
  if (input.reviewed !== undefined) await env.DB.prepare("UPDATE initial_petitions SET reviewed = ?1, updated_at = datetime('now') WHERE id = ?2").bind(input.reviewed ? 1 : 0, petitionId).run();
  await env.DB.prepare("UPDATE initial_cases SET updated_at = datetime('now') WHERE id = ?1").bind(caseId).run();
  await audit(env, user, "initial_petition.update", "initial_case", caseId, { petitionId });
  return json(await getInitialCaseData(env, caseId));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Ferramentas do conector MCP (o Claude lê os documentos e devolve os dados)
// ---------------------------------------------------------------------------------------------------------------------------------

export async function mcpInitialCases(env: AppEnv, args: Record<string, unknown>): Promise<unknown> {
  const onlyPending = args.apenas_pendentes !== false;
  const rows = await env.DB.prepare(`${CASE_SELECT} ${onlyPending ? "WHERE c.status = 'awaiting_read'" : ""} ORDER BY c.updated_at DESC LIMIT 30`).all<CaseRow>();
  const cases = [];
  for (const row of rows.results ?? []) {
    const files = await env.DB.prepare("SELECT id, file_name AS nome, mime, pages AS paginas FROM initial_case_files WHERE case_id = ?1 ORDER BY created_at, id").bind(row.id).all<{ id: string; nome: string; mime: string; paginas: number }>();
    cases.push({ caso_id: row.id, nome: row.title, situacao: row.status === "awaiting_read" ? "aguardando_leitura" : row.status === "read" ? "lido" : "rascunho", arquivos: files.results ?? [], peticoes_ja_geradas: row.petitions });
  }
  return { total: cases.length, casos: cases, proximo_passo: "Para cada arquivo, chame inicial_ler_arquivo (pagina_inicial/quantidade) até ler todas as páginas; depois chame inicial_salvar_dados." };
}

export interface McpContentBlock { type: "text" | "image"; text?: string; data?: string; mimeType?: string }

export function base64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

/** Andamento para a tela: a maior página entregue de cada arquivo durante a geração em curso. */
async function recordProgress(env: AppEnv, caseId: string, fileId: string, fileName: string, lastPage: number): Promise<void> {
  const row = await env.DB.prepare("SELECT generation_requested_at AS requestedAt, progress_json AS progress FROM initial_cases WHERE id = ?1").bind(caseId).first<{ requestedAt: string | null; progress: string | null }>();
  if (!row?.requestedAt) return;
  let progress: GenerationProgress = { files: {}, current: null, lastAt: null };
  try { if (row.progress) progress = JSON.parse(row.progress) as GenerationProgress; } catch { /* recomeça */ }
  progress.files[fileId] = Math.max(progress.files[fileId] ?? 0, lastPage);
  progress.current = fileName;
  progress.lastAt = new Date().toISOString();
  await env.DB.prepare("UPDATE initial_cases SET progress_json = ?1 WHERE id = ?2").bind(JSON.stringify(progress), caseId).run();
}

/** Devolve o texto e a imagem das páginas pedidas. A imagem vem como bloco "image" do MCP (o Claude enxerga). */
export async function mcpReadInitialFile(env: AppEnv, args: Record<string, unknown>): Promise<{ summary: Record<string, unknown>; blocks: McpContentBlock[] }> {
  const caseId = typeof args.caso_id === "string" ? args.caso_id : "";
  const fileId = typeof args.arquivo_id === "string" ? args.arquivo_id : "";
  const file = await env.DB.prepare("SELECT id, file_name AS nome, mime, pages FROM initial_case_files WHERE id = ?1 AND case_id = ?2").bind(fileId, caseId).first<{ id: string; nome: string; mime: string; pages: number }>();
  if (!file) throw new HttpError("Arquivo não encontrado neste caso. Use inicial_casos para ver os ids.", 404);
  const start = Math.max(1, Math.trunc(Number(args.pagina_inicial ?? 1)) || 1);
  const withImage = args.incluir_imagem !== false;
  // Com imagem: até 6 por chamada (pesa). Só texto: até 20, para ler rápido o que não é o contrato.
  const quantity = Math.min(Math.max(Math.trunc(Number(args.quantidade ?? 3)) || 3, 1), withImage ? 6 : 20);
  const pages = await env.DB.prepare("SELECT page_number AS n, text, image_key AS imageKey FROM initial_case_pages WHERE file_id = ?1 AND page_number >= ?2 AND page_number < ?3 ORDER BY page_number")
    .bind(fileId, start, start + quantity).all<{ n: number; text: string; imageKey: string | null }>();
  const blocks: McpContentBlock[] = [];
  const delivered: number[] = [];
  for (const page of pages.results ?? []) {
    delivered.push(page.n);
    blocks.push({ type: "text", text: `--- ${file.nome} · página ${page.n} de ${file.pages} (arquivo_id=${file.id}) ---\n${page.text.trim() ? `Texto da página:\n${page.text.trim()}` : "(sem texto extraível: leia pela imagem)"}` });
    if (withImage && page.imageKey) {
      const object = await env.MEDIA.get(page.imageKey);
      if (object) blocks.push({ type: "image", data: base64(await object.arrayBuffer()), mimeType: "image/jpeg" });
    }
  }
  if (delivered.length) await recordProgress(env, caseId, file.id, file.nome, delivered[delivered.length - 1]).catch(() => undefined);
  const next = start + quantity <= file.pages ? start + quantity : null;
  return {
    summary: { caso_id: caseId, arquivo_id: file.id, arquivo: file.nome, total_de_paginas: file.pages, paginas_entregues: delivered, proxima_pagina: next, aviso: delivered.length ? undefined : "Nenhuma página lida disponível neste intervalo (o envio da tela pode não ter terminado)." },
    blocks,
  };
}

function money(value: unknown, label: string): number {
  const number = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(number) || number <= 0) throw new HttpError(`${label}: informe o valor em reais (ex.: 95.13).`, 422);
  return Math.round(number * 100);
}

function frac(value: unknown): { x: number; y: number; w: number; h: number } | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const [x, y, w, h] = [raw.x, raw.y, raw.largura, raw.altura].map((item) => (typeof item === "number" ? item : Number.NaN));
  return [x, y, w, h].every(Number.isFinite) ? { x, y, w, h } : null;
}

/** Converte a entrada em português do Claude para o formato interno e valida. */
export function petitionFromMcp(raw: Record<string, any>): PetitionData { // eslint-disable-line @typescript-eslint/no-explicit-any
  const autora = raw.autora ?? {};
  const banco = raw.banco ?? {};
  const contratos = Array.isArray(raw.contratos) ? raw.contratos : [];
  return normalizePetitionData({
    court: raw.comarca,
    author: {
      name: autora.nome, cpf: autora.cpf, rg: autora.rg, gender: autora.sexo === "M" ? "M" : "F", maritalStatus: autora.estado_civil, profession: autora.profissao,
      street: autora.endereco, district: autora.bairro, zip: autora.cep, city: autora.cidade, state: autora.uf,
    },
    bank: { name: banco.razao_social, companyType: banco.tipo_sociedade, cnpj: banco.cnpj, address: banco.endereco },
    product: raw.produto,
    contracts: contratos.map((item: Record<string, any>, index: number) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
      contractNumber: item.numero_contrato,
      proposalNumber: item.numero_proposta,
      insuranceCents: money(item.valor_do_seguro, `Contrato ${index + 1}: valor do seguro`),
      fileId: item.arquivo_id,
      page: item.pagina,
      crop: frac(item.recorte_do_quadro),
      highlight: frac(item.destaque_da_linha),
    })),
  });
}

export async function mcpSaveInitialPetitions(env: AppEnv, user: SessionUser, args: Record<string, unknown>): Promise<unknown> {
  const caseId = typeof args.caso_id === "string" ? args.caso_id : "";
  const base = await loadCase(env, caseId);
  const list = Array.isArray(args.peticoes) ? args.peticoes as Array<Record<string, unknown>> : [];
  if (!list.length) throw new HttpError("Informe ao menos uma petição (uma por banco).", 422);
  if (list.length > 10) throw new HttpError("No máximo 10 petições (bancos) por caso.", 422);
  const parsed = list.map((item) => petitionFromMcp(item));
  const cnpjs = new Set(parsed.map((data) => data.bank.cnpj.replace(/\D/g, "")));
  if (cnpjs.size !== parsed.length) throw new HttpError("Cada petição deve ser de um banco diferente (CNPJ distinto). Junte os contratos do mesmo banco numa só petição.", 422);
  // Petições já revisadas por uma pessoa não são sobrescritas: só as ainda não revisadas são substituídas.
  const reviewed = await env.DB.prepare("SELECT bank_cnpj AS cnpj FROM initial_petitions WHERE case_id = ?1 AND reviewed = 1").bind(caseId).all<{ cnpj: string | null }>();
  const keep = new Set((reviewed.results ?? []).map((row) => (row.cnpj ?? "").replace(/\D/g, "")));
  await env.DB.prepare("DELETE FROM initial_petitions WHERE case_id = ?1 AND reviewed = 0").bind(caseId).run();
  let saved = 0;
  const skipped: string[] = [];
  for (const [index, data] of parsed.entries()) {
    if (keep.has(data.bank.cnpj.replace(/\D/g, ""))) { skipped.push(data.bank.name); continue; }
    await env.DB.prepare("INSERT INTO initial_petitions (id, case_id, position, bank_name, bank_cnpj, data_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(crypto.randomUUID(), caseId, index + 1, data.bank.name, data.bank.cnpj, JSON.stringify(data)).run();
    saved += 1;
  }
  await env.DB.prepare("UPDATE initial_cases SET status = 'read', read_at = ?1, updated_at = datetime('now') WHERE id = ?2").bind(new Date().toISOString(), caseId).run();
  await audit(env, user, "initial_petition.mcp_save", "initial_case", caseId, { saved, skipped: skipped.length });
  return {
    ok: true, caso: base.title, peticoes_salvas: saved, ignoradas_por_ja_revisadas: skipped,
    proximo_passo: "As petições aparecem na página Agentes → Inicial de venda casada para revisão. O valor da causa o sistema calcula (seguro em dobro + dano moral) e o advogado ajusta e aprova na tela: não o informe.",
  };
}
