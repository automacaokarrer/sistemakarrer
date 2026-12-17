import { counterpartyOf, summarizeParties } from "./djen-structured";
import { extractFacts, type ExtractedFacts } from "./intimacao-extract";
import { decodeHtmlEntities } from "./intimacao-analysis";
import type { AppEnv } from "./types";

/** Sobe quando as regras de extração mudam: o backfill reprocessa as linhas de versão anterior. */
/** 2: passou a ler também a pauta de sessão presencial/videoconferência (dia único), além da sessão virtual. */
export const ANALYZER_VERSION = 2;

export interface AnalysisInput {
  text: string;
  documentType: string | null;
  partiesJson: string | null;
}

export interface AnalysisRecord {
  docKind: string;
  category: string | null;
  eventName: string | null;
  eventOn: string | null;
  clientName: string | null;
  counterpartyName: string | null;
  deadlineDays: number | null;
  deadlineMethod: "business" | "calendar" | null;
  deadlineMethodExplicit: number;
  deadlineOn: string | null;
  deadlineGeneric: number;
  deadlineOrigin: "stub" | "texto" | null;
  outcome: string | null;
  outcomeExcerpt: string | null;
  movement: string | null;
  amountsJson: string | null;
  hearingOn: string | null;
  hearingTime: string | null;
  hearingKind: string | null;
  sessionFrom: string | null;
  sessionTo: string | null;
}

export function analyzePublication(input: AnalysisInput): AnalysisRecord {
  const facts: ExtractedFacts = extractFacts({ text: decodeHtmlEntities(input.text ?? ""), tipoDocumento: input.documentType });
  const parties = summarizeParties(input.partiesJson);
  const client = facts.stub?.cliente ?? null;
  return {
    docKind: facts.docKind,
    category: facts.categoria,
    eventName: facts.evento,
    eventOn: facts.stub?.eventoEm ?? null,
    clientName: client,
    counterpartyName: counterpartyOf(parties, client),
    deadlineDays: facts.prazo?.dias ?? null,
    deadlineMethod: facts.prazo?.metodo ?? null,
    deadlineMethodExplicit: facts.prazo?.metodoExplicito ? 1 : 0,
    deadlineOn: facts.prazo?.data ?? null,
    deadlineGeneric: facts.prazo?.generico ? 1 : 0,
    deadlineOrigin: facts.prazo?.origem ?? null,
    outcome: facts.desfecho?.tipo ?? null,
    outcomeExcerpt: facts.desfecho?.trecho.slice(0, 240) ?? null,
    movement: facts.movimento,
    amountsJson: facts.valores.length ? JSON.stringify(facts.valores) : null,
    hearingOn: facts.audiencia?.data ?? null,
    hearingTime: facts.audiencia?.hora ?? null,
    hearingKind: facts.audiencia?.tipo ?? null,
    sessionFrom: facts.stub?.sessaoVirtual?.de ?? null,
    sessionTo: facts.stub?.sessaoVirtual?.ate ?? null,
  };
}

const UPSERT = `INSERT INTO publication_analysis (publication_id, doc_kind, category, event_name, event_on, client_name, counterparty_name,
    deadline_days, deadline_method, deadline_method_explicit, deadline_on, deadline_generic, deadline_origin, outcome, outcome_excerpt, movement,
    amounts_json, hearing_on, hearing_time, hearing_kind, session_from, session_to, analyzer_version, analyzed_at)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)
  ON CONFLICT(publication_id) DO UPDATE SET doc_kind = excluded.doc_kind, category = excluded.category, event_name = excluded.event_name, event_on = excluded.event_on,
    client_name = excluded.client_name, counterparty_name = excluded.counterparty_name, deadline_days = excluded.deadline_days, deadline_method = excluded.deadline_method,
    deadline_method_explicit = excluded.deadline_method_explicit, deadline_on = excluded.deadline_on, deadline_generic = excluded.deadline_generic,
    deadline_origin = excluded.deadline_origin, outcome = excluded.outcome, outcome_excerpt = excluded.outcome_excerpt, movement = excluded.movement,
    amounts_json = excluded.amounts_json, hearing_on = excluded.hearing_on, hearing_time = excluded.hearing_time, hearing_kind = excluded.hearing_kind,
    session_from = excluded.session_from, session_to = excluded.session_to, analyzer_version = excluded.analyzer_version, analyzed_at = excluded.analyzed_at`;

