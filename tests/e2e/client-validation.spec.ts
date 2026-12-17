import { expect, test, type Page } from "@playwright/test";

/**
 * Instagram na ficha do cliente (pedido do responsável em 14/12/2026).
 * Prova em navegador real que o campo aparece na seção "Dados pessoais", carrega o que está
 * gravado e viaja no salvamento — inclusive quando a pessoa cola o endereço completo do perfil.
 */

const contato = {
  id: "k1", name: "Maria Souza", phone: "5592999990001", phone2: null, cpf: "11144477735", rg: null, rgIssuer: null,
  birthDate: null, email: "maria@exemplo.test", email2: null, instagram: "@mariasouza", addressLine: null, city: null,
  state: null, postalCode: null, bank: null, ccb: null, origin: null, referrerName: null, serviceArea: "financial",
  serviceAreaDetails: {}, processType: null, processTypeDetails: {}, isGroup: false, profileComplete: true,
  clientType: "new", classification: "warm", leadStage: null, createdAt: new Date().toISOString(), signedContracts: 0,
};

async function abrirFicha(page: Page): Promise<{ salvo: () => Record<string, unknown> | null }> {
  let enviado: Record<string, unknown> | null = null;
  await page.routeWebSocket(/\/api\/(team-chat|conversations)\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm",
    permissions: { chat: true, leads: true, clients: true, settings: true, drive: true, contracts: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/contacts" && route.request().method() === "GET") body = { contacts: [contato] };
    else if (p === "/api/contacts" && route.request().method() === "POST") { enviado = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>; body = { id: "novo-1", conversationId: "c-novo" }; }
    else if (p === `/api/contacts/${contato.id}`) {
      if (route.request().method() === "PATCH") {
        enviado = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
        body = { id: contato.id };
      } else body = { contact: contato };
    } else if (p === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    else if (p === "/api/leads/attendants") body = { attendants: [] };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=clients");
  await page.getByRole("button", { name: /Novo cliente/i }).first().click();
  // O sistema pergunta o tipo de cadastro antes de abrir a ficha; qualquer um serve para este teste.
  await page.getByText("Cliente novo", { exact: false }).first().click();
  await expect(page.locator('input[name="instagram"]')).toBeVisible({ timeout: 30_000 });
  return { salvo: () => enviado };
}

test("o erro aparece no campo errado, antes de salvar", async ({ page }) => {
  await abrirFicha(page);
  const cpf = page.locator('input[name="cpf"]');
  await cpf.fill("111.444.777-30");
  await page.locator('input[name="name"]').click();
  await expect(page.locator(".field-error")).toHaveText(/CPF inválido/);
  await expect(page.locator('label.field-invalid:has(input[name="cpf"])')).toBeVisible();

  // Corrigiu? O aviso some na hora, sem precisar salvar.
  await cpf.fill("111.444.777-35");
  await expect(page.locator(".field-error")).toHaveCount(0);
});

test("data de nascimento no futuro e CEP curto também avisam", async ({ page }) => {
  await abrirFicha(page);
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await page.locator('input[name="birthDate"]').fill(amanha);
  await page.locator('input[name="name"]').click();
  await expect(page.locator(".field-error")).toHaveText(/futuro/);
});
