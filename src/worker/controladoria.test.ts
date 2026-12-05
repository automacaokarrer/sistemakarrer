import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { businessDaysBetween, controladoriaOverview, controladoriaPublication, requestRedistribution } from "./controladoria";
import { controladoriaAssignees, createControladoriaTasks, buildTaskDraft, similarUser, undoControladoriaTask } from "./controladoria-task";
import { getProcess } from "./processes";
import { listTasks } from "./tasks";
import { manausDate } from "./publications";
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
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => Promise.all(list.map((item) => item.run())) }, CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) } } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES ('l1', 'Alysson Exemplo', '1', 'AM', 'am1')").run();
  const admin = { id: "adm", name: "Admin", role: "admin", permissions: { publications: true } } as unknown as SessionUser;
  let seq = 0;
  const add = (options: { days?: number; due?: string | null; status?: string; kind?: string; category?: string | null; outcome?: string | null; tribunal?: string; published?: string; cnj?: string; classe?: string; client?: string; counter?: string; origin?: string | null; created?: string }) => {
    seq += 1;
    const id = `p${seq}`;
    const cnj = options.cnj ?? `000000${seq}0120268040001`.slice(0, 20);
    sqlite.prepare("INSERT INTO judicial_publications (id, source, source_publication_id, content_hash, cnj_number, tribunal, court_body, procedural_class, operational_status, original_text, published_on, available_on, created_at) VALUES (?, 'djen', ?, ?, ?, ?, 'Vara', ?, ?, 'x', ?, ?, ?)")
      .run(id, id, id, cnj, options.tribunal ?? "TJAM", options.classe ?? "PROCEDIMENTO COMUM CíVEL", options.status ?? "new", options.published ?? "2026-11-20", options.published ?? "2026-11-19", options.created ?? "2026-11-20T12:00:00Z");
    sqlite.prepare("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?, 'l1', 'recipient')").run(id);
    if (options.due !== null && options.due !== undefined) sqlite.prepare("INSERT INTO publication_deadlines (id, publication_id, kind, due_on, days_count, counting_method, status) VALUES (?, ?, 'legal', ?, ?, 'business', 'suggested')").run(`d${seq}`, id, options.due, options.days ?? 15);
    sqlite.prepare("INSERT INTO publication_analysis (publication_id, doc_kind, category, event_name, client_name, counterparty_name, outcome, deadline_origin, analyzer_version) VALUES (?, ?, ?, 'JUNTADA DE ACÓRDÃO', ?, ?, ?, ?, 1)")
      .run(id, options.kind ?? "intimacao", options.category ?? "diligencia", options.client ?? "CLIENTE A", options.counter ?? "RÉU B", options.outcome ?? null, options.origin === undefined ? "stub" : options.origin);
    return id;
  };
  const call = async (query = "", user = admin) => (await controladoriaOverview(env, user, new URL(`https://crm.test/api/controladoria/overview${query}`))).json() as Promise<Record<string, any>>;
  return { sqlite, env, add, call, admin };
}

afterEach(() => vi.useRealTimers());

describe("dias úteis entre datas", () => {
  it("conta sem o dia de partida, ignora fim de semana e feriado, e vale para o passado", () => {
    const holidays = new Set(["2026-11-20"]);
    expect(businessDaysBetween("2026-11-27", "2026-11-30", holidays)).toBe(1); // sex -> seg
    expect(businessDaysBetween("2026-11-30", "2026-11-27", holidays)).toBe(-1);
    expect(businessDaysBetween("2026-11-19", "2026-11-23", holidays)).toBe(1); // 20 é feriado
    expect(businessDaysBetween("2026-11-28", "2026-11-28", holidays)).toBe(0);
  });
});

