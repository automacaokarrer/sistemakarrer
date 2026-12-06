import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const base = {
  createdAt: now, bank: null, classification: "warm", score: 50, lastMessageType: "text", lastMessageAt: now, unreadCount: 0, online: false,
  lastSeenAt: now, waitingSince: null, assigneeId: null, assigneeName: null, avatarUrl: "/karrer-logo.png", lunaAutonomousEnabled: false,
  instanceRef: "env-default", isGroup: false, archived: false,
};
const conversations = [
  { ...base, id: "c1", contactId: "k1", name: "Eli Marinho", phone: "5592991194079", lastMessage: "entendi", stage: "contract_received", serviceStatus: "in_progress" },
  { ...base, id: "c2", contactId: "k2", name: "Maria Rosana", phone: "5597991386218", lastMessage: "Custa muito", stage: "forwarded_legal", serviceStatus: "in_progress" },
  { ...base, id: "c3", contactId: "k3", name: "Cliente Novo", phone: "5592988880000", lastMessage: "Olá", stage: "", serviceStatus: "new" },
];

test("lista de conversas mostra um selo só (etapa atual) e a busca consulta o banco", async ({ page }) => {
  const searches: string[] = [];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true, publications: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/conversations") {
      const search = url.searchParams.get("search");
      if (search) searches.push(search);
      // O servidor acha "c3" pelo texto da mensagem, que o navegador não tem.
      body = { conversations: search ? conversations.filter((item) => item.id === "c3") : conversations, hasMore: false, nextCursor: null };
    }
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  const rows = page.locator(".conversation-list .conversation-row");
  await expect(rows).toHaveCount(3);

  const eli = rows.filter({ hasText: "Eli Marinho" });
  await expect(eli.locator(".conversation-lead-stage")).toHaveText("Contrato recebido");
  await expect(eli.locator(".conversation-service-status")).toHaveCount(0);
  await expect(rows.filter({ hasText: "Maria Rosana" }).locator(".conversation-lead-stage")).toHaveText("Encaminhado ao Jurídico");
  // Sem etapa, aparece o status da conversa.
  await expect(rows.filter({ hasText: "Cliente Novo" }).locator(".conversation-service-status")).toBeVisible();
  if (test.info().project.name === "desktop") await page.screenshot({ path: `tmp/chat-single-pill-${process.env.UI_THEME ?? "dark"}.png` });

  // "financeira" só existe no texto de mensagens: quem responde é o servidor.
  await page.getByPlaceholder("Nome, telefone, CPF ou texto").fill("financeira");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Cliente Novo");
  expect(searches).toEqual(["financeira"]);
  // Nome continua achando na hora, sem esperar o servidor, com acento ignorado.
  await page.getByPlaceholder("Nome, telefone, CPF ou texto").fill("jose");
  await expect(rows).toHaveCount(0);
  await page.getByPlaceholder("Nome, telefone, CPF ou texto").fill("");
  await expect(rows).toHaveCount(3);
});
