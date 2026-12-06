import { expect, test } from "@playwright/test";

test("contestação pronta: baixa o Word da peça inteira e cadastra modelos", async ({ page }, info) => {
  const posts: string[] = [];
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, legal: true, settings: true } };
  const now = new Date().toISOString();
  const detail = { id: "c1", title: "Caso Fictício", status: "read", createdByName: "Ana", updatedAt: now, reviewedAt: null, reviewedByName: null, files: [{ id: "f1", fileName: "inicial.pdf", mime: "application/pdf", size: 1000, pages: 1, readPages: 1, docType: null }], data: { fields: {}, requests: [], pendencies: [], draft: { claude: {}, edits: {} } }, missingFields: [], missingDocuments: [], generationAt: now, pieceAt: new Date(Date.now() + 1000).toISOString(), piece: { sections: [{ titulo: "", texto: "AO JUÍZO FICTÍCIO" }, { titulo: "1. DOS FATOS", texto: "Narrativa de teste." }, { titulo: "2. DOS PEDIDOS", texto: "Requer a improcedência." }], points: ["Data não confirmada."], model: "Modelo A" } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/contestation-cases") body = { cases: [{ ...detail, files: 1 }] };
    else if (p === "/api/contestation-cases/c1") body = detail;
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
  await expect(page.locator(".ct-piece-sheet")).toContainText("Narrativa de teste.");
  await page.screenshot({ path: `test-results/peca-na-tela-${info.project.name}.png`, fullPage: true });
  const [word] = await Promise.all([page.waitForEvent("download"), ready.getByRole("button", { name: /Baixar contestação/ }).click()]);
  await word.saveAs(`tmp/peca-${info.project.name}.docx`);
  await Promise.all([page.waitForEvent("download"), ready.getByRole("button", { name: "Pontos a conferir" }).click()]);
  await page.getByRole("tab", { name: "Modelos" }).click();
  await page.getByLabel("Escolher modelos").setInputFiles({ name: "modelo.txt", mimeType: "text/plain", buffer: Buffer.from("tese ".repeat(600)) });
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toContain("tese tese");
  await expect(page.getByText("5 mil caracteres")).toBeVisible();
  // Gerando: cronômetro correndo e a peça antiga não aparece como pronta.
  detail.generationAt = new Date(Date.now() - 65_000).toISOString();
  detail.pieceAt = new Date(Date.now() - 600_000).toISOString();
  (detail as Record<string, unknown>).generation = { stage: "reading", pagesRead: 60, pagesTotal: 148, current: "inicial.pdf", lastAt: new Date(Date.now() - 4_000).toISOString() };
  await page.getByRole("tab", { name: "Casos" }).click();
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