describe("visão geral da Controladoria", () => {
  it("separa abertos, perdidos e cumpridos, conta hoje/amanhã e monta o calendário do mês", async () => {
    const { add, call } = setup();
    const today = manausDate();
    const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    add({ due: today });
    add({ due: day(1) });
    add({ due: day(10) });
    add({ due: day(-3) });
    add({ due: day(-4), status: "completed" });
    add({ due: null, kind: "intimacao" });
    const result = await call();
    expect(result.kpis).toMatchObject({ abertos: 3, perdidos: 1 });
    expect(result.kpis.venceHoje).toBe(1);
    expect(result.lost.total).toBe(1);
    expect(result.lost.items[0].businessDays).toBeLessThan(0);
    const month = (result.month.days as Array<{ date: string; open: number; done: number }>);
    expect(month.reduce((sum, entry) => sum + entry.open + entry.done, 0)).toBeGreaterThanOrEqual(1);
    expect(result.selectedDay.items.length).toBeGreaterThanOrEqual(1);
  });

  it("filtra por processo, tribunal, tipo e desfecho sem mexer nos números do topo", async () => {
    const { add, call } = setup();
    const today = manausDate();
    const future = new Date(Date.parse(`${today}T00:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);
    add({ due: future, cnj: "00001234520268040001", tribunal: "TJAM", kind: "sentenca", outcome: "improcedente" });
    add({ due: future, cnj: "00009999920268050001", tribunal: "TJBA", kind: "intimacao" });
    const all = await call(`?day=${future}`);
    expect(all.selectedDay.items).toHaveLength(2);
    expect((await call(`?day=${future}&tribunal=TJBA`)).selectedDay.items).toHaveLength(1);
    expect((await call(`?day=${future}&q=0000123-45`)).selectedDay.items).toHaveLength(1);
    expect((await call(`?day=${future}&tipo=Sentença`)).selectedDay.items[0].tipo).toBe("Sentença");
    const filtered = await call(`?day=${future}&desfecho=improcedente`);
    expect(filtered.selectedDay.items).toHaveLength(1);
    expect(filtered.kpis.abertos).toBe(2);
    expect(filtered.filtros.tribunais).toEqual(["TJAM", "TJBA"]);
  });

  it("sentença recente sem prazo escrito vira prazo SUGERIDO por regra (embargos), marcado como não validado", async () => {
    const { add, call } = setup();
    const today = manausDate();
    add({ due: null, kind: "sentenca", category: "recurso", outcome: "parcialmente_procedente", published: today, origin: null });
    add({ due: null, kind: "sentenca", category: "recurso", published: "2025-01-10", origin: null }); // antiga demais
    add({ due: null, kind: "despacho", category: "diligencia", published: today, origin: null }); // sem recurso cabível
    const result = await call();
    expect(result.regras.sugeridasNaoValidadas).toBe(1);
    const all = [...result.selectedDay.items, ...result.lost.items] as Array<Record<string, any>>;
    const rule = all.find((item) => item.origem === "regra");
    expect(result.kpis.abertos + result.kpis.perdidos).toBe(1);
    if (rule) expect(rule.titulo).toContain("Embargos de declaração (sugerido)");
    expect(result.kpis.abertos).toBe(1);
  });

  it("usuário sem permissão total só vê o que é dele", async () => {
    const { sqlite, add, call } = setup();
    const today = manausDate();
    const future = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
    const mine = add({ due: future });
    add({ due: future });
    sqlite.prepare("UPDATE judicial_publications SET assigned_user_id = 'u-1' WHERE id = ?").run(mine);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('u-1', 'Colega', 'c@k.test', 'h', 's', 'attendant', 1, 1)").run();
    const restricted = { id: "u-1", name: "Colega", role: "attendant", permissions: {} } as unknown as SessionUser;
    const result = await call(`?day=${future}`, restricted);
    expect(result.selectedDay.items.map((item: { id: string }) => item.id)).toEqual([mine]);
    expect(result.kpis.abertos).toBe(1);
  });
});

describe("pedido de redistribuição", () => {
  it("avisa no chat interno como mensagem do sistema e registra a auditoria", async () => {
    const { sqlite, env, add, admin } = setup();
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('k', 'Dra. Kariny', 'kariny@k.test', 'h', 's', 'admin', 1, 1)").run();
    const id = add({ due: "2026-12-10" });
    const response = await requestRedistribution(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicationId: id, reason: "Estarei em audiência" }) }), env, admin);
    expect(await response.json()).toEqual({ ok: true });
    const notice = sqlite.prepare("SELECT author_id AS a, author_name AS n, body FROM team_messages ORDER BY id DESC LIMIT 1").get() as { a: string | null; n: string; body: string };
    expect(notice.a).toBeNull();
    expect(notice.n).toBe("Sistema Karrer");
    expect(notice.body).toContain("PEDIDO DE REDISTRIBUIÇÃO");
    expect(notice.body).toContain("Estarei em audiência");
    expect(sqlite.prepare("SELECT user_id AS u FROM team_message_mentions").all()).toEqual([{ u: "k" }]);
    await expect(requestRedistribution(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicationId: "nao-existe" }) }), env, admin)).rejects.toMatchObject({ status: 404 });
  });
});

describe("responsáveis e intimações do dia", () => {
  it("separa um cartão por advogado (nunca 'A, B' juntos), com os próximos prazos reais de cada um", async () => {
    const { sqlite, add, call } = setup();
    const today = manausDate();
    const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    sqlite.prepare("INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES ('l2', 'Bianca Exemplo', '2', 'AM', 'am2')").run();
    const shared = add({ due: day(3), client: "MARIA DA SILVA", cnj: "00001110120268040001" });
    sqlite.prepare("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?, 'l2', 'recipient')").run(shared);
    add({ due: day(8) });
    add({ due: day(-2) });
    const result = await call();
    const names = (result.responsaveis as Array<{ nome: string }>).map((person) => person.nome).sort();
    expect(names).toEqual(["Alysson Exemplo", "Bianca Exemplo"]);
    const alysson = result.responsaveis.find((person: { nome: string }) => person.nome === "Alysson Exemplo");
    expect(alysson).toMatchObject({ abertos: 2, perdidos: 1 });
    expect(alysson.proximos.map((item: { dueOn: string }) => item.dueOn)).toEqual([day(3), day(8)]);
    expect(alysson.proximos[0]).toMatchObject({ cliente: "MARIA DA SILVA", cnj: "00001110120268040001" });
    expect(alysson.atrasados).toHaveLength(1);
    expect(result.responsaveis.find((person: { nome: string }) => person.nome === "Bianca Exemplo")).toMatchObject({ abertos: 1, perdidos: 0 });
  });

  it("quem não é advogado monitorado (ex.: o Rodrigo) ganha cartão de equipe com os prazos dos processos dele e as tarefas dele; advogados com usuário parecido mostram as próprias tarefas", async () => {
    const { sqlite, add, call } = setup();
    const today = manausDate();
    const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    const at = (offset: number) => `${day(offset)}T15:00:00.000Z`;
    for (const [id, name] of [["u-r", "RODRIGO ALENCAR DE ARRUDA CAMARA"], ["u-a", "Alysson Exemplo"], ["u-x", "Pessoa Sem Nada"]]) sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES (?, ?, ?, 'h', 's', 'attendant', 1, 1)").run(id, name, `${id}@k.test`);
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title, status, responsible_user_id) VALUES ('proc-r', 'KRR-R', 'Processo do Rodrigo', 'active', 'u-r')").run();
    const mine = add({ due: day(5), client: "CLIENTE DO RODRIGO" });
    sqlite.prepare("UPDATE judicial_publications SET process_id = 'proc-r' WHERE id = ?").run(mine);
    add({ due: day(6) }); // de outro processo: não entra no cartão dele
    sqlite.prepare("INSERT INTO tasks (id, process_id, title, status, priority, assignee_id, due_at) VALUES ('t1', 'proc-r', 'Minutar réplica', 'todo', 'high', 'u-r', ?), ('t2', NULL, 'Atrasada', 'in_progress', 'normal', 'u-r', ?), ('t3', NULL, 'Do advogado', 'todo', 'normal', 'u-a', ?), ('t4', NULL, 'Concluída', 'done', 'normal', 'u-r', ?)")
      .run(at(2), at(-3), at(0), at(1));
    const result = await call();
    const people = result.responsaveis as Array<Record<string, any>>;
    const rodrigo = people.find((person) => person.origem === "equipe");
    expect(rodrigo).toMatchObject({ nome: "RODRIGO ALENCAR DE ARRUDA CAMARA", userId: "u-r", abertos: 1, perdidos: 0 });
    expect(rodrigo?.proximos.map((item: { cliente: string }) => item.cliente)).toEqual(["CLIENTE DO RODRIGO"]);
    expect(rodrigo?.tarefas).toMatchObject({ abertas: 2, vencidas: 1, hoje: 0 });
    expect(rodrigo?.tarefas.lista.map((task: { title: string }) => task.title)).toEqual(["Atrasada", "Minutar réplica"]);
    expect(rodrigo?.tarefas.lista[1]).toMatchObject({ processCode: "KRR-R", dueOn: day(2) });
    const alysson = people.find((person) => person.nome === "Alysson Exemplo");
    expect(alysson).toMatchObject({ origem: "advogado", userId: "u-a" });
    expect(alysson?.tarefas).toMatchObject({ abertas: 1, hoje: 1 });
    expect(people.filter((person) => person.origem === "equipe")).toHaveLength(1); // "Pessoa Sem Nada" e o Alysson não viram cartão de equipe
  });

  it("intimações IGUAIS (mesmo processo, data e prazo — uma por parte no PJe) viram UM prazo; números e listas contam prazos de verdade", async () => {
    const { sqlite, add, call } = setup();
    const today = manausDate();
    const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    sqlite.prepare("INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES ('l2', 'Bianca Exemplo', '2', 'AM', 'am2')").run();
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title) VALUES ('proc-x', 'KRR-X', 'Processo X')").run();
    const same = "02165062320168040001";
    const copies = [add({ due: day(-5), cnj: same }), add({ due: day(-5), cnj: same }), add({ due: day(-5), cnj: same })];
    sqlite.prepare("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?, 'l2', 'recipient')").run(copies[2]);
    sqlite.prepare("UPDATE judicial_publications SET process_id = 'proc-x', published_on = '2026-11-10' WHERE id IN (?, ?, ?)").run(...copies);
    add({ due: day(-5), cnj: "00001110120268040001" }); // outro processo, mesma data: continua separado
    add({ due: day(-4), cnj: same }); // mesmo processo, outra data: separado
    const result = await call();
    expect(result.kpis.perdidos).toBe(3); // 5 intimações = 3 prazos
    const lostItems = result.lost.items as Array<Record<string, any>>;
    const group = lostItems.find((item) => item.cnj === same && item.dueOn === day(-5));
    expect(group).toMatchObject({ copias: 3, processCode: "KRR-X", publicadaEm: "2026-11-10", prazoDias: 15 });
    expect([...group!.ids].sort()).toEqual([...copies].sort());
    expect(group!.advogados.sort()).toEqual(["Alysson Exemplo", "Bianca Exemplo"]);
    expect(lostItems.filter((item) => item.cnj === same)).toHaveLength(2);
    const people = result.responsaveis as Array<Record<string, any>>;
    expect(people.find((person) => person.nome === "Alysson Exemplo")).toMatchObject({ perdidos: 3 }); // Bianca recebe só a cópia do grupo
    expect(people.find((person) => person.nome === "Bianca Exemplo")).toMatchObject({ perdidos: 1 });
    expect(people.find((person) => person.nome === "Alysson Exemplo")!.atrasados[0]).toMatchObject({ processCode: expect.anything() });
  });

  it("leitura rápida da intimação para o modal: texto, prazos e resumo numa consulta só; texto gigante é cortado; sem acesso = 404", async () => {
    const { sqlite, env, add, admin } = setup();
    const today = manausDate();
    const due = new Date(Date.parse(`${today}T00:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);
    const id = add({ due, kind: "sentenca", category: "recurso", outcome: "improcedente" });
    sqlite.prepare("UPDATE judicial_publications SET original_text = ?, official_url = 'https://exemplo.test/x' WHERE id = ?").run("SENTENÇA Julgo improcedente o pedido. Publique-se.", id);
    const read = async (target: string, user = admin) => controladoriaPublication(env, user, new URL(`https://crm.test/api/controladoria/publication?id=${target}`));
    const data = await (await read(id)).json() as { publication: Record<string, any> };
    expect(data.publication).toMatchObject({ originalText: "SENTENÇA Julgo improcedente o pedido. Publique-se.", truncated: false, officialUrl: "https://exemplo.test/x" });
    expect(data.publication.deadlines.legal).toBe(due);
    expect(data.publication.insights).toBeTruthy();
    sqlite.prepare("UPDATE judicial_publications SET original_text = ? WHERE id = ?").run("x".repeat(200_000), id);
    const big = await (await read(id)).json() as { publication: { originalText: string; truncated: boolean; textLength: number } };
    expect(big.publication).toMatchObject({ truncated: true, textLength: 200_000 });
    expect(big.publication.originalText).toHaveLength(150_000);
    await expect(read("nao-existe")).rejects.toMatchObject({ status: 404 });
    const outsider = { id: "u-9", name: "Fora", role: "attendant", permissions: {} } as unknown as SessionUser;
    await expect(read(id, outsider)).rejects.toMatchObject({ status: 404 });
  });

  it("navegar pelos dias de captura: lista os dias com contagem e abre o dia escolhido", async () => {
    const { add, call } = setup();
    add({ due: null, created: "2026-11-20T15:00:00Z" }); add({ due: null, created: "2026-11-20T16:00:00Z" }); add({ due: null, created: "2026-11-18T12:00:00Z" });
    const latest = await call();
    expect(latest.chegadas.dia).toBe("2026-11-20");
    expect(latest.chegadas.dias).toEqual([{ dia: "2026-11-20", total: 2 }, { dia: "2026-11-18", total: 1 }]);
    const older = await call("?arrivalDay=2026-11-18");
    expect(older.chegadas).toMatchObject({ dia: "2026-11-18", total: 1 });
    expect(older.chegadas.itens).toHaveLength(1);
    expect((await call("?arrivalDay=2026-11-19")).chegadas).toMatchObject({ dia: "2026-11-19", total: 0 });
  });

  it("lista as intimações capturadas no último dia com captura, com prazo quando houver", async () => {
    const { add, call } = setup();
    const today = manausDate();
    const withDeadline = add({ due: new Date(Date.parse(`${today}T00:00:00Z`) + 4 * 86_400_000).toISOString().slice(0, 10), created: "2026-11-20T15:00:00Z" });
    const noDeadline = add({ due: null, kind: "despacho", origin: null, created: "2026-11-20T14:00:00Z" });
    add({ due: null, created: "2026-11-18T12:00:00Z" });
    const result = await call();
    expect(result.chegadas).toMatchObject({ dia: "2026-11-20", hoje: false, total: 2 });
    const byId = new Map((result.chegadas.itens as Array<Record<string, any>>).map((item) => [item.id, item]));
    expect(byId.get(withDeadline)?.dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(byId.get(noDeadline)?.dueOn).toBeNull();
    expect(byId.get(noDeadline)?.businessDays).toBeNull();
  });
});

describe("tarefas criadas pela Controladoria", () => {
  const post = (env: AppEnv, ids: string[], user: SessionUser) => createControladoriaTasks(new Request("https://crm.test/api/controladoria/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicationIds: ids }) }), env, user);

  it("cria UMA tarefa rica, do advogado responsável, com origem controladoria; repetir não duplica", async () => {
    const { sqlite, env, add, call, admin } = setup();
    const today = manausDate();
    const due = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('u-a', 'Dr. Alysson', 'a@k.test', 'h', 's', 'attendant', 1, 1)").run();
    sqlite.prepare("UPDATE monitored_lawyers SET user_id = 'u-a' WHERE id = 'l1'").run();
    const id = add({ due, kind: "sentenca", category: "recurso", outcome: "improcedente", client: "MARIA DA SILVA", counter: "BANCO X S.A.", cnj: "00001110120268040001" });

    const first = await (await post(env, [id], admin)).json() as { created: number; results: Array<{ status: string; taskId: string; assigneeName: string }> };
    expect(first.created).toBe(1);
    expect(first.results[0]).toMatchObject({ status: "created", assigneeName: "Dr. Alysson" });
    const task = sqlite.prepare("SELECT t.title, t.description, t.priority, t.assignee_id AS assignee, t.status, t.due_at AS dueAt, pt.origin FROM tasks t JOIN publication_tasks pt ON pt.task_id = t.id").get() as Record<string, string>;
    expect(task).toMatchObject({ assignee: "u-a", status: "todo", origin: "controladoria", priority: "normal" });
    expect(task.title).toContain("Controladoria");
    expect(task.title).toContain("MARIA DA SILVA");
    for (const part of ["PRAZO:", `Vence em ${due.split("-").reverse().join("/")}`, "ATO: Sentença", "resultado: Improcedente", "MARIA DA SILVA × BANCO X S.A.", "Responsável pela tarefa: Dr. Alysson", "0000111-01.2026.8.04.0001", "Revise o prazo"]) expect(task.description).toContain(part);
    expect(task.dueAt).toBe(new Date(Date.parse(`${due}T00:00:00Z`) + 86_400_000 + 3 * 3_600_000 + 59 * 60_000).toISOString());

    const again = await (await post(env, [id], admin)).json() as { created: number; existing: number };
    expect(again).toMatchObject({ created: 0, existing: 1 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 1 });

    const overview = await call(`?day=${due}`);
    expect(overview.selectedDay.items[0].tarefa).toMatchObject({ origem: "controladoria", status: "todo", responsavel: "Dr. Alysson" });
  });

  it("em lote: ignora o que já foi cumprido ou não tem prazo, e não cria tarefa para quem já tem uma manual", async () => {
    const { sqlite, env, add, admin } = setup();
    const today = manausDate();
    const due = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
    const ok = add({ due });
    const done = add({ due, status: "completed" });
    const none = add({ due: null, kind: "despacho", origin: null });
    const manual = add({ due });
    sqlite.prepare("INSERT INTO tasks (id, title, status, priority) VALUES ('t-manual', 'Tarefa feita à mão', 'todo', 'normal')").run();
    sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, 't-manual')").run(manual);
    const result = await (await post(env, [ok, done, none, manual], admin)).json() as { created: number; existing: number; skipped: number; results: Array<{ publicationId: string; status: string }> };
    expect(result).toMatchObject({ created: 1, existing: 1, skipped: 2 });
    expect(result.results.find((item) => item.publicationId === done)?.status).toBe("skipped");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 2 });
    expect(sqlite.prepare("SELECT assignee_id AS a FROM tasks WHERE id <> 't-manual'").get()).toEqual({ a: null });
  });

  it("desfazer: remove só a tarefa da Controladoria ainda 'a fazer', guarda no histórico do processo e deixa o prazo pendente para criar de novo", async () => {
    const { sqlite, env, add, call, admin } = setup();
    const today = manausDate();
    const due = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title) VALUES ('proc1', 'PROC-1', 'Processo 1')").run();
    const id = add({ due });
    sqlite.prepare("UPDATE judicial_publications SET process_id = 'proc1' WHERE id = ?").run(id);
    const undo = (publicationId: string) => undoControladoriaTask(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicationId }) }), env, admin);
    await post(env, [id], admin);
    expect(sqlite.prepare("SELECT operational_status AS s FROM judicial_publications WHERE id = ?").get(id)).toEqual({ s: "action_started" });
    expect(await (await undo(id)).json()).toMatchObject({ undone: true });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM publication_tasks").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT title, process_id AS p FROM deleted_tasks").get()).toMatchObject({ p: "proc1" });
    expect(sqlite.prepare("SELECT operational_status AS s FROM judicial_publications WHERE id = ?").get(id)).toEqual({ s: "new" });
    expect((await call(`?day=${due}`)).selectedDay.items[0].tarefa).toBeNull();
    // pendente de novo: dá para criar outra vez
    expect((await (await post(env, [id], admin)).json() as { created: number }).created).toBe(1);
    // tarefa já iniciada não é desfeita aqui
    sqlite.prepare("UPDATE tasks SET status = 'in_progress'").run();
    await expect(undo(id)).rejects.toMatchObject({ status: 409 });
    // tarefa manual nunca é tocada
    const other = add({ due });
    sqlite.prepare("INSERT INTO tasks (id, title, status, priority) VALUES ('t-m', 'manual', 'todo', 'normal')").run();
    sqlite.prepare("INSERT INTO publication_tasks (publication_id, task_id) VALUES (?, 't-m')").run(other);
    await expect(undo(other)).rejects.toMatchObject({ status: 404 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tasks WHERE id = 't-m'").get()).toEqual({ n: 1 });
  });

  it("modal Criar tarefa: responsável e observação escolhidos valem; só o responsável (e admin) vê a tarefa no processo e em Tarefas", async () => {
    const { sqlite, env, add, admin } = setup();
    const today = manausDate();
    const due = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    for (const [id, name] of [["u-k", "Dra. Kariny"], ["u-o", "Outra Pessoa"]]) sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES (?, ?, ?, 'h', 's', 'attendant', 1, 1)").run(id, name, `${id}@k.test`);
    sqlite.prepare("UPDATE monitored_lawyers SET user_id = 'u-k' WHERE id = 'l1'").run();
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, title) VALUES ('proc1', 'PROC-1', 'Processo 1')").run();
    const id = add({ due });
    sqlite.prepare("UPDATE judicial_publications SET process_id = 'proc1' WHERE id = ?").run(id);

    const options = await (await controladoriaAssignees(env, admin, new URL(`https://crm.test/api/controladoria/assignees?publicationId=${id}`))).json() as { suggestedId: string; users: Array<{ id: string; lawyer: boolean }> };
    expect(options.suggestedId).toBe("u-k");
    expect(options.users[0]).toMatchObject({ id: "u-k", lawyer: true });
    const send = (body: Record<string, unknown>) => createControladoriaTasks(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), env, admin);
    await expect(send({ publicationIds: [id], assigneeId: "nao-existe" })).rejects.toMatchObject({ status: 422 });
    const created = await (await send({ publicationIds: [id], assigneeId: "u-o", note: "Priorizar, cliente ligou ontem." })).json() as { created: number; results: Array<{ assigneeName: string }> };
    expect(created).toMatchObject({ created: 1 });
    expect(created.results[0].assigneeName).toBe("Outra Pessoa");
    const task = sqlite.prepare("SELECT assignee_id AS a, description FROM tasks").get() as { a: string; description: string };
    expect(task.a).toBe("u-o");
    expect(task.description).toContain("OBSERVAÇÃO de Admin: Priorizar, cliente ligou ontem.");
    expect(task.description).toContain("Responsável pela tarefa: Outra Pessoa");

    const asOwner = { id: "u-o", name: "Outra Pessoa", role: "attendant", permissions: {} } as unknown as SessionUser;
    const asOther = { id: "u-k", name: "Dra. Kariny", role: "attendant", permissions: {} } as unknown as SessionUser;
    const processTasks = async (viewer: SessionUser) => ((await (await getProcess(env, "proc1", viewer)).json()) as { process: { tasks: Array<{ creationSource: string }> } }).process.tasks;
    expect(await processTasks(asOwner)).toEqual([expect.objectContaining({ creationSource: "controladoria" })]);
    expect(await processTasks(admin)).toHaveLength(1);
    expect(await processTasks(asOther)).toHaveLength(0);
    const listed = async (viewer: SessionUser) => ((await (await listTasks(env, new URL("https://crm.test/api/tasks?limit=50"), viewer)).json()) as { tasks: unknown[] }).tasks.length;
    expect(await listed(asOwner)).toBe(1);
    expect(await listed(admin)).toBe(1);
    expect(await listed(asOther)).toBe(0);
  });

  it("prioridade segue a urgência e o texto avisa quando o prazo é só uma sugestão por regra", () => {
    const base = { insights: null, orgao: "Vara Única", classe: "PROCEDIMENTO COMUM", disponibilizadaEm: "2026-11-20", responsavelTarefa: null, today: "2026-11-28" };
    const item = { id: "p", dueOn: "2026-11-30", businessDays: 1, done: false, titulo: "Embargos de declaração (sugerido)", tipo: "Sentença", categoria: "recurso", categoriaLabel: "Recurso", desfecho: null, desfechoLabel: null, cliente: "A", contraparte: "B", cnj: "00001110120268040001", tribunal: "TJAM", responsavel: null, advogados: [], processCode: null, prazoDias: null, prazoMetodo: null, publicadaEm: null, copias: 1, ids: ["p"], origem: "regra" as const, baseLegal: "CPC art. 1.023", processId: null, officialUrl: null, audiencia: null };
    const draft = buildTaskDraft({ ...base, item });
    expect(draft.priority).toBe("urgent");
    expect(draft.description).toContain("SUGERIDO");
    expect(draft.description).toContain("NÃO validado");
    expect(draft.description).toContain("SEM RESPONSÁVEL");
    expect(buildTaskDraft({ ...base, item: { ...item, businessDays: 3, origem: "texto" } }).priority).toBe("high");
    expect(buildTaskDraft({ ...base, item: { ...item, businessDays: 9, origem: "texto" } }).priority).toBe("normal");
  });
});

