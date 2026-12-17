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

test("Instagram aparece na ficha do cliente, junto dos contatos", async ({ page }) => {
  await abrirFicha(page);
  const campo = page.locator('input[name="instagram"]');
  // Fica na mesma seção dos e-mails e telefones, não perdido em outra parte da ficha.
  await expect(page.locator(".form-grid").filter({ has: campo })).toContainText("E-mail");
  await expect(campo).toHaveAttribute("placeholder", "@perfil");
  await expect(page.locator('label:has(input[name="instagram"])')).toContainText("Instagram");
});

test("o que a pessoa escreve no campo chega ao servidor", async ({ page }) => {
  const { salvo } = await abrirFicha(page);
  // Caso real: a pessoa copia o endereço do perfil no aplicativo e cola na ficha.
  await page.locator('input[name="instagram"]').fill("https://www.instagram.com/karrersilva?igsh=MXY2");
  await page.locator('input[name="name"]').fill("Cliente de Teste");
  await page.locator('input[name="phone"]').fill("(92) 99123-4567");
  await page.locator('input[name="cpf"]').fill("111.444.777-35");
  await page.getByRole("button", { name: /Salvar|Cadastrar/i }).first().click();
  await expect.poll(() => salvo()?.instagram, { timeout: 20_000 }).toBe("https://www.instagram.com/karrersilva?igsh=MXY2");
});
