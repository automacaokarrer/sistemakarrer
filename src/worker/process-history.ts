/**
 * Preenche, aos poucos e de forma gentil, o HISTÓRICO dos processos que foram cadastrados sem nenhum registro: movimentos do DataJud (CNJ)
 * e comunicações do DJEN viram lançamentos da linha do tempo do processo (source 'judicial', com `external_key` para nunca duplicar).
 * Por rodada (cron das :30): UMA consulta ao DataJud (até 20 processos do mesmo tribunal) + poucas consultas ao DJEN. Nada aqui lança erro
 * para fora: falha do CNJ/DJEN só adia o processo (espera crescente) e a rodada seguinte continua. Dados vêm só das fontes oficiais.
 */
import { datajudAlias, fetchDatajud, saveDatajudRecord, type DatajudRecord } from "./datajud";
import { djenFetchItemsByCnj, persistSweepCommunication } from "./publications";
import type { AppEnv } from "./types";

const RETRY_MINUTES = [30, 120, 480, 1440, 4320];
const REFRESH_DAYS = 7;
/** Janela em que a comunicação achada pela varredura ainda vira intimação (a varredura reconfere cada processo a cada 7 dias). */
const INTAKE_DAYS = 15;
const NOT_FOUND_DAYS = 3;
const MAX_EVENTS_PER_PROCESS = 120;

export interface HistoryRunResult {
  alias: string | null; candidates: number; datajudRequested: number; processesFilled: number; eventsInserted: number; notFound: number;
  djenProcesses: number; djenEvents: number; error: string | null;
}

interface Candidate { id: string; cnj: string; status: string | null; attempts: number }
interface HistoryEvent { key: string; type: string; title: string; description: string | null; at: string; fullText?: string | null }

/** Texto gigante: guarda o começo e principalmente o FIM, onde fica o comando do juiz. */
const keepText = (value: string): string => value.length > 60_000 ? `${value.slice(0, 20_000)} … ${value.slice(-40_000)}` : value;

function minutesFromNow(minutes: number): string { return new Date(Date.now() + minutes * 60_000).toISOString(); }
function plain(value: string): string { return value.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim(); }

/** Quem precisa de histórico: nunca tentado primeiro; depois os que falharam (na hora de repetir) e os já preenchidos (atualização semanal). */
async function loadCandidates(env: AppEnv, limit: number): Promise<Candidate[]> {
  const now = new Date().toISOString();
  const rows = await env.DB.prepare(`SELECT p.id, p.normalized_cnj AS cnj, s.status, COALESCE(s.attempts, 0) AS attempts
    FROM legal_processes p LEFT JOIN process_history_sync s ON s.process_id = p.id
    WHERE p.status = 'active' AND length(p.normalized_cnj) = 20 AND (s.process_id IS NULL OR (s.next_try_at IS NOT NULL AND s.next_try_at <= ?1))
    ORDER BY CASE WHEN s.process_id IS NULL THEN 0 ELSE 1 END, s.next_try_at ASC, p.updated_at DESC LIMIT ${limit}`).bind(now).all<Candidate>();
  return rows.results ?? [];
}

async function insertEvents(env: AppEnv, processId: string, events: HistoryEvent[]): Promise<number> {
  let inserted = 0;
  for (const event of events.slice(0, MAX_EVENTS_PER_PROCESS)) {
    const result = await env.DB.prepare(`INSERT OR IGNORE INTO process_timeline (id, process_id, event_type, title, description, source, happened_at, external_key)
      VALUES (?1, ?2, ?3, ?4, ?5, 'judicial', ?6, ?7)`).bind(crypto.randomUUID(), processId, event.type, event.title.slice(0, 240), event.description?.slice(0, 1200) ?? null, event.at, event.key).run();
    inserted += Number(result.meta?.changes ?? 0);
    // Completa também o que já estava lançado só com o começo do texto.
    if (event.fullText) await env.DB.prepare("UPDATE process_timeline SET full_text = ?1 WHERE process_id = ?2 AND external_key = ?3 AND full_text IS NULL").bind(event.fullText, processId, event.key).run();
  }
  return inserted;
}

