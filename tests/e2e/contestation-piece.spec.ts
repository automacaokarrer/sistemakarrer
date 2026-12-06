import { expect, test } from "@playwright/test";

test("contestação pronta: pré-visualiza, aprova e só então baixa", async ({ page }, info) => {
  const posts: string[] = [];
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, legal: true, settings: true } };
  const now = new Date().toISOString();
  const detail = { id: "c1", title: "Caso Fictício", status: "read", createdByName: "Ana", updatedAt: now, reviewedAt: null, reviewedByName: null, files: [{ id: "f1", fileName: "inicial.pdf", mime: "application/pdf", size: 1000, pages: 1, readPages: 1, docType: null }], data: { fields: {}, requests: [], pendencies: [], draft: { claude: {}, edits: {} } }, missingFields: [], missingDocuments: [], generationAt: now, pieceAt: new Date(Date.now() + 1000).toISOString(), piece: { sections: [{ titulo: "", texto: "AO JUÍZO FICTÍCIO" }, { titulo: "1. DOS FATOS", texto: "Narrativa de teste." }, { titulo: "2. DOS PEDIDOS", texto: "Requer a improcedência." }], points: ["Data não confirmada."], model: "Modelo A" } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/contestation-cases") body = { cases: [{ ...detail, files: 1 }] };
    else if (p === "/api/contestation-cases/c1") body = detail;
    else if (p === "/api/contestation-cases/c1/approve") body = { approvedBy: "Ana", approvedAt: now };
    else if (p === "/api/contestation-claude") body = { configured: true };
    else if (p === "/api/contestation-models") { if (route.request().method() === "POST") posts.push(route.request().postData() ?? ""); body = { models: posts.length ? [{ id: "m1", name: "modelo", size: 5000, createdAt: now }] : [] }; }
    else if (p === "/api/initial-cases") body = { cases: [] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=agents");
  await page.getByText("Contestação e cálculo").first().click();
  await page.locator(".ia-cases li button").first().click();
  const ready = page.locator(".ct-ready");
  await expect(ready).toContainText("Contestação pronta");
  await expect(page.getByRole("timer")).toContainText("Gerado em 00:01");
  await expect(page.locator(".ct-details")).toHaveCount(0); // sem tela de conferência quando a peça está pronta
  await expect(page.locator(".ct-piece-sheet")).toHaveCount(0); // nada de visualizador solto na página
  await expect(page.getByRole("button", { name: /Baixar contestação/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Biblioteca|Modelos/ })).toHaveCount(0);
  await ready.getByRole("button", { name: "Pré-visualizar" }).click();
  const modal = page.getByRole("dialog");
  await expect(modal.locator(".ct-piece-sheet")).toContainText("Narrativa de teste.");
  await expect(modal.getByRole("button", { name: /Baixar contestação/ })).toHaveCount(0); // só depois de aprovar
  await page.screenshot({ path: `test-results/previa-${info.project.name}.png` });
  await modal.getByRole("button", { name: "Aprovar peça" }).click();
  const [word] = await Promise.all([page.waitForEvent("download"), modal.getByRole("button", { name: /Baixar contestação/ }).click()]);
  await word.saveAs(`tmp/peca-${info.project.name}.docx`);
  await Promise.all([page.waitForEvent("download"), modal.getByRole("button", { name: "Pontos a conferir" }).click()]);
  await page.screenshot({ path: `test-results/previa-aprovada-${info.project.name}.png` });
  await page.keyboard.press("Escape");
  const close = modal.getByRole("button", { name: "Fechar" });
  if (await modal.count()) await close.first().click();
  await expect(modal).toHaveCount(0);
  // Gerando: cronômetro correndo e a peça antiga não aparece como pronta.
  detail.generationAt = new Date(Date.now() - 65_000).toISOString();
  detail.pieceAt = new Date(Date.now() - 600_000).toISOString();
  (detail as Record<string, unknown>).generation = { stage: "reading", pagesRead: 60, pagesTotal: 148, current: "inicial.pdf", lastAt: new Date(Date.now() - 4_000).toISOString() };
  await page.locator(".ia-cases li button").first().click();
  await expect(page.getByRole("timer")).toContainText(/Gerando há 01:/);
  await expect(page.locator(".ct-ready")).toHaveCount(0);
  await expect(page.locator(".gen-steps li.current")).toContainText("Lendo documentos");
  await expect(page.locator(".gen-detail")).toContainText("Página 60 de 148 · inicial.pdf");
  await expect(page.getByText("Fazer pelo chat do Claude", { exact: false })).toHaveCount(0);
  await expect(page.getByText("Minha tarefa do Claude", { exact: false })).toHaveCount(0); // já cadastrada: não aparece aqui
  await page.locator(".ia-claude").screenshot({ path: `test-results/etapas-${info.project.name}.png` });
  await expect(page.getByRole("button", { name: "Cancelar espera" }).first()).toBeVisible();
  await page.screenshot({ path: `test-results/gerando-${info.project.name}.png` });
});
