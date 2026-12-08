import { expect, test, type Page } from "@playwright/test";

const now = new Date().toISOString();
const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString();
const conv = (id: string, contactId: string, name: string, classification: string, stage: string, instanceRef: string, createdAt: string) => ({ id, contactId, createdAt, name, phone: "5592999990001", isGroup: false, classification, stage, score: 1, lastMessage: "oi", lastMessageType: "text", lastMessageAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), unreadCount: 0, online: false, lastSeenAt: now, serviceStatus: "new", assigneeId: classification === "cold" ? null : "a", assigneeName: classification === "cold" ? null : "Ana", avatarUrl: null, lunaAutonomousEnabled: false, instanceRef, clientType: null });
const contact = (id: string, name: string, complete: boolean, bank: string | null) => ({ id, name, phone: "5592999990001", phone2: null, cpf: null, isGroup: false, profileComplete: complete, bank, origin: null, email: null });

async function boot(page: Page, theme: "dark" | "light") {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, drive: true, contracts: true } };
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/conversations") body = { conversations: [
      conv("c1", "k1", "Maria Souza", "hot", "new_contact", "env-default", day(0)),
      conv("c2", "k2", "João Lima", "warm", "contract_signed", "karrer", day(1)),
      conv("c3", "k3", "Carla Dias", "cold", "new_contact", "karrer", day(1)),
      conv("c4", "k4", "Pedro Alves de Albuquerque Cavalcanti Neto", "hot", "awaiting_documents", "env-default", day(2)),
    ], hasMore: false, nextCursor: null };
    else if (p === "/api/contacts") body = { contacts: [contact("k1", "Maria Souza", true, "Banco X"), contact("k2", "João Lima", false, null), contact("k3", "Carla Dias", false, "Banco Y"), contact("k4", "Pedro Alves de Albuquerque Cavalcanti Neto", true, null)] };
    else if (p === "/api/leads/attendants") body = { attendants: [{ id: "a", name: "Ana Karrer", avatarUrl: null, online: true, activeCount: 2, waitingCount: 0 }, { id: "b", name: "Bruno Equipe", avatarUrl: null, online: false, activeCount: 0, waitingCount: 0 }] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=leads");
  await expect(page.locator(".lead-card")).toHaveCount(4);
}

function contrast(a: number[], b: number[]): number {
  const lum = ([r, g, bl]: number[]) => [r, g, bl].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

for (const theme of ["dark", "light"] as const) {
  test(`Clientes (${theme}): números, gráficos e funil filtram a lista; contraste da equipe e dos cards`, async ({ page }, info) => {
    await boot(page, theme);
    // Números filtram (e desfazem com outro clique)
    await page.locator(".cp-kpi", { hasText: "Quentes" }).click();
    await expect(page.locator(".lead-card")).toHaveCount(2);
    await expect(page.locator(".cp-active-filters")).toContainText("Quentes");
    await page.locator(".cp-kpi", { hasText: "Cadastros completos" }).click();
    await expect(page.locator(".lead-card")).toHaveCount(2);
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    await expect(page.locator(".lead-card")).toHaveCount(4);
    await page.locator(".cp-kpi", { hasText: "Com banco informado" }).click();
    await expect(page.locator(".lead-card")).toHaveCount(2);
    await page.locator(".cp-kpi", { hasText: "Com banco informado" }).click();
    await expect(page.locator(".lead-card")).toHaveCount(4);
    // Funil por etapa e origem
    await page.locator(".cp-funnel").getByRole("button", { name: /Contrato assinado/ }).click();
    await expect(page.locator(".lead-card")).toHaveCount(1);
    await expect(page.locator(".lead-card")).toContainText("João Lima");
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    await page.locator(".cp-channels").getByRole("button", { name: /Tráfego/ }).click();
    await expect(page.locator(".lead-card")).toHaveCount(2);
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    // Novos por dia: clicar num dia filtra quem entrou nele
    const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    await page.getByRole("button", { name: new RegExp(`Filtrar leads que entraram em ${yesterday}`) }).click();
    await expect(page.locator(".lead-card")).toHaveCount(2);
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    // Nome longo em até 2 linhas, sem reticências
    await expect(page.locator(".lead-card", { hasText: "Cavalcanti Neto" })).toBeVisible();
    // Contraste do nome nos cards da equipe e dos clientes
    for (const selector of [".attendant-response-person strong", ".lead-card-identity strong"]) {
      const colors = await page.locator(selector).first().evaluate((element) => {
        const rgb = (value: string) => (value.match(/\d+(\.\d+)?/g) ?? ["0", "0", "0"]).slice(0, 3).map(Number);
        let node: HTMLElement | null = element as HTMLElement; let bg = "rgba(0, 0, 0, 0)";
        while (node) { const color = getComputedStyle(node).backgroundColor; if (!/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(color)) { bg = color; break; } node = node.parentElement; }
        return { fg: rgb(getComputedStyle(element).color), bg: rgb(bg) };
      });
      expect(contrast(colors.fg, colors.bg)).toBeGreaterThan(4.5);
    }
    if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/clients-${theme}-${info.project.name}.png`, fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