function datajudEvents(record: DatajudRecord): HistoryEvent[] {
  return record.movimentos.filter((move) => move.nome && move.dataHora && !Number.isNaN(Date.parse(move.dataHora))).slice(-MAX_EVENTS_PER_PROCESS).map((move) => ({
    key: `datajud:${record.grau}:${move.codigo}:${move.dataHora}`, type: "datajud", title: move.nome, description: move.complementos.length ? move.complementos.join("; ") : null,
    at: new Date(Date.parse(move.dataHora)).toISOString(),
  }));
}

async function markSync(env: AppEnv, candidate: Candidate, status: "ok" | "not_found" | "unsupported" | "error", patch: { datajud?: number; djen?: number; error?: string | null }): Promise<void> {
  const attempts = candidate.attempts + 1;
  const wait = status === "ok" ? REFRESH_DAYS * 1440 : status === "not_found" ? NOT_FOUND_DAYS * 1440 : status === "unsupported" ? 14 * 1440 : RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)];
  await env.DB.prepare(`INSERT INTO process_history_sync (process_id, cnj, status, datajud_events, djen_events, attempts, error_message, last_try_at, next_try_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
    ON CONFLICT(process_id) DO UPDATE SET status = excluded.status, datajud_events = MAX(process_history_sync.datajud_events, excluded.datajud_events), djen_events = MAX(process_history_sync.djen_events, excluded.djen_events),
      attempts = excluded.attempts, error_message = excluded.error_message, last_try_at = excluded.last_try_at, next_try_at = excluded.next_try_at`)
    .bind(candidate.id, candidate.cnj, status, patch.datajud ?? 0, patch.djen ?? 0, status === "ok" ? 0 : attempts, patch.error?.slice(0, 300) ?? null, new Date().toISOString(), minutesFromNow(wait)).run();
}

