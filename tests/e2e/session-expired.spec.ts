import { expect, test } from "@playwright/test";

test("sessão expirada com a tela aberta: recarrega uma vez e volta ao login em vez de ficar travada", async ({ page }) => {
  let authCalls = 0;
  let expired = false;
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/auth/status") { authCalls += 1; await route.fulfill({ contentType: "application/json", body: JSON.stringify({ setupRequired: false, user: expired ? null : user, features: {} }) }); return; }
    if (p === "/api/controladoria/overview") { expired = true; await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Sessão expirada. Entre novamente." }) }); return; }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ conversations: [], contacts: [], members: [], unreadCount: 0, mentionCount: 0 }) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Controladoria" }).click();
  await expect.poll(() => authCalls, { timeout: 8000 }).toBeGreaterThanOrEqual(2); // recarregou e perguntou de novo quem está logado
  await expect(page.getByRole("heading", { name: "Controladoria", exact: true })).toHaveCount(0);
});
