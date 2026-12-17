import { HttpError, cleanText, json, readJson } from "./http";
import { audit } from "./repository";
import { googleFetch } from "./drive";
import { socksFetch } from "./socks-fetch-cf";
import { holidaysFromDate } from "./holidays";
import { logProcessTimeline, propagateProcessToTasks } from "./process-timeline";
import { repairMojibake, repairMojibakeJson } from "./text-normalization";
import { cutSignature, detectActType, summarizeAct } from "./intimacao-analysis";
import { safeDispatchCriminalAlert } from "./criminal-alert";
import { backfillPublicationAnalysis, storePublicationAnalysis } from "./publication-analysis";
import { buildInsights, type InsightInput } from "./publication-insights";
import { refreshDatajudBatch } from "./datajud";
import type { AppEnv, SessionUser } from "./types";

const DJEN_API = "https://comunicaapi.pje.jus.br/api/v1";
const PAGE_SIZE = 50;
const MAX_PAGES_PER_LAWYER = 200;

export type PublicationOperationalStatus =
  | "new" | "in_analysis" | "action_started" | "awaiting_documents"
  | "awaiting_guidance" | "action_done" | "acknowledged_no_action" | "completed";
type DeadlineKind = "availability" | "publication" | "start" | "ideal" | "critical" | "legal";
type CountingMethod = "business" | "calendar";
type DeadlineStatus = "suggested" | "confirmed" | "invalidated" | "not_applicable";

interface LawyerRow {
  id: string;
  userId: string | null;
  fullName: string;
  oabNumber: string;
  oabState: string;
  normalizedIdentifier: string;
  active: number;
  userName?: string | null;
}

export interface PublicationRow {
  id: string;
  source: string;
  sourcePublicationId: string | null;
  contentHash: string;
  processId: string | null;
  cnjNumber: string | null;
  tribunal: string | null;
  courtBody: string | null;
  proceduralClass: string | null;
  communicationType: string | null;
  documentType: string | null;
  availableOn: string | null;
  publishedOn: string | null;
  officialUrl: string | null;
  certificateUrl: string | null;
  partiesJson: string | null;
  originalText: string;
  processingStatus: string;
  operationalStatus: PublicationOperationalStatus;
  classification: string | null;
  classificationConfidence: number | null;
  classificationReason: string | null;
  summaryJson: string | null;
  suggestedAction: string | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  lawyerNames: string | null;
  idealOn: string | null;
  criticalOn: string | null;
  legalOn: string | null;
  legalStatus: DeadlineStatus | null;
  legalRule?: string | null;
  lastConsultedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface DjenItem {
  id?: string | number;
  hash?: string;
  numeroProcesso?: string;
  numero_processo?: string;
  numeroProcessoComMascara?: string;
  numeroprocessocommascara?: string;
  siglaTribunal?: string;
  nomeOrgao?: string;
  tipoComunicacao?: string;
  tipoDocumento?: string;
  classeProcessual?: string;
  nomeClasse?: string;
  codigoClasse?: string;
  dataDisponibilizacao?: string;
  data_disponibilizacao?: string;
  datadisponibilizacao?: string;
  dataPublicacao?: string;
  data_publicacao?: string;
  texto?: string;
  conteudoComunicacao?: string;
  conteudo?: string;
  link?: string;
  url?: string;
  nomeAdvogado?: string;
  nome_advogado?: string;
  advogados?: unknown;
  partes?: unknown;
  destinatarios?: unknown;
  destinatarioadvogados?: unknown;
  motivoCancelamento?: string;
  motivo_cancelamento?: string;
  data_cancelamento?: string;
  numeroComunicacao?: string | number;
  [key: string]: unknown;
}

interface DjenResponse { count?: number; items?: DjenItem[]; status?: string; }

interface PublicationAnalysis {
  classification: string;
  confidence: number;
  reason: string;
  suggestedAction: string | null;
  needsReview: boolean;
  summary: {
    subject: string;
    whatHappened: string;
    determination: string;
    suggestedAction: string;
    identifiedDeadline: string;
    risk: string;
    responsibleLawyer: string;
  };
  deadline: { days: number; method: CountingMethod; sourceText: string } | null;
}

interface DeadlineInput {
  kind: DeadlineKind;
  dueOn: string | null;
  daysCount?: number | null;
  countingMethod?: CountingMethod | null;
  ruleKey?: string | null;
  status?: DeadlineStatus;
  sourceText?: string | null;
  notes?: string | null;
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function now(): string { return new Date().toISOString(); }

const MANAUS_TIME_ZONE = "America/Manaus";

export function manausDate(value: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: MANAUS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function normalizeCnj(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "");
  return digits.length === 20 ? digits : null;
}

export function formatCnj(value: string | null): string | null {
  const digits = normalizeCnj(value);
  if (!digits) return value;
  return digits.slice(0, 7) + "-" + digits.slice(7, 9) + "." + digits.slice(9, 13) + "." + digits.slice(13, 14) + "." + digits.slice(14, 16) + "." + digits.slice(16);
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  return match && /^\d{4}-\d{2}-\d{2}$/.test(match) ? match : null;
}

type TaskPriority = "low" | "normal" | "high" | "urgent";

function taskPriority(value: unknown): TaskPriority {
  if (value === undefined || value === null || value === "") return "normal";
  if (value === "low" || value === "normal" || value === "high" || value === "urgent") return value;
  throw new HttpError("Prioridade de tarefa inválida.", 422);
}

function taskDateTime(value: unknown): string | null {
  const text = cleanText(value, 80);
  if (!text) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw new HttpError("Prazo da tarefa inválido.", 422);
  return date.toISOString();
}

function utcDate(value: string): Date {
  const date = new Date(value + "T00:00:00.000Z");
  if (Number.isNaN(date.getTime())) throw new HttpError("Data inválida.", 422);
  return date;
}

function dateString(value: Date): string { return value.toISOString().slice(0, 10); }

export function isBusinessDay(value: string, holidays: ReadonlySet<string> = new Set()): boolean {
  const day = utcDate(value).getUTCDay();
  return day !== 0 && day !== 6 && !holidays.has(value);
}

export function nextBusinessDay(value: string, holidays: ReadonlySet<string> = new Set()): string {
  const cursor = utcDate(value);
  do { cursor.setUTCDate(cursor.getUTCDate() + 1); } while (!isBusinessDay(dateString(cursor), holidays));
  return dateString(cursor);
}

function nextCalendarDay(value: string): string {
  const cursor = utcDate(value);
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  return dateString(cursor);
}

export function addCountedDays(start: string, count: number, method: CountingMethod, holidays: ReadonlySet<string> = new Set()): string {
  if (!Number.isInteger(count) || count < 1) throw new HttpError("Quantidade de dias inválida.", 422);
  const cursor = utcDate(start);
  let counted = 0;
  while (counted < count) {
    if (method === "calendar" || isBusinessDay(dateString(cursor), holidays)) counted += 1;
    if (counted < count) cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dateString(cursor);
}

function subtractBusinessDays(value: string, count: number, holidays: ReadonlySet<string> = new Set()): string {
  if (!Number.isInteger(count) || count < 1) throw new HttpError("Quantidade de dias inválida.", 422);
  const cursor = utcDate(value);
  let remaining = count;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    if (isBusinessDay(dateString(cursor), holidays)) remaining -= 1;
  }
  return dateString(cursor);
}

export function calculateInternalDeadlines(start: string, days: number, method: CountingMethod, holidays: ReadonlySet<string> = new Set()): { ideal: string; critical: string; legal: string } {
  const legal = addCountedDays(start, days, method, holidays);
  const criticalCount = Math.max(1, days - 2);
  const critical = addCountedDays(start, Math.min(criticalCount, days), method, holidays);
  return {
    ideal: subtractBusinessDays(critical, 5, holidays),
    critical,
    legal,
  };
}

export function extractDeadline(text: string): { days: number; method: CountingMethod; sourceText: string } | null {
  const withMethod = text.match(/\b(\d{1,3})(?:\s*\([^)]{1,60}\))?\s+dia(?:s)?\s+(úteis?|útil|uteis?|util|corridos?)\b/i);
  if (withMethod) {
    const days = Number(withMethod[1]);
    if (Number.isInteger(days) && days >= 1 && days <= 999) {
      return { days, method: /corridos/i.test(withMethod[2]) ? "calendar" : "business", sourceText: withMethod[0].trim() };
    }
  }
  // Textos como "no prazo de 15 (quinze) dias." não trazem a palavra "úteis"/"corridos" explícita.
  // A regra geral do CPC (art. 219, de aplicação subsidiária também na Justiça do Trabalho) é contar
  // em dias úteis quando a lei ou a decisão não especifica "corridos"; ainda assim, o prazo sugerido
  // continua marcado como "aguardando validação" até o advogado confirmar.
  const bare = text.match(/\bprazo\s+de\s+(\d{1,3})(?:\s*\([^)]{1,60}\))?\s+dia(?:s)?\b/i);
  if (bare) {
    const days = Number(bare[1]);
    if (Number.isInteger(days) && days >= 1 && days <= 999) {
      return { days, method: "business", sourceText: bare[0].trim() };
    }
  }
  return null;
}

function stripMarkup(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|section|article|li|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
}

function hashText(value: string): Promise<string> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)).then((buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join(""));
}

function firstSentence(value: string, fallback: string): string {
  const sentence = value.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÀÂÊÔÃÕÇ])/u)[0]?.trim();
  return (sentence || value.trim() || fallback).slice(0, 500);
}

function determinationSentence(value: string, fallback: string): string {
  const sentence = value.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÀÂÊÔÃÕÇ])/u).find((part) => /\b(julgo|determino|intimo|deverá|deve|fica|condeno|reconheço|defiro|indefiro|declaro|ordeno|manifeste|apresente)\b/i.test(part));
  return (sentence?.trim() || fallback).slice(0, 700);
}

export function publicationSubject(classification: string | null | undefined, summarySubject?: string | null, communicationType?: string | null): string {
  const candidates = [classification, summarySubject, communicationType]
    .map((value) => typeof value === "string" ? value.trim() : "")
    .filter(Boolean);
  const candidate = candidates.find((value) => {
    const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
    return !["outra publicacao", "publicacao", "intimacao", "comunicacao"].includes(normalized);
  }) ?? candidates[0] ?? "Intimação";
  const normalized = candidate.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
  if (normalized.includes("audienc")) return normalized.includes("redesign") ? "Audiência redesignada" : "Audiência";
  if (normalized.includes("contrarraz")) return "Contrarrazões";
  if (normalized.includes("manifest")) return "Manifestação";
  if (normalized.includes("pagamento") || normalized.includes("pagar")) return "Pagamento";
  if (normalized.includes("contest")) return "Contestação";
  if (normalized.includes("embarg")) return "Embargos";
  if (normalized.includes("recurso") || normalized.includes("apelac") || normalized.includes("agrav")) return "Recurso";
  if (normalized.includes("perici")) return "Perícia";
  if (normalized.includes("document")) return "Documentos";
  if (normalized.includes("sentenc") || normalized.includes("decis")) return "Sentença / decisão";
  if (normalized.includes("acord")) return "Acórdão";
  if (["outra publicacao", "publicacao", "intimacao", "comunicacao"].includes(normalized)) return "Intimação";
  return candidate;
}

export function classifyPublicationText(text: string): string {
  // O tipo do ato vem primeiro: uma sentença que cita "audiência" ou "pagamento" continua sendo sentença.
  const act = detectActType(text);
  if (act === "ata_de_sessao") return "Ata de sessão";
  if (act === "sentenca" || act === "decisao_monocratica") return "Sentença / decisão";
  if (act === "acordao") return "Acórdão";
  const normalized = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
  if (/audienc/.test(normalized)) return /redesign/.test(normalized) ? "Audiência redesignada" : "Audiência";
  if (/contrarraz/.test(normalized)) return "Contrarrazões";
  if (/manifest/.test(normalized)) return "Manifestação";
  if (/pagamento|pagar|deposito|levantamento/.test(normalized)) return "Pagamento";
  if (/contest/.test(normalized)) return "Contestação";
  if (/embarg/.test(normalized)) return "Embargos";
  if (/recurso|apelac|agrav/.test(normalized)) return "Recurso";
  if (/perici/.test(normalized)) return "Perícia";
  if (/document/.test(normalized)) return "Documentos";
  if (/sentenc|julgo|dispositivo/.test(normalized)) return "Sentença / decisão";
  if (/acord/.test(normalized)) return "Acórdão";
  return "Intimação";
}

export function heuristicAnalysis(text: string, lawyerName: string, cnj: string | null = null): PublicationAnalysis {
  const deadline = extractDeadline(text);
  const classification = classifyPublicationText(text);
  const act = summarizeAct(text, cnj);
  let suggestedAction = "Conferir o teor original e registrar a providência necessária.";
  if (classification === "Sentença / decisão") suggestedAction = "Analisar a sentença e avaliar a medida processual cabível.";
  else if (classification === "Acórdão") suggestedAction = "Analisar o acórdão e verificar eventual prazo recursal.";
  else if (classification.startsWith("Audiência")) suggestedAction = "Conferir a data da audiência e providenciar a preparação necessária.";
  else if (classification === "Documentos") suggestedAction = "Conferir e providenciar os documentos indicados na publicação.";
  else if (classification === "Manifestação") suggestedAction = "Analisar o teor e preparar a manifestação processual cabível.";
  else if (classification === "Contrarrazões") suggestedAction = "Conferir o prazo e preparar as contrarrazões processuais.";
  else if (classification === "Pagamento") suggestedAction = "Conferir os valores, a data e as providências necessárias para o pagamento.";
  else if (classification === "Contestação") suggestedAction = "Conferir o prazo e preparar a contestação, se aplicável.";
  else if (classification === "Recurso") suggestedAction = "Analisar o teor e verificar a medida recursal cabível.";
  else if (classification === "Embargos") suggestedAction = "Analisar o teor e verificar a necessidade de apresentar embargos.";
  else if (classification === "Perícia") suggestedAction = "Conferir a perícia, a data designada e as providências de preparação.";
  else if (classification === "Ata de sessão") suggestedAction = "Conferir o resultado do julgamento deste processo na ata e avaliar a medida cabível (acórdão, embargos).";
  if (act.sigiloso) suggestedAction = "Acessar o sistema do tribunal para ler o teor (intimação sob sigilo).";
  const identifiedDeadline = deadline ? String(deadline.days) + " dias " + (deadline.method === "business" ? "úteis" : "corridos") + " — aguardando validação jurídica." : "Não identificado no texto; depende de conferência jurídica.";
  return {
    classification,
    confidence: 0.35,
    reason: "Classificação preliminar por regras locais; a publicação requer revisão jurídica.",
    suggestedAction,
    needsReview: true,
    summary: {
      subject: classification,
      whatHappened: act.whatHappened || firstSentence(text, "A fonte oficial não forneceu um resumo estruturado."),
      determination: act.determination ?? (act.tipo === "ata_de_sessao" || act.sigiloso ? "Não identificado com segurança no texto." : /julgo|determina|intima|deverá|deve|fica|condeno|defiro|indefiro|declaro|ordeno|manifeste|apresente/i.test(text) ? determinationSentence(cutSignature(text), "Há referência a uma determinação no teor original.") : "Não identificado com segurança no texto."),
      suggestedAction,
      identifiedDeadline,
      risk: "Não utilizar esta classificação para encerrar a demanda ou confirmar prazo legal sem conferência.",
      responsibleLawyer: lawyerName || "A definir",
    },
    deadline,
  };
}

function itemString(item: DjenItem, keys: string[]): string | null {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export function djenItemText(item: DjenItem): string {
  return repairMojibake(stripMarkup(item.text ?? item.texto ?? item.conteudo ?? item.conteudoComunicacao ?? ""));
}
function itemText(item: DjenItem): string { return djenItemText(item); }
function sourceId(item: DjenItem): string | null {
  const value = item.id ?? item.numeroComunicacao ?? item.hash ?? item.codigo;
  return value === undefined || value === null ? null : String(value).trim() || null;
}
function officialUrl(item: DjenItem): string | null {
  const value = itemString(item, ["link", "url", "linkDocumento", "linkProcesso"]);
  return value && /^https?:\/\//i.test(value) ? value.slice(0, 2000) : null;
}

async function djenPage(env: AppEnv, lawyer: LawyerRow, from: string, to: string, page: number): Promise<DjenResponse> {
  const params = new URLSearchParams({ numeroOab: lawyer.oabNumber, ufOab: lawyer.oabState, dataDisponibilizacaoInicio: from, dataDisponibilizacaoFim: to, pagina: String(page), itensPorPagina: String(PAGE_SIZE) });
  let response: { status: number; body: string } | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      response = await socksFetch(env, DJEN_API + "/comunicacao?" + params.toString(), { headers: { Accept: "application/json" } });
      if (response.status !== 408 && response.status !== 429 && response.status < 500) break;
    } catch (reason) {
      lastError = reason;
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
  }
  if (!response) throw new Error(lastError instanceof Error ? lastError.message : "DJEN não respondeu.");
  if (response.status === 403) throw new Error("DJEN recusou a origem da consulta (HTTP 403). A fonte pode exigir rede autorizada ou origem brasileira.");
  if (response.status === 429) throw new Error("DJEN aplicou limite de requisições (HTTP 429). Aguarde a próxima janela de sincronização.");
  if (response.status < 200 || response.status >= 300) throw new Error("DJEN indisponível (HTTP " + response.status + ").");
  let body: DjenResponse;
  try { body = JSON.parse(response.body) as DjenResponse; } catch { throw new Error("DJEN retornou uma resposta JSON inválida."); }
  if (!Array.isArray(body.items)) throw new Error("DJEN retornou uma resposta sem a lista de comunicações.");
  return body;
}

