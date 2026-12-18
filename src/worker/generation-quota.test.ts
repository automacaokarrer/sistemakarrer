import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { encryptApiHubValue } from "./api-hub-secrets";
import { adminOverview, cancelOrder, discountGeneration, grantCredit, listPackages, markOrderPaid, quoteOrder, quotaStatus, releaseGeneration, requestCredit, requestPackage, reserveGeneration, saveBilling, savePackage } from "./generation-quota";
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
    expect(await quotaStatus(env)).toMatchObject({ limit: 185, used: 0, remaining: 185, blocked: false, creditsPerGeneration: 7, creditPriceCents: 150 });
    await saveBilling(body({ monthlyLimit: 3, defaultUnits: 70, limitInicial: "", limitContestacao: "", limitAssessoria: "" }), env, user);
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) ids.push(await reserveGeneration(env, user, n % 2 ? "contestacao" : "inicial", "c1"));
    expect(await quotaStatus(env)).toMatchObject({ used: 3, remaining: 0, blocked: true, low: false });
    await expect(reserveGeneration(env, user, "inicial", "c1")).rejects.toThrow(/LIMITE DE GERAÇÕES ATINGIDO/);
    await releaseGeneration(env, ids[0]);
    expect(await quotaStatus(env)).toMatchObject({ used: 2, remaining: 1, blocked: false, low: true });
  });

  it("o botão Gerar trava sem mexer no caso e sem chamar o Claude; falha no disparo devolve a vaga", async () => {
    const { sqlite, env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 1, defaultUnits: 70, limitInicial: "", limitContestacao: "", limitAssessoria: "" }), env, user);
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
    await saveBilling(body({ monthlyLimit: 1, defaultUnits: 70, limitInicial: "", limitContestacao: "", limitAssessoria: "", pixKey: "pix@karrer.com.br", pixHolder: "Karrer Advocacia" }), env, user);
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
    await quoteOrder(body({ credits: 210, amountCents: 31_500 }), env, user, orderId);
    const awaiting = await quotaStatus(env);
    expect(awaiting.order).toMatchObject({ status: "awaiting_payment", credits: 210, amountCents: 31_500 });
    expect(awaiting.pix).toEqual({ key: "pix@karrer.com.br", holder: "Karrer Advocacia" });
    expect(awaiting.blocked).toBe(true);

    await markOrderPaid(env, user, orderId);
    const paid = await quotaStatus(env);
    expect(paid).toMatchObject({ blocked: false, creditBalance: 210, creditGenerations: 30, remaining: 30, order: null });
    await reserveGeneration(env, user, "contestacao", "c1");
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 203, creditGenerations: 29, usedCreditMonth: 1 });
    await expect(markOrderPaid(env, user, orderId)).rejects.toThrow(/Defina o pacote/); // não paga duas vezes
  });

  it("administrador libera crédito direto, cancela pedido e exige a chave Pix antes de cobrar", async () => {
    const { env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 0, defaultUnits: 70, limitInicial: "", limitContestacao: "", limitAssessoria: "" }), env, user);
    const requested = await (await requestCredit(env, user, undefined, (async () => "id") as never)).json() as { order: { id: string } };
    await expect(quoteOrder(body({ credits: 70, amountCents: 10_500 }), env, user, requested.order.id)).rejects.toThrow(/chave Pix/);
    await cancelOrder(env, user, requested.order.id);
    expect((await quotaStatus(env)).order).toBeNull();
    await grantCredit(body({ credits: 35, notes: "Cortesia" }), env, user);
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 35, creditGenerations: 5, blocked: false });
    const overview = await (await adminOverview(env)).json() as { orders: Array<{ status: string }>; status: { creditBalance: number } };
    expect(overview.orders.map((order) => order.status).sort()).toEqual(["cancelled", "paid"]);
    await expect(saveBilling(body({ monthlyLimit: -1 }), env, user)).rejects.toThrow(/limite mensal/);
  });
});