async function write(env: AppEnv, publicationId: string, record: AnalysisRecord): Promise<void> {
  await env.DB.prepare(UPSERT).bind(
    publicationId, record.docKind, record.category, record.eventName, record.eventOn, record.clientName, record.counterpartyName,
    record.deadlineDays, record.deadlineMethod, record.deadlineMethodExplicit, record.deadlineOn, record.deadlineGeneric, record.deadlineOrigin,
    record.outcome, record.outcomeExcerpt, record.movement, record.amountsJson, record.hearingOn, record.hearingTime, record.hearingKind,
    record.sessionFrom, record.sessionTo, ANALYZER_VERSION, new Date().toISOString(),
  ).run();
}

/** Analisa e grava uma intimação. Nunca lança: a Controladoria é derivada e não pode atrapalhar a captura. */
export async function storePublicationAnalysis(env: AppEnv, publicationId: string): Promise<boolean> {
  try {
    const row = await env.DB.prepare("SELECT original_text AS text, document_type AS documentType, parties_json AS partiesJson FROM judicial_publications WHERE id = ?1")
      .bind(publicationId).first<{ text: string; documentType: string | null; partiesJson: string | null }>();
    if (!row) return false;
    await write(env, publicationId, analyzePublication({ text: row.text, documentType: row.documentType, partiesJson: row.partiesJson }));
    return true;
  } catch (reason) {
    console.error(JSON.stringify({ event: "publication_analysis.failed", publicationId, reason: reason instanceof Error ? reason.message : "unknown" }));
    return false;
  }
}

/** Analisa, em lotes pequenos, as intimações sem análise (ou com versão antiga das regras). Mais recentes primeiro. */
export async function backfillPublicationAnalysis(env: AppEnv, limit = 100): Promise<{ analyzed: number; failed: number; remaining: number }> {
  const result = { analyzed: 0, failed: 0, remaining: 0 };
  try {
    const rows = await env.DB.prepare(`SELECT p.id, p.original_text AS text, p.document_type AS documentType, p.parties_json AS partiesJson
      FROM judicial_publications p LEFT JOIN publication_analysis a ON a.publication_id = p.id
      WHERE p.processing_status <> 'cancelled' AND (a.publication_id IS NULL OR a.analyzer_version < ?1)
      ORDER BY COALESCE(p.published_on, p.created_at) DESC LIMIT ?2`).bind(ANALYZER_VERSION, Math.max(1, Math.min(limit, 300))).all<{ id: string; text: string; documentType: string | null; partiesJson: string | null }>();
    for (const row of rows.results ?? []) {
      try {
        await write(env, row.id, analyzePublication({ text: row.text, documentType: row.documentType, partiesJson: row.partiesJson }));
        result.analyzed += 1;
      } catch (reason) {
        result.failed += 1;
        console.error(JSON.stringify({ event: "publication_analysis.row_failed", id: row.id, reason: reason instanceof Error ? reason.message : "unknown" }));
      }
    }
    const left = await env.DB.prepare(`SELECT COUNT(*) AS total FROM judicial_publications p LEFT JOIN publication_analysis a ON a.publication_id = p.id
      WHERE p.processing_status <> 'cancelled' AND (a.publication_id IS NULL OR a.analyzer_version < ?1)`).bind(ANALYZER_VERSION).first<{ total: number }>();
    result.remaining = Number(left?.total ?? 0);
  } catch (reason) {
    console.error(JSON.stringify({ event: "publication_analysis.backfill_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
  }
  return result;
}
