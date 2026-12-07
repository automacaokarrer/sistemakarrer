import { expect, test, type Page } from "@playwright/test";

const now = new Date().toISOString();
const perms = { chat: true, leads: true, clients: true, publications: true, settings: true, agenda: true, tasks: true, processes: true, legal: true, accessory: true, drive: true };
const owner = { id: "owner-1", name: "Thiago (principal)", email: "thiago@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Administrador", permissions: perms };
const karine = { id: "kar-1", name: "Dra. Kariny", email: "kariny@karrer.test", role: "admin", isOwner: false, avatarUrl: null, professionalRole: "Advogada", permissions: perms };
const attendant = { id: "att-1", name: "Atendente", email: "att@karrer.test", role: "attendant", isOwner: false, avatarUrl: null, professionalRole: "Atendimento", permissions: { ...perms, settings: false, publications: false, processes: false, legal: false, accessory: false, drive: false } };
const managed = (user: typeof owner, extra: Record<string, unknown> = {}) => ({ ...user, active: true, emailVerified: true, instagram: null, online: true, lastSeenAt: now, createdAt: now, ...extra });
const instances = [
  { id: "env-default", name: "Instância principal", instanceId: "3D5C8A8B91F0", enabled: true, isDefault: true, connected: true, smartphoneConnected: true, phone: "5592991234567", lastStatusCode: 200, lastCheckedAt: now, lastError: null, createdAt: null, updatedAt: null, webhookUrl: null, managed: false },
  { id: "i2", name: "Número do escritório · Karrer", instanceId: "", enabled: true, isDefault: false, connected: false, smartphoneConnected: false, phone: null, lastStatusCode: 200, lastCheckedAt: now, lastError: "Smartphone desconectado da internet.", createdAt: now, updatedAt: now, webhookUrl: null, managed: true },
];

async function boot(page: Page, user: typeof owner | typeof karine | typeof attendant, theme: "dark" | "light" = "dark") {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const calls: string[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; const method = route.request().method();
    calls.push(`${method} ${p}`);
    let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/api-hub/summary") body = user.isOwner ? { instances, metrics: { total: 288, success: 280, errors: 8 }, events: [], secrets: [] } : { instances: instances.map((item) => ({ ...item, instanceId: "", webhookUrl: null })), metrics: { total: 0, success: 0, errors: 0 }, events: [], secrets: [] };
    else if (p.endsWith("/status") && p.includes("/api-hub/")) body = p.includes("/i2/") ? { ok: true, statusCode: 200, connected: false, smartphoneConnected: false, phone: null } : { ok: true, statusCode: 200, connected: true, smartphoneConnected: true, phone: "5592991234567" };
    else if (p === "/api/settings/users") body = { users: [managed(owner), managed(karine), managed(attendant, { online: false, lastSeenAt: null })] };
    else if (p === "/api/settings/maintenance") body = { maintenance: { active: false, updatedAt: now, updatedBy: null } };
    else if (p === "/api/settings/zapi-health") body = { ok: true, checkedAt: now, connected: true, smartphoneConnected: true, statusCode: 200, errorCode: null, last24h: { requests: 412, accepted: 405, failures: 5, timeouts: 2 }, byOperation: { send_text: { requests: 300, accepted: 296, failures: 4, timeouts: 0 }, send_image: { requests: 112, accepted: 109, failures: 1, timeouts: 2 } } };
    else if (p === "/api/settings/activity") body = { users: [], sessions: [], daily: [] };
    else if (p === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (p === "/api/processes/alerts") body = { alerts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  return calls;
}

test("administradora que NÃO é a principal: sem Configurações e sem Atividade da equipe; API Hub só com os números", async ({ page }, info) => {
  const calls = await boot(page, karine);
  await page.goto("/?view=api-hub");
  await expect(page.getByRole("heading", { name: "API Hub" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Instâncias conectadas" })).toBeVisible();
  // só os números: sem abas, sem Nova instância, sem Secrets/Créditos/MCP, sem ações de gestão
  await expect(page.locator(".api-hub-tabs")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nova instância" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Secrets" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editar" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Desconectar" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Importar histórico" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Verificar" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Reconectar|Conectar/ }).first()).toBeVisible(); // QR Code para reconectar
  await expect(page.locator(".api-hub-instance-card").first()).not.toContainText("ID:");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/oa-limited-${info.project.name}.png`, fullPage: true });
  // o menu não oferece Configurações nem Atividade da equipe
  await expect(page.getByRole("button", { name: "Configurações" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Atividade da equipe" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "API Hub" })).toBeVisible();
  // e abrir pelo endereço também não leva às páginas
  await page.goto("/?view=settings");
  await expect(page.getByRole("heading", { name: "Configurações" })).toHaveCount(0);
  await page.goto("/?view=activity");
  await expect(page.locator(".settings-page")).toHaveCount(0);
  expect(calls.some((call) => call === "GET /api/settings/users")).toBe(false);
  expect(calls.some((call) => call === "GET /api/api-hub/events")).toBe(false);
});

test("atendente comum vê o API Hub só com os números e nunca Configurações", async ({ page }) => {
  await boot(page, attendant);
  await page.goto("/?view=api-hub");
  await expect(page.getByRole("heading", { name: "Instâncias conectadas" })).toBeVisible();
  await expect(page.locator(".api-hub-tabs")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Configurações" })).toHaveCount(0);
});

for (const theme of ["dark", "light"] as const) {
  test(`administrador principal (${theme}): Configurações completas e API Hub com todas as abas`, async ({ page }, info) => {
    await boot(page, owner, theme);
    await page.goto("/?view=api-hub");
    await expect(page.locator(".api-hub-tabs").getByRole("button", { name: "Secrets" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Nova instância" })).toBeVisible();
    await page.goto("/?view=settings");
    await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();
    await expect(page.locator(".users-card")).toContainText("Dra. Kariny");
    await expect(page.getByRole("button", { name: "Atividade da equipe" })).toBeVisible();
    if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/oa-settings-${theme}-${info.project.name}.png`, fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("agentes liberados para todo o escritório: atendente sem permissão jurídica abre a Inicial e vê o limite, sem campos de tarefa do Claude", async ({ page }) => {
  await boot(page, attendant);
  await page.route("**/api/initial-cases", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ cases: [] }) }));
  await page.route("**/api/generation-quota", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ period: "2026-12", limit: 150, used: 12, usedMonthly: 12, usedCreditMonth: 0, monthlyRemaining: 138, creditBalance: 0, remaining: 138, blocked: false, low: false, order: null, pix: null }) }));
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Inicial de venda casada" })).toBeVisible();
  await expect(page.getByLabel("Fire URL")).toHaveCount(0);
  await expect(page.getByLabel("Token da tarefa")).toHaveCount(0);
});
