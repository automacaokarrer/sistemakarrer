/**
 * DataJud (API pública do CNJ): andamento e dados cadastrais do processo, para a Controladoria.
 * O DataJud NÃO traz partes (isso vem do DJEN). O servidor do CNJ costuma recusar (HTTP 429, fila cheia) e, quando responde,
 * pode levar quase 1 minuto: por isso tudo aqui roda em segundo plano, com cache e repetição; nunca na abertura de tela.
 */
import { getApiHubSecret } from "./api-hub-secrets";
import type { AppEnv } from "./types";

const DATAJUD_BASE = "https://api-publica.datajud.cnj.jus.br";
/** Chave PÚBLICA publicada pelo CNJ para uso geral da API pública (não é segredo do escritório); a do API Hub (DATAJUD_API_KEY) tem prioridade. */
const PUBLIC_KEY = "cDZHYzlZa0JadVREZDJCendQbXY6SkJlTzNjLV9TRENyQk1RdnFKZGRQdw==";
const REQUEST_TIMEOUT_MS = 100_000;
const RETRY_MINUTES = [20, 60, 180, 720, 1440];
const REFRESH_AFTER_HOURS = 72;

const STATE_ALIASES: Record<string, string> = {
  "01": "tjac", "02": "tjal", "03": "tjap", "04": "tjam", "05": "tjba", "06": "tjce", "07": "tjdft", "08": "tjes", "09": "tjgo", "10": "tjma", "11": "tjmt",
  "12": "tjms", "13": "tjmg", "14": "tjpa", "15": "tjpb", "16": "tjpr", "17": "tjpe", "18": "tjpi", "19": "tjrj", "20": "tjrn", "21": "tjrs", "22": "tjro",
  "23": "tjrr", "24": "tjsc", "25": "tjse", "26": "tjsp", "27": "tjto",
};

/** Alias do índice do DataJud a partir dos dígitos J.TR do número CNJ (NNNNNNNDDAAAAJTROOOO). */
export function datajudAlias(cnj: string): string | null {
  const digits = cnj.replace(/\D/g, "");
  if (digits.length !== 20) return null;
  const segment = digits[13];
  const tr = digits.slice(14, 16);
  if (segment === "8") return STATE_ALIASES[tr] ? `api_publica_${STATE_ALIASES[tr]}` : null;
  if (segment === "5") return tr === "00" ? "api_publica_tst" : Number(tr) >= 1 && Number(tr) <= 24 ? `api_publica_trt${Number(tr)}` : null;
  if (segment === "4") return Number(tr) >= 1 && Number(tr) <= 6 ? `api_publica_trf${Number(tr)}` : null;
  if (segment === "3") return "api_publica_stj";
  return null;
}

export interface DatajudMovement { codigo: number; nome: string; dataHora: string; complementos: string[] }
export interface DatajudFacts {
  ultimaMovimentacao: { nome: string; data: string } | null;
  aguardandoConclusao: { desde: string } | null;
  sentenca: { tipo: string; data: string } | null;
  transitoEmJulgado: string | null;
  arquivadoEm: string | null;
  recursosInterpostos: number;
  audiencias: Array<{ nome: string; data: string }>;
  ultimasMovimentacoes: Array<{ nome: string; data: string }>;
}