describe("carteira de crédito", () => {
  const pedido = (packageId: string) => new Request("https://crm.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ packageId }) });

  it("o crédito comprado é uma carteira só e vale para os dois agentes; cada peça tira 7 créditos", async () => {
    const { env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 0, defaultUnits: 70, limitInicial: 0, limitContestacao: 0, limitAssessoria: 0, pixKey: "pix@karrer.com.br", pixHolder: "Karrer Advocacia" }), env, user);
    const sent: string[] = [];
    const send = (async (_e: AppEnv, _p: string, text: string) => { sent.push(text); return "id"; }) as never;
    const answer = await (await requestPackage(pedido("pkg-cr-70"), env, user, undefined, send)).json() as { order: { credits: number; status: string } };
    expect(answer.order).toMatchObject({ credits: 70, status: "requested" });
    expect(sent[0]).toContain("70 créditos");
    expect(sent[0]).toContain("10 peças");

    const id = ((await quotaStatus(env)).order!).id;
    await quoteOrder(body({ credits: 70, amountCents: 10_500 }), env, user, id);
    await markOrderPaid(env, user, id);
    const status = await quotaStatus(env);
    expect(status).toMatchObject({ creditBalance: 70, creditGenerations: 10 });
    // as duas cotas estão zeradas, mas a carteira destrava os DOIS agentes
    expect(status.agents.find((item) => item.agent === "contestacao")).toMatchObject({ credit: 10, blocked: false });
    expect(status.agents.find((item) => item.agent === "inicial")).toMatchObject({ credit: 10, blocked: false });

    await reserveGeneration(env, user, "contestacao", "c1");
    await reserveGeneration(env, user, "inicial", "c1");
    // o cliente escolheu onde gastar: uma de cada, 14 créditos a menos
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 56, creditGenerations: 8, usedCreditMonth: 2 });
  });

  it("saldo que não paga uma peça inteira não libera geração", async () => {
    const { env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 0, defaultUnits: 70, limitInicial: 0, limitContestacao: 0, limitAssessoria: 0 }), env, user);
    await grantCredit(body({ credits: 6, notes: "Sobra" }), env, user);
    const status = await quotaStatus(env);
    expect(status).toMatchObject({ creditBalance: 6, creditGenerations: 0, blocked: true });
    await expect(reserveGeneration(env, user, "inicial", "c1")).rejects.toThrow(/LIMITE DE GERAÇÕES ATINGIDO/);
    await grantCredit(body({ credits: 1, notes: "Fecha a conta" }), env, user);
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 7, creditGenerations: 1, blocked: false });
    await expect(reserveGeneration(env, user, "inicial", "c1")).resolves.toBeTruthy();
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 0, creditGenerations: 0 });
  });

  it("peça tirada da conta devolve os créditos à carteira", async () => {
    const { env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 0, defaultUnits: 70, limitInicial: 0, limitContestacao: 0, limitAssessoria: 0 }), env, user);
    await grantCredit(body({ credits: 14, notes: "Duas peças" }), env, user);
    const usageId = await reserveGeneration(env, user, "contestacao", "c1");
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 7 });
    await discountGeneration(body({ discount: true, reason: "Saiu errada" }), env, user, usageId);
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 14, creditGenerations: 2 });
    await discountGeneration(body({ discount: false }), env, user, usageId);
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 7, creditGenerations: 1 });
  });

  it("crédito antigo, gravado em gerações, continua valendo 7 créditos por geração", async () => {
    const { sqlite, env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 0, defaultUnits: 70, limitInicial: 0, limitContestacao: 0, limitAssessoria: 0 }), env, user);
    // pedido no formato de antes da carteira: units preenchido, credits em branco
    sqlite.prepare("INSERT INTO generation_credit_orders (id, status, requested_by, units, credits, amount_cents, paid_at) VALUES ('antigo', 'paid', 'u', 3, NULL, 5000, '2026-12-01T00:00:00Z')").run();
    expect(await quotaStatus(env)).toMatchObject({ creditBalance: 21, creditGenerations: 3, blocked: false });
  });

  it("não aceita pacote inexistente nem dois pedidos em aberto", async () => {
    const { env, user } = await setup();
    const send = (async () => "id") as never;
    await expect(requestPackage(pedido("pkg-que-nao-existe"), env, user, undefined, send)).rejects.toThrow(/Pacote não encontrado/);
    await requestPackage(pedido("pkg-cr-70"), env, user, undefined, send);
    await expect(requestPackage(pedido("pkg-cr-175"), env, user, undefined, send)).rejects.toThrow(/pedido em aberto/);
  });

  it("os 5 pacotes saem a R$ 1,50 o crédito e o administrador consegue mudar preço e quantidade", async () => {
    const { env, user } = await setup();
    const pacotes = await listPackages(env);
    expect(pacotes.map((item) => item.credits)).toEqual([7, 70, 175, 350, 700]);
    for (const pack of pacotes) {
      expect(pack.credits % 7).toBe(0); // múltiplo de 7: nunca sobra crédito quebrado
      expect(pack.amountCents).toBe(pack.credits * 150);
    }
    await savePackage(body({ credits: 350, amountCents: 45_500 }), env, user, "pkg-cr-350");
    expect((await listPackages(env)).find((item) => item.id === "pkg-cr-350")).toMatchObject({ credits: 350, amountCents: 45_500 });
    await savePackage(body({ credits: 350, amountCents: 45_500, active: false }), env, user, "pkg-cr-350");
    expect((await listPackages(env)).some((item) => item.id === "pkg-cr-350")).toBe(false);
    expect((await listPackages(env, false)).some((item) => item.id === "pkg-cr-350")).toBe(true);
  });
});