function dateWindow(days: number): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - days * 86400000);
  return { from: dateString(from), to: dateString(to) };
}

async function activeLawyers(env: AppEnv): Promise<LawyerRow[]> {
  const result = await env.DB.prepare("SELECT id, user_id AS userId, full_name AS fullName, oab_number AS oabNumber, oab_state AS oabState, normalized_identifier AS normalizedIdentifier, active FROM monitored_lawyers WHERE active = 1 ORDER BY full_name COLLATE NOCASE").all<LawyerRow>();
  return result.results;
}

/** Procura o processo cadastrado pelo CNJ, aceitando CNJ guardado sem máscara, com máscara ou só no campo de exibição (ex.: importados do Astrea). */
async function findProcessByCnj(env: AppEnv, cnj: string): Promise<{ id: string } | null> {
  const digitsOf = (column: string) => `REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${column}, ''), '.', ''), '-', ''), '/', ''), ' ', '')`;
  const rows = await env.DB.prepare(`SELECT id FROM legal_processes WHERE ${digitsOf("normalized_cnj")} = ?1 OR ${digitsOf("cnj_number")} = ?1 LIMIT 2`).bind(cnj).all<{ id: string }>();
  // Mais de um cadastro com o mesmo CNJ = ambíguo: não vincula sozinho, cai no alerta manual.
  return rows.results?.length === 1 ? rows.results[0] : null;
}

async function linkProcess(env: AppEnv, publicationId: string, cnj: string | null): Promise<string | null> {
  if (!cnj) return null;
  const process = await findProcessByCnj(env, cnj);
  if (!process) return null;
  await env.DB.prepare("UPDATE judicial_publications SET process_id = ?1, updated_at = ?2 WHERE id = ?3 AND process_id IS NULL").bind(process.id, now(), publicationId).run();
  await logProcessTimeline(env, process.id, "publication_linked", "Nova intimação vinculada automaticamente", `CNJ ${formatCnj(cnj)} identificado no teor da publicação.`, "judicial", null);
  await propagateProcessToTasks(env, process.id);
  return process.id;
}