/** Nome do ato citado na comunicação, para juntar numa só as várias intimações do MESMO ato (uma por parte). */
function actKey(texto: string): string {
  const match = /Referente ao evento\s+(.+?)\s*\(\d{2}\/\d{2}\/\d{4}/s.exec(texto);
  const core = match ? match[1] : texto.replace(/<[^>]+>/g, " ").slice(0, 120);
  return core.replace(/\s+/g, " ").trim().toLocaleUpperCase("pt-BR");
}

/**
 * O escritório atua neste processo? Decide pelos advogados destinatários de TODAS as comunicações do processo
 * (não só a recente): é comum o escritório constar no processo e um ato específico sair no nome de outro advogado.
 * Sem isso, a varredura criaria intimação — e prazo sugerido — em processo que só acompanhamos.
 */
async function firmActsInProcess(env: AppEnv, items: Array<Record<string, unknown>>): Promise<boolean> {
  const rows = await env.DB.prepare("SELECT oab_number AS oab, full_name AS name FROM monitored_lawyers WHERE active = 1")
    .all<{ oab: string; name: string }>().catch(() => ({ results: [] as Array<{ oab: string; name: string }> }));
  const ours = (rows.results ?? []).filter((lawyer) => lawyer.oab);
  if (!ours.length) return false;
  const numbers = new Set(ours.map((lawyer) => lawyer.oab.replace(/\D/g, "")).filter(Boolean));
  let listed = false;
  for (const item of items) {
    const list = Array.isArray(item.destinatarioadvogados) ? item.destinatarioadvogados : Array.isArray(item.destinatarioAdvogados) ? item.destinatarioAdvogados : [];
    for (const entry of list as Array<Record<string, unknown>>) {
      const lawyer = (entry?.advogado ?? entry) as Record<string, unknown>;
      const oab = String(lawyer?.numero_oab ?? lawyer?.numeroOab ?? "").replace(/\D/g, "");
      if (!oab) continue;
      listed = true;
      if (numbers.has(oab)) return true;
    }
  }
  // A lista de advogados veio e nenhum é nosso: é processo que o escritório só acompanha.
  if (listed) return false;
  // Sem lista: decide pelo teor, como faz a captura por OAB.
  const text = items.map((item) => String(item.texto ?? "")).join(" ").toLocaleLowerCase("pt-BR");
  return ours.some((lawyer) => text.includes(lawyer.name.toLocaleLowerCase("pt-BR")) || text.includes(`oab ${lawyer.oab.replace(/\D/g, "")}`));
}

/**
 * Comunicação RECENTE do processo que a busca por OAB não trouxe (foi endereçada a outro advogado) vira INTIMAÇÃO,
 * marcada com `found_by = 'varredura'`. Só para processo ativo e só dentro da janela: o histórico antigo continua
 * sendo linha do tempo, para a página de intimações não receber despejo de anos anteriores.
 * Devolve os ids já aproveitados, que não devem repetir como lançamento.
 */
async function intakeRecentCommunications(env: AppEnv, candidate: { id: string; cnj: string }, items: Array<Record<string, unknown>>, known: Set<string>): Promise<Set<string>> {
  const used = new Set<string>();
  const since = new Date(Date.now() - INTAKE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const active = await env.DB.prepare("SELECT 1 AS ok FROM legal_processes WHERE id = ?1 AND status = 'active'").bind(candidate.id).first<{ ok: number }>().catch(() => null);
  if (!active) return used;
  if (!await firmActsInProcess(env, items)) return used;
  const byAct = new Map<string, { item: Record<string, unknown>; ids: string[]; size: number }>();
  for (const item of items) {
    const id = String(item.id ?? item.hash ?? "").trim();
    const day = String(item.dataDisponibilizacao ?? item.data_disponibilizacao ?? item.datadisponibilizacao ?? "").slice(0, 10);
    if (!id || known.has(id) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < since) continue;
    const texto = String(item.texto ?? item.conteudoComunicacao ?? item.conteudo ?? "");
    if (!texto.trim()) continue;
    const key = `${day}|${actKey(texto)}`;
    const current = byAct.get(key);
    if (!current) byAct.set(key, { item, ids: [id], size: texto.length });
    else { current.ids.push(id); if (texto.length > current.size) { current.item = item; current.size = texto.length; } }
  }
  for (const group of byAct.values()) {
    try {
      // A consulta foi POR este processo: garante o número mesmo quando o item não o repete,
      // senão a intimação nasceria sem CNJ e sem vínculo com o processo.
      await persistSweepCommunication(env, { ...group.item, numeroProcesso: group.item.numeroProcesso ?? group.item.numero_processo ?? candidate.cnj } as never);
      for (const id of group.ids) used.add(id);
      console.log(JSON.stringify({ event: "djen.intake", cnj: candidate.cnj, comunicacoes: group.ids.length }));
    } catch (reason) {
      console.error(JSON.stringify({ event: "djen.intake_failed", cnj: candidate.cnj, reason: reason instanceof Error ? reason.message : "erro" }));
    }
  }
  return used;
}

/** Comunicações do DJEN do processo (pelo CNJ) viram lançamentos da linha do tempo; as que já existem como intimação capturada são puladas. */
export async function pullDjenHistory(env: AppEnv, candidate: { id: string; cnj: string }, djen: typeof djenFetchItemsByCnj = djenFetchItemsByCnj): Promise<number> {
  const items = await djen(env, candidate.cnj, 50) as unknown as Array<Record<string, unknown>>;
  const known = new Set(((await env.DB.prepare("SELECT source_publication_id AS id FROM judicial_publications WHERE process_id = ?1").bind(candidate.id).all<{ id: string }>()).results ?? []).map((row) => String(row.id)));
  const used = await intakeRecentCommunications(env, candidate, items, known).catch(() => new Set<string>());
  const events = items.flatMap((item): HistoryEvent[] => {
    const id = String(item.id ?? item.hash ?? "").trim();
    const day = String(item.dataDisponibilizacao ?? item.data_disponibilizacao ?? item.datadisponibilizacao ?? "").slice(0, 10);
    if (!id || known.has(id) || used.has(id) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
    const kind = String(item.tipoDocumento ?? item.tipoComunicacao ?? "Comunicação").trim();
    const body = plain(String(item.texto ?? item.conteudoComunicacao ?? item.conteudo ?? ""));
    return [{ key: `djen:${id}`, type: "djen", title: `${kind} publicada no DJEN`, description: [item.nomeOrgao ? String(item.nomeOrgao) : null, body ? body.slice(0, 500) : null].filter(Boolean).join(" — ") || null, at: `${day}T12:00:00.000Z`, fullText: body ? keepText(body) : null }];
  });
  const inserted = await insertEvents(env, candidate.id, events);
  await env.DB.prepare("UPDATE process_history_sync SET djen_events = MAX(djen_events, ?1) WHERE process_id = ?2").bind(inserted, candidate.id).run().catch(() => undefined);
  return inserted;
}

/** DataJud para UM processo (consulta o CNJ, guarda o cache e lança os movimentos). Devolve quantos movimentos novos entraram. */
export async function pullDatajudHistory(env: AppEnv, candidate: { id: string; cnj: string }, fetcher?: typeof fetch): Promise<{ inserted: number; error: string | null }> {
  const alias = datajudAlias(candidate.cnj);
  if (!alias) return { inserted: 0, error: "Tribunal sem índice no DataJud." };
  const fetched = await fetchDatajud(env, alias, [candidate.cnj], fetcher);
  if (!fetched.ok) return { inserted: 0, error: fetched.message };
  let inserted = 0;
  for (const record of fetched.records.filter((item) => item.cnj === candidate.cnj)) {
    await saveDatajudRecord(env, alias, record).catch(() => undefined);
    inserted += await insertEvents(env, candidate.id, datajudEvents(record));
  }
  await markSync(env, { id: candidate.id, cnj: candidate.cnj, status: null, attempts: 0 }, fetched.records.length ? "ok" : "not_found", { datajud: inserted, error: fetched.records.length ? null : "Processo não localizado no DataJud." });
  return { inserted, error: null };
}

export async function backfillProcessHistory(env: AppEnv, options: { datajudBatch?: number; djenBatch?: number; fetcher?: typeof fetch; djen?: typeof djenFetchItemsByCnj } = {}): Promise<HistoryRunResult> {
  const result: HistoryRunResult = { alias: null, candidates: 0, datajudRequested: 0, processesFilled: 0, eventsInserted: 0, notFound: 0, djenProcesses: 0, djenEvents: 0, error: null };
  const djen = options.djen ?? djenFetchItemsByCnj;
  try {
    const candidates = await loadCandidates(env, 300);
    result.candidates = candidates.length;
    if (!candidates.length) return result;
    // Um tribunal por rodada (a API do CNJ é lenta): o que tem mais processos na fila.
    const byAlias = new Map<string, Candidate[]>();
    const noIndex: Candidate[] = [];
    for (const candidate of candidates) {
      const alias = datajudAlias(candidate.cnj);
      if (!alias) { noIndex.push(candidate); continue; }
      byAlias.set(alias, [...(byAlias.get(alias) ?? []), candidate]);
    }
    for (const candidate of noIndex.slice(0, 50)) await markSync(env, candidate, "unsupported", { error: "Tribunal sem índice no DataJud." });
    const [alias, list] = [...byAlias.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [null, [] as Candidate[]];
    const needDjen: Candidate[] = [];
    if (alias) {
      const batch = list.slice(0, options.datajudBatch ?? 20);
      result.alias = alias;
      result.datajudRequested = batch.length;
      const fetched = await fetchDatajud(env, alias, batch.map((item) => item.cnj), options.fetcher);
      if (!fetched.ok) {
        result.error = fetched.message;
        for (const candidate of batch) { await markSync(env, candidate, fetched.unsupported ? "unsupported" : "error", { error: fetched.message }); needDjen.push(candidate); }
      } else {
        const byCnj = new Map<string, DatajudRecord[]>();
        for (const record of fetched.records) byCnj.set(record.cnj, [...(byCnj.get(record.cnj) ?? []), record]);
        for (const candidate of batch) {
          const records = byCnj.get(candidate.cnj) ?? [];
          if (!records.length) { await markSync(env, candidate, "not_found", { error: "Processo não localizado no DataJud (sigilo ou ainda não enviado ao CNJ)." }); result.notFound += 1; needDjen.push(candidate); continue; }
          let inserted = 0;
          for (const record of records) { await saveDatajudRecord(env, alias, record).catch(() => undefined); inserted += await insertEvents(env, candidate.id, datajudEvents(record)); }
          await markSync(env, candidate, "ok", { datajud: inserted });
          result.processesFilled += 1;
          result.eventsInserted += inserted;
        }
      }
    }
    // DJEN como complemento (poucos por rodada; o DJEN passa por proxy e é mais lento): primeiro quem o DataJud não achou.
    for (const candidate of needDjen.slice(0, options.djenBatch ?? 2)) {
      try {
        const inserted = await pullDjenHistory(env, candidate, djen);
        result.djenProcesses += 1;
        result.djenEvents += inserted;
        await env.DB.prepare("UPDATE process_history_sync SET djen_events = ?1 WHERE process_id = ?2").bind(inserted, candidate.id).run();
      } catch (reason) {
        console.error(JSON.stringify({ event: "process_history.djen_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
      }
    }
  } catch (reason) {
    result.error = reason instanceof Error ? reason.message : "erro";
    console.error(JSON.stringify({ event: "process_history.failed", reason: result.error }));
  }
  return result;
}

export interface DjenSweepResult { checked: number; inserted: number; failed: number; remaining: number; stopped: string | null }

const DJEN_RECHECK_DAYS = 7;
const DJEN_RETRY_HOURS = 2;

export async function recordDjenCheck(env: AppEnv, processId: string, found: number, error: string | null): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO process_djen_check (process_id, checked_at, last_try_at, found, error_message) VALUES (?1, ?2, ?3, ?4, ?5)
    ON CONFLICT(process_id) DO UPDATE SET checked_at = COALESCE(excluded.checked_at, process_djen_check.checked_at), last_try_at = excluded.last_try_at, found = process_djen_check.found + excluded.found, error_message = excluded.error_message`)
    .bind(processId, error ? null : now, now, found, error?.slice(0, 300) ?? null).run();
}

const DJEN_DUE = `FROM legal_processes p LEFT JOIN process_djen_check c ON c.process_id = p.id
  WHERE p.status = 'active' AND length(p.normalized_cnj) = 20
    AND (c.process_id IS NULL OR (c.error_message IS NOT NULL AND c.last_try_at <= ?1) OR (c.error_message IS NULL AND c.checked_at <= ?2))`;

/**
 * Confere no DJEN, processo por processo: primeiro os que já têm movimentação (são os que aparecem como "parados"), depois os demais.
 * Para sozinho depois de 3 falhas seguidas (DJEN fora do ar ou limitando) ou quando acaba o tempo da rodada.
 */
export async function sweepDjen(env: AppEnv, options: { limit?: number; budgetMs?: number; djen?: typeof djenFetchItemsByCnj } = {}): Promise<DjenSweepResult> {
  const result: DjenSweepResult = { checked: 0, inserted: 0, failed: 0, remaining: 0, stopped: null };
  const started = Date.now();
  const retryBefore = new Date(started - DJEN_RETRY_HOURS * 3_600_000).toISOString();
  const recheckBefore = new Date(started - DJEN_RECHECK_DAYS * 86_400_000).toISOString();
  const rows = await env.DB.prepare(`SELECT p.id, p.normalized_cnj AS cnj ${DJEN_DUE}
    ORDER BY CASE WHEN EXISTS (SELECT 1 FROM process_timeline pt WHERE pt.process_id = p.id AND pt.event_type = 'djen' AND pt.full_text IS NULL AND length(pt.description) >= 480) THEN 0 ELSE 1 END,
      CASE WHEN c.process_id IS NULL THEN 0 ELSE 1 END,
      CASE WHEN EXISTS (SELECT 1 FROM process_timeline pt WHERE pt.process_id = p.id AND pt.event_type IN ('datajud', 'djen')) OR EXISTS (SELECT 1 FROM judicial_publications jp WHERE jp.process_id = p.id) THEN 0 ELSE 1 END,
      c.last_try_at, p.updated_at DESC LIMIT ?3`).bind(retryBefore, recheckBefore, options.limit ?? 30).all<{ id: string; cnj: string }>();
  let streak = 0;
  for (const candidate of rows.results ?? []) {
    if (Date.now() - started > (options.budgetMs ?? 180_000)) { result.stopped = "tempo da rodada"; break; }
    try {
      const inserted = await pullDjenHistory(env, candidate, options.djen ?? djenFetchItemsByCnj);
      await recordDjenCheck(env, candidate.id, inserted, null);
      result.checked += 1; result.inserted += inserted; streak = 0;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Falha ao consultar o DJEN.";
      await recordDjenCheck(env, candidate.id, 0, message);
      result.failed += 1; streak += 1;
      if (streak >= 3) { result.stopped = message; break; }
    }
  }
  result.remaining = Number((await env.DB.prepare(`SELECT COUNT(*) AS n ${DJEN_DUE}`).bind(retryBefore, recheckBefore).first<{ n: number }>())?.n ?? 0);
  return result;
}

export interface HistoryProgress { djenChecked: number; totalWithCnj: number; synced: number; pending: number; failing: number; notFound: number; events: number; lastRunAt: string | null }

/** Andamento do preenchimento, para a tela. */
export async function loadHistoryProgress(env: AppEnv): Promise<HistoryProgress> {
  const total = await env.DB.prepare("SELECT COUNT(*) AS n FROM legal_processes WHERE status = 'active' AND length(normalized_cnj) = 20").first<{ n: number }>();
  const by = await env.DB.prepare(`SELECT s.status, COUNT(*) AS n, COALESCE(SUM(s.datajud_events + s.djen_events), 0) AS events, MAX(s.last_try_at) AS lastRunAt
    FROM process_history_sync s JOIN legal_processes p ON p.id = s.process_id WHERE p.status = 'active' GROUP BY s.status`).all<{ status: string; n: number; events: number; lastRunAt: string | null }>().catch(() => ({ results: [] as Array<{ status: string; n: number; events: number; lastRunAt: string | null }> }));
  const rows = by.results ?? [];
  const djen = await env.DB.prepare("SELECT COUNT(*) AS n FROM process_djen_check c JOIN legal_processes p ON p.id = c.process_id WHERE p.status = 'active' AND c.checked_at IS NOT NULL").first<{ n: number }>().catch(() => null);
  const count = (status: string) => Number(rows.find((row) => row.status === status)?.n ?? 0);
  const attempted = rows.reduce((sum, row) => sum + Number(row.n), 0);
  return {
    djenChecked: Number(djen?.n ?? 0),
    totalWithCnj: Number(total?.n ?? 0), synced: count("ok"), failing: count("error"), notFound: count("not_found") + count("unsupported"),
    pending: Math.max(0, Number(total?.n ?? 0) - attempted) + count("error"), events: rows.reduce((sum, row) => sum + Number(row.events), 0),
    lastRunAt: rows.map((row) => row.lastRunAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
  };
}
