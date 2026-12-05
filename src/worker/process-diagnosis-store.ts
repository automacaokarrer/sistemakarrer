/** Calcula e guarda a situação dos processos, monta a amostra de conferência e registra o veredito. */
import { HttpError, json, readJson } from "./http";
import { diagnose, DiagnosisMovement, DiagnosisText, SITUATIONS, Situation } from "./process-diagnosis";
import { audit } from "./repository";
import { classifyBox } from "./process-boxes";
import type { AppEnv, SessionUser } from "./types";

const CHUNK = 40;
export const SAMPLE_SIZE = 100;

async function inChunks<T>(env: AppEnv, ids: string[], sql: (marks: string) => string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    out.push(...((await env.DB.prepare(sql(chunk.map(() => "?").join(","))).bind(...chunk).all<T>()).results ?? []));
  }
  return out;
}

/** Recalcula os processos ativos nunca calculados e depois os calculados há mais tempo (antes de `before`). */
/** O registro mais recente do tribunal, como aparece na consulta pública: serve para conferir lado a lado. */
function lastRecord(moves: DiagnosisMovement[], texts: DiagnosisText[]): { name: string; date: string; source: string } | null {
  const records = [
    ...moves.filter((move) => move.dataHora).map((move) => ({ name: [move.nome, ...(move.complementos ?? [])].filter(Boolean).join(" · "), date: move.dataHora.slice(0, 10), source: "DataJud" })),
    ...texts.map((item) => ({ name: item.title || "Publicação", date: item.date.slice(0, 10), source: "DJEN" })),
  ];
  return records.sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}

export async function refreshDiagnoses(env: AppEnv, options: { limit?: number; before?: string } = {}): Promise<{ processed: number; remaining: number }> {
  const limit = options.limit ?? 120;
  const before = options.before ?? new Date().toISOString();
  const pending = "FROM legal_processes p LEFT JOIN process_diagnosis d ON d.process_id = p.id WHERE p.status = 'active' AND (d.process_id IS NULL OR d.computed_at < ?1)";
  const targets = (await env.DB.prepare(`SELECT p.id, p.normalized_cnj AS cnj ${pending} ORDER BY d.computed_at IS NOT NULL, d.computed_at LIMIT ?2`).bind(before, limit).all<{ id: string; cnj: string | null }>()).results ?? [];
  if (targets.length) {
    const ids = targets.map((target) => target.id);
    const cnjs = targets.map((target) => target.cnj).filter((cnj): cnj is string => Boolean(cnj));
    const datajud = await inChunks<{ cnj: string; movements: string | null }>(env, cnjs, (marks) => `SELECT cnj, movimentos_json AS movements FROM process_datajud WHERE status = 'ok' AND cnj IN (${marks})`);
    const timeline = await inChunks<{ processId: string; date: string; title: string; text: string | null }>(env, ids, (marks) => `SELECT process_id AS processId, happened_at AS date, title, COALESCE(full_text, description) AS text FROM process_timeline WHERE event_type = 'djen' AND process_id IN (${marks})`);
    const publications = await inChunks<{ processId: string; date: string; kind: string | null; text: string | null }>(env, ids, (marks) => `SELECT p.process_id AS processId, COALESCE(p.published_on, substr(p.created_at, 1, 10)) AS date,
        COALESCE((SELECT a.doc_kind FROM publication_analysis a WHERE a.publication_id = p.id AND a.doc_kind <> 'outros'), p.document_type) AS kind,
        CASE WHEN length(p.original_text) > 60000 THEN substr(p.original_text, 1, 20000) || ' … ' || substr(p.original_text, -40000) ELSE p.original_text END AS text
      FROM judicial_publications p WHERE p.cancelled_at IS NULL AND p.process_id IN (${marks})`);
    const classes = await inChunks<{ cnj: string; classe: string | null }>(env, cnjs, (marks) => `SELECT cnj, classe FROM process_datajud WHERE status = 'ok' AND classe IS NOT NULL AND cnj IN (${marks}) ORDER BY fetched_at`);
    const classOf = new Map(classes.map((row) => [row.cnj, row.classe]));
    const movements = new Map<string, DiagnosisMovement[]>();
    for (const row of datajud) {
      try { movements.set(row.cnj, [...(movements.get(row.cnj) ?? []), ...(JSON.parse(row.movements ?? "[]") as DiagnosisMovement[])]); } catch { /* cache corrompido: ignora */ }
    }
    const texts = new Map<string, DiagnosisText[]>();
    const addText = (processId: string, item: DiagnosisText) => texts.set(processId, [...(texts.get(processId) ?? []), item]);
    for (const row of timeline) addText(row.processId, { date: row.date, title: row.title, text: row.text ?? "" });
    for (const row of publications) addText(row.processId, { date: row.date, title: row.kind ?? "", text: row.text ?? "" });
    const stamp = new Date().toISOString();
    const statements = targets.flatMap((target) => {
      const moves = (target.cnj && movements.get(target.cnj)) || [];
      const result = diagnose(moves, texts.get(target.id) ?? []);
      // Sem número CNJ e sem nada do tribunal: ainda não foi ajuizado.
      const found = classifyBox(moves, texts.get(target.id) ?? [], undefined, (target.cnj && classOf.get(target.cnj)) || null);
      const last = lastRecord(moves, texts.get(target.id) ?? []);
      const box = !target.cnj && found.box === "sem_dados" ? { ...found, box: "triagem" } : found;
      const boxStatement = env.DB.prepare(`INSERT INTO process_boxes (process_id, auto_box, confidence, source, evidence_date, evidence, computed_at, last_event, last_event_on, last_event_source) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        ON CONFLICT(process_id) DO UPDATE SET auto_box = excluded.auto_box, confidence = excluded.confidence, source = excluded.source, evidence_date = excluded.evidence_date, evidence = excluded.evidence, computed_at = excluded.computed_at, last_event = excluded.last_event, last_event_on = excluded.last_event_on, last_event_source = excluded.last_event_source`)
        .bind(target.id, box.box, box.confidence, box.source, box.date, box.evidence?.slice(0, 400) ?? null, stamp, last?.name.slice(0, 200) ?? null, last?.date ?? null, last?.source ?? null);
      return [boxStatement, env.DB.prepare(`INSERT INTO process_diagnosis (process_id, situation, confidence, source, evidence_date, evidence, computed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT(process_id) DO UPDATE SET situation = excluded.situation, confidence = excluded.confidence, source = excluded.source, evidence_date = excluded.evidence_date, evidence = excluded.evidence, computed_at = excluded.computed_at`)
        .bind(target.id, result.situation, result.confidence, result.source, result.date, result.evidence?.slice(0, 400) ?? null, stamp)];
    });
    await env.DB.batch(statements);
  }
  const left = await env.DB.prepare(`SELECT COUNT(*) AS n ${pending}`).bind(before).first<{ n: number }>();
  return { processed: targets.length, remaining: Number(left?.n ?? 0) };
}

