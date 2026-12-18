import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { encryptApiHubValue } from "./api-hub-secrets";
import { fireAccessoryAnalysis, getAccessoryTrigger, retryAccessoryAnalysis, saveAccessoryTrigger, sweepAccessoryAnalyses } from "./accessory-generate";
import type { AppEnv, SessionUser } from "./types";

const owner = { id: "u", name: "Master", role: "admin", isOwner: true, permissions: {} } as unknown as SessionUser;
const FIRE = "https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire";

async function setup(comGatilho = true) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  }
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = {
    API_HUB_ENCRYPTION_KEY: "chave-de-teste-com-tamanho-suficiente-123",
    DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) },
  } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u','Master','m@m.test','h','s')").run();
  sqlite.prepare("INSERT INTO accessory_companies (id, legal_name, cnpj, created_by) VALUES ('emp','E','00000000000191','u')").run();
  sqlite.prepare("INSERT INTO accessory_client_links (id, company_id, token_hash, status, expires_at, created_by) VALUES ('link','emp','h','active','2099-12-31T23:59:59.999Z','u')").run();
  if (comGatilho) {
    sqlite.prepare("INSERT INTO accessory_claude_trigger (id, url_ciphertext, token_ciphertext) VALUES (1, ?, ?)")
      .run(await encryptApiHubValue(env, FIRE), await encryptApiHubValue(env, "token-de-teste-com-tamanho-ok"));
  }
  return { sqlite, env };
}

/** Envio com arquivo que chegou há N minutos. */
function envio(sqlite: DatabaseSync, id: string, minutosAtras: number) {
  sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key) VALUES (?, 'link', 'emp', 'received', ?)").run(id, "i-" + id);
  // pages_ready = 1: o navegador de quem envia ja preparou as paginas (sem isso a analise nao dispara)
  sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status, created_at, pages, pages_ready) VALUES (?, ?, ?, 'a.pdf', 'application/pdf', 10, ?, 'stored', ?, 2, 1)")
    .run("f-" + id, id, "k-" + id, "h-" + id, new Date(Date.now() - minutosAtras * 60_000).toISOString());
}
const fired = (status = 200) => (async () => status === 200
  ? Response.json({ claude_code_session_url: "https://claude.ai/code/s" })
  : new Response("", { status })) as unknown as typeof fetch;

describe("disparo da análise da Assessoria", () => {
  it("espera o envio assentar: não dispara enquanto arquivo acabou de chegar", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "novo", 1);   // chegou agora: o cliente ainda pode estar enviando
    envio(sqlite, "pronto", 10); // parado há 10 min: envio completo
    const calls: string[] = [];
    const send = (async (url: string) => { calls.push(String(url)); return Response.json({ claude_code_session_url: "u" }); }) as unknown as typeof fetch;
    expect(await sweepAccessoryAnalyses(env, send)).toEqual({ fired: 1, failed: 0 });
    expect(calls).toHaveLength(1);
    expect(sqlite.prepare("SELECT submission_id AS s FROM accessory_analysis_runs").all()).toEqual([{ s: "pronto" }]);
  });

  it("não dispara duas vezes o mesmo envio", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "pronto", 10);
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 1, failed: 0 });
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 0, failed: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_analysis_runs").get()).toEqual({ n: 1 });
  });

  it("sem gatilho cadastrado não dispara nada e não cria análise solta", async () => {
    const { sqlite, env } = await setup(false);
    envio(sqlite, "pronto", 10);
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 0, failed: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_analysis_runs").get()).toEqual({ n: 0 });
    expect(await (await getAccessoryTrigger(env)).json()).toMatchObject({ configured: false, aguardandoAnalise: 1 });
  });

  it("token recusado deixa a análise como falha, com o motivo em português", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "pronto", 10);
    expect(await sweepAccessoryAnalyses(env, fired(401))).toEqual({ fired: 0, failed: 1 });
    expect(sqlite.prepare("SELECT status, error_message AS erro FROM accessory_analysis_runs").get())
      .toMatchObject({ status: "failed", erro: "O Claude recusou o token da tarefa da Assessoria." });
  });

  it("disparo guarda a sessão do Claude e marca como rodando", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "pronto", 10);
    expect(await fireAccessoryAnalysis(env, "pronto", fired())).toMatchObject({ ok: true });
    expect(sqlite.prepare("SELECT status, task_url AS url FROM accessory_analysis_runs").get())
      .toEqual({ status: "running", url: "https://claude.ai/code/s" });
  });

  it("o cadastro do gatilho recusa endereço e token inválidos", async () => {
    const { env } = await setup(false);
    const body = (value: unknown) => new Request("https://crm.test/x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    await expect(saveAccessoryTrigger(body({ url: "https://exemplo.com/fire", token: "token-de-teste-com-tamanho-ok" }), env, owner)).rejects.toThrow(/Fire URL/);
    await expect(saveAccessoryTrigger(body({ url: FIRE, token: "curto" }), env, owner)).rejects.toThrow(/token completo/);
    const ok = await (await saveAccessoryTrigger(body({ url: FIRE, token: "token-de-teste-com-tamanho-ok" }), env, owner)).json();
    expect(ok).toMatchObject({ configured: true });
  });

  it("reanálise manual recusa enquanto houver uma em andamento", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "pronto", 10);
    await fireAccessoryAnalysis(env, "pronto", fired());
    await expect(retryAccessoryAnalysis(env, owner, "pronto")).rejects.toThrow(/já existe uma análise em andamento/i);
    await expect(retryAccessoryAnalysis(env, owner, "nao-existe")).rejects.toThrow(/não encontrado/);
  });
});

