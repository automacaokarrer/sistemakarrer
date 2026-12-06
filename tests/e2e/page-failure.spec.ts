import { expect, test } from "@playwright/test";

test("arquivo da página que sumiu: recarrega uma vez e, se falhar, mostra aviso em vez de tela preta", async ({ page }) => {
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, publications: true } };
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    const body = p === "/api/auth/status" ? { setupRequired: false, user, features: {} } : p === "/api/conversations" ? { conversations: [] } : p === "/api/contacts" ? { contacts: [] } : p === "/api/team-chat/summary" ? { members: [], unreadCount: 0, mentionCount: 0 } : { ok: true };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  let attempts = 0;
  await page.route(/ControladoriaPage[^/]*\.(tsx|js)(\?.*)?$/, async (route) => { attempts += 1; await route.abort(); });
  await page.goto("/");
  await page.getByRole("button", { name: "Controladoria" }).click();
  await expect(page.getByRole("alert")).toContainText("Não foi possível abrir esta página");
  expect(attempts).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole("button", { name: "Controladoria" })).toBeVisible();
});
