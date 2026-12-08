import { expect, test, type Page } from "@playwright/test";

const now = new Date().toISOString();
const perms = { chat: true, leads: true, clients: true, publications: true, settings: true, agenda: true, tasks: true, processes: true, legal: true, accessory: true, drive: true, contracts: true, controladoria: true, agents: true };
const owner = { id: "owner-1", name: "Thiago (principal)", email: "thiago@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Administrador", permissions: perms, apiHubModules: [] as string[], publicationsAll: true };
const karine = { id: "kar-1", name: "Dra. Kariny", email: "kariny@karrer.test", role: "admin", isOwner: false, avatarUrl: null, professionalRole: "Advogada", permissions: perms, apiHubModules: ["conexoes"] as string[], publicationsAll: true };
const attendant = { id: "att-1", name: "Atendente", email: "att@karrer.test", role: "attendant", isOwner: false, avatarUrl: null, professionalRole: "Atendimento", permissions: { ...perms, settings: false, publications: false, processes: false, legal: false, accessory: false, drive: false, controladoria: false }, apiHubModules: ["conexoes"] as string[], publicationsAll: false };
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
    else if (p === "/api/settings/users") body = { users: [managed(owner), managed(karine), managed(attendant, { online: false, lastSeenAt: null, avatarUrl: "/avatar-test.png", permissions: { ...attendant.permissions, publications: true } }), managed({ ...attendant, id: "new-1", name: "Convidada Nova", email: "nova@karrer.test" } as typeof owner, { emailVerified: false, online: false, lastSeenAt: null })] };
    else if (p === "/api/settings/users/new-1/resend-invite") body = { ok: true, email: "nova@karrer.test" };
    else if (p === "/api/settings/users/att-1/access") body = { ok: true };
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

test("Agentes ligado para a atendente: abre a Inicial e vê o limite, sem campos de tarefa do Claude", async ({ page }) => {
  await boot(page, attendant);
  await page.route("**/api/initial-cases", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ cases: [] }) }));
  await page.route("**/api/generation-quota", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ period: "2026-12", limit: 150, used: 12, usedMonthly: 12, usedCreditMonth: 0, monthlyRemaining: 138, creditBalance: 0, remaining: 138, blocked: false, low: false, order: null, pix: null }) }));
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Inicial de venda casada" })).toBeVisible();
  await expect(page.getByLabel("Fire URL")).toHaveCount(0);
  await expect(page.getByLabel("Token da tarefa")).toHaveCount(0);
});