/** Envio que a advogada já registrou como processo não volta para a fila: seria refazer o trabalho dela. */
describe("fila da análise", () => {
  it("pula envio que a advogada já registrou como processo", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "resolvido", 10);
    sqlite.prepare("UPDATE accessory_submissions SET status = 'registered_and_moved' WHERE id = 'resolvido'").run();
    envio(sqlite, "pendente", 10);
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 1, failed: 0 });
    expect(sqlite.prepare("SELECT submission_id AS s FROM accessory_analysis_runs").all()).toEqual([{ s: "pendente" }]);
    // e a contagem que a tela mostra conta o mesmo
    expect(await (await getAccessoryTrigger(env)).json()).toMatchObject({ aguardandoAnalise: 0 });
  });
});

/** O agente nao le PDF cru: sem as paginas preparadas pelo navegador de quem envia, a analise nao dispara. */
describe("documento preparado", () => {
  it("nao dispara enquanto o PDF nao tiver as paginas preparadas", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "cru", 10);
    sqlite.prepare("UPDATE accessory_submission_files SET pages = 0, pages_ready = 0 WHERE submission_id = 'cru'").run();
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 0, failed: 0 });
    // preparado, dispara
    sqlite.prepare("UPDATE accessory_submission_files SET pages = 3, pages_ready = 1 WHERE submission_id = 'cru'").run();
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 1, failed: 0 });
  });

  it("imagem nao precisa de preparo: dispara direto", async () => {
    const { sqlite, env } = await setup();
    sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key) VALUES ('foto', 'link', 'emp', 'received', 'i-foto')").run();
    sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status, created_at) VALUES ('f-foto', 'foto', 'k-foto', 'a.jpg', 'image/jpeg', 10, 'h-foto', 'stored', ?)")
      .run(new Date(Date.now() - 10 * 60_000).toISOString());
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 1, failed: 0 });
  });
});

/** Análise que não entregou dado pode ser repetida; a que entregou, não. E há teto de tentativas. */
describe("repetição da análise", () => {
  it("repete envio cuja análise não gravou nada, e não repete a que gravou", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "vazia", 10);
    envio(sqlite, "com-dado", 10);
    sqlite.prepare("INSERT INTO accessory_analysis_runs (id, submission_id, status, files_analyzed) VALUES ('r1', 'vazia', 'completed', 0)").run();
    sqlite.prepare("INSERT INTO accessory_analysis_runs (id, submission_id, status, files_analyzed) VALUES ('r2', 'com-dado', 'completed', 2)").run();
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 1, failed: 0 });
    expect(sqlite.prepare("SELECT submission_id AS s FROM accessory_analysis_runs WHERE id NOT IN ('r1','r2')").all()).toEqual([{ s: "vazia" }]);
  });

  it("não repete o que está em andamento nem o que foi cancelado à mão", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "rodando", 10);
    envio(sqlite, "cancelado", 10);
    sqlite.prepare("INSERT INTO accessory_analysis_runs (id, submission_id, status) VALUES ('r3', 'rodando', 'running')").run();
    sqlite.prepare("INSERT INTO accessory_analysis_runs (id, submission_id, status) VALUES ('r4', 'cancelado', 'cancelled')").run();
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 0, failed: 0 });
  });

  it("para de tentar depois de 3 tentativas sem resultado", async () => {
    const { sqlite, env } = await setup();
    envio(sqlite, "teimoso", 10);
    for (const n of [1, 2]) sqlite.prepare("INSERT INTO accessory_analysis_runs (id, submission_id, status, files_analyzed) VALUES (?, 'teimoso', 'failed', 0)").run("t" + n);
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 1, failed: 0 }); // terceira
    expect(await sweepAccessoryAnalyses(env, fired())).toEqual({ fired: 0, failed: 0 }); // teto atingido
  });
});
