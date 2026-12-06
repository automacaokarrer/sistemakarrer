import { expect, test } from "@playwright/test";

test("controladoria: aba Fases dos clientes filtra por fase e abre a linha do tempo", async ({ page }, info) => {
  const base = (id: string, name: string, phase: string, dates: Record<string, string>, extra: Record<string, unknown> = {}) => ({ conversationId: "c" + id, contactId: "k" + id, name, phone: "559299111000" + id, origin: "traffic", lost: false, phase, since: dates[phase] ?? null, dates, contracts: 0, processes: 0, attendant: "Atendente Teste", filingOwner: null, ...extra });
  const clients = [
    base("1", "Cliente Assinado", "legal", { entry: "2026-11-01T12:00:00Z", contract_signed: "2026-11-05T12:00:00Z", legal: "2026-11-05T12:00:00Z" }, { contracts: 2, filingOwner: "Advogado Teste" }),
    base("2", "Cliente Novo", "entry", { entry: "2026-11-20T12:00:00Z" }, { origin: "karrer" }),
    base("3", "Cliente Perdido", "service", { entry: "2026-11-02T12:00:00Z", service: "2026-11-03T12:00:00Z" }, { lost: true }),
  ];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); sessionStorage.setItem("karrer.controladoria.tab", "fases"); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true, publications: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/controladoria/client-phases") body = { clients };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=controladoria");
  const panel = page.locator(".phases");
  const karrer = panel.getByRole("region", { name: "Clientes Karrer" });
  const traffic = panel.getByRole("region", { name: "Clientes Tráfego" });
  await expect(traffic.locator(".phases-list li")).toHaveCount(1);
  await expect(karrer.locator(".phases-list li")).toHaveCount(1);
  await expect(traffic.locator(".phases-list li")).toContainText("2 contratos");
  await expect(panel.getByRole("region", { name: "Desempenho Tráfego" })).toContainText("contratos assinados");
  await expect(panel.locator(".phases-chart")).toHaveCount(2);
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${info.project.name}-ctrl-phases-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
  await panel.locator(".phases-step", { hasText: "No Jurídico" }).click();
  await expect(panel.locator(".phases-list li")).toHaveCount(1);
  // A busca acha o cliente mesmo com outro filtro de fase ativo, inclusive os perdidos.
  await panel.getByLabel("Buscar cliente").fill("perdido cliente");
  await expect(panel.locator(".phases-list li")).toContainText("Cliente Perdido");
  await panel.getByLabel("Buscar cliente").fill("");
  await panel.locator(".phases-step", { hasText: "Todos no funil" }).click();
  await panel.getByLabel("Mês", { exact: true }).selectOption("11");
  await panel.getByLabel("Dia", { exact: true }).selectOption("20");
  await expect(panel.locator(".phases-list li")).toHaveCount(1);
  await expect(panel.locator(".phases-list li")).toContainText("Cliente Novo");
  await panel.getByRole("button", { name: "Limpar período" }).click();
  await panel.locator(".phases-list button", { hasText: "Cliente Assinado" }).click();
  await expect(page.locator(".lgl-journey header")).toContainText("Protocolar o processo");
});
