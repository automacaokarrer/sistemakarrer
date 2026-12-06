import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const base = {
  createdAt: now, bank: null, classification: "warm", score: 50, lastMessageType: "text", lastMessageAt: now, unreadCount: 0, online: false, lastSeenAt: now,
  waitingSince: null, assigneeId: null, assigneeName: null, avatarUrl: null, instanceRef: "env-default", isGroup: false, archived: false, stage: "awaiting_contract", serviceStatus: "in_progress",
};
const conversations = [
  { ...base, id: "c1", contactId: "k1", name: "Cliente Ativo", phone: "5592990000001", lastMessage: "oi" },
  { ...base, id: "c2", contactId: "k2", name: "Cliente Perdido", phone: "5592990000002", lastMessage: "tchau", unreadCount: 2, lostAt: now, lostReasonCode: "chose_competitor", lostReasonText: "Fechou com outro escritório" },
];
const tagList = [
  { id: "awaiting_contract", name: "Aguardando contrato", color: "#c79a1e", selected: true, assignedAt: null, assignedByName: null },
  { id: "contract_signed", name: "Contrato assinado", color: "#3e8f4f", selected: false, assignedAt: null, assignedByName: null },
  { id: "lost", name: "Lead perdido", color: "#9b2c2c", selected: false, assignedAt: null, assignedByName: null },
];

test("lead perdido: some do chat, fica no cartão do cliente (com motivo e Reabrir) e pode ser marcado pela etiqueta e pelo status", async ({ page }) => {
  const calls: string[] = [];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  page.on("dialog", (dialog) => void dialog.accept());
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (route.request().method() !== "GET") calls.push(`${route.request().method()} ${url.pathname}`);
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/conversations") body = { conversations, hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/leads/summary") body = { total: 2, hot: 0, warm: 2, cold: 0, averageFirstResponseMinutes: 4, daily: [] };
    else if (url.pathname === "/api/leads/attendants") body = { attendants: [] };
    else if (/\/api\/conversations\/[^/]+\/messages$/.test(url.pathname)) body = { messages: [], hasMore: false, nextCursor: null };
    else if (/\/api\/conversations\/[^/]+\/(assignment|entry)-events$/.test(url.pathname)) body = { events: [] };
    else if (/\/api\/conversations\/[^/]+\/tags$/.test(url.pathname)) body = { tags: tagList, history: [] };
    else if (url.pathname === "/api/chat/zapi-channels") body = { channels: [] };
    else if (url.pathname === "/api/chat/attendants") body = { attendants: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });

  // Chat: o perdido não aparece nem na lista, nem em "Arquivadas", nem na busca; as mensagens dele não contam como não lidas.
  await page.goto("/?view=chat");
  const rows = page.locator(".conversation-list .conversation-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Cliente Ativo");
  await page.getByRole("button", { name: "Arquivadas" }).click();
  await expect(rows).toHaveCount(0);
  await page.getByRole("button", { name: "Todas" }).click();
  await page.getByPlaceholder("Nome, telefone, CPF ou texto").fill("Perdido");
  await expect(rows).toHaveCount(0);
  await page.getByPlaceholder("Nome, telefone, CPF ou texto").fill("");
  await expect(page.locator(".conversation-list header span")).toContainText("0 não lidas");

  // Etiqueta "Lead perdido" abre a janela do motivo.
  await rows.first().click();
  await page.getByRole("button", { name: "Gerenciar etiquetas" }).click();
  await page.getByRole("dialog", { name: "Etiquetas do lead" }).getByRole("button", { name: "Lead perdido" }).click();
  await expect(page.getByRole("dialog", { name: "Lead perdido" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();

  // Status do atendimento: "Lead perdido" também abre a janela do motivo.
  await page.getByRole("button", { name: "Status do atendimento" }).click();
  const status = page.getByRole("dialog", { name: "Status do atendimento" });
  await status.getByRole("button", { name: "Lead perdido" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  if (test.info().project.name === "desktop") await page.screenshot({ path: `tmp/lead-lost-status-${process.env.UI_THEME ?? "dark"}.png` });
  await status.getByRole("button", { name: "Lead perdido" }).click();
  await expect(page.getByRole("dialog", { name: "Lead perdido" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();

  // Clientes: o perdido continua lá, com selo, motivo e botão Reabrir.
  await page.goto("/?view=leads");
  const cards = page.locator(".lead-card");
  await expect(cards).toHaveCount(2);
  const lost = cards.filter({ hasText: "Cliente Perdido" });
  await expect(lost.locator(".stage-badge")).toHaveText("Lead perdido");
  await expect(lost).toContainText("Escolheu outro escritório — Fechou com outro escritório");
  await expect(lost).toContainText("2 mensagens novas do cliente");
  await expect(cards.filter({ hasText: "Cliente Ativo" }).getByRole("button", { name: /Reabrir lead/ })).toHaveCount(0);
  if (test.info().project.name === "desktop") await page.locator(".lead-cards-grid").screenshot({ path: `tmp/lead-lost-cards-${process.env.UI_THEME ?? "dark"}.png` });
  await lost.getByRole("button", { name: /Reabrir lead/ }).click();
  await expect.poll(() => calls.includes("DELETE /api/conversations/c2/lead-loss")).toBe(true);
});
