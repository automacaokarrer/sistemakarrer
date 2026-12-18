/**
 * Disparo da análise dos documentos da Assessoria: o sistema chama a tarefa do Claude, que lê os arquivos pelo
 * conector restrito /mcp/assessoria, identifica os dados e grava de volta. Mesmo molde dos botões Gerar da
 * inicial e da contestação, com uma diferença importante: aqui NINGUÉM clica — quem dispara é o próprio sistema,
 * pelo cron, quando o envio do cliente está completo.
 *
 * Por que pelo cron e não no upload: a página pública manda um arquivo por vez e não avisa quando terminou.
 * Disparar a cada arquivo abriria uma análise por arquivo; esperar o envio "assentar" (sem arquivo novo há alguns
 * minutos) garante que o agente leia TODOS os documentos daquele envio de uma vez, que é o que o escritório pediu.
 */
import { encryptApiHubValue, decryptApiHubValue } from "./api-hub-secrets";
import { HttpError, json, readJson } from "./http";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

const FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9_-]+\/fire$/;
/** Tempo sem arquivo novo para considerar o envio completo. */
const SETTLE_MINUTES = 5;
/** Quantos envios o cron dispara por execução, para não estourar o tempo do worker. */
const PER_RUN = 3;
/** Quantas vezes um mesmo envio pode ser tentado, para envio problemático não virar laço infinito. */
const ATTEMPT_CAP = 3;

async function trigger(env: AppEnv): Promise<{ url: string; token: string } | null> {
  const row = await env.DB.prepare("SELECT url_ciphertext AS url, token_ciphertext AS token FROM accessory_claude_trigger WHERE id = 1").first<{ url: string; token: string }>();
  if (!row) return null;
  return { url: await decryptApiHubValue(env, row.url), token: await decryptApiHubValue(env, row.token) };
}

export async function getAccessoryTrigger(env: AppEnv): Promise<Response> {
  const row = await env.DB.prepare("SELECT updated_at AS updatedAt FROM accessory_claude_trigger WHERE id = 1").first<{ updatedAt: string }>();
  const pending = await env.DB.prepare(`SELECT COUNT(*) AS n FROM accessory_submissions s
    WHERE EXISTS (SELECT 1 FROM accessory_submission_files f WHERE f.submission_id = s.id AND f.status = 'stored')
      AND NOT EXISTS (SELECT 1 FROM accessory_analysis_runs r WHERE r.submission_id = s.id)
      AND s.status <> 'registered_and_moved'`).first<{ n: number }>();
  const last = await env.DB.prepare(`SELECT status, started_at AS startedAt, finished_at AS finishedAt, error_message AS error,
      files_analyzed AS files, fields_saved AS fields, cost_usd_micros AS costMicros
    FROM accessory_analysis_runs ORDER BY started_at DESC LIMIT 1`).first();
  // configured/updatedAt no formato que o cartao do API Hub ja consome (ClaudeTask.tsx), mais o estado da fila.
  return json({
    configured: Boolean(row), updatedAt: row?.updatedAt ?? null,
    aguardandoAnalise: Number(pending?.n ?? 0), ultimaAnalise: last ?? null,
  });
}

export async function saveAccessoryTrigger(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ url?: unknown; token?: unknown }>(request);
  const url = typeof input.url === "string" ? input.url.trim() : "";
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!FIRE_URL.test(url)) throw new HttpError("A Fire URL deve ser o endereço de disparo copiado da tarefa (https://api.anthropic.com/v1/claude_code/routines/trig_.../fire).", 422);
  if (token.length < 20 || token.length > 500 || /\s/.test(token)) throw new HttpError("Cole o token completo, sem espaços.", 422);
  await env.DB.prepare(`INSERT INTO accessory_claude_trigger (id, url_ciphertext, token_ciphertext, updated_by, updated_at) VALUES (1, ?1, ?2, ?3, ?4)
    ON CONFLICT(id) DO UPDATE SET url_ciphertext = excluded.url_ciphertext, token_ciphertext = excluded.token_ciphertext, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .bind(await encryptApiHubValue(env, url), await encryptApiHubValue(env, token), user.id, new Date().toISOString()).run();
  await audit(env, user, "accessory_claude_trigger.save", "accessory", "trigger", {});
  return getAccessoryTrigger(env);
}

export async function deleteAccessoryTrigger(env: AppEnv, user: SessionUser): Promise<Response> {
  await env.DB.prepare("DELETE FROM accessory_claude_trigger WHERE id = 1").run();
  await audit(env, user, "accessory_claude_trigger.delete", "accessory", "trigger", {});
  return getAccessoryTrigger(env);
}

/** Dispara a análise de UM envio. Devolve o que aconteceu, sem lançar: o cron não pode morrer por causa de um envio. */
export async function fireAccessoryAnalysis(env: AppEnv, submissionId: string, send: typeof fetch = fetch): Promise<{ ok: boolean; detail: string }> {
  const config = await trigger(env);
  if (!config) return { ok: false, detail: "Gatilho da Assessoria não cadastrado." };
  // Reserva a vaga do mes (ou o credito) ANTES de disparar, igual ao botao Gerar da inicial e da contestacao.
  // Sem vaga e sem credito, nao dispara: e o limite de 60 analises/mes que o responsavel definiu.
  let usageId: string | null = null;
  try {
    const { reserveGeneration } = await import("./generation-quota");
    usageId = await reserveGeneration(env, { id: null, name: "Assessoria" } as unknown as SessionUser, "assessoria", submissionId);
  } catch (reason) {
    const detail = reason instanceof Error ? reason.message.slice(0, 300) : "Limite de analises atingido.";
    await env.DB.prepare("INSERT INTO accessory_analysis_runs (id, submission_id, status, error_message, finished_at) VALUES (?1, ?2, 'failed', ?3, ?4)")
      .bind(crypto.randomUUID(), submissionId, detail, new Date().toISOString(), ).run();
    return { ok: false, detail };
  }
  const runId = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO accessory_analysis_runs (id, submission_id, status) VALUES (?1, ?2, 'queued')").bind(runId, submissionId).run();
  try {
    const response = await send(config.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}`, "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01", "Content-Type": "application/json" },
      body: JSON.stringify({ text: `envio: ${submissionId}` }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const detail = response.status === 401 ? "O Claude recusou o token da tarefa da Assessoria." : `A tarefa respondeu ${response.status}.`;
      await env.DB.prepare("UPDATE accessory_analysis_runs SET status = 'failed', error_message = ?1, finished_at = ?2 WHERE id = ?3")
        .bind(detail, new Date().toISOString(), runId).run();
      await (await import("./generation-quota")).releaseGeneration(env, usageId); // nao chegou ao Claude: devolve a vaga
      return { ok: false, detail };
    }
    const body = await response.json().catch(() => ({})) as { claude_code_session_url?: string };
    await env.DB.prepare("UPDATE accessory_analysis_runs SET status = 'running', task_url = ?1 WHERE id = ?2")
      .bind(body.claude_code_session_url ?? null, runId).run();
    return { ok: true, detail: "Análise disparada." };
  } catch (reason) {
    const detail = reason instanceof Error ? reason.message.slice(0, 300) : "Falha desconhecida ao disparar.";
    await env.DB.prepare("UPDATE accessory_analysis_runs SET status = 'failed', error_message = ?1, finished_at = ?2 WHERE id = ?3")
      .bind(detail, new Date().toISOString(), runId).run();
    await (await import("./generation-quota")).releaseGeneration(env, usageId);
    return { ok: false, detail };
  }
}