describe("sugestão de responsável quando o advogado não está ligado a um usuário", () => {
  const users = [{ id: "u1", name: "Kariny Rodrigues" }, { id: "u2", name: "Andresa" }, { id: "u3", name: "Rodrigo Silva" }, { id: "u4", name: "Alysson Karrer" }];
  it("casa por 2+ palavras ou pelo primeiro nome; empate ou nome diferente não sugere", () => {
    expect(similarUser(["Kariny Bianca Rodrigues da Silva"], users)).toBe("u1");
    expect(similarUser(["Alyssonn Antonio Karrer de Melo Monteiro"], users)).toBe("u4");
    expect(similarUser(["Andresa Souza"], users)).toBe("u2");
    expect(similarUser(["Fulano de Tal"], users)).toBeNull();
    expect(similarUser(["Maria Silva"], users)).toBeNull();
  });
});

describe("vencidos sem baixa: indício de cumprimento", () => {
  it("marca só quem tem tarefa concluída no mesmo processo depois da publicação, sem dar baixa", async () => {
    const { sqlite, add, call } = setup();
    const before = new Date(Date.parse(`${manausDate()}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10);
    const ids = [add({ due: before, published: "2026-01-10" }), add({ due: before, published: "2026-01-10" }), add({ due: before, published: "2026-01-10" })];
    ids.forEach((id, index) => sqlite.prepare("UPDATE judicial_publications SET process_id = ? WHERE id = ?").run(`proc${index}`, id));
    const task = (id: string, processId: string, completedAt: string) => sqlite.prepare("INSERT INTO tasks (id, process_id, title, status, priority, completed_at) VALUES (?, ?, 'Protocolar', 'done', 'normal', ?)").run(id, processId, completedAt);
    task("t-depois", "proc0", "2026-01-12T15:00:00.000Z");
    task("t-antes", "proc1", "2026-01-05T15:00:00.000Z");
    const all = await call();
    expect(all.lost).toMatchObject({ total: 3, comIndicio: 1, semIndicio: 2 });
    const withEvidence = await call("?lostEvidence=com");
    expect(withEvidence.lost.total).toBe(1);
    expect(withEvidence.lost.items[0]).toMatchObject({ id: ids[0], indicio: { titulo: "Protocolar", em: "2026-01-12" } });
    expect((await call("?lostEvidence=sem")).lost.total).toBe(2);
    expect(all.kpis.perdidos).toBe(3);
  });
});
