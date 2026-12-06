import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const creditError = "Leitura por IA não concluída: a conta da OpenAI está sem crédito.";
const card = { id: "card-1", submissionId: "s1", contactId: null, companyId: "co1", contactName: "Assessoria Teste", companyCnpj: "00.000.000/0001-00", processId: null, status: "review", title: "Documentação recebida", normalizedCnj: null, errorMessage: creditError, createdAt: now, updatedAt: now, fileCount: 2, extractedFieldCount: 0 };
const detail = {
  ...card, contactPhone: null, contactEmail: null, extractedFields: [],
  files: [
    { id: "f1", originalName: "Guia de Recurso João.pdf", mimeType: "application/pdf", fileSize: 1963663, status: "stored", errorMessage: null, createdAt: now, driveWebUrl: "https://drive.google.com/file/d/abc/view" },
    { id: "f2", originalName: "foto.jpeg", mimeType: "image/jpeg", fileSize: 20000, status: "stored", errorMessage: null, createdAt: now, driveWebUrl: null },
  ],
};

test("Assessoria: cada arquivo do cartão tem Abrir e Baixar (e Drive quando já foi arquivado)", async ({ page }) => {
  const posted: Array<Record<string, unknown>> = [];
  const credit: Array<Record<string, unknown>> = [];
  const rereads: string[] = [];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, accessory: true, processes: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/accessory/process-cards") body = { cards: [card] };
    else if (path === "/api/accessory/ai-credit-request") { credit.push(route.request().postDataJSON() as Record<string, unknown>); body = { ok: true, emailed: true, amount: 100 }; }
    else if (path === "/api/accessory/submissions/s1/extract") { rereads.push(path); body = { ok: true, status: "processing" }; }
    else if (path === "/api/accessory/process-cards/card-1/drive-folder") { posted.push(route.request().postDataJSON() as Record<string, unknown>); body = { ok: true, clientFolder: "Rafaela Brilhante da Cunha", moved: 1, folderId: "folder123", folderUrl: "https://drive.google.com/drive/folders/folder123", waitingUpload: 0 }; }
    else if (path === "/api/accessory/process-cards/card-1") body = { card: { ...detail, errorMessage: creditError } };
    else if (path === "/api/accessory/access") body = { active: false, access: null, links: [] };
    else if (path === "/api/accessory/companies") body = { companies: [] };
    else if (path === "/api/processes/options") body = { lawyers: [], users: [], processes: [] };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=accessory");
  // Cartão de crédito aparece na lista quando a IA falhou por falta de saldo; o pedido vai ao administrador.
  const banner = page.getByLabel("Crédito da IA");
  await expect(banner).toContainText("sem crédito");
  await banner.getByRole("button", { name: "R$ 100" }).click();
  await expect(banner.getByRole("status")).toContainText("Pedido enviado ao administrador");
  expect(credit).toEqual([{ amount: 100, context: "Aviso na lista de Processos Assessoria" }]);
  if (process.env.CAPTURE_UI && test.info().project.name === "desktop") await page.screenshot({ path: `tmp/accessory-page-credit-${process.env.UI_THEME ?? "dark"}.png` });
  await page.getByText("Documentação recebida").first().click();
  const modal = page.getByRole("dialog");
  const first = modal.locator(".accessory-file-list li").filter({ hasText: "Guia de Recurso João.pdf" });
  await expect(first.getByRole("link", { name: "Abrir" })).toHaveAttribute("href", "/api/accessory/files/f1");
  await expect(first.getByRole("link", { name: "Baixar" })).toHaveAttribute("href", "/api/accessory/files/f1?download=1");
  await expect(first.getByRole("link", { name: "Drive" })).toHaveAttribute("href", /drive\.google\.com/);
  const second = modal.locator(".accessory-file-list li").filter({ hasText: "foto.jpeg" });
  await expect(second.getByRole("link", { name: "Drive" })).toHaveCount(0);
  // Sem nome extraído pela IA: a equipe digita e guarda na pasta do cliente.
  await expect(modal).toContainText("a conta da OpenAI está sem crédito");
  await expect(modal.getByLabel("Crédito da IA").getByRole("button", { name: "R$ 50" })).toBeVisible();
  await expect(modal.getByLabel("Crédito da IA").getByRole("button", { name: "R$ 200" })).toBeVisible();
  await expect(modal.getByText("A IA não identificou o cliente")).toBeVisible();
  await modal.getByLabel("Nome do cliente para a pasta do Drive").fill("Rafaela Brilhante da Cunha");
  await modal.getByRole("button", { name: "Salvar na pasta do cliente" }).click();
  await expect(modal.getByRole("status")).toContainText("Rafaela Brilhante da Cunha");
  expect(posted).toEqual([{ clientName: "Rafaela Brilhante da Cunha" }]);
  await expect(modal.getByRole("link", { name: "Abrir pasta" })).toHaveAttribute("href", "https://drive.google.com/drive/folders/folder123");
  if (test.info().project.name === "desktop") await modal.screenshot({ path: `tmp/accessory-files-${process.env.UI_THEME ?? "dark"}.png` });
  await modal.getByRole("button", { name: "Ler documento de novo" }).click();
  await expect.poll(() => rereads.length).toBe(1);
});
