import { expect, test } from "@playwright/test";

const secret = (name: string, label: string, extra: Record<string, unknown> = {}) => ({
  name, integration: "WhatsApp", label, description: "", configured: true, critical: false, editable: true, source: "database", maskedValue: "•••••••••••6874",
  databaseVerified: true, verifiedAt: null,
  whereToGet: "Mesmo formato internacional só dígitos.", usedFor: "Destino do relatório diário das 17h, do relatório de contratos das 16h (e resumo semanal de sexta) + alerta imediato toda vez que uma intimação criminal nova é capturada no DJEN.", ...extra,
});
const secrets = [
  secret("THIAGO_WHATSAPP_PHONE", "WhatsApp Thiago", { source: "env", usedFor: "Segundo destinatário do relatório diário automático." }),
  secret("KARINY_WHATSAPP_PHONE", "WhatsApp Dra. Kariny", { maskedValue: "•••••••••••6544" }),
  secret("ADMIN_WHATSAPP_PHONE", "WhatsApp do Administrador", { configured: false, source: "missing", maskedValue: null, usedFor: "Destino (junto com a Dra. Kariny e o Dr. Alysson) do relatório das 8h (Manaus): intimações que chegaram, processos e prazos." }),
  secret("ALYSSON_WHATSAPP_PHONE", "WhatsApp Dr. Alysson", { maskedValue: "•••••••••••9399" }),
];

test("API Hub: cards de secrets alinhados (botões na mesma linha, rodapé na mesma altura)", async ({ page }) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/api-hub/summary") body = { instances: [], metrics: { total: 0, success: 0, errors: 0 }, events: [], secrets };
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=api-hub");
  await page.getByRole("button", { name: "Secrets" }).click();
  const cards = page.locator(".api-hub-secret-card");
  await expect(cards).toHaveCount(4);
  await cards.first().scrollIntoViewIfNeeded();

  // Botões olho/copiar lado a lado (mesma linha), não empilhados.
  const eye = cards.first().getByRole("button", { name: /Revelar valor/ });
  const copy = cards.first().getByRole("button", { name: "Copiar valor" });
  const eyeBox = await eye.boundingBox();
  const copyBox = await copy.boundingBox();
  expect(Math.abs((eyeBox?.y ?? 0) - (copyBox?.y ?? 99))).toBeLessThan(2);
  // Cartões da mesma linha têm a mesma altura.
  const heights = await cards.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)));
  if (test.info().project.name === "desktop") { expect(heights[0]).toBe(heights[1]); expect(heights[2]).toBe(heights[3]); }
  // Cartão sem valor: abrir o campo de digitação ocupa a largura toda.
  const input = cards.nth(2).locator("input");
  if (await input.count()) { const w = await input.evaluate((node) => node.closest(".api-hub-secret-input")!.getBoundingClientRect().width); const cw = await cards.nth(2).evaluate((node) => node.getBoundingClientRect().width); expect(w).toBeGreaterThan(cw * 0.8); }
  if (test.info().project.name === "desktop") {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(".api-hub-secret-grid").first().scrollIntoViewIfNeeded();
    await page.locator(".api-hub-secret-grid").first().screenshot({ path: `tmp/api-hub-cards-${process.env.UI_THEME ?? "dark"}.png` });
  }
});

test("API Hub: cartão do GitHub testa o acesso ao repositório e o topo mostra os números", async ({ page }, info) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  const github = { ...secret("GITHUB_TOKEN", "Token de acesso (repositório do sistema)"), integration: "GitHub", maskedValue: "github_pat_•••••••1a2b", usedFor: "Conferir pelo API Hub se o token abre o repositório." };
  let tested = 0;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/api-hub/summary") body = { instances: [], metrics: { total: 120, success: 118, errors: 2 }, events: [], secrets: [...secrets, github] };
    else if (url.pathname === "/api/api-hub/secrets/GITHUB_TOKEN/test") { tested += 1; body = { ok: true, login: "automacaokarrer", repository: "automacaokarrer/sistemakarrer", private: true, defaultBranch: "main", canPush: true, reason: null }; }
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=api-hub");
  await expect(page.locator(".api-hub-hero-stats")).toContainText("4/5 secrets prontos");
  await expect(page.locator(".api-hub-hero-stats")).toContainText("120 eventos");
  await page.locator(".api-hub-tabs").getByRole("button", { name: "Secrets" }).click();
  await page.locator(".api-hub-cat", { hasText: "GitHub" }).click();
  const card = page.locator(".api-hub-secret-card", { hasText: "GITHUB_TOKEN" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Testar acesso ao repositório" }).click();
  await expect(card.locator(".api-hub-github-test")).toContainText("Acesso de escrita a automacaokarrer/sistemakarrer");
  expect(tested).toBe(1);
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/ah-github-${info.project.name}-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
});
