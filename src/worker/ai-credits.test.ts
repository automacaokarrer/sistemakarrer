import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestAiCredit } from "./ai-credits";
import type { AppEnv, SessionUser } from "./types";

function setup(options: { resend?: boolean } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = {
    ENVIRONMENT: "production", APP_BASE_URL: "https://crm.test",
    ...(options.resend === false ? {} : { RESEND_API_KEY: "re_test", EMAIL_FROM: "Karrer <no-reply@crm.test>" }),
    DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }), batch: async (list: Array<{ run: () => Promise<unknown> }>) => Promise.all(list.map((item) => item.run())) },
    CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) },
  } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active, created_at) VALUES ('adm1', 'Administrador Principal', 'admin1@k.test', 'h', 's', 'admin', 1, 1, '2026-01-01T00:00:00Z')").run();
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active, created_at) VALUES ('adm2', 'Outro Admin', 'admin2@k.test', 'h', 's', 'admin', 1, 1, '2026-06-01T00:00:00Z')").run();
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified, active) VALUES ('ana', 'Ana <Atendente>', 'ana@k.test', 'h', 's', 'attendant', 1, 1)").run();
  const ana = { id: "ana", name: "Ana <Atendente>", role: "attendant", permissions: { accessory: true } } as unknown as SessionUser;
  const post = (body: unknown) => new Request("https://crm.test/api/accessory/ai-credit-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { sqlite, env, ana, post };
}

afterEach(() => vi.restoreAllMocks());

describe("pedido de crédito para a IA", () => {
  it("envia e-mail só ao administrador principal, registra o pedido e não repete em 10 minutos", async () => {
    const { sqlite, env, ana, post } = setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ id: "e1" }), { status: 200 }));

    const response = await requestAiCredit(post({ amount: 100, context: "Card: DNA" }), env, ana);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ ok: true, emailed: true, amount: 100 });
    const mails = fetchMock.mock.calls.filter((call) => String(call[0]).includes("api.resend.com"));
    expect(mails).toHaveLength(1);
    const sent = JSON.parse(String(mails[0][1]?.body)) as { to: string[]; subject: string; html: string };
    expect(sent.to).toEqual(["admin1@k.test"]);
    expect(sent.subject).toContain("R$ 100,00");
    expect(sent.html).toContain("Ana &lt;Atendente&gt;"); // sem HTML cru vindo do nome
    expect(sent.html).toContain("Card: DNA");
    expect(sqlite.prepare("SELECT requested_by AS by, amount_brl AS amount, status, email_to AS emailTo, email_error AS error FROM ai_credit_requests").all())
      .toEqual([{ by: "ana", amount: 100, status: "pending", emailTo: "admin1@k.test", error: null }]);
    expect((sqlite.prepare("SELECT email_sent_at AS at FROM ai_credit_requests").get() as { at: string | null }).at).not.toBeNull();

    const again = await requestAiCredit(post({ amount: 100 }), env, ana);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ alreadyRequested: true, emailed: true });
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes("api.resend.com"))).toHaveLength(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_credit_requests").get()).toEqual({ n: 1 });
  });

  it("recusa valor fora dos pacotes", async () => {
    const { env, ana, post } = setup();
    for (const amount of [0, 7, 99999, "100; DROP", null]) await expect(requestAiCredit(post({ amount }), env, ana)).rejects.toMatchObject({ status: 422 });
  });

  it("se o e-mail falhar, o pedido fica registrado e a equipe é avisada no chat interno", async () => {
    const { sqlite, env, ana, post } = setup({ resend: false });
    const response = await requestAiCredit(post({ amount: 50 }), env, ana);
    expect(await response.json()).toMatchObject({ ok: true, emailed: false, amount: 50 });
    expect((sqlite.prepare("SELECT email_error AS error FROM ai_credit_requests").get() as { error: string }).error).toContain("RESEND_API_KEY");
    const notice = sqlite.prepare("SELECT body FROM team_messages ORDER BY id DESC LIMIT 1").get() as { body: string };
    expect(notice.body).toContain("R$ 50,00");
    expect(notice.body).toContain("e-mail ao administrador não saiu");
  });
});