/** Varre intimações ainda sem processo e vincula as que já têm processo cadastrado (CNJ idêntico). Nunca lança. */
export async function relinkUnlinkedPublications(env: AppEnv, limit = 300): Promise<{ checked: number; linked: number }> {
  const result = { checked: 0, linked: 0 };
  try {
    // Só candidatas com processo de mesmo CNJ já cadastrado: as sem correspondência não ocupam a fila.
    const digits = (column: string) => `REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${column}, ''), '.', ''), '-', ''), '/', ''), ' ', '')`;
    const rows = await env.DB.prepare(`SELECT pub.id, pub.cnj_number AS cnj FROM judicial_publications pub
      WHERE pub.process_id IS NULL AND pub.cancelled_at IS NULL AND pub.cnj_number IS NOT NULL
        AND EXISTS (SELECT 1 FROM legal_processes lp WHERE ${digits("lp.normalized_cnj")} = ${digits("pub.cnj_number")} OR ${digits("lp.cnj_number")} = ${digits("pub.cnj_number")})
      ORDER BY COALESCE(pub.published_on, pub.created_at) DESC LIMIT ?1`).bind(limit).all<{ id: string; cnj: string }>();
    for (const row of rows.results ?? []) {
      result.checked += 1;
      if (await linkProcess(env, row.id, normalizeCnj(row.cnj))) result.linked += 1;
    }
  } catch (reason) {
    console.error(JSON.stringify({ event: "publications.relink_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
  return result;
}

/**
 * Recupera as partes (autor × réu) das intimações antigas, que foram gravadas antes de guardarmos `destinatarios`.
 * Consulta o DJEN por processo (poucos por rodada, para não pesar) e só preenche onde `parties_json` ainda é NULL;
 * nunca sobrescreve. Intimação que o DJEN não devolve mais fica com "[]" para não entrar na fila de novo.
 */
export async function backfillPublicationParties(env: AppEnv, maxCnjs = 12, budgetMs = 25_000): Promise<{ cnjs: number; updated: number; notFound: number; remaining: number; stopped: string | null }> {
  const result = { cnjs: 0, updated: 0, notFound: 0, remaining: 0, stopped: null as string | null };
  const started = Date.now();
  try {
    const pending = await env.DB.prepare(`SELECT cnj_number AS cnj FROM judicial_publications
      WHERE parties_json IS NULL AND source = 'djen' AND source_publication_id IS NOT NULL AND cnj_number IS NOT NULL AND cancelled_at IS NULL
      GROUP BY cnj_number ORDER BY MAX(COALESCE(published_on, created_at)) DESC LIMIT ?1`).bind(Math.max(1, Math.min(maxCnjs, 60))).all<{ cnj: string }>();
    for (const row of pending.results ?? []) {
      if (Date.now() - started > budgetMs) { result.stopped = "tempo"; break; }
      const digits = normalizeCnj(row.cnj);
      if (!digits) continue;
      const items: DjenItem[] = [];
      try {
        for (let page = 1; page <= 5; page += 1) {
          // Teto de 15 s por consulta: uma conexão presa não pode segurar a rodada inteira.
          const batch = await Promise.race([
            djenFetchItemsByCnj(env, digits, 100, page),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("DJEN demorou demais (15 s)")), 15_000)),
          ]);
          items.push(...batch);
          if (batch.length < 100) break;
        }
      } catch (reason) {
        // DJEN fora do ar ou limitando: para a rodada sem marcar nada; a próxima tenta de novo.
        result.stopped = reason instanceof Error ? reason.message : "DJEN indisponível";
        break;
      }
      result.cnjs += 1;
      for (const item of items) {
        const id = sourceId(item);
        const source = item.partes !== undefined ? item.partes : item.destinatarios;
        if (!id || !Array.isArray(source) || !source.length) continue;
        const done = await env.DB.prepare("UPDATE judicial_publications SET parties_json = ?1 WHERE source = 'djen' AND source_publication_id = ?2 AND parties_json IS NULL").bind(JSON.stringify(source), id).run();
        result.updated += Number(done.meta?.changes ?? 0);
        if (Number(done.meta?.changes ?? 0) > 0) {
          // Com as partes, a parte contrária da análise (Controladoria) passa a ser conhecida.
          const row = await env.DB.prepare("SELECT id FROM judicial_publications WHERE source = 'djen' AND source_publication_id = ?1").bind(id).first<{ id: string }>();
          if (row) await storePublicationAnalysis(env, row.id);
        }
      }
      const missed = await env.DB.prepare("UPDATE judicial_publications SET parties_json = '[]' WHERE source = 'djen' AND cnj_number = ?1 AND parties_json IS NULL AND source_publication_id IS NOT NULL").bind(row.cnj).run();
      result.notFound += Number(missed.meta?.changes ?? 0);
    }
    const left = await env.DB.prepare(`SELECT COUNT(DISTINCT cnj_number) AS total FROM judicial_publications
      WHERE parties_json IS NULL AND source = 'djen' AND source_publication_id IS NOT NULL AND cnj_number IS NOT NULL AND cancelled_at IS NULL`).first<{ total: number }>();
    result.remaining = Number(left?.total ?? 0);
    console.log(JSON.stringify({ event: "publications.backfill_parties", ...result }));
  } catch (reason) {
    result.stopped = reason instanceof Error ? reason.message : "erro";
    console.error(JSON.stringify({ event: "publications.backfill_parties_failed", reason: result.stopped }));
  }
  return result;
}

function partyNamesFromJson(value: string | null): string[] {
  const names = new Set<string>();
  const visit = (node: unknown, depth: number) => {
    if (depth > 4 || node === null || node === undefined) return;
    if (Array.isArray(node)) { node.forEach((item) => visit(item, depth + 1)); return; }
    if (typeof node === "object") {
      for (const [key, entry] of Object.entries(node as Record<string, unknown>)) {
        if (typeof entry === "string" && /^(nome|name)$/i.test(key)) { const clean = entry.replace(/\s+/g, " ").trim(); if (clean.length >= 6) names.add(clean); }
        else visit(entry, depth + 1);
      }
    }
  };
  try { visit(JSON.parse(value ?? "null"), 0); } catch { /* sem partes estruturadas */ }
  return [...names].slice(0, 8);
}

/** Sugestões (nunca vínculo automático) de processo já cadastrado para uma intimação sem CNJ conhecido: por nome de parte. */
export async function publicationProcessSuggestions(env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  const values: Array<string | number> = [];
  const scope = scopeWhere(user, values);
  const publication = await env.DB.prepare("SELECT p.id, p.process_id AS processId, p.parties_json AS partiesJson, p.original_text AS text FROM judicial_publications p WHERE p.id = ?" + (values.length + 1) + " AND " + scope).bind(...values, publicationId).first<{ id: string; processId: string | null; partiesJson: string | null; text: string | null }>();
  if (!publication) throw new HttpError("Intimação não encontrada.", 404);
  if (publication.processId) return json({ suggestions: [] });
  return json({ suggestions: await processSuggestionsFor(env, publication.partiesJson, publication.text) });
}

/** Sugestões (nunca vínculo automático) de processo cadastrado pelo nome das partes da intimação. */
export async function processSuggestionsFor(env: AppEnv, partiesJson: string | null, text: string | null): Promise<Array<{ id: string; title: string; cnj: string | null; reason: string }>> {
  const names = partyNamesFromJson(partiesJson);
  const referente = text?.match(/(?:advogados?(?:\/curador)?(?:\/defensor)?\s+de|em face de|contra)\s+([^,.;]{6,80})/i)?.[1]?.trim();
  if (referente) names.push(referente);
  const suggestions = new Map<string, { id: string; title: string; cnj: string | null; reason: string }>();
  for (const name of names.slice(0, 6)) {
    const like = "%" + name.replace(/[%_]/g, "").toLowerCase() + "%";
    const rows = await env.DB.prepare(`SELECT DISTINCT lp.id, lp.title, lp.cnj_number AS cnj FROM legal_processes lp
      LEFT JOIN process_parties pp ON pp.process_id = lp.id
      WHERE LOWER(lp.title) LIKE ?1 OR LOWER(COALESCE(pp.name, '')) LIKE ?1 LIMIT 3`).bind(like).all<{ id: string; title: string; cnj: string | null }>();
    for (const row of rows.results ?? []) if (!suggestions.has(row.id)) suggestions.set(row.id, { ...row, reason: `Parte "${name}" consta neste processo` });
  }
  return [...suggestions.values()].slice(0, 5);
}

async function upsertDeadline(env: AppEnv, publicationId: string, input: DeadlineInput): Promise<string> {
  await env.DB.prepare("INSERT INTO publication_deadlines (id, publication_id, kind, due_on, days_count, counting_method, rule_key, status, source_text, notes, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) ON CONFLICT(publication_id, kind) DO UPDATE SET due_on = CASE WHEN publication_deadlines.status = 'confirmed' THEN publication_deadlines.due_on ELSE excluded.due_on END, days_count = CASE WHEN publication_deadlines.status = 'confirmed' THEN publication_deadlines.days_count ELSE excluded.days_count END, counting_method = CASE WHEN publication_deadlines.status = 'confirmed' THEN publication_deadlines.counting_method ELSE excluded.counting_method END, rule_key = CASE WHEN publication_deadlines.status = 'confirmed' THEN publication_deadlines.rule_key ELSE excluded.rule_key END, source_text = CASE WHEN publication_deadlines.status = 'confirmed' THEN publication_deadlines.source_text ELSE excluded.source_text END, notes = CASE WHEN publication_deadlines.status = 'confirmed' THEN publication_deadlines.notes ELSE excluded.notes END, updated_at = excluded.updated_at").bind(crypto.randomUUID(), publicationId, input.kind, input.dueOn, input.daysCount ?? null, input.countingMethod ?? null, input.ruleKey ?? null, input.status ?? "suggested", input.sourceText ?? null, input.notes ?? null, now()).run();
  const row = await env.DB.prepare("SELECT id FROM publication_deadlines WHERE publication_id = ?1 AND kind = ?2").bind(publicationId, input.kind).first<{ id: string }>();
  if (!row) throw new HttpError("Não foi possível registrar a sugestão de prazo.", 500);
  return row.id;
}

function deadlineLabel(kind: DeadlineKind): string {
  return kind === "availability" ? "Disponibilização" : kind === "publication" ? "Publicação" : kind === "start" ? "Início da contagem" : kind === "ideal" ? "Meta ideal" : kind === "critical" ? "Prazo fatal" : "Prazo legal sugerido";
}

async function ensureCalendarSuggestion(env: AppEnv, publicationId: string, deadlineId: string, kind: DeadlineKind, dueOn: string | null, sourceText?: string | null, notes?: string | null): Promise<void> {
  if (!dueOn) return;
  const publication = await env.DB.prepare("SELECT cnj_number AS cnjNumber, classification, summary_json AS summaryJson, communication_type AS communicationType, tribunal, court_body AS courtBody FROM judicial_publications WHERE id = ?1").bind(publicationId).first<{ cnjNumber: string | null; classification: string | null; summaryJson: string | null; communicationType: string | null; tribunal: string | null; courtBody: string | null }>();
  if (!publication) return;
  const summarySubject = parseJson<{ subject?: string }>(publication.summaryJson, {}).subject;
  const subject = publicationSubject(publication.classification, summarySubject, publication.communicationType);
  const title = `${subject} — ${formatCnj(publication.cnjNumber) ?? "Intimação"}`;
  const eventTitle = kind === "critical"
    ? "PRAZO FATAL PARA ENTREGA · " + title
    : kind === "publication" && notes?.startsWith("PRAZO NÃO INFORMADO")
      ? "PRAZO NÃO INFORMADO — AÇÃO IMEDIATA · " + title
      : title;
  const description = [
    "Sugestão extraída da intimação; aguarda confirmação do advogado na Agenda.",
    `Assunto: ${subject}`,
    `Tipo de data: ${deadlineLabel(kind)}`,
    `Tribunal: ${[publication.tribunal, publication.courtBody].filter(Boolean).join(" · ") || "não informado"}`,
    sourceText ? `Trecho identificado: ${sourceText}` : null,
    notes,
  ].filter(Boolean).join("\n");
  await env.DB.prepare(`INSERT INTO calendar_event_suggestions (id, publication_id, deadline_id, deadline_kind, title, description, starts_on, ends_on, status, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending', ?9)
    ON CONFLICT(deadline_id) DO UPDATE SET
      deadline_kind = excluded.deadline_kind,
      title = CASE WHEN calendar_event_suggestions.status = 'pending' AND calendar_event_suggestions.edited_at IS NULL THEN excluded.title ELSE calendar_event_suggestions.title END,
      description = CASE WHEN calendar_event_suggestions.status = 'pending' AND calendar_event_suggestions.edited_at IS NULL THEN excluded.description ELSE calendar_event_suggestions.description END,
      starts_on = CASE WHEN calendar_event_suggestions.status = 'pending' AND calendar_event_suggestions.edited_at IS NULL THEN excluded.starts_on ELSE calendar_event_suggestions.starts_on END,
      ends_on = CASE WHEN calendar_event_suggestions.status = 'pending' AND calendar_event_suggestions.edited_at IS NULL THEN excluded.ends_on ELSE calendar_event_suggestions.ends_on END,
      updated_at = excluded.updated_at`)
    .bind(crypto.randomUUID(), publicationId, deadlineId, kind, eventTitle, description, dueOn, nextCalendarDay(dueOn), now()).run();
}

async function storeDeadlines(env: AppEnv, publicationId: string, availableOn: string | null, publishedOn: string | null, analysis: Pick<PublicationAnalysis, "deadline">): Promise<void> {
  if (availableOn) {
    const id = await upsertDeadline(env, publicationId, { kind: "availability", dueOn: availableOn, ruleKey: "djen_source_date", status: "suggested", notes: "Data informada pela fonte oficial; não é, por si só, vencimento legal." });
    await ensureCalendarSuggestion(env, publicationId, id, "availability", availableOn, null, "Data informada pela fonte oficial; não é, por si só, vencimento legal.");
  }
  if (publishedOn) {
    const publicationNotes = analysis.deadline
      ? "Data derivada para conferência jurídica conforme a certidão da comunicação."
      : "PRAZO NÃO INFORMADO NA PUBLICAÇÃO. O advogado deve conferir o teor oficial e agir rapidamente; quando o tipo de ato permite, o sistema sugere o prazo legal presumido, sempre marcado para validação.";
    const id = await upsertDeadline(env, publicationId, { kind: "publication", dueOn: publishedOn, ruleKey: "djen_publication_business_day", status: "suggested", notes: publicationNotes });
    await ensureCalendarSuggestion(env, publicationId, id, "publication", publishedOn, null, publicationNotes);
  }
  if (!publishedOn) return;
  const holidays = holidaysFromDate(publishedOn);
  const start = nextBusinessDay(publishedOn, holidays);
  const rule = analysis.deadline;
  const presumedNotes: string | null = rule?.sourceText.startsWith("Regra de prazo") ? "Prazo sugerido por REGRA CONFIGURADA do escritório (ainda não validada neste caso) — conferir a contagem, a modalidade e eventual suspensão antes de confirmar." : null;
  if (!rule) return;
  const dates = calculateInternalDeadlines(start, rule.days, rule.method, holidays);
  const startId = await upsertDeadline(env, publicationId, { kind: "start", dueOn: start, daysCount: rule.days, countingMethod: rule.method, ruleKey: "djen_suggested_start", sourceText: rule.sourceText, notes: "Sugestão automática (considera feriados nacionais e do Amazonas); validar modalidade e suspensão de prazo aplicáveis." });
  await ensureCalendarSuggestion(env, publicationId, startId, "start", start, rule.sourceText, "Sugestão automática; validar modalidade, feriados e suspensão aplicáveis.");
  const idealId = await upsertDeadline(env, publicationId, { kind: "ideal", dueOn: dates.ideal, daysCount: null, countingMethod: rule.method, ruleKey: "internal_five_business_day_margin", sourceText: rule.sourceText, notes: "Meta ideal operacional: pelo menos 5 dias úteis antes do prazo fatal; não é prazo legal." });
  await ensureCalendarSuggestion(env, publicationId, idealId, "ideal", dates.ideal, rule.sourceText, "Meta ideal operacional: pelo menos 5 dias úteis antes do prazo fatal; não é prazo legal.");
  const criticalId = await upsertDeadline(env, publicationId, { kind: "critical", dueOn: dates.critical, daysCount: Math.max(1, rule.days - 2), countingMethod: rule.method, ruleKey: "internal_two_day_margin", sourceText: rule.sourceText, notes: "Meta operacional, não prazo legal." });
  await ensureCalendarSuggestion(env, publicationId, criticalId, "critical", dates.critical, rule.sourceText, "Meta operacional, não prazo legal.");
  const legalId = await upsertDeadline(env, publicationId, { kind: "legal", dueOn: dates.legal, daysCount: rule.days, countingMethod: rule.method, ruleKey: presumedNotes ? "configured_rule" : "suggested_from_explicit_text", sourceText: rule.sourceText, notes: presumedNotes ?? "Prazo sugerido — aguardando validação jurídica." });
  await ensureCalendarSuggestion(env, publicationId, legalId, "legal", dates.legal, rule.sourceText, presumedNotes ?? "Prazo sugerido — aguardando validação jurídica.");
}

/**
 * Audiência com data no texto: prazo legal = a data da audiência; crítico = 2 dias úteis antes; ideal = 5 dias úteis antes
 * (margens de preparação). Tudo SUGESTÃO. Só cria quando a intimação ainda não tem prazo legal e a audiência é futura.
 */
export async function syncHearingDeadlines(env: AppEnv, publicationId: string): Promise<boolean> {
  try {
    const hearing = await env.DB.prepare("SELECT hearing_on AS hearingOn, hearing_time AS hearingTime FROM publication_analysis WHERE publication_id = ?1").bind(publicationId).first<{ hearingOn: string | null; hearingTime: string | null }>();
    if (!hearing?.hearingOn || hearing.hearingOn < manausDate()) return false;
    const existing = await env.DB.prepare("SELECT id FROM publication_deadlines WHERE publication_id = ?1 AND kind = 'legal' AND due_on IS NOT NULL").bind(publicationId).first();
    if (existing) return false;
    const holidays = holidaysFromDate(hearing.hearingOn);
    const when = hearing.hearingTime ? ` às ${hearing.hearingTime}` : "";
    const critical = subtractBusinessDays(hearing.hearingOn, 2, holidays);
    const ideal = subtractBusinessDays(hearing.hearingOn, 5, holidays);
    const source = `Audiência em ${hearing.hearingOn}${when} (data lida do texto da intimação)`;
    const idealId = await upsertDeadline(env, publicationId, { kind: "ideal", dueOn: ideal, countingMethod: "business", ruleKey: "hearing_margin_5_business_days", status: "suggested", sourceText: source, notes: "Meta ideal: 5 dias úteis antes da audiência (preparação do cliente e dos documentos). Não é prazo legal." });
    await ensureCalendarSuggestion(env, publicationId, idealId, "ideal", ideal, source, "Meta ideal de preparação da audiência.");
    const criticalId = await upsertDeadline(env, publicationId, { kind: "critical", dueOn: critical, countingMethod: "business", ruleKey: "hearing_margin_2_business_days", status: "suggested", sourceText: source, notes: "Meta crítica: 2 dias úteis antes da audiência. Não é prazo legal." });
    await ensureCalendarSuggestion(env, publicationId, criticalId, "critical", critical, source, "Meta crítica antes da audiência.");
    const legalId = await upsertDeadline(env, publicationId, { kind: "legal", dueOn: hearing.hearingOn, ruleKey: "hearing_date_from_text", status: "suggested", sourceText: source, notes: "Data da audiência lida do texto; conferir no sistema do tribunal." });
    await ensureCalendarSuggestion(env, publicationId, legalId, "legal", hearing.hearingOn, source, "Data da audiência — aguardando validação.");
    return true;
  } catch (reason) {
    console.error(JSON.stringify({ event: "publication.hearing_deadlines_failed", id: publicationId, reason: reason instanceof Error ? reason.message : "unknown" }));
    return false;
  }
}

/** Audiências futuras já analisadas que ainda não têm prazos: cria em lote (cron de manutenção). */
export async function backfillHearingDeadlines(env: AppEnv, limit = 100): Promise<number> {
  let created = 0;
  try {
    const rows = await env.DB.prepare(`SELECT a.publication_id AS id FROM publication_analysis a JOIN judicial_publications p ON p.id = a.publication_id
      WHERE a.hearing_on >= ?1 AND p.cancelled_at IS NULL AND NOT EXISTS (SELECT 1 FROM publication_deadlines d WHERE d.publication_id = a.publication_id AND d.kind = 'legal' AND d.due_on IS NOT NULL)
      LIMIT ?2`).bind(manausDate(), limit).all<{ id: string }>();
    for (const row of rows.results ?? []) if (await syncHearingDeadlines(env, row.id)) created += 1;
  } catch (reason) {
    console.error(JSON.stringify({ event: "publications.backfill_hearings_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
  return created;
}

export async function backfillPublicationDeadlines(env: AppEnv, user: SessionUser): Promise<Response> {
  const rows = await env.DB.prepare(`SELECT id, available_on AS availableOn, published_on AS publishedOn, original_text AS originalText, procedural_class AS proceduralClass, court_body AS courtBody
    FROM judicial_publications
    WHERE source = 'djen' AND cancelled_at IS NULL AND original_text IS NOT NULL
      AND id NOT IN (SELECT publication_id FROM publication_deadlines WHERE kind = 'legal')`)
    .all<{ id: string; availableOn: string | null; publishedOn: string | null; originalText: string; proceduralClass: string | null; courtBody: string | null }>();
  let updated = 0;
  for (const row of rows.results) {
    // Prazo do texto, ou (sem ele) o prazo legal presumido pelo tipo de ato: storeDeadlines decide.
    let deadline = extractDeadline(row.originalText);
    if (!deadline) {
      const rule = await findDeadlineRule(env, detectActType(row.originalText), row.proceduralClass, row.courtBody);
      if (rule) deadline = { days: rule.days, method: rule.method, sourceText: `Regra de prazo ${rule.id}${rule.notes ? ` (${rule.notes})` : ""} — NÃO validada pela advogada` };
    }
    await storeDeadlines(env, row.id, row.availableOn, row.publishedOn, { deadline });
    if (await env.DB.prepare("SELECT 1 AS ok FROM publication_deadlines WHERE publication_id = ?1 AND kind = 'legal'").bind(row.id).first()) updated += 1;
  }
  await audit(env, user, "publications.backfill_deadlines", "judicial_publication", null, { scanned: rows.results.length, updated });
  return json({ scanned: rows.results.length, updated });
}

/** `current` é nulo quando a intimação veio da varredura por processo: aí não há advogado destinatário conhecido. */
async function matchingLawyers(env: AppEnv, text: string, current: LawyerRow | null): Promise<LawyerRow[]> {
  const lawyers = await activeLawyers(env);
  const normalized = text.toLocaleLowerCase("pt-BR");
  const matched = lawyers.filter((lawyer) => lawyer.id === current?.id || normalized.includes(lawyer.fullName.toLocaleLowerCase("pt-BR")) || normalized.includes(lawyer.oabState.toLocaleLowerCase("pt-BR") + " " + lawyer.oabNumber));
  if (matched.length) return matched;
  return current ? [current] : [];
}

function cancellationReasonOf(item: DjenItem): unknown {
  return item.motivoCancelamento ?? item.motivo_cancelamento ?? null;
}

function compactText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Procura uma intimação já gravada com o mesmo CNJ, data de disponibilização e teor. */
async function findTextTwin(env: AppEnv, cnj: string, availableOn: string, text: string): Promise<string | null> {
  const candidates = await env.DB.prepare("SELECT id, original_text AS text FROM judicial_publications WHERE cnj_number = ?1 AND available_on = ?2 AND cancelled_at IS NULL LIMIT 20").bind(cnj, availableOn).all<{ id: string; text: string | null }>();
  const target = compactText(text);
  return (candidates.results ?? []).find((row) => row.text && compactText(row.text) === target)?.id ?? null;
}

export interface DeadlineRule { id: string; days: number; method: CountingMethod; notes: string | null }

/** Regra de prazo configurada (ativa) para o tipo do ato; vence a mais específica (com classe/órgão). Tabela vazia = nenhuma sugestão. */
export async function findDeadlineRule(env: AppEnv, actType: string, proceduralClass: string | null, courtBody: string | null): Promise<DeadlineRule | null> {
  try {
    const rows = await env.DB.prepare("SELECT id, days, method, notes, class_like AS classLike, court_like AS courtLike FROM publication_deadline_rules WHERE active = 1 AND act_type = ?1").bind(actType).all<{ id: string; days: number; method: CountingMethod; notes: string | null; classLike: string | null; courtLike: string | null }>();
    const likeMatch = (pattern: string | null, value: string | null): boolean => {
      if (!pattern) return true;
      if (!value) return false;
      // LIKE simples: "%" = qualquer trecho; o resto é literal (sem regex, para não interpretar caracteres especiais).
      const parts = pattern.toLowerCase().split("%");
      const target = value.toLowerCase();
      let position = 0;
      for (const [index, part] of parts.entries()) {
        if (!part) continue;
        const found = target.indexOf(part, position);
        if (found < 0 || (index === 0 && found !== 0)) return false;
        position = found + part.length;
      }
      return parts[parts.length - 1] === "" || target.endsWith(parts[parts.length - 1]);
    };
    const matches = (rows.results ?? []).filter((row) => likeMatch(row.classLike, proceduralClass) && likeMatch(row.courtLike, courtBody));
    matches.sort((a, b) => (Number(Boolean(b.classLike)) + Number(Boolean(b.courtLike)) - Number(Boolean(a.classLike)) - Number(Boolean(a.courtLike))) || ((b.courtLike?.length ?? 0) + (b.classLike?.length ?? 0) - (a.courtLike?.length ?? 0) - (a.classLike?.length ?? 0)));
    return matches[0] ? { id: matches[0].id, days: matches[0].days, method: matches[0].method, notes: matches[0].notes } : null;
  } catch {
    return null;
  }
}

/**
 * Grava a comunicação do DJEN como intimação.
 * `currentLawyer` nulo = veio da varredura por número de processo (nenhum advogado monitorado foi citado);
 * nesse caso `options.foundBy` marca a origem e o alerta criminal não dispara (a equipe tria antes).
 */
async function persistCommunication(env: AppEnv, item: DjenItem, currentLawyer: LawyerRow | null, actor: SessionUser | null, options: { foundBy?: string | null; skipCriminalAlert?: boolean } = {}): Promise<"imported" | "updated"> {
  const foundBy = options.foundBy ?? null;
  const text = itemText(item);
  if (!text) throw new Error("A comunicação não contém teor textual utilizável.");
  const sourcePublicationId = sourceId(item);
  const contentHash = await hashText("djen|" + (sourcePublicationId ?? "") + "|" + text);
  const existing = sourcePublicationId
    ? await env.DB.prepare("SELECT id, content_hash AS contentHash, processing_status AS processingStatus, cancelled_at AS cancelledAt FROM judicial_publications WHERE source = 'djen' AND source_publication_id = ?1").bind(sourcePublicationId).first<{ id: string; contentHash: string; processingStatus: string; cancelledAt: string | null }>()
    : await env.DB.prepare("SELECT id, content_hash AS contentHash, processing_status AS processingStatus, cancelled_at AS cancelledAt FROM judicial_publications WHERE content_hash = ?1").bind(contentHash).first<{ id: string; contentHash: string; processingStatus: string; cancelledAt: string | null }>();
  const cnj = normalizeCnj(item.numeroProcesso ?? item.numero_processo ?? item.numeroProcessoComMascara ?? item.numeroprocessocommascara ?? null);
  const availableOn = dateOnly(item.dataDisponibilizacao ?? item.data_disponibilizacao ?? item.datadisponibilizacao);
  const publishedOn = dateOnly(item.dataPublicacao ?? item.data_publicacao) ?? (availableOn ? nextBusinessDay(availableOn) : null);
  const tribunal = itemString(item, ["siglaTribunal", "tribunal"]);
  const courtBody = itemString(item, ["nomeOrgao", "nome_orgao", "orgaoJulgador"]);
  const lawyers = await matchingLawyers(env, (item.nomeAdvogado ?? item.nome_advogado ?? "") + " " + text, currentLawyer);
  const analysis = heuristicAnalysis(text, lawyers[0]?.fullName ?? currentLawyer?.fullName ?? "", cnj);
  // Sem prazo no teor: usa regra configurada e ATIVA (sempre sugestão, nunca confirmada).
  if (!analysis.deadline) {
    const rule = await findDeadlineRule(env, detectActType(text), itemString(item, ["classeProcessual", "nomeClasse", "classe"]), courtBody);
    if (rule) analysis.deadline = { days: rule.days, method: rule.method, sourceText: `Regra de prazo ${rule.id}${rule.notes ? ` (${rule.notes})` : ""} — NÃO validada pela advogada` };
  }
  // Mesma intimação chegando de novo (outro id, mesmo CNJ, data e teor): soma a ocorrência e vincula o advogado, sem duplicar a linha.
  if (!existing && cnj && availableOn && !cancellationReasonOf(item)) {
    const twin = await findTextTwin(env, cnj, availableOn, text);
    if (twin) {
      // Idempotente: a mesma comunicação repetida em novas sincronizações só conta uma vez.
      const alreadyMerged = sourcePublicationId
        ? await env.DB.prepare("SELECT 1 AS found FROM publication_audit_logs WHERE publication_id = ?1 AND action = 'publication.duplicate_merged' AND metadata_json LIKE ?2 LIMIT 1").bind(twin, `%"sourcePublicationId":${JSON.stringify(sourcePublicationId)}%`).first()
        : null;
      if (!alreadyMerged) await env.DB.prepare("UPDATE judicial_publications SET occurrences = occurrences + 1 WHERE id = ?1").bind(twin).run();
      for (const lawyer of lawyers) await env.DB.prepare("INSERT OR IGNORE INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?1, ?2, ?3)").bind(twin, lawyer.id, lawyer.id === currentLawyer?.id ? "recipient" : "mentioned").run();
      if (!alreadyMerged) await env.DB.prepare("INSERT INTO publication_audit_logs (id, publication_id, actor_id, action, metadata_json) VALUES (?1, ?2, ?3, 'publication.duplicate_merged', ?4)").bind(crypto.randomUUID(), twin, actor?.id ?? null, JSON.stringify({ sourcePublicationId })).run();
      return "updated";
    }
  }
  const publicationId = existing?.id ?? crypto.randomUUID();
  const stamp = now();
  const cancellationReason = item.motivoCancelamento ?? item.motivo_cancelamento ?? null;
  const processingStatus = cancellationReason ? "cancelled" : "needs_review";
  // O DJEN costuma mandar as partes em `destinatarios`; guardamos o que vier.
  const partiesSource = item.partes !== undefined ? item.partes : item.destinatarios;
  const partiesJson = partiesSource === undefined ? null : JSON.stringify(partiesSource);
  const certificate = sourcePublicationId ? DJEN_API + "/comunicacao/" + encodeURIComponent(String(item.hash ?? sourcePublicationId)) + "/certidao" : null;
  if (existing && existing.contentHash === contentHash && existing.processingStatus === processingStatus) {
    if (currentLawyer) await env.DB.prepare("INSERT OR IGNORE INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?1, ?2, ?3)").bind(existing.id, currentLawyer.id, "recipient").run();
    // Intimação gravada antes de guardarmos as partes: completa agora (só onde ainda está vazio).
    if (partiesJson && partiesJson !== "[]") await env.DB.prepare("UPDATE judicial_publications SET parties_json = ?1 WHERE id = ?2 AND (parties_json IS NULL OR parties_json = '[]')").bind(partiesJson, existing.id).run();
    await storeDeadlines(env, existing.id, availableOn, publishedOn, analysis);
    await storePublicationAnalysis(env, existing.id);
    await syncHearingDeadlines(env, existing.id);
    return "updated";
  }
  if (existing) {
    await env.DB.prepare("UPDATE judicial_publications SET content_hash = ?1, cnj_number = ?2, tribunal = ?3, court_body = ?4, procedural_class = ?5, communication_type = ?6, document_type = ?7, available_on = ?8, published_on = ?9, official_url = ?10, certificate_url = ?11, parties_json = ?12, original_text = ?13, processing_status = ?14, classification = ?15, classification_confidence = ?16, classification_reason = ?17, summary_json = ?18, suggested_action = ?19, cancelled_at = ?20, last_consulted_at = ?21, updated_at = ?21 WHERE id = ?22")
      .bind(contentHash, cnj, tribunal, courtBody, itemString(item, ["classeProcessual", "nomeClasse", "classe"]), itemString(item, ["tipoComunicacao"]), itemString(item, ["tipoDocumento"]), availableOn, publishedOn, officialUrl(item), certificate, partiesJson, text, processingStatus, analysis.classification, analysis.confidence, analysis.reason, JSON.stringify(analysis.summary), analysis.suggestedAction, cancellationReason ? (dateOnly(item.data_cancelamento) ?? stamp) : null, stamp, publicationId).run();
  } else {
    await env.DB.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, cnj_number, tribunal, court_body, procedural_class, communication_type, document_type, available_on, published_on, official_url, certificate_url, parties_json, original_text, processing_status, classification, classification_confidence, classification_reason, summary_json, suggested_action, last_consulted_at, cancelled_at, updated_at, found_by) VALUES (?1, 'djen', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25)")
      .bind(publicationId, sourcePublicationId, contentHash, cnj, tribunal, courtBody, itemString(item, ["classeProcessual", "nomeClasse", "classe"]), itemString(item, ["tipoComunicacao"]), itemString(item, ["tipoDocumento"]), availableOn, publishedOn, officialUrl(item), certificate, partiesJson, text, processingStatus, analysis.classification, analysis.confidence, analysis.reason, JSON.stringify(analysis.summary), analysis.suggestedAction, stamp, cancellationReason ? (dateOnly(item.data_cancelamento) ?? stamp) : null, stamp, foundBy).run();
    await env.DB.prepare("INSERT INTO publication_actions (id, publication_id, actor_id, action_type, observation) VALUES (?1, ?2, ?3, 'captured', ?4)")
      .bind(crypto.randomUUID(), publicationId, actor?.id ?? null, foundBy === "varredura" ? "Encontrada na varredura por número de processo (não citava advogado monitorado)." : "Capturada na consulta oficial do DJEN.").run();
  }
  await env.DB.prepare("DELETE FROM publication_lawyers WHERE publication_id = ?1").bind(publicationId).run();
  for (const lawyer of lawyers) await env.DB.prepare("INSERT OR IGNORE INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?1, ?2, ?3)").bind(publicationId, lawyer.id, lawyer.id === currentLawyer?.id ? "recipient" : "mentioned").run();
  await linkProcess(env, publicationId, cnj);
  await storeDeadlines(env, publicationId, availableOn, publishedOn, analysis);
  await storePublicationAnalysis(env, publicationId);
  await syncHearingDeadlines(env, publicationId);
  await env.DB.prepare("INSERT INTO publication_audit_logs (id, publication_id, actor_id, action, metadata_json) VALUES (?1, ?2, ?3, ?4, ?5)").bind(crypto.randomUUID(), publicationId, actor?.id ?? null, existing ? "publication.updated" : "publication.captured", JSON.stringify({ source: "djen", foundBy, sourcePublicationId, needsReview: true })).run();
  if (!existing && !cancellationReason && !options.skipCriminalAlert && isCriminalPublication(courtBody, itemString(item, ["classeProcessual", "nomeClasse", "classe"]))) {
    await safeDispatchCriminalAlert(env, {
      publicationId,
      tribunal,
      courtBody,
      cnj,
      text,
      publishedOn,
      availableOn,
      proceduralClass: itemString(item, ["classeProcessual", "nomeClasse", "classe"]),
    });
  }
  return existing ? "updated" : "imported";
}

/**
 * Grava como intimação uma comunicação achada pela varredura por número de processo — aquela que a busca
 * por OAB não traz porque o ato foi endereçado a outro advogado do mesmo processo. Fica marcada com
 * `found_by = 'varredura'` para a equipe saber a origem e para o desfazimento ser trivial.
 * O alerta criminal não dispara por este caminho: a equipe confere antes.
 */
export async function persistSweepCommunication(env: AppEnv, item: DjenItem): Promise<"imported" | "updated"> {
  return persistCommunication(env, item, null, null, { foundBy: "varredura", skipCriminalAlert: true });
}

export async function syncPublications(env: AppEnv, actor: SessionUser | null, options: { lookbackDays?: number; from?: string; to?: string } = {}): Promise<{ status: string; imported: number; updated: number; requests: number; errors: string[]; window: { from: string; to: string } }> {
  const settings = await env.DB.prepare("SELECT lookback_days AS lookbackDays, active FROM publication_settings WHERE id = 'default'").first<{ lookbackDays: number; active: number }>();
  const window = options.from && options.to ? { from: options.from, to: options.to } : dateWindow(Math.min(Math.max(options.lookbackDays ?? settings?.lookbackDays ?? 7, 1), 90));
  const logId = crypto.randomUUID();
  const startedAt = now();
  const staleBefore = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO publication_sync_locks (id, sync_id, started_at) VALUES (1, ?1, ?2)").bind(logId, startedAt),
    env.DB.prepare("UPDATE publication_sync_locks SET sync_id = ?1, started_at = ?2 WHERE id = 1 AND started_at < ?3").bind(logId, startedAt, staleBefore),
  ]);
  const lock = await env.DB.prepare("SELECT sync_id AS syncId FROM publication_sync_locks WHERE id = 1").first<{ syncId: string }>();
  if (lock?.syncId !== logId) return { status: "busy", imported: 0, updated: 0, requests: 0, errors: ["Já existe uma sincronização de publicações em andamento."], window };

  let logCreated = false;
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE publication_sync_logs SET finished_at = ?1, status = 'failed', error_message = ?2 WHERE status = 'running' AND started_at < ?3").bind(startedAt, "Execução encerrada automaticamente por timeout antes de uma nova sincronização.", staleBefore),
      env.DB.prepare("INSERT INTO publication_sync_logs (id, source, started_at, status, window_start, window_end, created_by) VALUES (?1, 'djen', ?2, 'running', ?3, ?4, ?5)").bind(logId, startedAt, window.from, window.to, actor?.id ?? null),
    ]);
    logCreated = true;
    if (settings?.active === 0 && !actor) {
      await env.DB.prepare("UPDATE publication_sync_logs SET finished_at = ?1, status = 'success', error_message = ?2 WHERE id = ?3").bind(now(), "Monitoramento desativado nas configurações.", logId).run();
      return { status: "disabled", imported: 0, updated: 0, requests: 0, errors: [], window };
    }
    let imported = 0;
    let updated = 0;
    let requests = 0;
    const errors: string[] = [];
    for (const lawyer of await activeLawyers(env)) {
      try {
        let page = 1;
        while (page <= MAX_PAGES_PER_LAWYER) {
          const response = await djenPage(env, lawyer, window.from, window.to, page);
          requests += 1;
          for (const item of response.items ?? []) {
            try {
              if (await persistCommunication(env, item, lawyer, actor) === "imported") imported += 1;
              else updated += 1;
            } catch (reason) {
              errors.push(lawyer.normalizedIdentifier + ": " + (reason instanceof Error ? reason.message : "publicação rejeitada"));
            }
          }
          const count = Number(response.count ?? 0);
          if (!response.items?.length || response.items.length < PAGE_SIZE || page * PAGE_SIZE >= count) break;
          page += 1;
        }
      } catch (reason) {
        errors.push(lawyer.normalizedIdentifier + ": " + (reason instanceof Error ? reason.message : "falha de consulta"));
      }
    }
    const status = errors.length === 0 ? "success" : imported + updated > 0 ? "partial" : "failed";
    await env.DB.prepare("UPDATE publication_sync_logs SET finished_at = ?1, status = ?2, request_count = ?3, imported_count = ?4, updated_count = ?5, error_message = ?6 WHERE id = ?7").bind(now(), status, requests, imported, updated, errors.length ? errors.slice(0, 10).join(" | ") : null, logId).run();
    if (actor) await audit(env, actor, "publication.sync", "publication_sync", logId, { status, requests, imported, updated, errorCount: errors.length });
    return { status, imported, updated, requests, errors, window };
  } catch (reason) {
    if (logCreated) await env.DB.prepare("UPDATE publication_sync_logs SET finished_at = ?1, status = 'failed', error_message = ?2 WHERE id = ?3 AND status = 'running'").bind(now(), reason instanceof Error ? reason.message : "Falha inesperada na sincronização.", logId).run();
    throw reason;
  } finally {
    await env.DB.prepare("DELETE FROM publication_sync_locks WHERE id = 1 AND sync_id = ?1").bind(logId).run();
  }
}

