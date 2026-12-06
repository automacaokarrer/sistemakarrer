import { expect, test, type Page } from "@playwright/test";

const now = new Date().toISOString();
const instances = [
  { id: "env-default", name: "Instância principal", instanceId: "3D5C8A8B91F0", enabled: true, isDefault: true, connected: true, smartphoneConnected: true, phone: "5592991234567", lastStatusCode: 200, lastCheckedAt: now, lastError: null, createdAt: null, updatedAt: null, webhookUrl: null, managed: false },
  { id: "i2", name: "Número do escritório · Karrer", instanceId: "ABC1234567", enabled: true, isDefault: false, connected: false, smartphoneConnected: false, phone: null, lastStatusCode: 200, lastCheckedAt: now, lastError: "Smartphone desconectado da internet.", createdAt: now, updatedAt: now, webhookUrl: "https://crmkarrer.com.br/api/webhooks/zapi-hub/i2/chave-secreta-123", managed: true },
];
const events = [
  { id: "e1", source: "zapi", eventType: "zapi.message.received", instanceRef: "env-default", status: "success", detail: "Mensagem recebida de 5592999999999", createdAt: now },
  { id: "e2", source: "api-hub", eventType: "api-hub.instance.status", instanceRef: "i2", status: "error", detail: "Smartphone desconectado da internet.", createdAt: now },
  { id: "e3", source: "api-hub", eventType: "api-hub.secret.save", instanceRef: null, status: "info", detail: null, createdAt: now },
];
const secret = (name: string, label: string, integration: string, configured = true) => ({ name, integration, label, description: "", configured, critical: false, editable: true, source: configured ? "database" : "missing", maskedValue: configured ? "•••••••••••1234" : null, databaseVerified: true, verifiedAt: null, whereToGet: "Painel do serviço → Chaves de API.", usedFor: `Usado pelo sistema para ${label.toLowerCase()}.`, guide: { link: { label: "Abrir o Resend", url: "https://resend.com/api-keys" }, format: "Começa com re_ seguido de letras e números.", steps: ["Entre em resend.com.", "Abra API Keys e crie uma chave."], verify: "Convide um usuário de teste.", risk: "Sem a chave o sistema não envia e-mails." } });
const secrets = [secret("OPENAI_API_KEY", "Chave da API", "OpenAI"), secret("RESEND_API_KEY", "Chave do Resend", "Resend", false), secret("GOOGLE_CLIENT_ID", "Client ID", "Google")];

async function open(page: Page, tab: string) {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/api-hub/summary") body = { instances, metrics: { total: 169, success: 160, errors: 9 }, events, secrets };
    else if (url.pathname === "/api/api-hub/events") body = { events, page: 1, pageSize: 6, total: 3, totalPages: 1 };
    else if (url.pathname.endsWith("/status")) body = { ok: true, statusCode: 200, connected: true, smartphoneConnected: true, phone: "559200000000" };
    else if (url.pathname === "/api/mcp/connections") body = { serverUrl: "https://crmkarrer.com.br/mcp", isAdmin: true, connections: [{ id: "m1", userId: "admin-1", userName: "Ana Karrer", clientName: "Claude", createdAt: now, lastUsedAt: now, allowActions: true, mine: true }] };
    else if (url.pathname === "/api/contestation-claude" || url.pathname === "/api/initial-claude") body = { configured: true, updatedAt: now, today: 0 };
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=api-hub");
  await page.locator(".api-hub-tabs").getByRole("button", { name: tab, exact: true }).click();
}

for (const tab of ["Diagnóstico", "Monitor", "Secrets", "Webhooks", "Docs", "MCP"]) {
  test(`API Hub premium: ${tab} em Montserrat, sem estouro lateral`, async ({ page }, testInfo) => {
    await open(page, tab);
    await expect(page.locator(".api-hub-panel, .api-hub-monitor-toolbar").first()).toBeVisible();
    const family = await page.locator(".api-hub-panel h2, .api-hub-monitor-toolbar h2").first().evaluate((node) => getComputedStyle(node).fontFamily);
    expect(family).toContain("Montserrat");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/ah-${tab}-${testInfo.project.name}-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
  });
}

test("API Hub: cada cartão de secret traz o guia de como obter e como trocar", async ({ page }) => {
  await open(page, "Secrets");
  const card = page.locator(".api-hub-secret-card", { hasText: "Chave do Resend" });
  const guide = card.locator("details.api-hub-guide");
  await expect(guide).not.toHaveAttribute("open", "");
  await guide.locator("summary").click();
  await expect(guide).toContainText("Onde conseguir");
  await expect(guide).toContainText("Entre em resend.com.");
  await expect(guide).toContainText("Como trocar");
  await expect(guide).toContainText("Alterar valor");
  await expect(guide).toContainText("Se ficar errado");
  await expect(guide.getByRole("link", { name: "Abrir o Resend" })).toHaveAttribute("href", "https://resend.com/api-keys");
  // Cartões das tarefas do Claude também explicam onde pegar a Fire URL e o token.
  await page.getByRole("tab", { name: /Claude · Tarefas/ }).click();
  const task = page.getByRole("form", { name: "Claude · Contestação" });
  await task.locator("summary").click();
  await expect(task).toContainText("gatilho API");
  await expect(task).toContainText("ele só aparece uma vez");
});
