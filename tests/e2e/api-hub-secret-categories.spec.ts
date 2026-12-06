import { expect, test } from "@playwright/test";

const secret = (name: string, label: string, integration: string, extra: Record<string, unknown> = {}) => ({
  name, integration, label, description: "", configured: true, critical: false, editable: true, source: "database", maskedValue: "•••••••••••1234",
  databaseVerified: true, verifiedAt: null, whereToGet: "Painel do serviço → Chaves de API.", usedFor: `Usado pelo sistema para ${label.toLowerCase()}.`, ...extra,
});
const secrets = [
  secret("ZAPI_INSTANCE_ID", "ID da instância", "Z-API · Instância Tráfego"),
  secret("ZAPI_INSTANCE_TOKEN", "Token da instância", "Z-API · Instância Tráfego", { critical: true }),
  secret("ZAPI_CLIENT_TOKEN", "Client-Token", "Z-API · Conta"),
  secret("GOOGLE_CLIENT_ID", "Client ID", "Google"),
  secret("GOOGLE_CLIENT_SECRET", "Client Secret", "Google", { critical: true }),
  secret("OPENAI_API_KEY", "Chave da API", "OpenAI", { source: "env" }),
  secret("RESEND_API_KEY", "Chave do Resend", "Resend"),
  secret("KARINY_WHATSAPP_PHONE", "WhatsApp Kariny", "WhatsApp"),
  secret("ADMIN_WHATSAPP_PHONE", "WhatsApp do Administrador", "WhatsApp", { configured: false, source: "missing", maskedValue: null }),
  secret("WEBSHARE_USER", "Usuário", "Webshare"),
];
const instances = [{ id: "i2", name: "Karrer", instanceId: "ABC123", managed: true, connected: true, smartphoneConnected: true, phone: "559200000000", lastCheckedAt: null, lastStatusCode: 200, lastError: null, webhookUrl: null }];

test("API Hub: secrets por categoria, com busca e filtro de pendentes", async ({ page }) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/api-hub/summary") body = { instances, metrics: { total: 0, success: 0, errors: 0 }, events: [], secrets };
    else if (url.pathname.endsWith("/status")) body = { ok: true, statusCode: 200, connected: true, smartphoneConnected: true, phone: "559200000000" };
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=api-hub");
  await page.getByRole("button", { name: "Secrets" }).click();

  await page.waitForTimeout(1500);
  await page.screenshot({ path: "tmp/dbg-mobile.png" });
  const cats = page.locator(".api-hub-cat");
  await expect(cats).toHaveCount(11); // Todas + 7 integrações + instâncias gerenciadas + Integrações cadastráveis + tarefas do Claude
  // Abre direto na primeira categoria com pendência (WhatsApp), só com os cartões dela.
  await expect(page.locator(".api-hub-cat.active")).toContainText("WhatsApp");
  await expect(page.locator(".api-hub-secret-card")).toHaveCount(2);

  // Clicar numa categoria mostra só os secrets dela.
  await page.locator(".api-hub-cat", { hasText: "Google" }).click();
  await expect(page.locator(".api-hub-secret-card")).toHaveCount(2);
  await expect(page.locator(".api-hub-secret-card").first()).toContainText("Client");

  // Busca atravessa as categorias.
  await page.getByLabel("Buscar secret").fill("openai");
  await expect(page.locator(".api-hub-secret-card")).toHaveCount(1);
  await page.getByLabel("Buscar secret").fill("zzz-nada");
  await expect(page.getByText("Nada encontrado para essa busca.")).toBeVisible();
  await page.getByLabel("Buscar secret").fill("");

  // Só pendentes.
  await page.getByRole("button", { name: /Só pendentes/ }).click();
  await expect(page.locator(".api-hub-secret-card")).toHaveCount(1);
  await page.getByRole("button", { name: /Só pendentes/ }).click();

  // Todas + instâncias gerenciadas.
  await page.locator(".api-hub-cat", { hasText: "Todas" }).click();
  await expect(page.locator(".api-hub-secret-card")).toHaveCount(secrets.length + 1);
  await page.locator(".api-hub-cat", { hasText: "Outras instâncias" }).click();
  await expect(page.locator(".api-hub-secret-card")).toHaveCount(1);

  if (test.info().project.name === "desktop") await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator(".api-hub-cat", { hasText: "Google" }).click();
  await page.locator(".api-hub-page").screenshot({ path: `tmp/api-hub-categories-${test.info().project.name}-${process.env.UI_THEME ?? "dark"}.png` });
});
