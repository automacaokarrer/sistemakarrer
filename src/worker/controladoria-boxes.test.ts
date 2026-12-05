import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { controladoriaBoxes, moveBox } from "./controladoria-boxes";
import { buildCharges, runDailyCharge } from "./controladoria-charge";
import { classifyBox } from "./process-boxes";
import { refreshDiagnoses } from "./process-diagnosis-store";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => { for (const item of list) await item.run(); return []; } }, CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) } } as unknown as AppEnv;
  return { sqlite, env };
}
const move = (codigo: number, day: string) => ({ codigo, nome: "Movimento " + codigo, dataHora: day + "T10:00:00" });
const pub = (day: string, text: string, title = "") => ({ date: day, title, text });

describe("caixas", () => {
  it("classifica pelo fato mais recente e não inventa quando não há prova", () => {
    expect(classifyBox([], []).box).toBe("sem_dados");
    expect(classifyBox([move(581, "2026-01-01")], []).box).toBe("nao_identificado");
    expect(classifyBox([move(26, "2026-01-01")], []).box).toBe("ajuizado");
    expect(classifyBox([move(26, "2026-01-01"), move(219, "2026-02-01")], [], "2026-02-10").box).toBe("prazo_recurso");
    expect(classifyBox([move(219, "2026-02-01")], [], "2026-06-01")).toMatchObject({ box: "conferir_transito", confidence: "provavel" });
    expect(classifyBox([move(220, "2026-02-01"), move(848, "2026-03-01")], []).box).toBe("improcedente");
    expect(classifyBox([move(219, "2026-02-01")], [pub("2026-03-01", "Intime-se a parte recorrida para apresentar contrarrazões.")], "2026-03-10").box).toBe("contrarrazoes");
    expect(classifyBox([], [pub("2026-03-01", "Intime-se a parte recorrida para apresentar contrarrazões.")], "2026-06-01")).toMatchObject({ box: "conferir_transito", confidence: "provavel" });
    expect(classifyBox([], [pub("2026-03-01", "Cite-se a parte ré.")]).box).toBe("aguardando_citacao");
    for (const text of ["Havendo interposicao de recurso: intime-se a parte recorrida para apresentar contrarrazoes.", "Decorrido o prazo, conclusos para sentenca.", "Apos o transito em julgado, expeca-se alvara.", "Caso haja pedido, cite-se."]) {
      expect(classifyBox([], [pub("2026-03-01", text)]).box).toBe("nao_identificado");
    }
    expect(classifyBox([], [pub("2026-03-01", "Havendo recurso, intime-se para contrarrazoes. Cite-se a parte re.")]).box).toBe("aguardando_citacao");
    expect(classifyBox([move(246, "2026-02-01")], [pub("2026-03-01", "Cite-se.")]).box).toBe("arquivado");
  });

  it("a movimentação manual vale até o tribunal trazer fato posterior; a contagem e a lista batem", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, created_at) VALUES ('a', 'K-1', 'Processo A', 'active', '2025-01-01T00:00:00Z')").run();
    await refreshDiagnoses(env, {});
    const user = { id: "u", role: "admin" } as SessionUser;
    await moveBox(new Request("https://crm.test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ processId: "a", box: "recebido" }) }), env, user);
    const call = async (query: string) => (await controladoriaBoxes(env, new URL("https://crm.test/api/controladoria/boxes" + query))).json() as Promise<Record<string, any>>;
    const data = await call("?box=recebido");
    expect(data.totals).toEqual({ recebido: 1 });
    expect(data.list.items[0]).toMatchObject({ id: "a", manualBox: "recebido" });
    sqlite.prepare("UPDATE process_boxes SET auto_box = 'arquivado', evidence_date = '2999-01-01'").run();
    expect((await call("")).totals).toEqual({ arquivado: 1 });
  });
});