test("página desligada some do menu e não abre pelo endereço (Agentes, Controladoria, Contratos)", async ({ page }) => {
  const blocked = { ...attendant, permissions: { ...attendant.permissions, agents: false, controladoria: false, contracts: false } };
  await boot(page, blocked as typeof attendant);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Bem-vindo" })).toBeVisible();
  for (const name of ["Agentes", "Controladoria", "Contratos"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await page.goto("/?view=agents");
  await expect(page.getByRole("heading", { name: "Inicial de venda casada" })).toHaveCount(0);
  await page.goto("/?view=contracts");
  await expect(page.locator(".contracts-page")).toHaveCount(0);
});

for (const theme of ["dark", "light"] as const) {
  test(`central do administrador (${theme}): cards com foto retangular, páginas por usuário, convite e edição só do principal`, async ({ page }, info) => {
    await page.route("**/avatar-test.png", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#4a6"/></svg>' }));
    const calls = await boot(page, owner, theme);
    const sent: Array<Record<string, unknown>> = [];
    page.on("request", (request) => { if (request.url().includes("/api/settings/users/att-1/access")) sent.push(request.postDataJSON() as Record<string, unknown>); });
    await page.goto("/?view=settings");
    const card = page.locator(".um-card", { hasText: "Atendente" });
    await expect(card).toBeVisible();
    // foto retangular encaixada (mais alta que larga, cantos arredondados, sem 50%)
    const photo = await card.locator(".um-photo").evaluate((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, radius: getComputedStyle(el).borderTopLeftRadius }; });
    expect(photo.h).toBeGreaterThan(photo.w);
    expect(photo.radius).not.toContain("%");
    expect(parseFloat(photo.radius)).toBeLessThan(20);
    const img = await card.locator(".um-photo img").evaluate((el) => getComputedStyle(el).objectFit);
    expect(img).toBe("cover");
    await expect(card.locator(".um-pages-head")).toContainText("de 13");
    await expect(page.locator(".um-card", { hasText: "Thiago (principal)" }).locator(".um-photo > span")).toHaveText("TP");
    // Master tem tudo; a Mestre mostra o que está liberado e pode ser editada.
    await expect(page.locator(".um-card", { hasText: "Thiago (principal)" }).locator(".um-pages-head")).toContainText("Acesso total");
    await expect(page.locator(".um-card", { hasText: "Thiago (principal)" }).locator(".um-role")).toHaveText("Master");
    await expect(page.locator(".um-card", { hasText: "Dra. Kariny" }).locator(".um-role")).toHaveText("Mestre");
    await expect(page.locator(".um-card", { hasText: "Dra. Kariny" }).locator(".um-pages-head")).toContainText("13 de 13");
    await expect(page.locator(".um-card", { hasText: "Dra. Kariny" }).getByRole("button", { name: "Gerenciar acesso" })).toBeVisible();
    if (process.env.CAPTURE_UI) await page.locator(".um-central").screenshot({ path: `tmp/um-central-${theme}-${info.project.name}.png` });
    // central do usuário: interruptores das páginas novas e gravação no banco
    await card.getByRole("button", { name: "Gerenciar acesso" }).click();
    const modal = page.locator(".user-permissions-modal");
    await expect(modal.locator(".um-modal-admin")).toBeVisible();
    for (const label of ["Contratos", "Controladoria", "Agentes", "Intimações", "Processos Assessoria"]) await expect(modal.getByRole("switch", { name: new RegExp(`Permissão ${label} de Atendente`) }).or(modal.getByLabel(`Permissão ${label} de Atendente`))).toHaveCount(1);
    await modal.getByLabel("Permissão Agentes de Atendente").click({ force: true });
    if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/um-modal-${theme}-${info.project.name}.png`, fullPage: true });
    await modal.getByRole("button", { name: "Salvar permissões" }).click();
    await expect.poll(() => sent.length).toBeGreaterThan(0);
    expect((sent.at(-1)!.permissions as Record<string, boolean>).agents).toBe(false);
    await page.keyboard.press("Escape");
    // convite pendente: reenviar
    const pending = page.locator(".um-card", { hasText: "Convidada Nova" });
    await expect(pending).toContainText("Convite pendente");
    await pending.getByRole("button", { name: "Reenviar convite para Convidada Nova" }).click();
    await page.getByRole("button", { name: "Reenviar convite" }).last().click();
    await expect.poll(() => calls.includes("POST /api/settings/users/new-1/resend-invite")).toBe(true);
    // convidar usuário novo
    await expect(page.getByRole("button", { name: "Convidar usuário" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("API Hub por módulo: com só Monitor, a pessoa vê só a aba Monitor; sem módulo, o API Hub some do menu", async ({ page }) => {
  await boot(page, { ...attendant, apiHubModules: ["monitor"] } as typeof attendant);
  await page.route("**/api/api-hub/events**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ events: [], page: 1, pageSize: 20, total: 0, totalPages: 1 }) }));
  await page.goto("/?view=api-hub");
  const tabs = page.locator(".api-hub-tabs");
  await expect(tabs.getByRole("button", { name: "Monitor" })).toBeVisible();
  for (const name of ["Diagnóstico", "Secrets", "Webhooks", "Créditos", "MCP", "Conexões"]) await expect(tabs.getByRole("button", { name })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nova instância" })).toHaveCount(0);
});

test("API Hub some do menu de quem não tem nenhum módulo", async ({ page }) => {
  await boot(page, { ...attendant, apiHubModules: [] } as typeof attendant);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Bem-vindo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "API Hub" })).toHaveCount(0);
});

test("central: cobertura das intimações e módulos do API Hub gravam juntos; faixa do modal alinhada; Z-API em português", async ({ page }, info) => {
  const calls = await boot(page, owner);
  const sent: Array<Record<string, unknown>> = [];
  page.on("request", (request) => { if (request.url().includes("/api/settings/users/att-1/access")) sent.push(request.postDataJSON() as Record<string, unknown>); });
  await page.goto("/?view=settings");
  // Z-API: nomes e explicações em português
  const zapi = page.locator(".zh-card");
  await expect(zapi).toContainText("Enviar texto");
  await expect(zapi).toContainText("Mensagens de texto enviadas pelo CRM");
  await zapi.getByRole("button", { name: /Enviar texto: ver as últimas chamadas/ }).click();
  await expect(zapi.locator(".zh-recent")).toBeVisible();
  const card = page.locator(".um-card", { hasText: "Atendente" });
  await expect(card.locator(".um-scope")).toHaveText("Intimações com tarefa");
  await expect(card.locator(".um-apihub")).toContainText("1 de 9 módulos");
  await card.getByRole("button", { name: "Gerenciar acesso" }).click();
  const modal = page.locator(".user-permissions-modal");
  // faixa: três colunas com a mesma altura de controle
  const heights = await modal.locator(".um-modal-cell").evaluateAll((cells) => cells.map((cell) => Math.round((cell.lastElementChild as HTMLElement).getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
  const tops = await modal.locator(".um-modal-cell").evaluateAll((cells) => cells.map((cell) => Math.round((cell.lastElementChild as HTMLElement).getBoundingClientRect().top)));
  if (info.project.name === "desktop") expect(new Set(tops).size).toBe(1);
  await modal.getByLabel("Ver todas as intimações: Atendente").click({ force: true });
  await modal.getByLabel("API Hub Monitor de Atendente").click({ force: true });
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/um-modal-v2-${info.project.name}.png`, fullPage: true });
  await modal.getByRole("button", { name: "Salvar permissões" }).click();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(sent.at(-1)).toMatchObject({ publicationsAll: true, apiHubModules: ["conexoes", "monitor"] });
  expect(calls.filter((call) => call.startsWith("PATCH")).length).toBeGreaterThan(0);
});

test("Master desliga páginas da Mestre pela central e ninguém mexe no Master", async ({ page }) => {
  const calls = await boot(page, owner);
  const sent: Array<Record<string, unknown>> = [];
  page.on("request", (request) => { if (request.url().includes("/api/settings/users/kar-1/access")) sent.push(request.postDataJSON() as Record<string, unknown>); });
  await page.route("**/api/settings/users/kar-1/access", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) }));
  await page.goto("/?view=settings");
  await page.locator(".um-card", { hasText: "Dra. Kariny" }).getByRole("button", { name: "Gerenciar acesso" }).click();
  const modal = page.locator(".user-permissions-modal");
  await expect(modal.locator(".um-modal-fixed")).toContainText("Mestre");
  const toggle = modal.getByLabel("Permissão Intimações de Dra. Kariny");
  await expect(toggle).toBeEnabled();
  await toggle.evaluate((element) => element.closest(".user-permission-item")?.scrollIntoView({ block: "center" }));
  await toggle.click({ force: true });
  await modal.getByRole("button", { name: "Salvar permissões" }).click();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect((sent.at(-1)!.permissions as Record<string, boolean>).publications).toBe(false);
  await expect(page.locator(".cp-toast")).toContainText("Configurações salvas");
  await page.keyboard.press("Escape");
  // Master: só "Ver acesso", tudo travado, sem faixa de administração.
  await page.locator(".um-card", { hasText: "Thiago (principal)" }).getByRole("button", { name: "Ver acesso" }).click();
  await expect(page.locator(".user-permissions-modal .um-modal-admin")).toHaveCount(0);
  await expect(page.locator(".user-permissions-modal").getByLabel("Permissão Intimações de Thiago (principal)")).toBeDisabled();
  expect(calls.some((call) => call.includes("/owner-1/access"))).toBe(false);
});