/**
 * Varre os envios prontos para análise e dispara. Chamado pelo cron.
 * "Pronto" = tem arquivo guardado, ainda não tem análise nenhuma, e o último arquivo chegou há mais de
 * SETTLE_MINUTES — para o agente ler o envio inteiro, e não um arquivo enquanto os outros ainda sobem.
 */
export async function sweepAccessoryAnalyses(env: AppEnv, send: typeof fetch = fetch): Promise<{ fired: number; failed: number }> {
  if (!(await trigger(env))) return { fired: 0, failed: 0 };
  const rows = await env.DB.prepare(`SELECT s.id FROM accessory_submissions s
    WHERE EXISTS (SELECT 1 FROM accessory_submission_files f WHERE f.submission_id = s.id AND f.status = 'stored')
      -- Analise que NAO entregou dado nenhum pode ser repetida: foi o caso das 3 primeiras execucoes, que
      -- falharam porque o documento ainda nao estava preparado. So nao repete o que esta em andamento, o que
      -- gravou dado, ou o que ja tentou ATTEMPT_CAP vezes - para um envio problematico nao virar laco infinito.
      AND NOT EXISTS (SELECT 1 FROM accessory_analysis_runs r WHERE r.submission_id = s.id
        AND (r.status IN ('queued', 'running') OR r.files_analyzed > 0 OR r.status = 'cancelled'))
      AND (SELECT COUNT(*) FROM accessory_analysis_runs r WHERE r.submission_id = s.id) < ?3
      -- Envio que a advogada ja registrou como processo esta resolvido: reanalisar seria refazer trabalho dela.
      AND s.status <> 'registered_and_moved'
      -- E TODO arquivo precisa estar pronto para leitura: imagem vai inteira no MCP, PDF depende das paginas
      -- preparadas pelo navegador de quem envia. Disparar antes disso entrega ao agente arquivo que ele nao le.
      AND NOT EXISTS (SELECT 1 FROM accessory_submission_files f WHERE f.submission_id = s.id AND f.status = 'stored'
        AND f.mime_type = 'application/pdf' AND f.pages_ready = 0)
      AND (SELECT MAX(f.created_at) FROM accessory_submission_files f WHERE f.submission_id = s.id) < ?1
    ORDER BY s.created_at LIMIT ?2`)
    .bind(new Date(Date.now() - SETTLE_MINUTES * 60_000).toISOString(), PER_RUN, ATTEMPT_CAP).all<{ id: string }>();
  const result = { fired: 0, failed: 0 };
  for (const row of rows.results ?? []) {
    const answer = await fireAccessoryAnalysis(env, row.id, send);
    if (answer.ok) result.fired++; else result.failed++;
  }
  return result;
}

/** Disparo manual de um envio, pela tela, quando o administrador quiser reanalisar. */
export async function retryAccessoryAnalysis(env: AppEnv, user: SessionUser, submissionId: string): Promise<Response> {
  if (!await env.DB.prepare("SELECT 1 FROM accessory_submissions WHERE id = ?1").bind(submissionId).first()) throw new HttpError("Envio não encontrado.", 404);
  const running = await env.DB.prepare("SELECT 1 FROM accessory_analysis_runs WHERE submission_id = ?1 AND status IN ('queued', 'running') AND started_at > ?2")
    .bind(submissionId, new Date(Date.now() - 30 * 60_000).toISOString()).first();
  if (running) throw new HttpError("Já existe uma análise em andamento para este envio. Espere terminar ou cancele antes de disparar outra.", 409);
  const answer = await fireAccessoryAnalysis(env, submissionId);
  await audit(env, user, "accessory.analysis.retry", "accessory_submission", submissionId, { ok: answer.ok });
  if (!answer.ok) throw new HttpError(answer.detail, 502);
  return json({ ok: true, detail: answer.detail });
}
