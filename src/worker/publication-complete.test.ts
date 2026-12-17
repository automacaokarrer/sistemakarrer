import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { extractDispositivo } from "./intimacao-analysis";
import { completePublication, renormalizeLegacyPublications } from "./publications";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0114_publication_found_by.sql", "0026_process_management.sql", "0046_publication_task_idempotency.sql"]) sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-1', 'Kariny', 'kariny@karrer.test', 'hash', 'salt')").run();
  sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, original_text, processing_status) VALUES ('pub-1', 'hash-1', 'Texto.', 'needs_review')").run();
  const prepare = (query: string) => ({ all: async () => ({ results: sqlite.prepare(query).all() }), bind: (...values: unknown[]) => ({ query, values, first: async () => sqlite.prepare(query).get(...values as []), all: async () => ({ results: sqlite.prepare(query).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }) }) });
  return { sqlite, env: { DB: { prepare, batch: async () => [] } } as unknown as AppEnv };
}
const post = (body: unknown) => new Request("https://example.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const user = { id: "user-1", role: "admin" } as SessionUser;

describe("registrar providência (substitui a ciência)", () => {
  it("grava a situação escolhida, o tipo, o retorno, o próximo passo e o protocolo no histórico", async () => {
    const { sqlite, env } = setup();
    const response = await completePublication(post({ whatWasDone: "Contestação protocolada.", doneAt: "2026-12-07T09:30", protocolStatus: "yes", protocolNumber: "123456", protocolDate: "2026-12-07", protocolSystem: "PJe", proofAttached: true, situation: "awaiting_documents", measureType: "defense", returnReceived: "Cartório confirmou o recebimento.", nextStep: "Aguardar a réplica.", followUpOn: "2026-12-20" }), env, user, "pub-1");
    expect(response.status).toBe(200);
    expect(sqlite.prepare("SELECT operational_status AS s FROM judicial_publications WHERE id = 'pub-1'").get()).toEqual({ s: "awaiting_documents" });
    const action = sqlite.prepare("SELECT what_was_done AS w, observation AS o, protocol_number AS n, situation FROM publication_actions WHERE action_type = 'completed'").get() as { w: string; o: string; n: string; situation: string };
    expect(action).toMatchObject({ w: "Contestação protocolada.", n: "123456", situation: "awaiting_documents" });
    expect(action.o).toContain("Tipo de providência: Contestação / defesa.");
    expect(action.o).toContain("Retorno recebido: Cartório confirmou o recebimento.");
    expect(action.o).toContain("Próximo passo: Aguardar a réplica.");
    expect(action.o).toContain("Acompanhar em 20/12/2026.");
    expect(action.o).toContain("Sistema do protocolo: PJe.");
    expect(action.o).toContain("Comprovante de protocolo anexado ao processo.");
  });

  it("aceita só ciência (sem texto), segue aceitando o formato antigo e recusa situação inventada ou protocolo sem número", async () => {
    const { sqlite, env } = setup();
    await completePublication(post({ doneAt: "2026-12-07T09:30", protocolStatus: "not_applicable", situation: "acknowledged_no_action" }), env, user, "pub-1");
    expect(sqlite.prepare("SELECT operational_status AS s FROM judicial_publications").get()).toEqual({ s: "acknowledged_no_action" });
    expect(sqlite.prepare("SELECT what_was_done AS w FROM publication_actions WHERE action_type = 'completed'").get()).toEqual({ w: "Ciência registrada, sem providência necessária." });
    await completePublication(post({ whatWasDone: "Feito.", doneAt: "2026-12-07T10:00", protocolStatus: "no", resolved: true }), env, user, "pub-1");
    expect(sqlite.prepare("SELECT operational_status AS s FROM judicial_publications").get()).toEqual({ s: "completed" });
    await expect(completePublication(post({ whatWasDone: "x", doneAt: "2026-12-07", protocolStatus: "no", situation: "inventada" }), env, user, "pub-1")).rejects.toThrow(/inválida/);
    await expect(completePublication(post({ whatWasDone: "x", doneAt: "2026-12-07", protocolStatus: "yes" }), env, user, "pub-1")).rejects.toThrow(/protocolo/);
  });
});

describe("dispositivo da decisão", () => {
  it("não confunde a lista 'Dispositivos relevantes citados' da ementa com o dispositivo da decisão", () => {
    const text = "Ementa. Dispositivos relevantes citados: Código Civil, art. 406; CPC, art. 487, I. Jurisprudência relevante citada: STJ, AgRg no AREsp 809.951/RJ. Ante o exposto, julgo procedente o pedido para condenar o réu.";
    expect(extractDispositivo(text)).toBe("Ante o exposto, julgo procedente o pedido para condenar o réu.");
    const so = extractDispositivo("Dispositivos relevantes citados: Código Civil, art. 406; CPC, art. 85.");
    expect(so ?? "").not.toMatch(/^s relevantes/);
  });

  it("em ementa de acórdão, tira o rótulo 'E TESE' e o número e corta as listas que vêm depois", () => {
    const text = "I. CASO EM EXAME. II. RAZÕES DE DECIDIR. IV. DISPOSITIVO E TESE 7. Recurso conhecido e parcialmente provido. Tese de julgamento: A interrupção prolongada do fornecimento gera dano moral. _________ Dispositivos relevantes citados: CF/1988, art. 5º.";
    expect(extractDispositivo(text)).toBe("Recurso conhecido e parcialmente provido. Tese de julgamento: A interrupção prolongada do fornecimento gera dano moral.");
  });
});

describe("correção em lote do que já está gravado", () => {
  it("repara letras perdidas e o resumo gravado com o trecho errado, sem depender de trava no banco", async () => {
    const { sqlite, env } = setup();
    const r = String.fromCodePoint(0xfffd);
    const stale = JSON.stringify({ subject: "Sentença / decisão", whatHappened: "s relevantes citados: Código Civil, art. 406.", determination: "s relevantes citados: Código Civil, art. 406.", responsibleLawyer: "Dra. Kariny" });
    sqlite.prepare("UPDATE judicial_publications SET original_text = ?1, summary_json = ?2 WHERE id = 'pub-1'").run(`A Secretaria informa que foi distribu${r}do o feito. Ementa. Dispositivos relevantes citados: Código Civil, art. 406. Ante o exposto, julgo procedente o pedido.`, stale);
    await renormalizeLegacyPublications(env);
    const row = sqlite.prepare("SELECT original_text AS t, summary_json AS s FROM judicial_publications WHERE id = 'pub-1'").get() as { t: string; s: string };
    expect(row.t).toContain("foi distribuído o feito");
    expect(row.t).not.toContain(r);
    const summary = JSON.parse(row.s) as { whatHappened: string; determination: string; responsibleLawyer: string };
    expect(summary.determination).toMatch(/^Ante o exposto, julgo procedente/);
    expect(summary.whatHappened).not.toMatch(/^s relevantes/);
    expect(summary.responsibleLawyer).toBe("Dra. Kariny");
  });
});
