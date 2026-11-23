import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const referral = (id: string, name: string, phone: string, status: "pending" | "filed") => ({
  id, conversationId: "c-" + id, contactId: "k-" + id, taskId: null, message: null, status, filedAt: status === "filed" ? now : null,
  createdAt: now, updatedAt: now, createdByName: "Andrezza", contactName: name, contactPhone: phone, contactCpf: null, contactEmail: null,
  contactCity: null, contactState: null, contactBank: null, conversationClassification: "hot", assigneeName: "Ana", taskTitle: null, taskStatus: null,
  taskDueAt: null, taskAssigneeName: null, process: null, publicationCount: 0, criminalPublicationCount: 0,
});

test("encaminhamentos jurídicos: modal de status persiste via PATCH e atualiza indicadores e filtros", async ({ page }) => {
  const referrals = [referral("a", "DeniScorpion75", "559284108667", "pending"), referral("b", "Joana Prado", "5592991112222", "filed")];
  const patches: unknown[] = [];
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", avatarUrl: "/karrer-logo.png", professionalRole: "Administradora", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true, publications: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: { googleDrive: false } };
    else if (path === "/api/legal-referrals" && method === "GET") body = { referrals };
    else if (/^\/api\/legal-referrals\/[^/]+$/.test(path) && method === "PATCH") {
      const payload = route.request().postDataJSON() as { status?: "pending" | "filed" };
      patches.push(payload);
      const target = referrals.find((item) => path.endsWith(item.id));
      if (target && payload.status) { target.status = payload.status; target.filedAt = payload.status === "filed" ? now : null; }
    }
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  await expect(page.getByRole("heading", { name: "Encaminhamentos para o Jurídico" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Aguardando protocolo/ })).toContainText("1");

  await page.getByRole("button", { name: "Marcar como protocolado" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("DeniScorpion75");
  await expect(dialog).toContainText("Aguardando protocolo");
  await dialog.getByRole("radio", { name: "Protocolado" }).click();
  await dialog.getByRole("button", { name: "Salvar status" }).click();
  // Protocolado e sem processo: abre o modal para cadastrar o processo.
  const registerDialog = page.getByRole("dialog", { name: "Processo protocolado" });
  await expect(registerDialog).toBeVisible();
  await expect(registerDialog).toContainText("DeniScorpion75");
  if (test.info().project.name === "desktop") await page.screenshot({ path: "tmp/legal-register-modal.png" });
  await registerDialog.getByRole("button", { name: "Fazer depois" }).click();
  await expect(registerDialog).toBeHidden();
  expect(patches).toEqual([{ status: "filed" }]);
  await expect(page.getByRole("status")).toContainText("Protocolado");
  await expect(page.getByRole("tab", { name: /Protocolados/ })).toContainText("2");
  await expect(page.getByRole("tab", { name: /Aguardando protocolo/ })).toContainText("0");
  await page.getByRole("tab", { name: /Aguardando protocolo/ }).click();
  await expect(page.getByText("Nada encontrado")).toBeVisible();
});

test("protocolado → cadastrar processo: abre o formulário com o cliente e manda o id do encaminhamento", async ({ page }) => {
  const referrals = [{ ...referral("a", "Marcelle Salviano", "5592984078295", "pending"), contactCpf: "12345678909" }];
  const created: Array<Record<string, unknown>> = [];
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true, processes: true, publications: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/legal-referrals" && method === "GET") body = { referrals };
    else if (/^\/api\/legal-referrals\/[^/]+$/.test(path) && method === "PATCH") { referrals[0].status = "filed"; }
    else if (path === "/api/processes" && method === "POST") { created.push(route.request().postDataJSON() as Record<string, unknown>); body = { ok: true, processId: "p1", internalCode: "KRR-1", linkedContactName: "Marcelle Salviano" }; }
    else if (path === "/api/processes" && method === "GET") body = { processes: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/draft") body = { draft: null };
    else if (path === "/api/processes/options") body = { lawyers: [], users: [], processes: [] };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  await page.getByRole("button", { name: "Marcar como protocolado" }).first().click();
  await page.getByRole("dialog").getByRole("radio", { name: "Protocolado" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Salvar status" }).click();
  await page.getByRole("dialog", { name: "Processo protocolado" }).getByRole("button", { name: "Cadastrar processo agora" }).click();
  await expect(page.getByRole("heading", { name: "Novo processo" })).toBeVisible();
  await expect(page.locator(".process-form-modal").getByLabel("Cliente", { exact: true })).toHaveValue("Marcelle Salviano");
  await page.locator(".process-form-modal").getByLabel("Número CNJ").fill("0001234-56.2026.8.04.0001");
  await page.locator(".process-form-modal").getByLabel("Título ou identificação interna").fill("Salviano x Banco");
  await page.locator(".process-form-modal").getByRole("button", { name: "Cadastrar processo" }).click();
  await expect.poll(() => created.length).toBe(1);
  expect(created[0]).toMatchObject({ legalReferralId: "a", clientContactId: "k-a", clientParty: "Marcelle Salviano" });
  await expect(page.getByRole("status")).toContainText("A equipe foi avisada no chat");
});
