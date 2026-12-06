import { expect, test } from "@playwright/test";

for (const theme of ["dark", "light"] as const) {
  test(`aba MCP (${theme}): endereço, passos do Claude/Codex, conexões por usuário e revogação`, async ({ page }, info) => {
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
    let connections = [
      { id: "g1", userId: "admin-1", userName: "Ana Karrer", clientName: "Claude", createdAt: "2026-11-22T14:00:00Z", lastUsedAt: "2026-11-22T18:00:00Z", allowActions: false, mine: true },
      { id: "g2", userId: "u2", userName: "Dra. Kariny", clientName: "Codex", createdAt: "2026-11-22T15:00:00Z", lastUsedAt: null, allowActions: true, mine: false },
    ];
    const revoked: string[] = [];
    page.on("dialog", (dialog) => void dialog.accept());
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/api-hub/summary") body = { instances: [], metrics: { total: 0, success: 0, errors: 0 }, events: [], secrets: [] };
      else if (p === "/api/api-hub/events") body = { events: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 } };
      else if (p === "/api/mcp/connections" && route.request().method() === "GET") body = { serverUrl: "https://crmkarrer.com.br/mcp", connections, isAdmin: true };
      else if (/\/api\/mcp\/connections\/[^/]+\/revoke$/.test(p)) { const id = p.split("/").at(-2)!; revoked.push(id); connections = connections.filter((item) => item.id !== id); }
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto("/?view=api-hub");
    await page.getByRole("button", { name: "MCP", exact: true }).click();
    await expect(page.getByRole("heading", { name: "MCP — conectar Claude e Codex" })).toBeVisible();
    await expect(page.locator(".mcp-url-row code")).toHaveText("https://crmkarrer.com.br/mcp");
    await expect(page.getByText("codex mcp login karrer")).toBeVisible();
    await expect(page.locator(".mcp-connections li")).toHaveCount(2);
    await expect(page.locator(".mcp-connections li").nth(1)).toContainText("Dra. Kariny");
    await expect(page.getByText("enviar_relatorio_whatsapp").first()).toBeVisible();
    if (info.project.name === "desktop") await page.screenshot({ path: `tmp/mcp-tab-${theme}.png`, fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.locator(".mcp-connections li").nth(1).getByRole("button", { name: "Revogar" }).click();
    await expect(page.locator(".mcp-connections li")).toHaveCount(1);
    expect(revoked).toEqual(["g2"]);
  });
}
