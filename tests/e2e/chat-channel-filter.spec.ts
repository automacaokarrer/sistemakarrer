import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const base = {
  createdAt: now, bank: null, classification: "warm", score: 50, lastMessageType: "text", lastMessageAt: now, unreadCount: 0, online: false,
  lastSeenAt: now, waitingSince: null, assigneeId: null, assigneeName: null, avatarUrl: "/karrer-logo.png", lunaAutonomousEnabled: false,
  isGroup: false, archived: false, stage: "", serviceStatus: "new",
};
const conversations = [
  { ...base, id: "c1", contactId: "k1", name: "Cliente do Tráfego", phone: "5592991194079", lastMessage: "oi", instanceRef: "env-default" },
  { ...base, id: "c2", contactId: "k2", name: "Cliente Outro Tráfego", phone: "5597991386218", lastMessage: "bom dia", instanceRef: "env-default" },
  { ...base, id: "c3", contactId: "k3", name: "Cliente da Karrer", phone: "5592988880000", lastMessage: "Olá", instanceRef: "4582caa4-89a2-41b5-a339-38c761f827d4" },
];

test("conversas: filtros Tráfego e Karrer e menu de ordenação", async ({ page }) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/conversations") body = { conversations, hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/chat/zapi-channels") body = { channels: [{ instanceRef: "env-default", label: "Tráfego", name: "Tráfego" }, { instanceRef: "4582caa4-89a2-41b5-a339-38c761f827d4", label: "Karrer", name: "Número do escritório" }] };
    else if (url.pathname === "/api/chat/attendants") body = { attendants: [] };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  const rows = page.locator(".conversation-list .conversation-row");
  await expect(rows).toHaveCount(3);

  await page.getByRole("button", { name: "Tráfego", exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Cliente da Karrer" })).toHaveCount(0);

  await page.getByRole("button", { name: "Karrer", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Cliente da Karrer");

  // Clicar de novo no filtro ativo volta a mostrar todas.
  await page.getByRole("button", { name: "Karrer", exact: true }).click();
  await expect(rows).toHaveCount(3);

  await page.getByRole("button", { name: "Ordenar" }).click();
  await expect(page.getByRole("option", { name: "Maior espera" })).toBeVisible();
  await page.waitForTimeout(400); // deixa a seta terminar de girar
  if (test.info().project.name === "desktop") await page.screenshot({ path: `tmp/chat-channel-filter-${process.env.UI_THEME ?? "dark"}.png` });
  await page.getByRole("option", { name: "Maior espera" }).click();
  await expect(page.getByRole("button", { name: "Ordenar" })).toContainText("Maior espera");
});
