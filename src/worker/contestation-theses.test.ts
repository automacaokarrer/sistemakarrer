import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { contestationThesisVersions, deleteContestationThesis, listContestationTheses, mcpListTheses, mcpSaveThesis, patchContestationThesis, saveContestationThesis } from "./contestation-theses";
import { normalizeThesisInput, pickThesis, thesisCoverage, thesisVariables, unknownVariables, type ThesisRow } from "./contestation-theses-core";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u1', 'Ana', 'ana@k.test', 'h', 's')").run();
  return { sqlite, env, user: { id: "u1", name: "Ana", role: "admin" } as SessionUser };
}
const req = (method: string, body: unknown) => new Request("https://crm.test/x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const row = (over: Partial<ThesisRow>): ThesisRow => ({ id: "t", key: "selic", scopeRito: "any", scopeEmpreendimento: null, title: "T", body: "texto", status: "draft", version: 1, reviewedBy: null, reviewedAt: null, source: "manual", updatedAt: "", ...over });

describe("biblioteca de teses: regras puras", () => {
  it("variáveis só podem ser campos do caso", () => {
    expect(thesisVariables("Autor {{partes.autor_nome}} e {{ contrato.numero }} e {{partes.autor_nome}}")).toEqual(["partes.autor_nome", "contrato.numero"]);
    expect(unknownVariables("{{partes.cliente}} {{inventado.x}}")).toEqual(["inventado.x"]);
    expect(() => normalizeThesisInput({ key: "selic", body: "Valor {{nao.existe}}" })).toThrow(/Variável desconhecida/);
    expect(() => normalizeThesisInput({ key: "nao_existe", body: "x" })).toThrow(/Bloco desconhecido/);
    expect(() => normalizeThesisInput({ key: "selic", body: "   " })).toThrow(/Escreva o texto/);
    expect(normalizeThesisInput({ key: "selic", body: "Olá {{partes.cliente}}", scopeRito: "juizado", scopeEmpreendimento: " Loteamento Teste " })).toMatchObject({ key: "selic", scopeRito: "juizado", scopeEmpreendimento: "Loteamento Teste", title: expect.stringContaining("Selic") });
  });

  it("escolhe a versão mais específica; entre iguais, a revisada; sem texto = faltando", () => {
    const rows = [
      row({ id: "geral", body: "geral", status: "draft" }),
      row({ id: "juizado", scopeRito: "juizado", body: "juizado", status: "reviewed" }),
      row({ id: "emp", scopeEmpreendimento: "Loteamento Teste", body: "emp", status: "draft" }),
      row({ id: "vazia", key: "danos_morais", body: "   " }),
    ];
    expect(pickThesis(rows, "selic", "comum", null)?.id).toBe("geral");
    expect(pickThesis(rows, "selic", "juizado", null)?.id).toBe("juizado");
    expect(pickThesis(rows, "selic", "comum", "loteamento teste")?.id).toBe("emp");
    expect(pickThesis(rows, "selic", "juizado", "Outro loteamento")?.id).toBe("juizado");
    expect(pickThesis(rows, "danos_morais", "comum", null)).toBeNull();
    expect(thesisCoverage(rows, "selic", "juizado", null).kind).toBe("reviewed");
    expect(thesisCoverage(rows, "selic", "comum", null).kind).toBe("draft");
    expect(thesisCoverage(rows, "corretagem", "comum", null).kind).toBe("missing");
  });
});

describe("biblioteca de teses: salvar, versionar e revisar", () => {
  it("nasce vazia; criar vira rascunho v1; editar guarda a versão anterior e tira a revisão", async () => {
    const ctx = setup();
    const empty = await (await listContestationTheses(ctx.env)).json() as { catalog: unknown[]; theses: unknown[] };
    expect(empty.theses).toEqual([]);
    expect(empty.catalog.length).toBeGreaterThan(20);

    const created = await (await saveContestationThesis(req("POST", { key: "danos_morais", body: "Texto base sobre {{partes.cliente}}." }), ctx.env, ctx.user)).json() as { thesis: ThesisRow; created: boolean };
    expect(created.created).toBe(true);
    expect(created.thesis).toMatchObject({ status: "draft", version: 1, source: "manual" });

    const reviewed = await (await patchContestationThesis(req("PATCH", { reviewed: true }), ctx.env, ctx.user, created.thesis.id)).json() as { thesis: ThesisRow };
    expect(reviewed.thesis).toMatchObject({ status: "reviewed", reviewedBy: "u1", reviewedByName: "Ana", version: 1 });

    // Mesmo texto: nada muda (continua revisada, sem nova versão).
    const same = await (await saveContestationThesis(req("POST", { key: "danos_morais", body: "Texto base sobre {{partes.cliente}}." }), ctx.env, ctx.user)).json() as { thesis: ThesisRow; created: boolean };
    expect(same.thesis).toMatchObject({ status: "reviewed", version: 1 });

    const edited = await (await patchContestationThesis(req("PATCH", { body: "Texto novo." }), ctx.env, ctx.user, created.thesis.id)).json() as { thesis: ThesisRow };
    expect(edited.thesis).toMatchObject({ status: "draft", version: 2, reviewedBy: null, body: "Texto novo." });
    const history = await (await contestationThesisVersions(ctx.env, created.thesis.id)).json() as { versions: Array<{ version: number; body: string; status: string }> };
    expect(history.versions).toEqual([expect.objectContaining({ version: 1, body: "Texto base sobre {{partes.cliente}}.", status: "reviewed" })]);
  });

  it("não marca como revisada uma tese vazia, não exclui revisada, e recusa texto com variável inventada", async () => {
    const ctx = setup();
    const made = await (await saveContestationThesis(req("POST", { key: "selic", body: "ok" }), ctx.env, ctx.user)).json() as { thesis: ThesisRow };
    await expect(saveContestationThesis(req("POST", { key: "selic", scopeRito: "comum", body: "{{xpto}}" }), ctx.env, ctx.user)).rejects.toThrow(/Variável desconhecida/);
    await patchContestationThesis(req("PATCH", { reviewed: true }), ctx.env, ctx.user, made.thesis.id);
    await expect(deleteContestationThesis(ctx.env, ctx.user, made.thesis.id)).rejects.toThrow(/revisada/);
    await patchContestationThesis(req("PATCH", { reviewed: false }), ctx.env, ctx.user, made.thesis.id);
    await expect((await deleteContestationThesis(ctx.env, ctx.user, made.thesis.id)).json()).resolves.toEqual({ ok: true });
    await expect(patchContestationThesis(req("PATCH", { reviewed: true }), ctx.env, ctx.user, "nao-existe")).rejects.toThrow(/não encontrada/);
  });

  it("escopos diferentes do mesmo bloco convivem (rito e empreendimento)", async () => {
    const ctx = setup();
    for (const body of [{ key: "selic", body: "geral" }, { key: "selic", scopeRito: "juizado", body: "juizado" }, { key: "selic", scopeEmpreendimento: "Loteamento Teste", body: "emp" }]) await saveContestationThesis(req("POST", body), ctx.env, ctx.user);
    const list = await (await listContestationTheses(ctx.env)).json() as { theses: ThesisRow[] };
    expect(list.theses).toHaveLength(3);
  });

  it("MCP: o Claude grava só rascunho, marcado como 'claude', e uma edição dele derruba a revisão", async () => {
    const ctx = setup();
    const saved = await mcpSaveThesis(ctx.env, ctx.user, { chave: "contrato_adesao", titulo: "Contrato de adesão", texto: "Argumento do contrato {{contrato.numero}}." }) as { ok: boolean; status: string; versao: number };
    expect(saved).toMatchObject({ ok: true, status: "rascunho", versao: 1 });
    const listed = await mcpListTheses(ctx.env, { com_texto: true }) as { teses: Array<{ status: string; texto?: string }>; blocos_do_catalogo: unknown[] };
    expect(listed.teses).toEqual([expect.objectContaining({ status: "rascunho", texto: "Argumento do contrato {{contrato.numero}}." })]);
    expect(listed.blocos_do_catalogo.length).toBeGreaterThan(20);
    const id = (ctx.sqlite.prepare("SELECT id FROM contest_theses").get() as { id: string }).id;
    await patchContestationThesis(req("PATCH", { reviewed: true }), ctx.env, ctx.user, id);
    const again = await mcpSaveThesis(ctx.env, ctx.user, { chave: "contrato_adesao", titulo: "Contrato de adesão", texto: "Outro texto." }) as { versao: number; criada: boolean };
    expect(again).toMatchObject({ versao: 2, criada: false });
    expect(ctx.sqlite.prepare("SELECT status, source FROM contest_theses").get()).toEqual({ status: "draft", source: "claude" });
    await expect(mcpSaveThesis(ctx.env, ctx.user, { chave: "selic", texto: "{{inventada}}" })).rejects.toThrow(/Variável desconhecida/);
  });
});

describe("rascunhos extraídos dos modelos do escritório", () => {
  it("todos passam na validação (só variáveis reais), entram como rascunho e a importação é idempotente", async () => {
    const { SEED_THESES, SEED_REVIEW_NOTES } = await import("./contestation-theses-seed");
    const { importModelTheses } = await import("./contestation-theses");
    expect(SEED_THESES.length).toBeGreaterThan(20);
    expect(SEED_REVIEW_NOTES.length).toBeGreaterThan(10);
    for (const seed of SEED_THESES) expect(() => normalizeThesisInput({ key: seed.key, scopeRito: seed.scopeRito, scopeEmpreendimento: seed.scopeEmpreendimento, title: seed.title, body: seed.body }), `${seed.key}/${seed.scopeRito}`).not.toThrow();
    const ids = SEED_THESES.map((seed) => [seed.key, seed.scopeRito, seed.scopeEmpreendimento ?? ""].join("|"));
    expect(new Set(ids).size).toBe(ids.length);

    const ctx = setup();
    const first = await (await importModelTheses(ctx.env, ctx.user)).json() as { created: number; skipped: number };
    expect(first).toMatchObject({ created: SEED_THESES.length, skipped: 0 });
    expect(ctx.sqlite.prepare("SELECT COUNT(*) AS n FROM contest_theses WHERE status = 'draft' AND reviewed_at IS NULL").get()).toEqual({ n: SEED_THESES.length });
    const again = await (await importModelTheses(ctx.env, ctx.user)).json() as { created: number; skipped: number };
    expect(again).toMatchObject({ created: 0, skipped: SEED_THESES.length });
  });

  it("não sobra dado de pessoa física nos textos carregados (CPF, e-mail pessoal, processo do caso)", async () => {
    const { SEED_THESES } = await import("./contestation-theses-seed");
    const { STYLE_EXAMPLES } = await import("./contestation-style-examples");
    const text = JSON.stringify([SEED_THESES, STYLE_EXAMPLES]);
    expect(text).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
    expect(text).not.toMatch(/\b\d{3}\.\d{3}\.\d{3}\b/);
    for (const email of text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []) expect(email, "e-mail inesperado").toMatch(/^(karinyb\.adv|karrer6310)@gmail\.com$/);
  });
});
