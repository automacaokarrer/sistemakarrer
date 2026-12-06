import { expect, test } from "@playwright/test";

test("API Hub: tarefas do Claude ficam em Secrets, cada cartão grava no agente certo", async ({ page }) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  const puts: string[] = [];
  const configured: Record<string, boolean> = { "/api/contestation-claude": false, "/api/initial-claude": true };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/api-hub/summary") body = { instances: [], metrics: { total: 0, success: 0, errors: 0 }, events: [], secrets: [] };
    else if (url.pathname in configured) {
      if (method === "PUT") { puts.push(url.pathname); configured[url.pathname] = true; }
      body = { configured: configured[url.pathname], updatedAt: new Date().toISOString(), today: 0 };
    } else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=api-hub");
  await expect(page.getByRole("button", { name: "Claude", exact: true })).toHaveCount(0); // sem aba separada
  await page.getByRole("button", { name: "Secrets" }).click();
  const contest = page.getByRole("form", { name: "Claude · Contestação" });
  const initial = page.getByRole("form", { name: "Claude · Inicial de venda casada" });
  await expect(contest).toContainText("Falta cadastrar");
  await expect(initial).toContainText("Configurado");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/api-hub-claude-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
  await contest.getByLabel("Fire URL · Claude · Contestação").fill("https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire");
  await contest.getByLabel("Token · Claude · Contestação").fill("t".repeat(30));
  await contest.getByRole("button", { name: "Salvar" }).click();
  await expect(contest).toContainText("Configurado");
  expect(puts).toEqual(["/api/contestation-claude"]);
});