function foldedSearchSql(field: string): string {
  let expression = `LOWER(COALESCE(${field}, ''))`;
  for (const [code, replacement] of [[225, "a"], [224, "a"], [227, "a"], [226, "a"], [228, "a"], [233, "e"], [232, "e"], [234, "e"], [235, "e"], [237, "i"], [236, "i"], [238, "i"], [239, "i"], [243, "o"], [242, "o"], [245, "o"], [244, "o"], [246, "o"], [250, "u"], [249, "u"], [251, "u"], [252, "u"], [231, "c"]] as const) {
    expression = `REPLACE(${expression}, char(${code}), '${replacement}')`;
  }
  return expression;
}

/** Vê todas as intimações: administrador ou quem tem "Ver todas as intimações" ligado (cobertura). */
export function seesAllPublications(user: SessionUser): boolean {
  // Sessão real sempre traz publicationsAll (Master = sempre). Sem o campo (chamadas internas antigas), administrador vê tudo.
  return Boolean(user.isOwner) || user.publicationsAll === true || (user.publicationsAll === undefined && user.role === "admin");
}

/**
 * Quais intimações a pessoa enxerga. Sem "Ver todas", só as que têm tarefa (não cancelada) para ela,
 * as em que ela é a responsável ou em que é o advogado monitorado.
 */
export function scopeWhere(user: SessionUser, values: Array<string | number>): string {
  if (seesAllPublications(user)) return "1 = 1";
  const first = values.length + 1;
  const second = values.length + 2;
  const third = values.length + 3;
  values.push(user.id, user.id, user.id);
  return "(p.assigned_user_id = ?" + first
    + " OR EXISTS (SELECT 1 FROM publication_lawyers pl_scope JOIN monitored_lawyers ml_scope ON ml_scope.id = pl_scope.lawyer_id WHERE pl_scope.publication_id = p.id AND ml_scope.user_id = ?" + second + ")"
    + " OR EXISTS (SELECT 1 FROM publication_tasks pt_scope JOIN tasks t_scope ON t_scope.id = pt_scope.task_id WHERE pt_scope.publication_id = p.id AND t_scope.assignee_id = ?" + third + " AND t_scope.status <> 'cancelled'))";
}

const CRIMINAL_SIGNAL = /\b(criminal|penal|viol[êe]ncia dom[ée]stica|habeas corpus|inqu[ée]rito|j[úu]ri)\b/i;
const CRIMINAL_CLASS_SIGNAL = /\b(criminal|penal|habeas corpus|j[úu]ri|inqu[ée]rito|viol[êe]ncia dom[ée]stica)\b/i;
const CIVIL_CLASS_SIGNAL = /\b(c[íi]vel|consumidor|trabalh|fam[íi]lia|empresarial|tribut[áa]ri|fazend|previd[êe]nci|administrativ|comercial|falimentar|execu[çc][ãa]o fiscal)\b/i;

export function isCriminalPublication(courtBody: string | null, proceduralClass: string | null): boolean {
  const classText = proceduralClass ?? "";
  // 1) Classe explicitamente criminal vence tudo.
  if (CRIMINAL_CLASS_SIGNAL.test(classText)) return true;
  // 2) Classe explicitamente cível/fazendária/trabalhista etc. NÃO é criminal,
  //    mesmo que o nome do órgão seja misto tipo "Vara Cível, Criminal e de Execuções Penais".
  if (CIVIL_CLASS_SIGNAL.test(classText)) return false;
  // 3) Fallback: olhar órgão + classe (classe ambígua ou vazia).
  return CRIMINAL_SIGNAL.test(`${courtBody ?? ""} ${classText}`);
}

export function criminalConditionSql(alias: string): string {
  // Normaliza pontuação em espaço e circunda com espaços pra testar palavras isoladas.
  // Evita o bug antigo: "jurisdicional" NÃO deve casar "júri", "penalidade" NÃO deve casar "penal", etc.
  // Mesma lógica do isCriminalPublication: classe cível vence órgão misto.
  const classWrapped = `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(' ' || COALESCE(${alias}.procedural_class,'') || ' '),',',' '),'.',' '),'/',' '),'(',' '),')',' '),'-',' ')`;
  const bothWrapped = `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(' ' || COALESCE(${alias}.court_body,'') || ' ' || COALESCE(${alias}.procedural_class,'') || ' '),',',' '),'.',' '),'/',' '),'(',' '),')',' '),'-',' ')`;
  const criminalClassWords = ["criminal", "penal", "habeas corpus", "júri", "juri", "inquérito", "inquerito", "violência doméstica", "violencia domestica"];
  const civilClassWords = ["cível", "civel", "consumidor", "trabalhista", "trabalho", "família", "familia", "empresarial", "tributário", "tributario", "fazenda", "fazendária", "fazendaria", "previdenciário", "previdenciario", "administrativo", "administrativa", "comercial", "falimentar", "fiscal"];
  const fallbackWords = ["criminal", "penal", "violência doméstica", "violencia domestica", "habeas corpus", "inquérito", "inquerito", "júri", "juri"];
  const criminalClassCond = criminalClassWords.map((word) => `${classWrapped} LIKE '% ${word} %'`).join(" OR ");
  const civilClassCond = civilClassWords.map((word) => `${classWrapped} LIKE '% ${word} %'`).join(" OR ");
  const fallbackCond = fallbackWords.map((word) => `${bothWrapped} LIKE '% ${word} %'`).join(" OR ");
  return `((${criminalClassCond}) OR (NOT (${civilClassCond}) AND (${fallbackCond})))`;
}

export type UrgencyLevel = "medio" | "urgente" | "prioritario";