/** Sorteia a amostra uma única vez, proporcional a cada situação (processos sem dados não entram: não há o que conferir). */
export async function ensureSample(env: AppEnv): Promise<number> {
  const existing = await env.DB.prepare("SELECT COUNT(*) AS n FROM process_diagnosis WHERE sample = 1").first<{ n: number }>();
  if (Number(existing?.n ?? 0) > 0) return Number(existing!.n);
  await env.DB.prepare(`UPDATE process_diagnosis SET sample = 1 WHERE process_id IN (
    SELECT process_id FROM (SELECT process_id, (ROW_NUMBER() OVER (PARTITION BY situation ORDER BY random()) - 1) * 1.0 / COUNT(*) OVER (PARTITION BY situation) AS position
      FROM process_diagnosis WHERE situation <> 'sem_dados') ORDER BY position, random() LIMIT ?1)`).bind(SAMPLE_SIZE).run();
  const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM process_diagnosis WHERE sample = 1").first<{ n: number }>();
  return Number(after?.n ?? 0);
}

export async function runDiagnosis(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ since?: unknown }>(request);
  const since = typeof input.since === "string" && !Number.isNaN(Date.parse(input.since)) ? input.since : new Date().toISOString();
  const result = await refreshDiagnoses(env, { before: since });
  if (!result.remaining) await ensureSample(env);
  if (!result.remaining) await audit(env, user, "controladoria.diagnosis.run", "legal_process", null, {});
  return json({ ...result, since });
}

export async function reviewDiagnosis(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ processId?: unknown; verdict?: unknown; situation?: unknown; note?: unknown }>(request);
  const processId = typeof input.processId === "string" ? input.processId : "";
  const verdict = input.verdict === "correct" || input.verdict === "wrong" ? input.verdict : null;
  if (!verdict) throw new HttpError("Informe se a situação confere ou não.", 422);
  const situation = typeof input.situation === "string" && input.situation in SITUATIONS ? input.situation as Situation : null;
  if (verdict === "wrong" && !situation) throw new HttpError("Escolha a situação correta.", 422);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) || null : null;
  const row = await env.DB.prepare("SELECT situation FROM process_diagnosis WHERE process_id = ?1").bind(processId).first<{ situation: string }>();
  if (!row) throw new HttpError("Processo ainda não classificado.", 404);
  await env.DB.prepare("UPDATE process_diagnosis SET review_verdict = ?1, review_of = ?2, review_situation = ?3, review_note = ?4, reviewed_by = ?5, reviewed_at = ?6 WHERE process_id = ?7")
    .bind(verdict, row.situation, verdict === "wrong" ? situation : null, note, user.id, new Date().toISOString(), processId).run();
  await audit(env, user, "controladoria.diagnosis.review", "legal_process", processId, { verdict, situation });
  return json({ ok: true });
}
