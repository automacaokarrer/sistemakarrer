import { expect, test } from "@playwright/test";

test("API Hub: cadastrar integração pela tela (nome, URL, token), testar e ver o status no cartão", async ({ page }, testInfo) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  const integrations: unknown[] = [];
  const sent: Array<Record<string, unknown>> = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/api-hub/summary") body = { instances: [], metrics: { total: 0, success: 0, errors: 0 }, events: [], secrets: [] };
    else if (url.pathname === "/api/api-hub/integrations" && method === "GET") body = { integrations };
    else if (url.pathname === "/api/api-hub/integrations" && method === "POST") {
      const payload = route.request().postDataJSON() as Record<string, unknown>;
      sent.push(payload);
      integrations.push({ id: "i1", slug: "infinite_pay", name: payload.name, baseUrl: payload.baseUrl, authType: payload.authType, authName: null, testPath: payload.testPath, notes: null, extras: ["CLIENT_ID"], tokenConfigured: true, lastTest: { status: "ok", code: 200, ms: 183, at: new Date().toISOString(), detail: "Conexão estabelecida." } });
      body = { integration: integrations[0], test: { status: "ok", code: 200, ms: 183, detail: "Conexão estabelecida." } };
    } else if (url.pathname === "/api/contestation-claude" || url.pathname === "/api/initial-claude") body = { configured: true, updatedAt: new Date().toISOString(), today: 0 };
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=api-hub");
  await page.getByRole("button", { name: "Secrets" }).click();
  await expect(page.getByText("Nenhuma integração cadastrada.")).toBeVisible();
  await page.getByRole("button", { name: "Nova integração" }).click();
  await page.getByLabel("Nome da integração").fill("Infinite Pay");
  await page.getByLabel("URL base da API").fill("https://api.infinitepay.io/v1");
  await page.getByLabel(/Token ou chave da API/).fill("token-de-teste-123456");
  await page.getByLabel("Caminho para testar a conexão").fill("/me");
  await page.getByRole("button", { name: "Adicionar campo" }).click();
  await page.getByLabel("Nome do campo").fill("client_id");
  await page.getByLabel("Valor do campo").fill("abc");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/ah-integration-form-${testInfo.project.name}-${process.env.UI_THEME ?? "dark"}.png` });
  await page.getByRole("button", { name: "Salvar e testar" }).click();
  const card = page.getByRole("article", { name: "Integração Infinite Pay" });
  await expect(card).toContainText("Conectada");
  await expect(card).toContainText("https://api.infinitepay.io/v1");
  await expect(card).toContainText("Guardada cifrada");
  await expect(card).not.toContainText("token-de-teste");
  expect(sent[0]).toMatchObject({ name: "Infinite Pay", baseUrl: "https://api.infinitepay.io/v1", authType: "bearer", testPath: "/me", extras: [{ key: "client_id", value: "abc" }] });
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/ah-integration-card-${testInfo.project.name}-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
});