function plain(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const SENTENCE_RULES: Array<[string, RegExp]> = [
  ["procedente em parte", /procedencia em parte|parcialmente procedente|procedente em parte/],
  ["improcedente", /improcedencia|improcedente/],
  ["procedente", /\bprocedencia\b|\bprocedente\b/],
  ["extinto", /extincao|extinto|extinta/],
  ["homologado", /homologacao de transacao|homologada a transacao|homologacao de acordo/],
];

/** Lê as movimentações do DataJud (por nome) e deriva os fatos que a Controladoria usa. Puro. */
export function deriveDatajudFacts(movements: DatajudMovement[]): DatajudFacts {
  const sorted = [...movements].filter((move) => move.dataHora).sort((a, b) => a.dataHora.localeCompare(b.dataHora));
  const day = (move: DatajudMovement) => move.dataHora.slice(0, 10);
  const meaningful = sorted.filter((move) => !/^documento$/i.test(move.nome.trim()));
  const last = meaningful.at(-1) ?? sorted.at(-1) ?? null;

  let sentenca: DatajudFacts["sentenca"] = null;
  for (const move of sorted) {
    const text = plain(`${move.nome} ${move.complementos.join(" ")}`);
    if (!/julgamento|procedenc|improcedenc|extincao|homologacao|sentenca/.test(text)) continue;
    const found = SENTENCE_RULES.find(([, pattern]) => pattern.test(text));
    if (found) sentenca = { tipo: found[0], data: day(move) };
  }

  const transito = sorted.filter((move) => /transito em julgado/.test(plain(move.nome))).at(-1);
  const arquivado = sorted.filter((move) => /arquivamento|baixa definitiva|arquivado/.test(plain(move.nome))).at(-1);

  // Aguardando decisão: a última movimentação relevante é uma conclusão ao juiz/relator.
  const lastConclusion = sorted.filter((move) => /^conclusao$/.test(plain(move.nome).trim())).at(-1);
  const decidedAfter = lastConclusion ? sorted.some((move) => move.dataHora > lastConclusion.dataHora && /despacho|decisao|julgamento|sentenca|devolucao|publicacao|expedicao|intimacao/.test(plain(move.nome))) : false;

  return {
    ultimaMovimentacao: last ? { nome: last.nome, data: day(last) } : null,
    aguardandoConclusao: lastConclusion && !decidedAfter && !arquivado ? { desde: day(lastConclusion) } : null,
    sentenca,
    transitoEmJulgado: transito ? day(transito) : null,
    arquivadoEm: arquivado ? day(arquivado) : null,
    recursosInterpostos: sorted.filter((move) => /^(recurso|apelacao|embargos de declaracao|agravo)/.test(plain(move.nome).trim()) || /interposicao de recurso/.test(plain(move.nome))).length,
    audiencias: sorted.filter((move) => /audiencia/.test(plain(move.nome))).slice(-5).map((move) => ({ nome: move.nome, data: day(move) })),
    ultimasMovimentacoes: meaningful.slice(-8).reverse().map((move) => ({ nome: move.nome, data: day(move) })),
  };
}

interface DatajudSource {
  numeroProcesso?: string; grau?: string; classe?: { nome?: string }; assuntos?: Array<{ nome?: string }>; orgaoJulgador?: { nome?: string };
  sistema?: { nome?: string }; dataAjuizamento?: string; nivelSigilo?: number; dataHoraUltimaAtualizacao?: string;
  movimentos?: Array<{ codigo?: number; nome?: string; dataHora?: string; complementosTabelados?: Array<{ nome?: string }> }>;
}

export interface DatajudRecord {
  cnj: string; grau: string; classe: string | null; assuntos: string[]; orgaoJulgador: string | null; sistema: string | null;
  dataAjuizamento: string | null; nivelSigilo: number | null; ultimaAtualizacao: string | null; totalMovimentos: number;
  movimentos: DatajudMovement[]; facts: DatajudFacts;
}

function isoFromCompact(value: string | undefined): string | null {
  if (!value) return null;
  const match = value.match(/^(\d{4})(\d{2})(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : value.slice(0, 10) || null;
}

export function parseDatajudHit(source: DatajudSource): DatajudRecord | null {
  const cnj = (source.numeroProcesso ?? "").replace(/\D/g, "");
  if (cnj.length !== 20) return null;
  const movimentos: DatajudMovement[] = (source.movimentos ?? []).map((move) => ({
    codigo: Number(move.codigo ?? 0), nome: String(move.nome ?? "").trim(), dataHora: String(move.dataHora ?? ""),
    complementos: (move.complementosTabelados ?? []).map((item) => String(item.nome ?? "").trim()).filter(Boolean),
  }));
  return {
    cnj, grau: source.grau ?? "G1", classe: source.classe?.nome ?? null, assuntos: (source.assuntos ?? []).map((item) => String(item.nome ?? "")).filter(Boolean),
    orgaoJulgador: source.orgaoJulgador?.nome ?? null, sistema: source.sistema?.nome ?? null, dataAjuizamento: isoFromCompact(source.dataAjuizamento),
    nivelSigilo: typeof source.nivelSigilo === "number" ? source.nivelSigilo : null, ultimaAtualizacao: source.dataHoraUltimaAtualizacao ?? null,
    totalMovimentos: movimentos.length, movimentos, facts: deriveDatajudFacts(movimentos),
  };
}

export type DatajudFetchResult = { ok: true; records: DatajudRecord[] } | { ok: false; status: number; message: string; unsupported?: boolean };

/** Uma consulta ao DataJud para vários CNJs do MESMO tribunal. Pode demorar até ~100 s e ser recusada com 429. */
export async function fetchDatajud(env: AppEnv, alias: string, cnjs: string[], fetcher: typeof fetch = fetch): Promise<DatajudFetchResult> {
  const key = (await getApiHubSecret(env, "DATAJUD_API_KEY").catch(() => undefined)) || PUBLIC_KEY;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetcher(`${DATAJUD_BASE}/${alias}/_search`, {
      method: "POST",
      headers: { Authorization: `APIKey ${key}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ size: Math.min(cnjs.length * 2, 40), _source: ["numeroProcesso", "grau", "classe", "assuntos", "orgaoJulgador", "sistema", "dataAjuizamento", "nivelSigilo", "dataHoraUltimaAtualizacao", "movimentos"], query: { terms: { numeroProcesso: cnjs } } }),
      signal: controller.signal,
    });
    if (response.status === 404) return { ok: false, status: 404, message: "Índice do tribunal não existe no DataJud.", unsupported: true };
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, status: response.status, message: response.status === 429 ? "DataJud sobrecarregado (HTTP 429)." : `DataJud respondeu HTTP ${response.status}.` };
    }
    const body = await response.json() as { hits?: { hits?: Array<{ _source?: DatajudSource }> } };
    const records = (body.hits?.hits ?? []).map((hit) => (hit._source ? parseDatajudHit(hit._source) : null)).filter((record): record is DatajudRecord => Boolean(record));
    return { ok: true, records };
  } catch (reason) {
    return { ok: false, status: 0, message: reason instanceof Error && reason.name === "AbortError" ? "DataJud não respondeu em 100 s." : reason instanceof Error ? reason.message : "Falha de rede no DataJud." };
  } finally {
    clearTimeout(timer);
  }
}

function minutesFromNow(minutes: number): string { return new Date(Date.now() + minutes * 60_000).toISOString(); }

export async function saveDatajudRecord(env: AppEnv, alias: string, record: DatajudRecord): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO process_datajud (cnj, grau, tribunal_alias, status, classe, assuntos_json, orgao_julgador, sistema, data_ajuizamento, nivel_sigilo, ultima_atualizacao,
      movimentos_json, total_movimentos, facts_json, error_message, attempts, fetched_at, next_try_at)
    VALUES (?1, ?2, ?3, 'ok', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, NULL, 0, ?14, ?15)
    ON CONFLICT(cnj, grau) DO UPDATE SET tribunal_alias = excluded.tribunal_alias, status = 'ok', classe = excluded.classe, assuntos_json = excluded.assuntos_json, orgao_julgador = excluded.orgao_julgador,
      sistema = excluded.sistema, data_ajuizamento = excluded.data_ajuizamento, nivel_sigilo = excluded.nivel_sigilo, ultima_atualizacao = excluded.ultima_atualizacao,
      movimentos_json = excluded.movimentos_json, total_movimentos = excluded.total_movimentos, facts_json = excluded.facts_json, error_message = NULL, attempts = 0, fetched_at = excluded.fetched_at, next_try_at = excluded.next_try_at`)
    .bind(record.cnj, record.grau, alias, record.classe, JSON.stringify(record.assuntos), record.orgaoJulgador, record.sistema, record.dataAjuizamento, record.nivelSigilo, record.ultimaAtualizacao,
      JSON.stringify(record.movimentos.slice(-80)), record.totalMovimentos, JSON.stringify(record.facts), now, minutesFromNow(REFRESH_AFTER_HOURS * 60)).run();
}

async function markFailure(env: AppEnv, cnj: string, alias: string, status: "error" | "not_found" | "unsupported", message: string): Promise<void> {
  const row = await env.DB.prepare("SELECT attempts FROM process_datajud WHERE cnj = ?1 AND grau = 'G1'").bind(cnj).first<{ attempts: number }>();
  const attempts = Number(row?.attempts ?? 0) + 1;
  const wait = status === "unsupported" ? 7 * 1440 : status === "not_found" ? 1440 : RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)];
  await env.DB.prepare(`INSERT INTO process_datajud (cnj, grau, tribunal_alias, status, error_message, attempts, next_try_at) VALUES (?1, 'G1', ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT(cnj, grau) DO UPDATE SET tribunal_alias = excluded.tribunal_alias, status = CASE WHEN process_datajud.status = 'ok' THEN 'ok' ELSE excluded.status END,
      error_message = excluded.error_message, attempts = excluded.attempts, next_try_at = excluded.next_try_at`).bind(cnj, alias, status, message.slice(0, 300), attempts, minutesFromNow(wait)).run();
}

/**
 * Atualiza, em UMA consulta, os processos da fila (abertos na Controladoria primeiro; depois os que passaram do prazo de atualização).
 * Chamada pelo cron de manutenção. Nunca lança.
 */
export async function refreshDatajudBatch(env: AppEnv, options: { batchSize?: number; fetcher?: typeof fetch; only?: string[] } = {}): Promise<{ alias: string | null; requested: number; saved: number; notFound: number; error: string | null; remaining: number }> {
  const result = { alias: null as string | null, requested: 0, saved: 0, notFound: 0, error: null as string | null, remaining: 0 };
  try {
    const now = new Date().toISOString();
    const candidates = options.only?.length
      ? options.only.map((cnj) => ({ cnj }))
      : (await env.DB.prepare(`SELECT p.cnj_number AS cnj FROM judicial_publications p
          LEFT JOIN publication_deadlines d ON d.publication_id = p.id AND d.kind = 'legal'
          LEFT JOIN process_datajud dj ON dj.cnj = p.cnj_number AND dj.grau = 'G1'
          WHERE p.cancelled_at IS NULL AND p.processing_status <> 'cancelled' AND p.cnj_number IS NOT NULL
            AND p.operational_status NOT IN ('completed', 'acknowledged_no_action', 'action_done')
            AND (dj.cnj IS NULL OR (dj.next_try_at IS NOT NULL AND dj.next_try_at <= ?1))
          GROUP BY p.cnj_number ORDER BY MIN(COALESCE(d.due_on, '9999-12-31')) ASC LIMIT 400`).bind(now).all<{ cnj: string }>()).results ?? [];
    result.remaining = candidates.length;
    const byAlias = new Map<string, string[]>();
    for (const row of candidates) {
      const digits = row.cnj.replace(/\D/g, "");
      const alias = datajudAlias(digits);
      if (!alias) { await markFailure(env, digits, "-", "unsupported", "Tribunal sem índice no DataJud."); continue; }
      byAlias.set(alias, [...(byAlias.get(alias) ?? []), digits]);
    }
    // Um tribunal por rodada (a API do CNJ é lenta): o que tem mais processos na fila.
    const [alias, list] = [...byAlias.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [null, []];
    if (!alias) return result;
    const batch = list.slice(0, options.batchSize ?? 10);
    result.alias = alias;
    result.requested = batch.length;
    const fetched = await fetchDatajud(env, alias, batch, options.fetcher);
    if (!fetched.ok) {
      result.error = fetched.message;
      for (const cnj of batch) await markFailure(env, cnj, alias, fetched.unsupported ? "unsupported" : "error", fetched.message);
      return result;
    }
    const seen = new Set<string>();
    for (const record of fetched.records) { await saveDatajudRecord(env, alias, record); seen.add(record.cnj); result.saved += 1; }
    for (const cnj of batch) if (!seen.has(cnj)) { await markFailure(env, cnj, alias, "not_found", "Processo não localizado no DataJud (pode estar sob sigilo ou ainda não carregado)."); result.notFound += 1; }
  } catch (reason) {
    result.error = reason instanceof Error ? reason.message : "erro";
    console.error(JSON.stringify({ event: "datajud.refresh_failed", reason: result.error }));
  }
  return result;
}

export interface DatajudView {
  status: string; classe: string | null; assuntos: string[]; orgaoJulgador: string | null; sistema: string | null; dataAjuizamento: string | null;
  ultimaAtualizacao: string | null; totalMovimentos: number; fetchedAt: string | null; facts: DatajudFacts | null; movimentos: DatajudMovement[]; message: string | null;
}

/** Dados em cache para a tela (somente leitura, nunca chama o CNJ). */
export async function loadDatajudView(env: AppEnv, cnj: string): Promise<DatajudView | null> {
  const digits = cnj.replace(/\D/g, "");
  const row = await env.DB.prepare(`SELECT status, classe, assuntos_json AS assuntos, orgao_julgador AS orgao, sistema, data_ajuizamento AS ajuizamento, ultima_atualizacao AS atualizacao,
      total_movimentos AS total, fetched_at AS fetchedAt, facts_json AS facts, movimentos_json AS movimentos, error_message AS message
    FROM process_datajud WHERE cnj = ?1 ORDER BY CASE grau WHEN 'G2' THEN 0 ELSE 1 END, fetched_at DESC LIMIT 1`).bind(digits).first<Record<string, string | number | null>>().catch(() => null);
  if (!row) return null;
  const parse = <T>(value: unknown, fallback: T): T => { try { return typeof value === "string" ? JSON.parse(value) as T : fallback; } catch { return fallback; } };
  return {
    status: String(row.status), classe: (row.classe as string) ?? null, assuntos: parse<string[]>(row.assuntos, []), orgaoJulgador: (row.orgao as string) ?? null, sistema: (row.sistema as string) ?? null,
    dataAjuizamento: (row.ajuizamento as string) ?? null, ultimaAtualizacao: (row.atualizacao as string) ?? null, totalMovimentos: Number(row.total ?? 0), fetchedAt: (row.fetchedAt as string) ?? null,
    facts: parse<DatajudFacts | null>(row.facts, null), movimentos: parse<DatajudMovement[]>(row.movimentos, []).slice(-40).reverse(), message: (row.message as string) ?? null,
  };
}
