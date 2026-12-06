import { expect, test } from "@playwright/test";

test("Agentes: três abas (inicial, contestação e cálculo, prazos)", async ({ page }, testInfo) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/initial-cases" || url.pathname === "/api/contestation-cases") body = { cases: [] };
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=agents");
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(3);
  await page.getByRole("tab", { name: /Contestação e cálculo/ }).click();
  await expect(page.getByRole("heading", { name: /Contestação e/ })).toBeVisible();
  await expect(page.getByLabel("Nome do caso")).toBeVisible();
  await page.screenshot({ path: `tmp/agents-tabs-${testInfo.project.name}-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
  await page.getByRole("tab", { name: /Prazos/ }).click();
  await expect(page.getByRole("heading", { name: "Agente de prazos" })).toBeVisible();
  await page.getByRole("tab", { name: /Inicial de venda casada/ }).click();
  await expect(page.getByRole("heading", { name: "Agente de prazos" })).toHaveCount(0);
});
