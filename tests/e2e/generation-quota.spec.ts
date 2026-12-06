import { expect, test, type Page } from "@playwright/test";

const now = new Date().toISOString();
const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
const quota = (extra: Record<string, unknown> = {}) => ({ period: "2026-12", limit: 150, used: 112, usedMonthly: 112, usedCreditMonth: 0, monthlyRemaining: 38, creditBalance: 0, remaining: 38, blocked: false, low: false, order: null, pix: null, ...extra });
const caseDetail = { id: "c1", title: "Cliente Teste", status: "draft", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: null, generationAt: null, generationUrl: null, generation: null, files: [{ id: "f1", fileName: "contrato.pdf", mime: "application/pdf", size: 1000, pages: 2, readPages: 2, pageList: [] }], petitions: [] };

async function boot(page: Page, theme: "dark" | "light", handler: (path: string, method: string, request: { postDataJSON: () => unknown }) => unknown) {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; const method = route.request().method();
    let body: unknown = handler(p, method, route.request());
    if (body === undefined) {
      body = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/initial-cases") body = { cases: [{ id: "c1", title: "Cliente Teste", status: "draft", createdByName: "Ana Karrer", updatedAt: now, files: 1, petitions: 0 }] };
      else if (p === "/api/initial-cases/c1") body = caseDetail;
      else if (p === "/api/initial-claude") body = { configured: true, updatedAt: now, today: 0 };
      else if (p === "/api/api-hub/summary") body = { instances: [], metrics: { total: 0, success: 0, errors: 0 }, events: [], secrets: [] };
      else if (p === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
      else if (p === "/api/processes/alerts") body = { alerts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
}

for (const theme of ["dark", "light"] as const) {
  test(`gerações (${theme}): saldo, limite atingido, pedido ao administrador e Pix`, async ({ page }, info) => {
    let current = quota({ used: 150, usedMonthly: 150, monthlyRemaining: 0, remaining: 0, blocked: true });
    const requests: string[] = [];
    await boot(page, theme, (p, method) => {
      if (p === "/api/generation-quota" && method === "GET") return current;
      if (p === "/api/generation-quota/request" && method === "POST") { requests.push(p); current = quota({ used: 150, usedMonthly: 150, monthlyRemaining: 0, remaining: 0, blocked: true, order: { id: "o1", status: "requested", requestedAt: now, requestedByName: "Ana Karrer", units: null, amountCents: null } }); return { ...current, notified: true }; }
      return undefined;
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Agentes", exact: true }).click();
    await page.locator(".ia-cases li button").first().click();
    const panel = page.getByRole("region", { name: "Limite de gerações" });
    await expect(panel).toContainText("Limite de gerações atingido");
    await expect(panel).toContainText("150/150");
    await expect(page.getByRole("button", { name: /^Gerar$/ })).toBeDisabled();
    if (process.env.CAPTURE_UI) await panel.screenshot({ path: `tmp/gq-blocked-${theme}-${info.project.name}.png` });
    await panel.getByRole("button", { name: "Avisar o administrador" }).click();
    await expect(panel).toContainText("Pedido enviado ao administrador");
    await expect(panel).toContainText("Administrador avisado no WhatsApp");
    expect(requests).toHaveLength(1);
    // o administrador definiu o pacote: o Pix aparece
    current = quota({ used: 150, usedMonthly: 150, monthlyRemaining: 0, remaining: 0, blocked: true, order: { id: "o1", status: "awaiting_payment", requestedAt: now, requestedByName: "Ana Karrer", units: 30, amountCents: 49000 }, pix: { key: "pix@karrer.com.br", holder: "Karrer Advocacia" } });
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.reload();
    await page.getByRole("button", { name: "Agentes", exact: true }).click();
    await page.locator(".ia-cases li button").first().click();
    await expect(panel).toContainText("R$ 490,00");
    await expect(panel).toContainText("+30 gerações");
    await expect(panel).toContainText("pix@karrer.com.br");
    if (process.env.CAPTURE_UI) await panel.screenshot({ path: `tmp/gq-pix-${theme}-${info.project.name}.png` });
    // pagou e o administrador confirmou: libera
    current = quota({ used: 150, usedMonthly: 150, monthlyRemaining: 0, creditBalance: 30, remaining: 30, blocked: false });
    await page.reload();
    await page.getByRole("button", { name: "Agentes", exact: true }).click();
    await page.locator(".ia-cases li button").first().click();
    await expect(panel).toContainText("restam 30");
    await expect(page.getByRole("button", { name: /^Gerar$/ })).toBeEnabled();
  });
}

test("gerações: com saldo mostra a barra e fica liberado; poucas restantes avisa", async ({ page }) => {
  let current = quota();
  await boot(page, "dark", (p) => (p === "/api/generation-quota" ? current : undefined));
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.locator(".ia-cases li button").first().click();
  const panel = page.getByRole("region", { name: "Limite de gerações" });
  await expect(panel).toContainText("112 usadas · restam 38");
  await expect(panel.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "112");
  await expect(panel.getByRole("button", { name: "Avisar o administrador" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Gerar$/ })).toBeEnabled();
  current = quota({ used: 145, usedMonthly: 145, monthlyRemaining: 5, remaining: 5, low: true });
  await page.reload();
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.locator(".ia-cases li button").first().click();
  await expect(panel).toContainText("Restam poucas gerações");
});

test("API Hub › Créditos: define o pacote, o Pix aparece para o cliente, confirma o recebimento, configura e libera direto", async ({ page }, info) => {
  page.on("dialog", (dialog) => void dialog.accept());
  const order = { id: "o1", status: "requested", requestedByName: "Dra. Kariny", requestedAt: now, units: null as number | null, amountCents: null as number | null, paidAt: null, notes: null };
  const settings = { monthlyLimit: 150, pixKey: "pix@karrer.com.br", pixHolder: "Karrer Advocacia", defaultUnits: 30, defaultAmountCents: 49000 };
  const orders: Array<typeof order> = [order];
  const calls: Array<{ path: string; body: unknown }> = [];
  const overview = () => ({ status: quota({ used: 150, usedMonthly: 150, monthlyRemaining: 0, remaining: 0, blocked: true }), settings, orders, byAgent: [{ agent: "inicial", n: 98 }, { agent: "contestacao", n: 52 }], byUser: [{ name: "Dra. Kariny", n: 120 }, { name: "Ana Karrer", n: 30 }] });
  await boot(page, "dark", (p, method, request) => {
    if (p === "/api/generation-credits" && method === "GET") return overview();
    if (p.startsWith("/api/generation-credits/") && method !== "GET") {
      const body = request.postDataJSON(); calls.push({ path: p, body });
      if (p.endsWith("/quote")) { Object.assign(order, { status: "awaiting_payment", units: (body as { units: number }).units, amountCents: (body as { amountCents: number }).amountCents }); }
      if (p.endsWith("/paid")) order.status = "paid";
      return overview();
    }
    return undefined;
  });
  await page.goto("/?view=api-hub");
  await page.locator(".api-hub-tabs").getByRole("button", { name: "Créditos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Limite mensal e créditos" })).toBeVisible();
  await expect(page.locator(".gc-stats")).toContainText("150");
  await expect(page.locator(".gc-split")).toContainText("Dra. Kariny");
  const card = page.getByRole("article", { name: "Pedido em aberto" });
  await expect(card).toContainText("Dra. Kariny pediu mais crédito");
  await card.getByLabel("Gerações do pacote").fill("30");
  await card.getByLabel("Valor (R$)").fill("490,00");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/gc-tab-${info.project.name}.png`, fullPage: true });
  await card.getByRole("button", { name: "Enviar cobrança" }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toMatchObject({ path: "/api/generation-credits/orders/o1/quote", body: { units: 30, amountCents: 49000 } });
  await expect(card).toContainText("Aguardando o Pix");
  await card.getByRole("button", { name: "Confirmar Pix recebido" }).click();
  await expect.poll(() => calls.some((call) => call.path.endsWith("/paid"))).toBe(true);
  await expect(page.getByText("Nenhum pedido em aberto.")).toBeVisible();
  await page.getByLabel("Limite mensal de gerações").fill("200");
  await page.getByRole("button", { name: "Salvar configuração" }).click();
  await expect.poll(() => calls.some((call) => call.path.endsWith("/settings"))).toBe(true);
  expect(calls.find((call) => call.path.endsWith("/settings"))?.body).toMatchObject({ monthlyLimit: 200, pixKey: "pix@karrer.com.br", defaultAmountCents: 49000 });
  await page.getByRole("button", { name: "Liberar crédito" }).click();
  await expect.poll(() => calls.some((call) => call.path.endsWith("/grant"))).toBe(true);
});
