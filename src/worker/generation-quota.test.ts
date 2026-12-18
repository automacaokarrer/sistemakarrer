import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { encryptApiHubValue } from "./api-hub-secrets";
import { adminOverview, cancelOrder, grantCredit, listPackages, markOrderPaid, quoteOrder, quotaStatus, releaseGeneration, requestCredit, requestPackage, reserveGeneration, saveBilling, savePackage } from "./generation-quota";
import { generateInitial } from "./initial-generate";
import type { AppEnv, SessionUser } from "./types";

const URL_OK = "https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire";

async function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { API_HUB_ENCRYPTION_KEY: "chave-de-teste-com-tamanho-suficiente-123", THIAGO_WHATSAPP_PHONE: "5592999990000", DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u', 'Dra. Kariny', 'k@k.test', 'h', 's')").run();
  sqlite.prepare("INSERT INTO initial_cases (id, title, created_by) VALUES ('c1', 'Caso', 'u')").run();
  sqlite.prepare("INSERT INTO initial_case_files (id, case_id, file_name, mime, size, r2_key, pages) VALUES ('f1', 'c1', 'a.pdf', 'application/pdf', 1, 'k', 1)").run();
  sqlite.prepare("INSERT INTO initial_case_pages (file_id, page_number, text) VALUES ('f1', 1, 'x')").run();
  sqlite.prepare("INSERT INTO user_initial_triggers (user_id, url_ciphertext, token_ciphertext, updated_at) VALUES ('u', ?, ?, 'x')").run(await encryptApiHubValue(env, URL_OK), await encryptApiHubValue(env, "t"));
  return { sqlite, env, user: { id: "u", name: "Dra. Kariny", role: "admin", permissions: {} } as unknown as SessionUser };
}
const body = (value: unknown) => new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
const fired = (status = 200) => (async () => status === 200 ? Response.json({ claude_code_session_url: "https://claude.ai/code/s" }) : new Response("", { status })) as unknown as typeof fetch;

describe("limite mensal de gerações", () => {
  it("começa em 150, conta cada geração e trava no limite; devolver a vaga libera de novo", async () => {
    const { env, user } = await setup();
    expect(await quotaStatus(env)).toMatchObject({ limit: 150, used: 0, remaining: 150, blocked: false });
    await saveBilling(body({ monthlyLimit: 3, defaultUnits: 30 }), env, user);
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) ids.push(await reserveGeneration(env, user, n % 2 ? "contestacao" : "inicial", "c1"));
    expect(await quotaStatus(env)).toMatchObject({ used: 3, remaining: 0, blocked: true, low: false });
    await expect(reserveGeneration(env, user, "inicial", "c1")).rejects.toThrow(/LIMITE DE GERAÇÕES ATINGIDO/);
    await releaseGeneration(env, ids[0]);
    expect(await quotaStatus(env)).toMatchObject({ used: 2, remaining: 1, blocked: false, low: true });
  });

  it("o botão Gerar trava sem mexer no caso e sem chamar o Claude; falha no disparo devolve a vaga", async () => {
    const { sqlite, env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 1, defaultUnits: 30 }), env, user);
    let calls = 0;
    const counting = (async () => { calls += 1; return Response.json({}); }) as unknown as typeof fetch;
    await expect(generateInitial(env, user, "c1", fired(401))).rejects.toThrow(/recusou o token/);
    expect((await quotaStatus(env)).used).toBe(0); // falhou: a vaga voltou
    expect((await generateInitial(env, user, "c1", counting)).status).toBe(202);
    expect((await quotaStatus(env)).used).toBe(1);
    sqlite.prepare("UPDATE initial_cases SET generation_requested_at = NULL, status = 'draft'").run();
    await expect(generateInitial(env, user, "c1", counting)).rejects.toThrow(/LIMITE DE GERAÇÕES/);
    expect(calls).toBe(1);
    expect(sqlite.prepare("SELECT status, generation_requested_at AS at FROM initial_cases").get()).toEqual({ status: "draft", at: null });
  });

  it("pedido de crédito avisa o administrador uma vez; o Pix só aparece depois do pacote; pagar libera as gerações extras", async () => {
    const { sqlite, env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 1, defaultUnits: 30, pixKey: "pix@karrer.com.br", pixHolder: "Karrer Advocacia" }), env, user);
    await reserveGeneration(env, user, "inicial", "c1");
    const sent: Array<{ phone: string; text: string }> = [];
    const send = (async (_env: AppEnv, phone: string, text: string) => { sent.push({ phone, text }); return "id"; }) as never;
    const first = await (await requestCredit(env, user, undefined, send)).json() as { order: { id: string; status: string } | null; pix: unknown; notified: boolean };
    expect(first).toMatchObject({ notified: true, order: { status: "requested" }, pix: null });
    expect(sent).toHaveLength(1);
    expect(sent[0].phone).toBe("5592999990000");
    expect(sent[0].text).toContain("Dra. Kariny");
    expect(sent[0].text).toContain("API Hub → Créditos");
    await requestCredit(env, user, undefined, send);
    expect(sent).toHaveLength(1); // mesmo pedido, sem repetir o aviso
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM generation_credit_orders").get()).toEqual({ n: 1 });
    const orderId = first.order!.id;

    await expect(markOrderPaid(env, user, orderId)).rejects.toThrow(/Defina o pacote/);
    await quoteOrder(body({ units: 30, amountCents: 49_000, agent: "contestacao" }), env, user, orderId);
    const awaiting = await quotaStatus(env);
    expect(awaiting.order).toMatchObject({ status: "awaiting_payment", units: 30, amountCents: 49_000 });
    expect(awaiting.pix).toEqual({ key: "pix@karrer.com.br", holder: "Karrer Advocacia" });
    expect(awaiting.blocked).toBe(true);

    await markOrderPaid(env, user, orderId);
    const paid = await quotaStatus(env);
    expect(paid).toMatchObject({ blocked: false, creditBalance: 30, remaining: 30, order: null });
    await reserveGeneration(env, user, "contestacao", "c1");
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 29, usedCreditMonth: 1 });
    await expect(markOrderPaid(env, user, orderId)).rejects.toThrow(/Defina o pacote/); // não paga duas vezes
  });

  it("administrador libera crédito direto, cancela pedido e exige a chave Pix antes de cobrar", async () => {
    const { env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 0, defaultUnits: 30 }), env, user);
    const requested = await (await requestCredit(env, user, undefined, (async () => "id") as never)).json() as { order: { id: string } };
    await expect(quoteOrder(body({ units: 10, amountCents: 10_000, agent: "inicial" }), env, user, requested.order.id)).rejects.toThrow(/chave Pix/);
    await cancelOrder(env, user, requested.order.id);
    expect((await quotaStatus(env)).order).toBeNull();
    await grantCredit(body({ units: 5, notes: "Cortesia", agent: "contestacao" }), env, user);
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 5, blocked: false });
    const overview = await (await adminOverview(env)).json() as { orders: Array<{ status: string }>; status: { creditBalance: number } };
    expect(overview.orders.map((order) => order.status).sort()).toEqual(["cancelled", "paid"]);
    await expect(saveBilling(body({ monthlyLimit: -1 }), env, user)).rejects.toThrow(/limite mensal/);
  });
});

