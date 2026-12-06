import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createDeadlineRule, deleteDeadlineRule, listDeadlineRules, updateDeadlineRule } from "./deadline-rules";
import { backfillPublicationDeadlines, findDeadlineRule, manausDate } from "./publications";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const migration of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-1', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
  const prepare = (query: string) => ({ all: async () => ({ results: sqlite.prepare(query).all() }), bind: (...values: unknown[]) => ({ query, values, first: async () => sqlite.prepare(query).get(...values as []), all: async () => ({ results: sqlite.prepare(query).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }) }) });
  return { sqlite, env: { DB: { prepare, batch: async () => [] } } as unknown as AppEnv };
}
const user = { id: "user-1", role: "admin" } as SessionUser;
const body = (value: unknown) => new Request("https://example.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
const SENTENCA = "SENTENÇA. Dispensado o relatório. Ante o exposto, julgo procedente o pedido para condenar o réu. Publique-se. Intimem-se.";

describe("regras de prazo por tipo de ato", () => {
  it("as propostas nascem inativas: nenhum prazo é sugerido até a advogada ativar", async () => {
    const { sqlite, env } = setup();
    const rules = (await (await listDeadlineRules(env)).json() as { rules: Array<{ id: string; active: boolean; validated: boolean; proposal: boolean }> }).rules;
    expect(rules.length).toBeGreaterThanOrEqual(8);
    expect(rules.every((rule) => rule.proposal && !rule.active && !rule.validated)).toBe(true);
    expect(await findDeadlineRule(env, "sentenca", null, "5ª Vara Cível")).toBeNull();
    const today = manausDate();
    sqlite.prepare("INSERT INTO judicial_publications (id, source, content_hash, original_text, processing_status, court_body, tribunal, available_on, published_on) VALUES ('p1', 'djen', 'h1', ?1, 'needs_review', '5ª Vara Cível', 'TJAM', ?2, ?2)").run(SENTENCA, today);
    await backfillPublicationDeadlines(env, user);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM publication_deadlines WHERE kind = 'legal'").get()).toEqual({ n: 0 });
  });

  it("ativar a regra passa a sugerir o prazo (ideal, crítico e legal), marcado como regra configurada; Juizado vence a regra cível", async () => {
    const { sqlite, env } = setup();
    for (const id of ["prop-sentenca-civel", "prop-sentenca-juizado"]) await updateDeadlineRule(body({ active: true }), env, user, id);
    expect(sqlite.prepare("SELECT active, validated FROM publication_deadline_rules WHERE id = 'prop-sentenca-juizado'").get()).toEqual({ active: 1, validated: 1 });
    expect(await findDeadlineRule(env, "sentenca", null, "22º Juizado Especial Cível da Comarca de Manaus")).toMatchObject({ id: "prop-sentenca-juizado", days: 10 });
    expect(await findDeadlineRule(env, "sentenca", null, "5ª Vara Cível")).toMatchObject({ id: "prop-sentenca-civel", days: 15 });
    expect(await findDeadlineRule(env, "sentenca", null, "Vara Única - Criminal")).toBeNull(); // criminal nunca recebe prazo cível
    const today = manausDate();
    sqlite.prepare("INSERT INTO judicial_publications (id, source, content_hash, original_text, processing_status, court_body, tribunal, available_on, published_on) VALUES ('p1', 'djen', 'h1', ?1, 'needs_review', '5ª Vara Cível', 'TJAM', ?2, ?2)").run(SENTENCA, today);
    await backfillPublicationDeadlines(env, user);
    const legal = sqlite.prepare("SELECT due_on AS dueOn, days_count AS days, rule_key AS rule, status, source_text AS source FROM publication_deadlines WHERE kind = 'legal'").get() as { dueOn: string; days: number; rule: string; status: string; source: string };
    expect(legal).toMatchObject({ days: 15, rule: "configured_rule", status: "suggested" });
    expect(legal.source).toContain("NÃO validada");
    expect(legal.dueOn > today).toBe(true);
    const kinds = (sqlite.prepare("SELECT kind FROM publication_deadlines ORDER BY kind").all() as Array<{ kind: string }>).map((row) => row.kind);
    expect(kinds).toEqual(["availability", "critical", "ideal", "legal", "publication", "start"]);
    await updateDeadlineRule(body({ active: false }), env, user, "prop-sentenca-civel");
    expect(await findDeadlineRule(env, "sentenca", null, "5ª Vara Cível")).toBeNull(); // desativar tira o efeito
  });

  it("cria, edita e apaga regra com validação dos campos", async () => {
    const { env } = setup();
    await createDeadlineRule(body({ actType: "despacho", courtLike: "%cível%", days: 5, method: "business", notes: "CPC art. 218 §3º", active: true }), env, user);
    expect(await findDeadlineRule(env, "despacho", null, "2ª Vara Cível")).toMatchObject({ days: 5 });
    await expect(createDeadlineRule(body({ actType: "inventado", days: 5, method: "business" }), env, user)).rejects.toThrow(/Tipo de ato/);
    await expect(createDeadlineRule(body({ actType: "sentenca", days: 0, method: "business" }), env, user)).rejects.toThrow(/prazo em dias/);
    await expect(createDeadlineRule(body({ actType: "sentenca", days: 10, method: "mensal" }), env, user)).rejects.toThrow(/úteis ou corridos/);
    const list = (await (await deleteDeadlineRule(env, user, "prop-sentenca-trabalho")).json() as { rules: Array<{ id: string }> }).rules;
    expect(list.some((rule) => rule.id === "prop-sentenca-trabalho")).toBe(false);
    await expect(deleteDeadlineRule(env, user, "nao-existe")).rejects.toThrow(/não encontrada/);
  });
});
