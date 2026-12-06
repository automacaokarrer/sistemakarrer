import { expect, test } from "@playwright/test";

test("indicador de carregamento: segue o tema, fica no canto inferior e não cobre o cabeçalho", async ({ page }, testInfo) => {
  const theme = process.env.UI_THEME ?? "dark";
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/conversations") { await new Promise((resolve) => setTimeout(resolve, 3500)); body = { conversations: [], hasMore: false, nextCursor: null }; }
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  const loader = page.getByRole("status").filter({ hasText: "Carregando atendimento" });
  await expect(loader).toBeVisible();
  await page.waitForTimeout(600); // passa o atraso de entrada
  const look = await loader.evaluate((node) => {
    const style = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    return { background: style.backgroundColor, color: style.color, bottomGap: window.innerHeight - box.bottom, top: box.top, height: box.height, pointer: style.pointerEvents };
  });
  const channels = (value: string) => {
    const numbers = (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    return value.startsWith("color(") ? numbers.map((item) => item * 255) : numbers; // color-mix volta em 0 a 1
  };
  const luminance = ([r, g, b]: number[]) => (0.299 * r + 0.587 * g + 0.114 * b);
  if (theme === "dark") expect(luminance(channels(look.background))).toBeLessThan(90); // nada de cartão branco no escuro
  else expect(luminance(channels(look.background))).toBeGreaterThan(200);
  expect(Math.abs(luminance(channels(look.color)) - luminance(channels(look.background)))).toBeGreaterThan(120); // texto legível
  expect(look.top).toBeGreaterThan(200); // longe dos botões do cabeçalho
  expect(look.height).toBeLessThan(60);
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/loader-${testInfo.project.name}-${theme}.png` });
  await expect(loader).toBeHidden({ timeout: 10_000 });
});