describe("regras da auditoria", () => {
  it("não afirma arquivado com ato posterior, nem cálculo sem resultado favorável, e usa a classe e o tipo", () => {
    expect(classifyBox([move(246, "2026-01-01"), move(51, "2026-02-01")], []).box).toBe("nao_identificado");
    expect(classifyBox([move(848, "2026-03-01")], []).box).toBe("conferir_transito");
    expect(classifyBox([move(219, "2026-01-01"), move(848, "2026-03-01")], []).box).toBe("calculo");
    expect(classifyBox([move(220, "2026-01-01"), move(237, "2026-02-01"), move(848, "2026-03-01")], []).box).toBe("conferir_transito");
    expect(classifyBox([move(220, "2026-01-01"), move(848, "2026-03-01")], []).box).toBe("improcedente");
    expect(classifyBox([move(848, "2026-03-01")], [], "2026-04-01", "Cumprimento de sentença")).toMatchObject({ box: "cumprimento_protocolado", confidence: "confirmado" });
    expect(classifyBox([], [pub("2026-03-01", "texto sem comando", "acordao")]).box).toBe("aguardando_transito");
  });

  it("lê o comando que fica no fim de um texto longo guardado na linha do tempo", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, created_at) VALUES ('a', 'K-1', 'Processo', 'active', '2025-01-01T00:00:00Z')").run();
    sqlite.prepare("INSERT INTO process_timeline (id, process_id, event_type, title, description, full_text, source, happened_at) VALUES ('t', 'a', 'djen', 'Despacho publicada no DJEN', 'começo', ?, 'judicial', '2026-03-01T12:00:00Z')").run("Relatorio. ".repeat(300) + "Cite-se a parte re.");
    await refreshDiagnoses(env, {});
    expect(sqlite.prepare("SELECT auto_box AS box, last_event_source AS source FROM process_boxes").get()).toEqual({ box: "aguardando_citacao", source: "DJEN" });
  });
});

describe("antigos sem dados", () => {
  it("filtra até 2019 pelo ano do número e exporta a lista", async () => {
    const { sqlite, env } = setup();
    const add = (id: string, cnj: string) => sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, cnj_number, normalized_cnj, created_at) VALUES (?, ?, 'Processo', 'active', ?, ?, '2025-01-01T00:00:00Z')").run(id, "K-" + id, cnj, cnj);
    add("velho", "00000010120158040001"); add("novo", "00000020120258040001");
    await refreshDiagnoses(env, {});
    const call = async (query: string) => (await controladoriaBoxes(env, new URL("https://crm.test/api/controladoria/boxes?box=sem_dados" + query))).json() as Promise<Record<string, any>>;
    expect((await call("")).list.total).toBe(2);
    expect((await call("&old=1")).list.items.map((item: { id: string }) => item.id)).toEqual(["velho"]);
    expect((await call("&old=1&export=1")).rows).toMatchObject([{ code: "K-velho", year: "2015" }]);
  });
});

describe("cobrança da Controladoria", () => {
  it("só cobra tarefa atrasada, uma mensagem por pessoa, só quando ligada, em dia útil e uma vez por dia", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('r', 'RODRIGO EXEMPLO', 'r@k.test', 'h', 's', 'attendant', 1, 1)").run();
    const task = (id: string, due: string, status = "todo") => sqlite.prepare("INSERT INTO tasks (id, title, status, priority, assignee_id, due_at) VALUES (?, ?, ?, 'normal', 'r', ?)").run(id, "Tarefa " + id, status, due);
    task("velha", "2026-12-01T15:00:00Z"); task("outra", "2026-12-02T15:00:00Z", "in_progress"); task("feita", "2026-12-01T15:00:00Z", "done"); task("futura", "2026-12-20T15:00:00Z");
    const charges = await buildCharges(env, "2026-12-07");
    expect(charges).toHaveLength(1);
    expect(charges[0].total).toBe(2);
    expect(charges[0].message).toContain("Aqui é a Controladoria. Olá, @Rodrigo!");
    const monday = new Date("2026-12-07T12:30:00Z");
    expect(await runDailyCharge(env, monday)).toBe(0); // desligada
    sqlite.prepare("UPDATE controladoria_settings SET charge_enabled = 1").run();
    expect(await runDailyCharge(env, new Date("2026-12-06T12:30:00Z"))).toBe(0); // domingo
    expect(await runDailyCharge(env, new Date("2026-12-07T11:30:00Z"))).toBe(0); // 7h30
    expect(await runDailyCharge(env, monday)).toBe(1);
    expect(await runDailyCharge(env, new Date("2026-12-07T13:30:00Z"))).toBe(0);
    expect(sqlite.prepare("SELECT author_name AS name FROM team_messages").all()).toEqual([{ name: "Controladoria" }]);
    expect(sqlite.prepare("SELECT user_id AS id FROM team_message_mentions").all()).toEqual([{ id: "r" }]);
  });
});