describe("pacotes de crédito", () => {
  const pedido = (packageId: string) => new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ packageId }) });

  it("o cliente compra o pacote do agente e o crédito só serve para aquele agente", async () => {
    const { env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 0, defaultUnits: 30, limitInicial: 0, limitContestacao: 0, pixKey: "pix@karrer.com.br", pixHolder: "Karrer Advocacia" }), env, user);
    const sent: string[] = [];
    const send = (async (_e: AppEnv, _p: string, text: string) => { sent.push(text); return "id"; }) as never;
    const answer = await (await requestPackage(pedido("pkg-cont-5"), env, user, undefined, send)).json() as { order: { units: number; agent: string; status: string } };
    expect(answer.order).toMatchObject({ units: 5, agent: "contestacao", status: "requested" });
    expect(sent[0]).toContain("5 contestações");

    const id = ((await quotaStatus(env)).order!).id;
    await quoteOrder(body({ units: 5, amountCents: 22_000, agent: "contestacao" }), env, user, id);
    await markOrderPaid(env, user, id);
    const status = await quotaStatus(env);
    expect(status.agents.find((item) => item.agent === "contestacao")).toMatchObject({ credit: 5, blocked: false });
    // a inicial continua travada: o pacote comprado não serve para ela
    expect(status.agents.find((item) => item.agent === "inicial")).toMatchObject({ credit: 0, blocked: true });
    await expect(reserveGeneration(env, user, "inicial", "c9")).rejects.toThrow(/Inicial/);
    await expect(reserveGeneration(env, user, "contestacao", "c1")).resolves.toBeTruthy();
    expect((await quotaStatus(env)).agents.find((item) => item.agent === "contestacao")).toMatchObject({ credit: 4 });
  });

  it("não aceita pacote inexistente nem dois pedidos em aberto", async () => {
    const { env, user } = await setup();
    const send = (async () => "id") as never;
    await expect(requestPackage(pedido("pkg-que-nao-existe"), env, user, undefined, send)).rejects.toThrow(/Pacote não encontrado/);
    await requestPackage(pedido("pkg-ini-10"), env, user, undefined, send);
    await expect(requestPackage(pedido("pkg-ini-25"), env, user, undefined, send)).rejects.toThrow(/pedido em aberto/);
  });

  it("o administrador muda preço e quantidade do pacote", async () => {
    const { env, user } = await setup();
    await savePackage(body({ units: 20, amountCents: 75_000 }), env, user, "pkg-cont-20");
    const pacotes = await listPackages(env);
    expect(pacotes.find((item) => item.id === "pkg-cont-20")).toMatchObject({ units: 20, amountCents: 75_000 });
    await savePackage(body({ units: 20, amountCents: 75_000, active: false }), env, user, "pkg-cont-20");
    expect((await listPackages(env)).some((item) => item.id === "pkg-cont-20")).toBe(false);
    expect((await listPackages(env, false)).some((item) => item.id === "pkg-cont-20")).toBe(true);
  });
});
