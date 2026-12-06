import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const stages = ["contract_signed", "contract_sent", "awaiting_contract", "awaiting_documents", "documentation_received", "forwarded_legal", "awaiting_payment", "not_viable", "Primeiro contato"];
const names = ["Maria Assinou", "João Contrato Enviado", "Ana Aguardando Contrato", "Pedro Aguardando Docs", "Lia Docs Recebidos", "Rui Jurídico", "Eva Pagamento", "Gil Sem Viabilidade", "Zé Novo Contato"];
const colors: Record<string, string> = { contract_signed: "#3e8f4f", contract_sent: "#d9731c", awaiting_contract: "#c79a1e", awaiting_documents: "#c79a1e", documentation_received: "#2f82b8", forwarded_legal: "#6b4fa0", awaiting_payment: "#b5651d", not_viable: "#b04545", new_contact: "#72808a" };
const labels: Record<string, string> = { contract_signed: "Contrato assinado", contract_sent: "Contrato enviado", awaiting_contract: "Aguardando contrato", awaiting_documents: "Aguardando documentos", documentation_received: "Documentação recebida", forwarded_legal: "Encaminhado ao Jurídico", awaiting_payment: "Aguardando pagamento", not_viable: "Sem viabilidade", new_contact: "Novo contato" };

const contacts = stages.map((stage, index) => ({
  id: `k${index}`, phone: `55929900000${index}0`, name: names[index], origin: "traffic", cpf: null, bank: "Banco X", profileComplete: false, leadStage: stage, classification: "warm", isGroup: false, createdAt: now,
  processTypeDetails: {}, serviceAreaDetails: {},
}));
const conversations = stages.map((stage, index) => ({
  id: `c${index}`, contactId: `k${index}`, name: names[index], phone: `55929900000${index}0`, createdAt: now, bank: null, stage, classification: "warm", score: 50, lastMessage: "Olá", lastMessageType: "text", lastMessageAt: now,
  unreadCount: 0, online: false, lastSeenAt: now, waitingSince: null, serviceStatus: "in_progress", assigneeId: null, assigneeName: null, avatarUrl: null, instanceRef: "env-default", isGroup: false, archived: false,
}));
const tagList = Object.keys(labels).map((id) => ({ id, name: labels[id], color: colors[id], selected: id === "contract_signed", assignedAt: null, assignedByName: null }));

test("etiqueta = estado do lead: selos coloridos no cartão do cliente e modal de etiquetas", async ({ page }) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/conversations") body = { conversations, hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts };
    else if (/\/api\/conversations\/[^/]+\/tags$/.test(url.pathname)) body = { tags: tagList, history: [{ id: "h1", action: "added", createdAt: now, tagId: "contract_signed", name: "Contrato assinado", color: colors.contract_signed, actorName: "Ana Karrer" }] };
    else if (url.pathname === "/api/leads/summary") body = { total: 9, hot: 0, warm: 9, cold: 0, averageFirstResponseMinutes: 4, daily: [] };
    else if (url.pathname === "/api/leads/attendants") body = { attendants: [] };
    else if (/\/api\/conversations\/[^/]+\/messages$/.test(url.pathname)) body = { messages: [], hasMore: false, nextCursor: null };
    else if (/\/api\/conversations\/[^/]+\/(assignment|entry)-events$/.test(url.pathname)) body = { events: [] };
    else if (url.pathname === "/api/chat/zapi-channels") body = { channels: [] };
    else if (url.pathname === "/api/chat/attendants") body = { attendants: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });

  // Cartão do cliente: um selo por pessoa, com a cor do estado.
  await page.goto("/?view=leads");
  const cards = page.locator(".lead-card");
  await expect(cards).toHaveCount(9);
  const signed = cards.filter({ hasText: "Maria Assinou" }).locator(".stage-badge");
  await expect(signed).toHaveText("Contrato assinado");
  await expect(cards.filter({ hasText: "João Contrato Enviado" }).locator(".stage-badge")).toHaveText("Contrato enviado");
  await expect(cards.filter({ hasText: "Zé Novo Contato" }).locator(".stage-badge")).toHaveText("Novo contato");
  const color = (selector: ReturnType<typeof cards.locator>) => selector.evaluate((node) => getComputedStyle(node.querySelector("i") ?? node).backgroundColor);
  expect(await color(signed)).toBe("rgb(62, 143, 79)"); // verde
  expect(await color(cards.filter({ hasText: "João Contrato Enviado" }).locator(".stage-badge"))).toBe("rgb(217, 115, 28)"); // laranja
  if (test.info().project.name === "desktop") { await page.locator(".lead-cards-grid").scrollIntoViewIfNeeded(); await page.locator(".lead-cards-grid").screenshot({ path: `tmp/stage-badges-clients-${process.env.UI_THEME ?? "dark"}.png` }); }

  // Modal de etiquetas: a escolhida fica preenchida na cor do estado.
  await page.goto("/?view=chat");
  await page.getByRole("button", { name: /Maria Assinou/ }).click();
  await page.getByRole("button", { name: "Gerenciar etiquetas" }).click();
  const modal = page.getByRole("dialog", { name: "Etiquetas do lead" });
  await expect(modal.getByRole("button", { name: "Contrato assinado" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(300);
  if (test.info().project.name === "desktop") await page.screenshot({ path: `tmp/stage-badges-modal-${process.env.UI_THEME ?? "dark"}.png` });
});