/**
 * Defeitos achados na auditoria de 18/12/2026, todos sobre a VAGA da cota (o lado do dinheiro já estava certo):
 * a contagem por agente somava cota + crédito, e o cancelamento da espera devolvia geração antiga a cada clique.
 */
describe("a vaga da cota", () => {
  it("descontar uma peça paga pela COTA devolve a vaga, mesmo havendo peças pagas com crédito", async () => {
    const { sqlite, env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 125, defaultUnits: 70, limitInicial: 3, limitContestacao: 50, limitAssessoria: 60 }), env, user);
    await grantCredit(body({ credits: 70, notes: "carteira" }), env, user);
    // 3 pela cota (esgota) e 2 pela carteira
    const ids: string[] = [];
    for (let n = 0; n < 5; n += 1) ids.push(await reserveGeneration(env, user, "inicial", "c1"));
    const antes = (await quotaStatus(env)).agents.find((item) => item.agent === "inicial")!;
    expect(antes).toMatchObject({ limit: 3, used: 5, usedQuota: 3 });
    expect(sqlite.prepare("SELECT source, COUNT(*) AS n FROM generation_usage GROUP BY source ORDER BY source").all())
      .toEqual([{ source: "credit", n: 2 }, { source: "monthly", n: 3 }]);
    // o administrador tira da conta uma peça paga pela COTA
    await discountGeneration(body({ discount: true, reason: "saiu errada" }), env, user, ids[0]);
    const depois = (await quotaStatus(env)).agents.find((item) => item.agent === "inicial")!;
    expect(depois.usedQuota).toBe(2); // a vaga voltou de verdade
    // e a próxima peça sai pela cota, de graça, em vez de cobrar mais 7 créditos
    const novaId = await reserveGeneration(env, user, "inicial", "c1");
    expect(sqlite.prepare("SELECT source FROM generation_usage WHERE id = ?").get(novaId)).toEqual({ source: "monthly" });
  });

  it("subir a cota do agente libera vaga mesmo com peças já pagas em crédito no mês", async () => {
    const { sqlite, env, user } = await setup();
    await saveBilling(body({ monthlyLimit: 125, defaultUnits: 70, limitInicial: 75, limitContestacao: 2, limitAssessoria: 60 }), env, user);
    await grantCredit(body({ credits: 70, notes: "carteira" }), env, user);
    for (let n = 0; n < 5; n += 1) await reserveGeneration(env, user, "contestacao", "c1"); // 2 cota + 3 crédito
    await saveBilling(body({ monthlyLimit: 125, defaultUnits: 70, limitInicial: 75, limitContestacao: 6, limitAssessoria: 60 }), env, user);
    const agente = (await quotaStatus(env)).agents.find((item) => item.agent === "contestacao")!;
    expect(agente).toMatchObject({ limit: 6, used: 5, usedQuota: 2, blocked: false });
    const novaId = await reserveGeneration(env, user, "contestacao", "c1");
    expect(sqlite.prepare("SELECT source FROM generation_usage WHERE id = ?").get(novaId)).toEqual({ source: "monthly" });
  });
});