export function publicationUrgencyLevel(dueOn: string | null, today: string = now().slice(0, 10)): UrgencyLevel {
  if (!dueOn) return "prioritario";
  const diffDays = Math.ceil((new Date(`${dueOn}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000);
  if (diffDays <= 1) return "prioritario";
  if (diffDays <= 5) return "urgente";
  return "medio";
}

function effectiveDueOn(row: Pick<PublicationRow, "legalOn" | "legalStatus" | "criticalOn">): string | null {
  if (row.legalStatus === "confirmed" && row.legalOn) return row.legalOn;
  return row.criticalOn ?? row.legalOn ?? null;
}

export function mapPublication(row: PublicationRow): Record<string, unknown> {
  const { originalText, ...publicRow } = row;
  void originalText;
  const repairedPublicRow = Object.fromEntries(Object.entries(publicRow).map(([key, value]) => [
    key,
    key === "summaryJson" ? repairMojibakeJson(typeof value === "string" ? value : null) : typeof value === "string" ? repairMojibake(value) : value,
  ]));
  const summary = parseJson<Record<string, unknown> | null>(typeof repairedPublicRow.summaryJson === "string" ? repairedPublicRow.summaryJson : null, null);
  const repairedSummary = summary
    ? Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, typeof value === "string" ? repairMojibake(value) : value]))
    : null;
  return {
    ...repairedPublicRow,
    cnjNumber: formatCnj(row.cnjNumber),
    lawyers: row.lawyerNames ? row.lawyerNames.split(",").filter(Boolean) : [],
    summary: repairedSummary,
    parties: parseJson(repairMojibakeJson(row.partiesJson), []),
    needsReview: row.processingStatus === "needs_review" || row.legalStatus !== "confirmed",
    isCriminal: isCriminalPublication(row.courtBody, row.proceduralClass),
    urgencyLevel: row.operationalStatus === "completed" ? null : publicationUrgencyLevel(effectiveDueOn(row)),
    deadlines: { ideal: row.idealOn, critical: row.criticalOn, legal: row.legalOn, legalStatus: row.legalStatus, legalPresumed: row.legalRule === "configured_rule" },
  };
}

/** Acrescenta ao card/detalhe os textos enriquecidos (determinação, providência, pontos de atenção). Nunca derruba a listagem. */
async function withInsights(env: AppEnv, rows: PublicationRow[], full: boolean): Promise<Array<Record<string, unknown>>> {
  const mapped = rows.map(mapPublication);
  if (!rows.length) return mapped;
  let analyses = new Map<string, InsightInput["analysis"]>();
  try {
    const ids = rows.map((row) => row.id);
    const found = await env.DB.prepare(`SELECT publication_id AS id, doc_kind AS docKind, category, event_name AS eventName, client_name AS clientName, counterparty_name AS counterpartyName,
        deadline_days AS deadlineDays, deadline_method AS deadlineMethod, deadline_method_explicit AS deadlineMethodExplicit, deadline_on AS deadlineOn, deadline_generic AS deadlineGeneric,
        deadline_origin AS deadlineOrigin, outcome, amounts_json AS amountsJson, hearing_on AS hearingOn, hearing_time AS hearingTime, hearing_kind AS hearingKind, session_from AS sessionFrom, session_to AS sessionTo
      FROM publication_analysis WHERE publication_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<NonNullable<InsightInput["analysis"]> & { id: string }>();
    analyses = new Map((found.results ?? []).map((item) => [item.id, item]));
  } catch { /* tabela ainda não migrada: o card segue com o resumo gravado */ }
  return mapped.map((item, index) => {
    const row = rows[index];
    try {
      const insights = buildInsights({ text: row.originalText ?? "", cnj: row.cnjNumber, tribunal: row.tribunal, courtBody: row.courtBody, proceduralClass: row.proceduralClass, partiesJson: row.partiesJson, analysis: analyses.get(row.id) ?? null }, full);
      return { ...item, insights };
    } catch (reason) {
      console.error(JSON.stringify({ event: "publication.insights_failed", id: row.id, reason: reason instanceof Error ? reason.message : "unknown" }));
      return item;
    }
  });
}

export const publicationColumns = "p.id, p.source, p.found_by AS foundBy, p.source_publication_id AS sourcePublicationId, p.content_hash AS contentHash, p.process_id AS processId, p.cnj_number AS cnjNumber, p.tribunal, p.court_body AS courtBody, p.procedural_class AS proceduralClass, p.communication_type AS communicationType, p.document_type AS documentType, p.available_on AS availableOn, p.published_on AS publishedOn, p.official_url AS officialUrl, p.certificate_url AS certificateUrl, p.parties_json AS partiesJson, p.original_text AS originalText, p.processing_status AS processingStatus, p.operational_status AS operationalStatus, p.classification, p.classification_confidence AS classificationConfidence, p.classification_reason AS classificationReason, p.summary_json AS summaryJson, p.suggested_action AS suggestedAction, p.assigned_user_id AS assignedUserId, assigned.name AS assignedUserName, GROUP_CONCAT(DISTINCT ml.full_name) AS lawyerNames, (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'ideal') AS idealOn, (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'critical') AS criticalOn, (SELECT due_on FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalOn, (SELECT status FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalStatus, (SELECT rule_key FROM publication_deadlines WHERE publication_id = p.id AND kind = 'legal') AS legalRule, p.last_consulted_at AS lastConsultedAt, p.created_at AS createdAt, p.updated_at AS updatedAt";

async function assertAccess(env: AppEnv, user: SessionUser, publicationId: string): Promise<PublicationRow> {
  const row = await env.DB.prepare("SELECT " + publicationColumns + " FROM judicial_publications p LEFT JOIN users assigned ON assigned.id = p.assigned_user_id LEFT JOIN publication_lawyers pl ON pl.publication_id = p.id LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE p.id = ?1 GROUP BY p.id").bind(publicationId).first<PublicationRow>();
  if (!row) throw new HttpError("Publicação não encontrada.", 404);
  if (seesAllPublications(user)) return row;
  const allowed = row.assignedUserId === user.id
    || await env.DB.prepare("SELECT 1 FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.publication_id = ?1 AND ml.user_id = ?2").bind(publicationId, user.id).first()
    || await env.DB.prepare("SELECT 1 FROM publication_tasks pt JOIN tasks t ON t.id = pt.task_id WHERE pt.publication_id = ?1 AND t.assignee_id = ?2 AND t.status <> 'cancelled'").bind(publicationId, user.id).first();
  if (!allowed) throw new HttpError("Você não tem acesso a esta publicação.", 403);
  return row;
}

export async function recordAction(env: AppEnv, user: SessionUser, publicationId: string, actionType: string, values: { situation?: string | null; observation?: string | null; whatWasDone?: string | null; doneAt?: string | null; protocolStatus?: string | null; protocolNumber?: string | null; protocolDate?: string | null; cnjMismatchConfirmed?: boolean }): Promise<void> {
  await env.DB.prepare("INSERT INTO publication_actions (id, publication_id, actor_id, action_type, situation, observation, what_was_done, done_at, protocol_status, protocol_number, protocol_date) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)").bind(crypto.randomUUID(), publicationId, user.id, actionType, values.situation ?? null, values.observation ?? null, values.whatWasDone ?? null, values.doneAt ?? null, values.protocolStatus ?? null, values.protocolNumber ?? null, values.protocolDate ?? null).run();
  await env.DB.prepare("INSERT INTO publication_audit_logs (id, publication_id, actor_id, action, metadata_json) VALUES (?1, ?2, ?3, ?4, ?5)").bind(crypto.randomUUID(), publicationId, user.id, "publication." + actionType, JSON.stringify(values)).run();
}

export async function publicationSummary(env: AppEnv, user: SessionUser): Promise<Response> {
  const values: Array<string | number> = [];
  const scope = scopeWhere(user, values);
  const todayInManaus = manausDate();
  const stats = await env.DB.prepare("SELECT SUM(CASE WHEN p.published_on = ?" + (values.length + 1) + " OR p.available_on = ?" + (values.length + 1) + " THEN 1 ELSE 0 END) AS receivedToday, SUM(CASE WHEN p.operational_status = 'new' THEN 1 ELSE 0 END) AS pendingReading, SUM(CASE WHEN p.operational_status = 'new' THEN 1 ELSE 0 END) AS awaitingReading, SUM(CASE WHEN p.operational_status != 'new' THEN 1 ELSE 0 END) AS read, SUM(CASE WHEN p.operational_status IN ('action_started', 'awaiting_documents', 'awaiting_guidance') THEN 1 ELSE 0 END) AS pendingAction, SUM(CASE WHEN d.due_on IS NOT NULL AND d.due_on BETWEEN date('now', '-4 hours') AND date('now', '-4 hours', '+7 day') AND d.kind IN ('ideal', 'critical', 'legal') AND d.status != 'invalidated' THEN 1 ELSE 0 END) AS upcomingDeadlines, SUM(CASE WHEN p.operational_status != 'completed' AND (d.status = 'suggested' OR d.due_on < date('now', '-4 hours')) THEN 1 ELSE 0 END) AS critical, SUM(CASE WHEN p.operational_status = 'completed' THEN 1 ELSE 0 END) AS completed FROM judicial_publications p LEFT JOIN publication_deadlines d ON d.publication_id = p.id AND d.kind = 'legal' WHERE " + scope).bind(...values, todayInManaus).first<Record<string, number>>();
  const unlinkedRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM judicial_publications p WHERE p.cancelled_at IS NULL AND p.process_id IS NULL AND p.operational_status != 'completed' AND " + scope).bind(...values).first<{ n: number }>();
  const lastSync = await env.DB.prepare("SELECT id, source, started_at AS startedAt, finished_at AS finishedAt, status, window_start AS windowStart, window_end AS windowEnd, request_count AS requestCount, imported_count AS importedCount, updated_count AS updatedCount, error_message AS errorMessage FROM publication_sync_logs ORDER BY started_at DESC LIMIT 1").first();
  const source = await env.DB.prepare("SELECT active, interval_minutes AS intervalMinutes, lookback_days AS lookbackDays FROM publication_settings WHERE id = 'default'").first<{ active: number; intervalMinutes: number; lookbackDays: number }>();
  return json({
    stats: {
      receivedToday: Number(stats?.receivedToday ?? 0),
      pendingReading: Number(stats?.pendingReading ?? 0),
      awaitingReading: Number(stats?.awaitingReading ?? 0),
      read: Number(stats?.read ?? 0),
      pendingAction: Number(stats?.pendingAction ?? 0),
      upcomingDeadlines: Number(stats?.upcomingDeadlines ?? 0),
      critical: Number(stats?.critical ?? 0),
      completed: Number(stats?.completed ?? 0),
      unlinked: Number(unlinkedRow?.n ?? 0),
    },
    source: { name: "DJEN / CNJ", active: Boolean(source?.active), intervalMinutes: source?.intervalMinutes ?? 60, scheduleLabel: "07h, 12h e 17h (Manaus)", lookbackDays: source?.lookbackDays ?? 7, lastSync: lastSync ?? null },
  });
}

export async function listMonitoredLawyers(env: AppEnv, user: SessionUser): Promise<Response> {
  if (user.role !== "admin") throw new HttpError("Apenas o administrador pode consultar o cadastro de monitoramento.", 403);
  const result = await env.DB.prepare("SELECT ml.id, ml.user_id AS userId, ml.full_name AS fullName, ml.oab_number AS oabNumber, ml.oab_state AS oabState, ml.normalized_identifier AS normalizedIdentifier, ml.active, u.name AS userName FROM monitored_lawyers ml LEFT JOIN users u ON u.id = ml.user_id ORDER BY ml.full_name COLLATE NOCASE").all<LawyerRow>();
  return json({ lawyers: result.results });
}

export async function updateMonitoredLawyer(request: Request, env: AppEnv, user: SessionUser, lawyerId: string): Promise<Response> {
  if (user.role !== "admin") throw new HttpError("Apenas o administrador pode alterar o cadastro de monitoramento.", 403);
  const input = await readJson<{ userId?: unknown; active?: unknown }>(request);
  const userId = input.userId === null || input.userId === "" ? null : cleanText(input.userId, 160);
  if (userId && !await env.DB.prepare("SELECT id FROM users WHERE id = ?1 AND active = 1").bind(userId).first()) throw new HttpError("Selecione um usuário ativo.", 422);
  const active = input.active === undefined ? null : input.active === true ? 1 : input.active === false ? 0 : null;
  if (input.active !== undefined && active === null) throw new HttpError("Informe um estado de monitoramento válido.", 422);
  const fields: string[] = [];
  const values: Array<string | number | null> = [];
  if (input.userId !== undefined) { fields.push("user_id = ?" + (values.length + 1)); values.push(userId); }
  if (active !== null) { fields.push("active = ?" + (values.length + 1)); values.push(active); }
  if (!fields.length) throw new HttpError("Nenhuma alteração informada.", 422);
  fields.push("updated_at = ?" + (values.length + 1)); values.push(now()); values.push(lawyerId);
  const result = await env.DB.prepare("UPDATE monitored_lawyers SET " + fields.join(", ") + " WHERE id = ?" + values.length).bind(...values).run();
  if (!result.meta.changes) throw new HttpError("Advogado monitorado não encontrado.", 404);
  await audit(env, user, "publication.lawyer.update", "monitored_lawyer", lawyerId, { active, linkedUser: Boolean(userId) });
  return json({ ok: true });
}

/** Período e filtros do relatório de intimações (usado pelo resumo e pelo PDF com o inteiro teor). */
function reportFilter(user: SessionUser, url: URL, today: string): { from: string; to: string; where: string; values: Array<string | number> } {
  const from = dateOnly(url.searchParams.get("from")) ?? new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const to = dateOnly(url.searchParams.get("to")) ?? today;
  if (from > to) throw new HttpError("A data inicial deve ser anterior ou igual à data final.", 422);
  const status = cleanText(url.searchParams.get("status"), 50);
  const lawyerId = cleanText(url.searchParams.get("lawyerId"), 160);
  const assignedUserId = cleanText(url.searchParams.get("assignedUserId"), 160);
  const tribunal = cleanText(url.searchParams.get("tribunal"), 120);
  const communicationType = cleanText(url.searchParams.get("communicationType"), 120);
  const criminalOnly = url.searchParams.get("criminal") === "1";

  const values: Array<string | number> = [];
  const conditions = [scopeWhere(user, values), "COALESCE(p.published_on, p.available_on) BETWEEN ?" + (values.length + 1) + " AND ?" + (values.length + 2)];
  values.push(from, to);
  if (status) { conditions.push("p.operational_status = ?" + (values.length + 1)); values.push(status); }
  if (lawyerId) { conditions.push("EXISTS (SELECT 1 FROM publication_lawyers pl_r WHERE pl_r.publication_id = p.id AND pl_r.lawyer_id = ?" + (values.length + 1) + ")"); values.push(lawyerId); }
  if (assignedUserId) { conditions.push("p.assigned_user_id = ?" + (values.length + 1)); values.push(assignedUserId); }
  if (tribunal) { conditions.push("p.tribunal = ?" + (values.length + 1)); values.push(tribunal); }
  if (communicationType) { conditions.push("p.communication_type = ?" + (values.length + 1)); values.push(communicationType); }
  if (criminalOnly) conditions.push(criminalConditionSql("p"));
  const where = conditions.join(" AND ");

  return { from, to, where, values };
}

export async function publicationsReport(env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const today = manausDate();
  const { from, to, where, values } = reportFilter(user, url, today);

  const [totalRow, byStatus, byLawyer, byAssignee, byTribunal, deadlineRows] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS total FROM judicial_publications p WHERE ${where}`).bind(...values).first<{ total: number }>(),
    env.DB.prepare(`SELECT p.operational_status AS status, COUNT(*) AS total FROM judicial_publications p WHERE ${where} GROUP BY p.operational_status ORDER BY total DESC`).bind(...values).all<{ status: string; total: number }>(),
    env.DB.prepare(`SELECT ml.id AS lawyerId, ml.full_name AS lawyerName, COUNT(DISTINCT p.id) AS total
      FROM judicial_publications p
      JOIN publication_lawyers pl ON pl.publication_id = p.id AND pl.relation_type = 'recipient'
      JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
      WHERE ${where} GROUP BY ml.id ORDER BY total DESC`).bind(...values).all<{ lawyerId: string; lawyerName: string; total: number }>(),
    env.DB.prepare(`SELECT p.assigned_user_id AS assignedUserId, COALESCE(assigned.name, 'Sem responsável') AS assignedUserName, COUNT(*) AS total
      FROM judicial_publications p LEFT JOIN users assigned ON assigned.id = p.assigned_user_id
      WHERE ${where} GROUP BY p.assigned_user_id ORDER BY total DESC`).bind(...values).all<{ assignedUserId: string | null; assignedUserName: string; total: number }>(),
    env.DB.prepare(`SELECT COALESCE(p.tribunal, 'Não informado') AS tribunal, COUNT(*) AS total FROM judicial_publications p WHERE ${where} GROUP BY COALESCE(p.tribunal, 'Não informado') ORDER BY total DESC`).bind(...values).all<{ tribunal: string; total: number }>(),
    env.DB.prepare(`SELECT p.id,
        (SELECT d.due_on FROM publication_deadlines d WHERE d.publication_id = p.id AND d.kind = 'legal' AND d.status = 'confirmed') AS dueOn,
        (SELECT a.done_at FROM publication_actions a WHERE a.publication_id = p.id AND a.action_type = 'completed' ORDER BY a.done_at DESC LIMIT 1) AS doneAt
      FROM judicial_publications p WHERE ${where}`).bind(...values).all<{ id: string; dueOn: string | null; doneAt: string | null }>(),
  ]);

  let onTime = 0;
  let missed = 0;
  let pending = 0;
  let noDeadline = 0;
  for (const row of deadlineRows.results) {
    if (!row.dueOn) { noDeadline += 1; continue; }
    if (row.doneAt) { if (row.doneAt.slice(0, 10) <= row.dueOn) onTime += 1; else missed += 1; }
    else if (row.dueOn < today) missed += 1;
    else pending += 1;
  }

  return json({
    from, to,
    total: Number(totalRow?.total ?? 0),
    byStatus: byStatus.results,
    byLawyer: byLawyer.results,
    byAssignee: byAssignee.results,
    byTribunal: byTribunal.results,
    deadlines: { onTime, missed, pending, noDeadline },
  });
}

let renormalizing = false;

/**
 * Corrige em lotes o que já está gravado (marcação HTML, letras perdidas, resumos antigos). É idempotente, então não precisa de trava no banco:
 * a tabela publication_sync_locks só aceita o id 1 (da sincronização), e a tentativa de usar o id 2 falhava em silêncio e nada era corrigido.
 */
export async function renormalizeLegacyPublications(env: AppEnv): Promise<void> {
  if (renormalizing) return;
  renormalizing = true;
  try {
    const rows = await env.DB.prepare("SELECT id, original_text AS originalText FROM judicial_publications WHERE original_text LIKE '%<style%' OR original_text LIKE '%</style>%' OR original_text LIKE '%<script%' OR original_text LIKE '%body{%' OR original_text LIKE '%#div%' OR instr(original_text, char(65533)) > 0 LIMIT 100").all<{ id: string; originalText: string }>();
    for (const row of rows.results ?? []) {
      const normalized = repairMojibake(stripMarkup(row.originalText));
      if (!normalized || normalized === row.originalText) continue;
      const stamp = now();
      await env.DB.prepare("UPDATE judicial_publications SET original_text = ?1, updated_at = ?2 WHERE id = ?3").bind(normalized, stamp, row.id).run();
    }
    // Resumos gravados com o dispositivo errado ("s relevantes citados…", vindo da lista "Dispositivos relevantes citados" da ementa): recalcula uma vez.
    const stale = await env.DB.prepare("SELECT id, original_text AS originalText, cnj_number AS cnj, summary_json AS summaryJson FROM judicial_publications WHERE summary_json LIKE '%:\"s relevantes citad%' LIMIT 50").all<{ id: string; originalText: string; cnj: string | null; summaryJson: string }>();
    for (const row of stale.results ?? []) {
      let previous: Record<string, unknown> = {};
      try { previous = JSON.parse(row.summaryJson) as Record<string, unknown>; } catch { /* recomeça do zero */ }
      const fresh = heuristicAnalysis(repairMojibake(stripMarkup(row.originalText)), typeof previous.responsibleLawyer === "string" ? previous.responsibleLawyer : "", row.cnj).summary;
      await env.DB.prepare("UPDATE judicial_publications SET summary_json = ?1, updated_at = ?2 WHERE id = ?3").bind(JSON.stringify({ ...previous, whatHappened: fresh.whatHappened, determination: fresh.determination }), now(), row.id).run();
      await storePublicationAnalysis(env, row.id);
    }
  } finally {
    renormalizing = false;
  }
}

export async function listPublications(env: AppEnv, user: SessionUser, url: URL, ctx?: ExecutionContext): Promise<Response> {
  const values: Array<string | number> = [];
  const conditions = [scopeWhere(user, values)];
  const query = cleanText(url.searchParams.get("q"), 160);
  const status = cleanText(url.searchParams.get("status"), 50);
  const lawyerId = cleanText(url.searchParams.get("lawyerId"), 160);
  const tab = cleanText(url.searchParams.get("tab"), 30);
  const focus = cleanText(url.searchParams.get("focus"), 40);
  if (query) {
    const normalizedCnjQuery = normalizeCnj(query);
    if (normalizedCnjQuery) {
      const index = values.length + 1;
      // CNJ completo deve consultar a comunicação recebida, não apenas o processo
      // associado. Isso evita misturar publicações quando existe um vínculo antigo
      // ou manual divergente; o fallback do processo vale somente sem CNJ na publicação.
      conditions.push("(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(p.cnj_number, ''), '-', ''), '.', ''), '/', ''), ' ', '') = ?" + index + " OR (p.cnj_number IS NULL AND EXISTS (SELECT 1 FROM legal_processes lp_exact WHERE lp_exact.id = p.process_id AND REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(lp_exact.normalized_cnj, ''), '-', ''), '.', ''), '/', ''), ' ', '') = ?" + index + ")))" );
      values.push(normalizedCnjQuery);
    } else {
      const text = "%" + repairMojibake(query).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/[%_]/g, "") + "%";
      const searchFields = [
        "p.cnj_number", "p.source_publication_id", "p.classification", "p.original_text", "p.tribunal", "p.court_body", "p.procedural_class",
        "p.communication_type", "p.document_type", "p.summary_json", "p.suggested_action", "p.parties_json",
      ];
      const index = values.length + 1;
      const fieldConditions = searchFields.map((field, offset) => foldedSearchSql(field) + " LIKE ?" + (index + offset));
      const lawyerIndex = index + searchFields.length;
      const processIndex = lawyerIndex + 1;
      const processFields = ["lp_q.normalized_cnj", "lp_q.cnj_number", "lp_q.title", "lp_q.parties_json"];
      const processConditions = processFields.map((field, offset) => foldedSearchSql(field) + " LIKE ?" + (processIndex + offset));
      const searchConditions = [
        ...fieldConditions,
        "EXISTS (SELECT 1 FROM publication_lawyers pl_q JOIN monitored_lawyers ml_q ON ml_q.id = pl_q.lawyer_id WHERE pl_q.publication_id = p.id AND " + foldedSearchSql("ml_q.full_name") + " LIKE ?" + lawyerIndex + ")",
        "EXISTS (SELECT 1 FROM legal_processes lp_q WHERE lp_q.id = p.process_id AND (" + processConditions.join(" OR ") + "))",
      ];
      const searchValues = [...searchFields.map(() => text), text, ...processFields.map(() => text)];
      const digits = query.replace(/\D/g, "");
      if (digits.length >= 6) {
        const cnjIndex = index + searchValues.length;
        searchConditions.push("REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(p.cnj_number, ''), '-', ''), '.', ''), '/', ''), ' ', '') LIKE ?" + cnjIndex + " OR EXISTS (SELECT 1 FROM legal_processes lp_cnj WHERE lp_cnj.id = p.process_id AND REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(lp_cnj.normalized_cnj, ''), '-', ''), '.', ''), '/', ''), ' ', '') LIKE ?" + (cnjIndex + 1) + ")");
        searchValues.push("%" + digits + "%", "%" + digits + "%");
      }
      conditions.push("(" + searchConditions.join(" OR ") + ")");
      values.push(...searchValues);
    }
  }
  if (status) { conditions.push("p.operational_status = ?" + (values.length + 1)); values.push(status); }
  if (lawyerId) { conditions.push("EXISTS (SELECT 1 FROM publication_lawyers pl_l WHERE pl_l.publication_id = p.id AND pl_l.lawyer_id = ?" + (values.length + 1) + ")"); values.push(lawyerId); }
  if (url.searchParams.get("unlinked") === "true") conditions.push("p.process_id IS NULL");
  if (url.searchParams.get("criminal") === "1") conditions.push(criminalConditionSql("p"));
  if (focus === "received_today") { const idx = values.length + 1; conditions.push("(p.published_on = ?" + idx + " OR p.available_on = ?" + idx + ")"); values.push(manausDate()); }
  if (focus === "unlinked") conditions.push("p.cancelled_at IS NULL AND p.process_id IS NULL AND p.operational_status != 'completed'");
  if (focus === "pending_reading") conditions.push("p.operational_status = 'new'");
  if (focus === "read") conditions.push("p.operational_status != 'new'");
  if (focus === "pending_action") conditions.push("p.operational_status IN ('action_started', 'awaiting_documents', 'awaiting_guidance')");
  if (focus === "upcoming_deadlines") conditions.push("EXISTS (SELECT 1 FROM publication_deadlines d_f WHERE d_f.publication_id = p.id AND d_f.due_on IS NOT NULL AND d_f.due_on BETWEEN date('now', '-4 hours') AND date('now', '-4 hours', '+7 day') AND d_f.kind IN ('ideal', 'critical', 'legal') AND d_f.status != 'invalidated')");
  if (focus === "completed") conditions.push("p.operational_status = 'completed'");
  if (focus === "critical") conditions.push("p.operational_status != 'completed' AND (p.processing_status = 'needs_review' OR EXISTS (SELECT 1 FROM publication_deadlines d_f WHERE d_f.publication_id = p.id AND d_f.kind IN ('critical', 'legal') AND d_f.due_on <= date('now', '+2 day') AND d_f.status != 'invalidated'))");
  if (tab === "new") conditions.push("p.operational_status = 'new'");
  if (tab === "pending") conditions.push("p.operational_status IN ('new', 'in_analysis', 'action_started', 'awaiting_documents', 'awaiting_guidance')");
  if (tab === "in_progress") conditions.push("p.operational_status IN ('in_analysis', 'action_started', 'awaiting_documents', 'awaiting_guidance')");
  if (tab === "completed") conditions.push("p.operational_status = 'completed'");
  if (tab === "critical") conditions.push("(p.operational_status != 'completed' AND (p.processing_status = 'needs_review' OR EXISTS (SELECT 1 FROM publication_deadlines d_c WHERE d_c.publication_id = p.id AND d_c.kind IN ('critical', 'legal') AND d_c.due_on <= date('now', '+2 day') AND d_c.status != 'invalidated')))");
  const page = Math.max(1, Math.min(Number(url.searchParams.get("page") ?? 1) || 1, 500));
  const limit = 20;
  const offset = (page - 1) * limit;
  const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM judicial_publications p WHERE " + conditions.join(" AND ")).bind(...values).first<{ total: number }>();
  const listValues = values.concat([limit, offset]);
  const result = await env.DB.prepare("SELECT " + publicationColumns + ", (SELECT tu.name FROM publication_tasks opt JOIN tasks ot ON ot.id = opt.task_id LEFT JOIN users tu ON tu.id = ot.assignee_id WHERE opt.publication_id = p.id AND ot.status NOT IN ('done', 'cancelled') ORDER BY opt.created_at DESC LIMIT 1) AS openTaskAssignee FROM judicial_publications p LEFT JOIN users assigned ON assigned.id = p.assigned_user_id LEFT JOIN publication_lawyers pl ON pl.publication_id = p.id LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE " + conditions.join(" AND ") + " GROUP BY p.id ORDER BY CASE WHEN p.operational_status = 'new' THEN 0 WHEN p.operational_status = 'completed' THEN 2 ELSE 1 END, CASE WHEN " + criminalConditionSql("p") + " THEN 0 ELSE 1 END, COALESCE(p.published_on, p.created_at) DESC LIMIT ?" + (listValues.length - 1) + " OFFSET ?" + listValues.length).bind(...listValues).all<PublicationRow>();
  const total = Number(count?.total ?? 0);
  if (ctx) ctx.waitUntil(renormalizeLegacyPublications(env).catch(() => undefined));
  return json({ publications: await withInsights(env, result.results, false), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

export async function getPublication(env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  const row = await assertAccess(env, user, publicationId);
  const [deadlines, actions, tasks, calendar, lawyers] = await Promise.all([
    env.DB.prepare("SELECT id, kind, due_on AS dueOn, days_count AS daysCount, counting_method AS countingMethod, rule_key AS ruleKey, status, source_text AS sourceText, notes, validated_by AS validatedBy, validated_at AS validatedAt, created_at AS createdAt FROM publication_deadlines WHERE publication_id = ?1 ORDER BY created_at ASC").bind(publicationId).all(),
    env.DB.prepare("SELECT a.id, a.action_type AS actionType, a.situation, a.observation, a.what_was_done AS whatWasDone, a.done_at AS doneAt, a.protocol_status AS protocolStatus, a.protocol_number AS protocolNumber, a.protocol_date AS protocolDate, a.created_at AS createdAt, COALESCE(u.name, 'Sistema') AS actorName FROM publication_actions a LEFT JOIN users u ON u.id = a.actor_id WHERE a.publication_id = ?1 ORDER BY a.created_at DESC").bind(publicationId).all(),
    env.DB.prepare("SELECT t.id, t.title, t.description, t.status, t.priority, t.assignee_id AS assigneeId, u.name AS assigneeName, t.due_at AS dueAt, t.created_at AS createdAt, t.updated_at AS updatedAt FROM publication_tasks pt JOIN tasks t ON t.id = pt.task_id LEFT JOIN users u ON u.id = t.assignee_id WHERE pt.publication_id = ?1 ORDER BY t.updated_at DESC").bind(publicationId).all(),
    env.DB.prepare("SELECT pce.calendar_event_id AS calendarEventId, ce.title, ce.starts_at AS startsAt, ce.ends_at AS endsAt, ce.html_link AS htmlLink FROM publication_calendar_events pce JOIN calendar_events ce ON ce.id = pce.calendar_event_id WHERE pce.publication_id = ?1").bind(publicationId).first(),
    env.DB.prepare("SELECT ml.id, ml.full_name AS fullName, ml.oab_number AS oabNumber, ml.oab_state AS oabState, pl.relation_type AS relationType, ml.user_id AS userId FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE pl.publication_id = ?1 ORDER BY pl.relation_type, ml.full_name").bind(publicationId).all(),
  ]);
  const [enriched] = await withInsights(env, [row], true);
  return json({ publication: { ...enriched, originalText: repairMojibake(row.originalText), deadlines: deadlines.results, actions: actions.results, tasks: tasks.results, calendar: calendar ?? null, lawyerDetails: lawyers.results } });
}

export async function createManualPublication(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  if (user.role !== "admin") throw new HttpError("Apenas o administrador pode criar intimações manuais.", 403);
  const input = await readJson<{ originalText?: unknown; cnjNumber?: unknown; tribunal?: unknown; courtBody?: unknown; communicationType?: unknown; documentType?: unknown; publishedOn?: unknown; availableOn?: unknown; officialUrl?: unknown; lawyerId?: unknown; assignedUserId?: unknown }>(request);
  const text = repairMojibake(cleanText(input.originalText, 40000, true)!);
  const hash = await hashText("manual|" + text + "|" + crypto.randomUUID());
  const cnj = normalizeCnj(input.cnjNumber);
  const analysis = heuristicAnalysis(text, "");
  const id = crypto.randomUUID();
  const stamp = now();
  await env.DB.prepare("INSERT INTO judicial_publications (id, source, content_hash, cnj_number, tribunal, court_body, communication_type, document_type, available_on, published_on, official_url, original_text, processing_status, classification, classification_confidence, classification_reason, summary_json, suggested_action, assigned_user_id, last_consulted_at, updated_at) VALUES (?1, 'manual', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'needs_review', ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?18)")
    .bind(id, hash, cnj, cleanText(input.tribunal, 100), cleanText(input.courtBody, 300), cleanText(input.communicationType, 120), cleanText(input.documentType, 120), dateOnly(input.availableOn), dateOnly(input.publishedOn), cleanText(input.officialUrl, 2000), text, analysis.classification, analysis.confidence, analysis.reason, JSON.stringify(analysis.summary), analysis.suggestedAction, cleanText(input.assignedUserId, 160), stamp).run();
  const lawyerId = cleanText(input.lawyerId, 160);
  if (lawyerId) await env.DB.prepare("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?1, ?2, 'recipient')").bind(id, lawyerId).run();
  await linkProcess(env, id, cnj);
  await storeDeadlines(env, id, dateOnly(input.availableOn), dateOnly(input.publishedOn), analysis);
  await recordAction(env, user, id, "captured", { observation: "Registro manual criado pelo administrador." });
  return json({ id }, { status: 201 });
}

export async function markPublicationRead(request: Request, env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  await assertAccess(env, user, publicationId);
  const input = await readJson<{ situation?: unknown; observation?: unknown }>(request);
  const situation = cleanText(input.situation, 80, true)!;
  const observation = cleanText(input.observation, 4000, true)!;
  const allowed: Record<string, PublicationOperationalStatus> = {
    in_analysis: "in_analysis",
    action_started: "action_started",
    awaiting_documents: "awaiting_documents",
    awaiting_guidance: "awaiting_guidance",
    action_done: "action_done",
    acknowledged_no_action: "acknowledged_no_action",
  };
  const next = allowed[situation];
  if (!next) throw new HttpError("Situação de ciência inválida.", 422);
  const stamp = now();
  await env.DB.prepare("UPDATE judicial_publications SET operational_status = ?1, last_consulted_at = ?2, updated_at = ?2 WHERE id = ?3").bind(next, stamp, publicationId).run();
  await recordAction(env, user, publicationId, "read", { situation, observation });
  return json({ ok: true, status: next });
}

const MEASURE_LABELS: Record<string, string> = {
  petition: "Petição protocolada", appeal: "Recurso interposto", manifestation: "Manifestação nos autos", defense: "Contestação / defesa", compliance: "Cumprimento de determinação",
  hearing: "Audiência / diligência", client_contact: "Contato com o cliente ou a parte", documents: "Juntada de documentos", acknowledgement: "Apenas ciência, sem providência", other: "Outra providência",
};
const COMPLETE_STATUSES: Record<string, PublicationOperationalStatus> = {
  completed: "completed", action_done: "action_done", action_started: "action_started", awaiting_documents: "awaiting_documents", awaiting_guidance: "awaiting_guidance", acknowledged_no_action: "acknowledged_no_action",
};
const PROTOCOL_SYSTEMS = new Set(["PJe", "Projudi", "e-SAJ", "SEEU", "Outro"]);

/** Registra a providência (que também cobre a antiga "ciência"): o que foi feito, situação da demanda, protocolo e retorno. */
export async function completePublication(request: Request, env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  await assertAccess(env, user, publicationId);
  const input = await readJson<ProvidenceCompletionInput>(request);
  const next = await applyProvidenceCompletion(env, user, publicationId, input);
  return json({ ok: true, status: next });
}

export type ProvidenceCompletionInput = { whatWasDone?: unknown; doneAt?: unknown; protocolStatus?: unknown; protocolNumber?: unknown; protocolDate?: unknown; resolved?: unknown; situation?: unknown; measureType?: unknown; returnReceived?: unknown; nextStep?: unknown; followUpOn?: unknown; protocolSystem?: unknown; proofAttached?: unknown };

/** Grava o relatório da providência (o que foi feito, quando, situação, protocolo, retorno) e muda a situação da intimação. Quem chama confere o acesso. */
export async function applyProvidenceCompletion(env: AppEnv, user: SessionUser, publicationId: string, input: ProvidenceCompletionInput, extraNote?: string): Promise<PublicationOperationalStatus> {
  const requestedSituation = typeof input.situation === "string" ? input.situation : "";
  if (requestedSituation && !COMPLETE_STATUSES[requestedSituation]) throw new HttpError("Situação da demanda inválida.", 422);
  const next: PublicationOperationalStatus = requestedSituation ? COMPLETE_STATUSES[requestedSituation] : input.resolved === true ? "completed" : "action_done";
  const acknowledgement = next === "acknowledged_no_action";
  const typed = cleanText(input.whatWasDone, 4000, !acknowledgement);
  const whatWasDone = typed ?? "Ciência registrada, sem providência necessária.";
  const doneAt = cleanText(input.doneAt, 80, true)!;
  const protocolStatus = input.protocolStatus === "yes" || input.protocolStatus === "no" || input.protocolStatus === "not_applicable" ? input.protocolStatus : null;
  if (!protocolStatus) throw new HttpError("Informe se houve protocolo.", 422);
  const protocolNumber = cleanText(input.protocolNumber, 200);
  const protocolDate = dateOnly(input.protocolDate);
  if (protocolStatus === "yes" && (!protocolNumber || !protocolDate)) throw new HttpError("Informe número e data do protocolo.", 422);
  const measure = typeof input.measureType === "string" ? MEASURE_LABELS[input.measureType] : undefined;
  const followUpOn = dateOnly(input.followUpOn);
  const details: string[] = [];
  if (measure) details.push(`Tipo de providência: ${measure}.`);
  const returned = cleanText(input.returnReceived, 2000);
  if (returned) details.push(`Retorno recebido: ${returned}`);
  const nextStep = cleanText(input.nextStep, 2000);
  if (nextStep) details.push(`Próximo passo: ${nextStep}`);
  if (followUpOn) details.push(`Acompanhar em ${followUpOn.split("-").reverse().join("/")}.`);
  if (protocolStatus === "yes" && typeof input.protocolSystem === "string" && PROTOCOL_SYSTEMS.has(input.protocolSystem)) details.push(`Sistema do protocolo: ${input.protocolSystem}.`);
  if (protocolStatus === "yes" && input.proofAttached === true) details.push("Comprovante de protocolo anexado ao processo.");
  if (extraNote) details.push(extraNote);
  await env.DB.prepare("UPDATE judicial_publications SET operational_status = ?1, last_consulted_at = ?2, updated_at = ?2 WHERE id = ?3").bind(next, now(), publicationId).run();
  await recordAction(env, user, publicationId, "completed", { whatWasDone, doneAt, protocolStatus, protocolNumber, protocolDate, situation: next, observation: details.length ? details.join(" ") : undefined });
  return next;
}

function formatDayBr(value: string): string { return value.split("-").reverse().join("/"); }

/**
 * Ciência com encaminhamento (Dra. Karine): só o básico — prazo (quando a intimação não trouxe), tipo de providência e para quem é a tarefa.
 * Cria a tarefa ligada à intimação e marca a intimação como lida/em andamento. O relatório do que foi feito fica para quem conclui a tarefa.
 * "Apenas ciência" não gera tarefa: a intimação é concluída na hora.
 */
export async function registerPublicationProvidence(request: Request, env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  const publication = await assertAccess(env, user, publicationId);
  const input = await readJson<{ measureType?: unknown; assigneeId?: unknown; dueOn?: unknown; note?: unknown; idempotencyKey?: unknown }>(request);
  const measureType = typeof input.measureType === "string" && MEASURE_LABELS[input.measureType] ? input.measureType : null;
  if (!measureType) throw new HttpError("Escolha o tipo de providência.", 422);
  const note = cleanText(input.note, 2000);
  const stamp = now();
  if (measureType === "acknowledgement") {
    await env.DB.prepare("UPDATE judicial_publications SET operational_status = 'completed', last_consulted_at = ?1, updated_at = ?1 WHERE id = ?2").bind(stamp, publicationId).run();
    await recordAction(env, user, publicationId, "completed", { whatWasDone: note ?? "Ciência registrada, sem providência necessária.", doneAt: stamp, protocolStatus: "not_applicable", situation: "completed", observation: `Tipo de providência: ${MEASURE_LABELS.acknowledgement}.` });
    return json({ ok: true, status: "completed", taskId: null });
  }
  const assigneeId = cleanText(input.assigneeId, 160);
  if (!assigneeId) throw new HttpError("Escolha para quem é a tarefa.", 422);
  const assignee = await env.DB.prepare("SELECT id, name FROM users WHERE id = ?1 AND active = 1").bind(assigneeId).first<{ id: string; name: string }>();
  if (!assignee) throw new HttpError("Responsável da tarefa não encontrado ou está inativo.", 422);
  const idempotencyKey = cleanText(input.idempotencyKey, 160);
  if (idempotencyKey) {
    const existing = await env.DB.prepare("SELECT task_id AS taskId FROM publication_tasks WHERE publication_id = ?1 AND idempotency_key = ?2").bind(publicationId, idempotencyKey).first<{ taskId: string }>();
    if (existing) return json({ ok: true, status: "action_started", taskId: existing.taskId, alreadyExists: true });
  }
  const legal = await env.DB.prepare("SELECT id, due_on AS dueOn FROM publication_deadlines WHERE publication_id = ?1 AND kind = 'legal' AND status != 'invalidated' AND due_on IS NOT NULL").bind(publicationId).first<{ id: string; dueOn: string }>();
  const informed = input.dueOn === undefined || input.dueOn === null || input.dueOn === "" ? null : dateOnly(input.dueOn);
  if (input.dueOn && !informed) throw new HttpError("Data do prazo inválida.", 422);
  const dueOn = informed ?? legal?.dueOn ?? null;
  if (!dueOn) throw new HttpError("Esta intimação não tem prazo identificado: informe o prazo.", 422);
  const label = MEASURE_LABELS[measureType];
  const cnj = publication.cnjNumber ? formatCnj(normalizeCnj(publication.cnjNumber) ?? publication.cnjNumber) : null;
  const title = `${label}${cnj ? ` — ${cnj}` : ""}`.slice(0, 240);
  const description = [note ? `Orientação: ${note}` : null, `Encaminhada por ${user.name} a partir da intimação${cnj ? ` do processo ${cnj}` : ""}. Prazo: ${formatDayBr(dueOn)}.`, "Ao concluir, registre o que foi feito, quando, a situação da demanda e o protocolo."].filter(Boolean).join("\n\n");
  const taskId = crypto.randomUUID();
  // Vencimento às 18h de Manaus (22h UTC) do dia do prazo.
  const dueAt = `${dueOn}T22:00:00.000Z`;
  const statements = [
    env.DB.prepare("INSERT INTO tasks (id, process_id, title, description, status, priority, assignee_id, due_at, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'todo', 'high', ?5, ?6, ?7, ?8, ?8)").bind(taskId, publication.processId, title, description, assignee.id, dueAt, user.id, stamp),
    env.DB.prepare("INSERT INTO publication_tasks (publication_id, task_id, idempotency_key) VALUES (?1, ?2, ?3)").bind(publicationId, taskId, idempotencyKey),
    env.DB.prepare("UPDATE judicial_publications SET operational_status = CASE WHEN operational_status = 'completed' THEN operational_status ELSE 'action_started' END, last_consulted_at = ?1, updated_at = ?1 WHERE id = ?2").bind(stamp, publicationId),
  ];
  if (informed) {
    // Prazo informado pela advogada: conta como confirmado.
    statements.push(env.DB.prepare(`INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status, notes, validated_by, validated_at, updated_at) VALUES (?1, ?2, 'legal', ?3, 'confirmed', ?4, ?5, ?6, ?6)
      ON CONFLICT(publication_id, kind) DO UPDATE SET due_on = excluded.due_on, status = 'confirmed', notes = excluded.notes, validated_by = excluded.validated_by, validated_at = excluded.validated_at, updated_at = excluded.updated_at`)
      .bind(crypto.randomUUID(), publicationId, informed, `Prazo informado por ${user.name} ao registrar a providência.`, user.id, stamp));
  }
  try {
    await env.DB.batch(statements);
  } catch (error) {
    if (idempotencyKey) {
      const existing = await env.DB.prepare("SELECT task_id AS taskId FROM publication_tasks WHERE publication_id = ?1 AND idempotency_key = ?2").bind(publicationId, idempotencyKey).first<{ taskId: string }>();
      if (existing) return json({ ok: true, status: "action_started", taskId: existing.taskId, alreadyExists: true });
    }
    throw error;
  }
  await recordAction(env, user, publicationId, "read", { situation: "action_started", observation: `Providência encaminhada: ${label}, tarefa para ${assignee.name}, prazo ${formatDayBr(dueOn)}${informed ? " (informado na ciência)" : ""}.${note ? ` Orientação: ${note}` : ""}` });
  return json({ ok: true, status: "action_started", taskId, assigneeName: assignee.name }, { status: 201 });
}

export async function validatePublicationDeadline(request: Request, env: AppEnv, user: SessionUser, publicationId: string, deadlineId: string): Promise<Response> {
  await assertAccess(env, user, publicationId);
  const input = await readJson<{ dueOn?: unknown; status?: unknown; notes?: unknown }>(request);
  const status = input.status === "confirmed" || input.status === "invalidated" ? input.status : null;
  if (!status) throw new HttpError("Status de validação inválido.", 422);
  const dueOn = status === "confirmed" ? dateOnly(input.dueOn) : null;
  if (status === "confirmed" && !dueOn) throw new HttpError("Informe a data legal confirmada.", 422);
  const notes = cleanText(input.notes, 2000);
  const stamp = now();
  const result = await env.DB.prepare("UPDATE publication_deadlines SET due_on = COALESCE(?1, due_on), status = ?2, notes = ?3, validated_by = ?4, validated_at = ?5, updated_at = ?5 WHERE id = ?6 AND publication_id = ?7").bind(dueOn, status, notes, user.id, stamp, deadlineId, publicationId).run();
  if (!result.meta.changes) throw new HttpError("Prazo não encontrado.", 404);
  await recordAction(env, user, publicationId, "deadline_validated", { observation: notes, situation: status, doneAt: dueOn });
  return json({ ok: true, status, dueOn });
}

export async function updatePublication(request: Request, env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  await assertAccess(env, user, publicationId);
  const input = await readJson<{ status?: unknown; assignedUserId?: unknown; classification?: unknown }>(request);
  const status = input.status === undefined ? null : cleanText(input.status, 50, true) as PublicationOperationalStatus;
  const assignedUserId = input.assignedUserId === undefined ? null : cleanText(input.assignedUserId, 160);
  const classification = input.classification === undefined ? null : cleanText(input.classification, 120);
  if (user.role !== "admin" && assignedUserId !== null && assignedUserId !== user.id) throw new HttpError("Apenas o administrador pode redistribuir publicações.", 403);
  const fields: string[] = [];
  const values: Array<string | null> = [];
  if (status) { fields.push("operational_status = ?" + (values.length + 1)); values.push(status); }
  if (input.assignedUserId !== undefined) { fields.push("assigned_user_id = ?" + (values.length + 1)); values.push(assignedUserId); }
  if (input.classification !== undefined) { fields.push("classification = ?" + (values.length + 1)); values.push(classification); }
  if (!fields.length) throw new HttpError("Nenhuma alteração informada.", 422);
  fields.push("updated_at = ?" + (values.length + 1));
  values.push(now());
  values.push(publicationId);
  await env.DB.prepare("UPDATE judicial_publications SET " + fields.join(", ") + " WHERE id = ?" + values.length).bind(...values).run();
  await recordAction(env, user, publicationId, status ? "status" : "assigned", { situation: status, observation: assignedUserId });
  return json({ ok: true });
}

export async function createPublicationTask(request: Request, env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  const publication = await assertAccess(env, user, publicationId);
  const input = await readJson<{ title?: unknown; description?: unknown; priority?: unknown; assigneeId?: unknown; dueAt?: unknown; idempotencyKey?: unknown; deadlineId?: unknown; deadlineDueOn?: unknown; confirmDeadline?: unknown }>(request);
  const title = cleanText(input.title, 240, true)!;
  const priority = taskPriority(input.priority);
  const assigneeId = cleanText(input.assigneeId, 160);
  const dueAt = taskDateTime(input.dueAt);
  if (assigneeId && !await env.DB.prepare("SELECT id FROM users WHERE id = ?1 AND active = 1").bind(assigneeId).first()) {
    throw new HttpError("Responsável da tarefa não encontrado ou está inativo.", 422);
  }
  const idempotencyKey = cleanText(input.idempotencyKey, 160);
  const deadlineId = cleanText(input.deadlineId, 160);
  const deadlineDueOn = input.deadlineDueOn === undefined ? null : dateOnly(input.deadlineDueOn);
  const confirmDeadline = input.confirmDeadline === true && Boolean(deadlineId);
  if (idempotencyKey) {
    const existing = await env.DB.prepare("SELECT task_id AS taskId FROM publication_tasks WHERE publication_id = ?1 AND idempotency_key = ?2").bind(publicationId, idempotencyKey).first<{ taskId: string }>();
    if (existing) return json({ taskId: existing.taskId, alreadyExists: true });
  }
  let deadline: { id: string; kind: DeadlineKind; status: DeadlineStatus } | null = null;
  if (confirmDeadline) {
    deadline = await env.DB.prepare("SELECT id, kind, status FROM publication_deadlines WHERE id = ?1 AND publication_id = ?2").bind(deadlineId, publicationId).first<{ id: string; kind: DeadlineKind; status: DeadlineStatus }>();
    if (!deadline) throw new HttpError("Prazo não encontrado para esta intimação.", 404);
    if (deadline.kind !== "critical" && deadline.kind !== "legal" && deadline.kind !== "ideal") throw new HttpError("Somente prazos operacionais podem ser vinculados à tarefa.", 422);
    if (!deadlineDueOn) throw new HttpError("Informe a data do prazo antes de criar a tarefa.", 422);
  }
  const taskId = crypto.randomUUID();
  const stamp = now();
  const statements = [
    env.DB.prepare("INSERT INTO tasks (id, process_id, title, description, status, priority, assignee_id, due_at, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'todo', ?5, ?6, ?7, ?8, ?9, ?9)").bind(taskId, publication.processId, title, cleanText(input.description, 4000), priority, assigneeId, dueAt, user.id, stamp),
    env.DB.prepare("INSERT INTO publication_tasks (publication_id, task_id, idempotency_key) VALUES (?1, ?2, ?3)").bind(publicationId, taskId, idempotencyKey),
  ];
  if (deadline && deadlineDueOn) {
    statements.push(env.DB.prepare("UPDATE publication_deadlines SET due_on = ?1, status = 'confirmed', validated_by = ?2, validated_at = ?3, updated_at = ?3 WHERE id = ?4 AND publication_id = ?5").bind(deadlineDueOn, user.id, stamp, deadline.id, publicationId));
  }
  if (publication.operationalStatus === "new") {
    statements.push(env.DB.prepare("UPDATE judicial_publications SET operational_status = 'action_started', last_consulted_at = ?1, updated_at = ?1 WHERE id = ?2").bind(stamp, publicationId));
  }
  try {
    await env.DB.batch(statements);
  } catch (error) {
    if (idempotencyKey) {
      const existing = await env.DB.prepare("SELECT task_id AS taskId FROM publication_tasks WHERE publication_id = ?1 AND idempotency_key = ?2").bind(publicationId, idempotencyKey).first<{ taskId: string }>();
      if (existing) return json({ taskId: existing.taskId, alreadyExists: true });
    }
    throw error;
  }
  await recordAction(env, user, publicationId, "status", { observation: "Tarefa criada e vinculada à publicação. Saiu de 'Novas' para 'Em andamento'." });
  return json({ taskId, deadlineId: deadline?.id ?? null }, { status: 201 });
}

export async function linkPublicationProcess(request: Request, env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  const publication = await assertAccess(env, user, publicationId);
  const input = await readJson<{ processId?: unknown; cnjNumber?: unknown; title?: unknown; court?: unknown; parties?: unknown; confirmDifferentCnj?: unknown }>(request);
  let processId = cleanText(input.processId, 160);
  const cnj = normalizeCnj(input.cnjNumber);
  const publicationCnj = normalizeCnj(publication.cnjNumber);
  const confirmDifferentCnj = input.confirmDifferentCnj === true;
  let cnjMismatch = false;
  if (processId) {
    const process = await env.DB.prepare("SELECT id, normalized_cnj AS normalizedCnj FROM legal_processes WHERE id = ?1").bind(processId).first<{ id: string; normalizedCnj: string | null }>();
    if (!process) throw new HttpError("Processo não encontrado.", 404);
    if (publicationCnj && process.normalizedCnj && publicationCnj !== normalizeCnj(process.normalizedCnj)) {
      cnjMismatch = true;
      if (!confirmDifferentCnj) throw new HttpError(`Atenção: o CNJ da intimação (${formatCnj(publicationCnj)}) é diferente do processo selecionado (${formatCnj(normalizeCnj(process.normalizedCnj) ?? process.normalizedCnj)}). Se isso for intencional, confirme para continuar.`, 409);
    }
  } else {
    if (user.role !== "admin") throw new HttpError("O cadastro de um novo processo exige autorização do administrador.", 403);
    if (!cnj) throw new HttpError("Informe um número CNJ válido.", 422);
    if (publicationCnj && publicationCnj !== cnj) {
      cnjMismatch = true;
      if (!confirmDifferentCnj) throw new HttpError(`Atenção: o CNJ informado (${formatCnj(cnj)}) é diferente do CNJ da intimação (${formatCnj(publicationCnj)}). Se isso for intencional, confirme para continuar.`, 409);
    }
    processId = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO legal_processes (id, internal_code, normalized_cnj, cnj_number, title, court, parties_json, created_by, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)").bind(processId, `KRR-${new Date().getUTCFullYear()}-${processId.slice(0, 8).toUpperCase()}`, cnj, formatCnj(cnj), cleanText(input.title, 300) ?? "Processo sem título", cleanText(input.court, 300), input.parties ? JSON.stringify(input.parties) : null, user.id, now()).run();
  }
  await env.DB.prepare("UPDATE judicial_publications SET process_id = ?1, updated_at = ?2 WHERE id = ?3").bind(processId, now(), publicationId).run();
  await recordAction(env, user, publicationId, "process_linked", { observation: processId, cnjMismatchConfirmed: cnjMismatch });
  await logProcessTimeline(env, processId, "publication_linked", "Intimação vinculada manualmente", cnjMismatch ? `Vínculo feito por ${user.name} após confirmação de divergência entre os CNJs.` : `Vínculo feito por ${user.name}.`, "judicial", user.id);
  await propagateProcessToTasks(env, processId);
  return json({ ok: true, processId });
}

export async function createPublicationCalendarEvent(request: Request, env: AppEnv, user: SessionUser, publicationId: string): Promise<Response> {
  const publication = await assertAccess(env, user, publicationId);
  const input = await readJson<{ deadlineId?: unknown }>(request);
  const deadlineId = cleanText(input.deadlineId, 160);
  const deadline = deadlineId
    ? await env.DB.prepare("SELECT id, kind, due_on AS dueOn, status FROM publication_deadlines WHERE id = ?1 AND publication_id = ?2").bind(deadlineId, publicationId).first<{ id: string; kind: DeadlineKind; dueOn: string | null; status: DeadlineStatus }>()
    : await env.DB.prepare("SELECT id, kind, due_on AS dueOn, status FROM publication_deadlines WHERE publication_id = ?1 AND kind = 'legal'").bind(publicationId).first<{ id: string; kind: DeadlineKind; dueOn: string | null; status: DeadlineStatus }>();
  if (!deadline?.dueOn) throw new HttpError("A publicação ainda não possui uma data para a agenda.", 422);
  if (deadline.status !== "confirmed" && deadline.kind !== "publication" && deadline.kind !== "availability") throw new HttpError("Confirme juridicamente o prazo antes de enviá-lo para a agenda.", 422);
  const existing = await env.DB.prepare("SELECT calendar_event_id AS calendarEventId FROM publication_calendar_events WHERE publication_id = ?1").bind(publicationId).first<{ calendarEventId: string }>();
  if (existing) return json({ ok: true, calendarEventId: existing.calendarEventId, alreadyExists: true });
  const summary = parseJson<{ subject?: string }>(publication.summaryJson, {}).subject ?? "Revisar publicação no CRM.";
  const title = publicationSubject(publication.classification, summary, publication.communicationType) + " — " + (formatCnj(publication.cnjNumber) ?? "publicação");
  const description = "Tipo: Intimação\nProcesso: " + (formatCnj(publication.cnjNumber) ?? "não identificado") + "\nTribunal: " + ([publication.tribunal, publication.courtBody].filter(Boolean).join(" · ") || "não informado") + "\nAdvogado: " + (publication.lawyerNames ?? "A definir") + "\nResumo: " + summary + "\nData lançada: " + deadline.dueOn + "\nFonte: DJEN / CNJ — abrir a publicação no sistema para consultar o teor integral.";
  const calendarEventId = crypto.randomUUID();
  const response = await googleFetch(env, "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ summary: title, description, start: { date: deadline.dueOn }, end: { date: nextCalendarDay(deadline.dueOn) }, extendedProperties: { private: { karrer_crm_id: calendarEventId, karrer_publication_id: publicationId, karrer_deadline_id: deadline.id } } }) });
  if (!response.ok) { await response.arrayBuffer().catch(() => undefined); throw new HttpError("Não foi possível criar o evento na agenda institucional.", response.status === 401 || response.status === 403 ? 503 : 502); }
  const event = await response.json() as { id?: string; htmlLink?: string; etag?: string };
  if (!event.id) throw new HttpError("A agenda não retornou o identificador do evento.", 502);
  const stamp = now();
  await env.DB.prepare("INSERT INTO calendar_events (id, google_event_id, calendar_id, process_id, title, description, starts_at, ends_at, all_day, html_link, etag, created_by, updated_by, created_at, updated_at) VALUES (?1, ?2, 'primary', ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, ?10, ?10, ?10)").bind(calendarEventId, event.id, publication.processId, title, description, deadline.dueOn + "T12:00:00.000Z", nextCalendarDay(deadline.dueOn) + "T12:00:00.000Z", event.htmlLink ?? null, event.etag ?? null, user.id, stamp).run();
  await env.DB.prepare("INSERT INTO publication_calendar_events (publication_id, calendar_event_id) VALUES (?1, ?2)").bind(publicationId, calendarEventId).run();
  await env.DB.prepare("UPDATE calendar_event_suggestions SET status = 'confirmed', calendar_event_id = ?1, confirmed_by = ?2, confirmed_at = ?3, updated_at = ?3 WHERE publication_id = ?4 AND deadline_id = ?5 AND status = 'pending'").bind(calendarEventId, user.id, stamp, publicationId, deadline.id).run();
  await recordAction(env, user, publicationId, "status", { observation: "Evento de prazo confirmado criado na agenda institucional." });
  return json({ ok: true, calendarEventId, htmlLink: event.htmlLink ?? null }, { status: 201 });
}

export async function publicationSyncHistory(env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  if (user.role !== "admin") throw new HttpError("Apenas o administrador pode consultar o histórico de sincronização.", 403);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 30) || 30, 1), 100);
  const result = await env.DB.prepare("SELECT id, source, started_at AS startedAt, finished_at AS finishedAt, status, window_start AS windowStart, window_end AS windowEnd, request_count AS requestCount, imported_count AS importedCount, updated_count AS updatedCount, error_message AS errorMessage, created_by AS createdBy FROM publication_sync_logs ORDER BY started_at DESC LIMIT ?1").bind(limit).all();
  return json({ syncs: result.results });
}

/**
 * Manutenção da Controladoria, em execução PRÓPRIA (cron das :30): a sincronização das :00 já gasta quase todo o tempo/CPU
 * da execução (consultas ao DJEN pelo proxy), então o que é recuperação de dados roda separado, com orçamento próprio.
 */
export async function scheduledPublicationMaintenance(env: AppEnv): Promise<void> {
  const parties = await backfillPublicationParties(env, 40, 100_000).catch((reason) => { console.error(JSON.stringify({ event: "publications.backfill_parties_crashed", reason: reason instanceof Error ? reason.message : "unknown" })); return null; });
  const analysis = await backfillPublicationAnalysis(env, 150).catch((reason) => { console.error(JSON.stringify({ event: "publications.backfill_analysis_crashed", reason: reason instanceof Error ? reason.message : "unknown" })); return null; });
  const hearings = await backfillHearingDeadlines(env, 100);
  // Controladoria: andamento do processo no DataJud (CNJ). Uma consulta por rodada; falha do CNJ não afeta o resto.
  const datajud = await refreshDatajudBatch(env, { batchSize: 10 }).catch((reason) => ({ error: reason instanceof Error ? reason.message : "erro" }));
  // Controladoria: preenche aos poucos o histórico dos processos sem nenhum registro (DataJud + DJEN), em lote pequeno e devagar.
  const history = await import("./process-history").then((module) => module.backfillProcessHistory(env)).catch((reason) => ({ error: reason instanceof Error ? reason.message : "erro" }));
  // DJEN é a fonte mais atual: varredura própria, mesmo quando o DataJud está sobrecarregado.
  const djenSweep = await import("./process-history").then((module) => module.sweepDjen(env, { limit: 60, budgetMs: 240_000 })).catch((reason) => ({ error: reason instanceof Error ? reason.message : "erro" }));
  // Controladoria: reclassifica a situação dos processos (o mais antigo primeiro; cada um no máximo a cada 12 h).
  const diagnosis = await import("./process-diagnosis-store").then((module) => module.refreshDiagnoses(env, { limit: 240, before: new Date(Date.now() - 12 * 3_600_000).toISOString() })).catch((reason) => ({ error: reason instanceof Error ? reason.message : "erro" }));
  console.log(JSON.stringify({ event: "publications.maintenance", diagnosis, parties, analysis, hearings, datajud, history, djenSweep }));
}

export async function scheduledPublicationSync(env: AppEnv): Promise<void> {
  const settings = await env.DB.prepare("SELECT active FROM publication_settings WHERE id = 'default'").first<{ active: number }>();
  if (settings?.active === 0) return;
  await syncPublications(env, null);
  await relinkUnlinkedPublications(env);
}

export async function backfillCriminalAlerts(env: AppEnv, user: SessionUser): Promise<Response> {
  if (user.role !== "admin") throw new HttpError("Apenas o administrador pode disparar alertas retroativos.", 403);
  const criminalCondition = criminalConditionSql("p");
  const rows = await env.DB.prepare(`
    SELECT p.id, p.tribunal, p.court_body AS courtBody, p.cnj_number AS cnjNumber, p.original_text AS text, p.published_on AS publishedOn, p.available_on AS availableOn, p.procedural_class AS proceduralClass
    FROM judicial_publications p
    LEFT JOIN publication_criminal_alerts a ON a.publication_id = p.id
    WHERE a.publication_id IS NULL
      AND p.cancelled_at IS NULL
      AND p.operational_status != 'completed'
      AND ${criminalCondition}
    ORDER BY p.published_on DESC
    LIMIT 100
  `).all<{ id: string; tribunal: string | null; courtBody: string | null; cnjNumber: string | null; text: string | null; publishedOn: string | null; availableOn: string | null; proceduralClass: string | null }>();
  let dispatched = 0;
  let skipped = 0;
  for (const row of rows.results) {
    if (!row.text) { skipped += 1; continue; }
    await safeDispatchCriminalAlert(env, {
      publicationId: row.id,
      tribunal: row.tribunal,
      courtBody: row.courtBody,
      cnj: row.cnjNumber,
      text: row.text,
      publishedOn: row.publishedOn,
      availableOn: row.availableOn,
      proceduralClass: row.proceduralClass,
    });
    dispatched += 1;
  }
  await audit(env, user, "publication.criminal_alerts.backfill", "publication_criminal_alert", null, { dispatched, skipped, totalCandidates: rows.results.length });
  return json({ ok: true, dispatched, skipped, totalCandidates: rows.results.length });
}




// ---------------------------------------------------------------- uso pelo MCP (Claude/Codex)

/** Mesma regra do sistema: a contagem começa no próximo dia útil depois da publicação; metas internas ficam antes do prazo legal. */
export function computeDeadlineDates(publishedOn: string, days: number, method: CountingMethod): { start: string; ideal: string; critical: string; legal: string } {
  const holidays = holidaysFromDate(publishedOn);
  const start = nextBusinessDay(publishedOn, holidays);
  return { start, ...calculateInternalDeadlines(start, days, method, holidays) };
}

export interface AnalyzedDeadlineInput { days: number; method: CountingMethod; publishedOn?: string | null; justification: string; excerpt?: string | null; actorLabel: string }

/**
 * Registra, como SUGESTÃO (nunca confirmada), o prazo que a análise do Claude encontrou no teor da intimação.
 * A Dra. Kariny valida na tela da intimação/Agenda. Prazo já confirmado por advogado não é alterado.
 */
export async function suggestDeadlineFromAnalysis(env: AppEnv, user: SessionUser, publicationId: string, input: AnalyzedDeadlineInput): Promise<Record<string, unknown>> {
  const publication = await assertAccess(env, user, publicationId);
  const publishedOn = input.publishedOn ?? publication.publishedOn;
  if (!publishedOn) throw new HttpError("A intimação não tem data de publicação; informe 'data_publicacao'.", 422);
  const confirmed = await env.DB.prepare("SELECT id FROM publication_deadlines WHERE publication_id = ?1 AND kind = 'legal' AND status = 'confirmed'").bind(publicationId).first();
  if (confirmed) throw new HttpError("O prazo legal desta intimação já foi confirmado por um advogado; o MCP não altera prazo confirmado.", 409);
  const dates = computeDeadlineDates(publishedOn, input.days, input.method);
  const note = `Sugerido pela análise do Claude (MCP) a pedido de ${input.actorLabel}: ${input.justification}`.slice(0, 1_500);
  const excerpt = input.excerpt ?? null;
  const startId = await upsertDeadline(env, publicationId, { kind: "start", dueOn: dates.start, daysCount: input.days, countingMethod: input.method, ruleKey: "mcp_analysis_start", sourceText: excerpt, notes: note });
  const idealId = await upsertDeadline(env, publicationId, { kind: "ideal", dueOn: dates.ideal, countingMethod: input.method, ruleKey: "internal_five_business_day_margin", sourceText: excerpt, notes: "Meta ideal operacional; não é prazo legal." });
  const criticalId = await upsertDeadline(env, publicationId, { kind: "critical", dueOn: dates.critical, daysCount: Math.max(1, input.days - 2), countingMethod: input.method, ruleKey: "internal_critical_margin", sourceText: excerpt, notes: "Meta operacional; não é prazo legal." });
  const legalId = await upsertDeadline(env, publicationId, { kind: "legal", dueOn: dates.legal, daysCount: input.days, countingMethod: input.method, ruleKey: "mcp_analysis_legal", status: "suggested", sourceText: excerpt, notes: note });
  await ensureCalendarSuggestion(env, publicationId, startId, "start", dates.start, excerpt, note);
  await ensureCalendarSuggestion(env, publicationId, idealId, "ideal", dates.ideal, excerpt, "Meta ideal operacional.");
  await ensureCalendarSuggestion(env, publicationId, criticalId, "critical", dates.critical, excerpt, "Meta operacional.");
  await ensureCalendarSuggestion(env, publicationId, legalId, "legal", dates.legal, excerpt, `Prazo sugerido — aguardando validação jurídica. ${note}`);
  await env.DB.prepare("INSERT INTO publication_audit_logs (id, publication_id, actor_id, action, metadata_json) VALUES (?1, ?2, ?3, 'publication.deadline.suggested_by_mcp', ?4)")
    .bind(crypto.randomUUID(), publicationId, user.id, JSON.stringify({ days: input.days, method: input.method, legal: dates.legal })).run();
  return { prazo_legal_sugerido: dates.legal, meta_critica: dates.critical, meta_ideal: dates.ideal, inicio_da_contagem: dates.start, dias: input.days, modalidade: input.method === "business" ? "uteis" : "corridos", status: "sugerido_aguardando_validacao_juridica" };
}

export interface DjenLookupItem { id: string | null; tribunal: string | null; orgao: string | null; classe: string | null; tipo: string | null; disponibilizadaEm: string | null; publicadaEm: string | null; texto: string; link: string | null }

/** Consulta ao vivo no DJEN todas as comunicações de UM processo (somente leitura; não grava nada no CRM). */
/** Consulta o DJEN por número de processo e devolve os itens brutos (com `destinatarios`, `tipoDocumento` etc.). */
export async function djenFetchItemsByCnj(env: AppEnv, digits: string, pageSize: number, page = 1): Promise<DjenItem[]> {
  const params = new URLSearchParams({ numeroProcesso: digits, pagina: String(page), itensPorPagina: String(pageSize) });
  let response: { status: number; body: string } | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      response = await socksFetch(env, DJEN_API + "/comunicacao?" + params.toString(), { headers: { Accept: "application/json" } });
      if (response.status !== 408 && response.status !== 429 && response.status < 500) break;
    } catch (reason) { lastError = reason; }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
  }
  if (!response) throw new HttpError(lastError instanceof Error ? lastError.message : "DJEN não respondeu.", 502);
  if (response.status === 403) throw new HttpError("O DJEN recusou a origem da consulta (HTTP 403).", 502);
  if (response.status === 429) throw new HttpError("O DJEN aplicou limite de requisições (HTTP 429). Tente de novo em alguns minutos.", 429);
  if (response.status < 200 || response.status >= 300) throw new HttpError(`DJEN indisponível (HTTP ${response.status}).`, 502);
  let body: DjenResponse;
  try { body = JSON.parse(response.body) as DjenResponse; } catch { throw new HttpError("O DJEN retornou uma resposta inválida.", 502); }
  if (!Array.isArray(body.items)) throw new HttpError("O DJEN retornou uma resposta sem a lista de comunicações.", 502);
  return body.items;
}

export async function djenQueryByCnj(env: AppEnv, cnj: string, maxItems = 20): Promise<DjenLookupItem[]> {
  const digits = normalizeCnj(cnj);
  if (!digits) throw new HttpError("CNJ inválido: informe os 20 dígitos.", 422);
  const items = await djenFetchItemsByCnj(env, digits, Math.min(Math.max(maxItems, 1), 50));
  return items.slice(0, maxItems).map((item) => {
    const availableOn = dateOnly(item.dataDisponibilizacao ?? item.data_disponibilizacao ?? item.datadisponibilizacao);
    return {
    id: sourceId(item),
    tribunal: itemString(item, ["siglaTribunal", "tribunal"]),
    orgao: itemString(item, ["nomeOrgao", "nome_orgao", "orgaoJulgador", "orgao"]),
    classe: itemString(item, ["nomeClasse", "classeProcessual", "classe"]),
    tipo: itemString(item, ["tipoComunicacao", "tipoDocumento"]),
    disponibilizadaEm: availableOn,
    publicadaEm: dateOnly(item.dataPublicacao ?? item.data_publicacao) ?? (availableOn ? nextBusinessDay(availableOn) : null),
    texto: itemText(item).slice(0, 6_000),
    link: officialUrl(item),
    };
  });
}

const REPORT_ITEMS_LIMIT = 300;
/** Cada texto vai até este tamanho; o PDF todo até o orçamento abaixo (as atas de sessão chegam a centenas de milhares de caracteres). */
const REPORT_TEXT_LIMIT = 20_000;
const REPORT_TEXT_BUDGET = 2_000_000;

/**
 * GET /api/publications/report/items — as intimações do relatório (mesmos filtros), uma a uma, com todos os dados e o texto, para o PDF
 * padronizado do escritório. Limitado a 300 intimações; atas de sessão não levam o texto inteiro.
 */
export async function publicationsReportItems(env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const { from, to, where, values } = reportFilter(user, url, manausDate());
  const total = Number((await env.DB.prepare(`SELECT COUNT(*) AS total FROM judicial_publications p WHERE ${where}`).bind(...values).first<{ total: number }>())?.total ?? 0);
  const columns = publicationColumns.replace("p.original_text AS originalText", "'' AS originalText");
  const rows = await env.DB.prepare("SELECT " + columns + " FROM judicial_publications p LEFT JOIN users assigned ON assigned.id = p.assigned_user_id LEFT JOIN publication_lawyers pl ON pl.publication_id = p.id LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id WHERE " + where + " GROUP BY p.id ORDER BY COALESCE(p.published_on, p.available_on) ASC, p.created_at ASC LIMIT " + REPORT_ITEMS_LIMIT).bind(...values).all<PublicationRow>();
  const list = rows.results ?? [];
  // Texto em lotes pequenos (o D1 limita os parâmetros por consulta) e já cortado no SQL.
  const texts = new Map<string, string>();
  for (let i = 0; i < list.length; i += 60) {
    const chunk = list.slice(i, i + 60);
    const found = await env.DB.prepare(`SELECT id, substr(original_text, 1, ${REPORT_TEXT_LIMIT + 1}) AS text, length(original_text) AS size FROM judicial_publications WHERE id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk.map((row) => row.id)).all<{ id: string; text: string | null; size: number }>();
    for (const row of found.results ?? []) texts.set(row.id, JSON.stringify({ text: row.text ?? "", size: Number(row.size ?? 0) }));
  }
  const enriched = await withInsights(env, list.map((row) => ({ ...row, originalText: texts.has(row.id) ? (JSON.parse(texts.get(row.id) as string) as { text: string }).text : "" })), false);
  let budget = REPORT_TEXT_BUDGET;
  const items = enriched.map((item, index) => {
    const row = list[index];
    const info = texts.has(row.id) ? JSON.parse(texts.get(row.id) as string) as { text: string; size: number } : { text: "", size: 0 };
    const isAta = (row.classification ?? "").toLowerCase().includes("ata") && info.size > REPORT_TEXT_LIMIT;
    let text: string | null = isAta ? null : info.text.slice(0, REPORT_TEXT_LIMIT);
    let textNote: string | null = null;
    if (isAta) textNote = "Ata de sessão de julgamento: o texto é muito extenso e não foi incluído. Consulte o item deste processo no sistema.";
    else if (info.size > REPORT_TEXT_LIMIT) textNote = `Texto truncado em ${REPORT_TEXT_LIMIT.toLocaleString("pt-BR")} caracteres (o original tem ${info.size.toLocaleString("pt-BR")}). Veja o inteiro teor no sistema.`;
    if (text !== null) {
      if (text.length > budget) { text = null; textNote = "Texto omitido: o relatório atingiu o limite de tamanho. Gere o PDF de um período menor para incluir o texto."; }
      else budget -= text.length;
    }
    return { ...item, text, textNote };
  });
  return json({ from, to, total, shown: items.length, truncated: total > items.length, items });
}
