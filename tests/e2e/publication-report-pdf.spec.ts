import { expect, test } from "@playwright/test";

const item = (id: string, n: number, over: Record<string, unknown> = {}) => ({
  id, source: "djen", sourcePublicationId: id, certificateUrl: null, officialUrl: null, processingStatus: "needs_review", operationalStatus: "new", classification: "Sentença / decisão",
  classificationConfidence: 0.8, classificationReason: null, suggestedAction: null, urgencyLevel: null, assignedUserId: null, assignedUserName: n % 2 ? "Dra. Kariny" : null, needsReview: true,
  updatedAt: "2026-11-26T10:00:00Z", createdAt: "2026-11-26T10:01:00Z", tribunal: "TJAM", courtBody: "1ª Vara Cível de Manaus", proceduralClass: "PROCEDIMENTO COMUM CÍVEL", communicationType: "Intimação", documentType: "Sentença",
  availableOn: "2026-11-25", publishedOn: "2026-11-26", cnjNumber: `000${n}111-22.2026.8.04.1000`, processId: null, lawyers: ["Kariny Bianca Rodrigues da Silva"], isCriminal: n === 3,
  deadlines: { ideal: "2026-12-02", critical: "2026-12-08", legal: "2026-12-10", legalStatus: "suggested" }, summary: null, parties: [],
  insights: { determination: "Pedido julgado parcialmente procedente; condena o réu ao pagamento de indenização por danos morais.", suggestedAction: "Analisar a decisão e decidir sobre embargos de declaração ou apelação no prazo legal.", attention: [], parties: { cliente: "MARIA DA SILVA", contraparte: "BANCO EXEMPLO S.A.", ativo: ["MARIA DA SILVA"], passivo: ["BANCO EXEMPLO S.A."] }, outcomeLabel: null },
  text: "PODER JUDICIÁRIO DO ESTADO DO AMAZONAS\n\nSENTENÇA Trata-se de ação de indenização. Ante o exposto, JULGO PARCIALMENTE PROCEDENTES os pedidos para condenar o réu ao pagamento de R$ 5.000,00 a título de danos morais, com correção monetária e juros de mora.\n\nSem custas e honorários, nos termos do art. 55 da Lei 9.099/95.\n\nP. I. C.", textNote: null, ...over,
});
const items = [item("i1", 1), item("i2", 2, { text: null, textNote: "Ata de sessão de julgamento: o texto é muito extenso e não foi incluído. Consulte o item deste processo no sistema.", classification: "Ata de sessão" }), item("i3", 3)];

for (const theme of ["dark", "light"] as const) {
  test(`relatório PDF de intimações (${theme}): opção de incluir texto e PDF padronizado`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "PDF só no desktop");
    let itemsQuery = "";
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } (window as unknown as { __printed: number }).__printed = 0; window.print = () => { (window as unknown as { __printed: number }).__printed += 1; }; }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/publications/summary") body = { stats: { receivedToday: 0, pendingReading: 0, awaitingReading: 0, read: 0, pendingAction: 0, upcomingDeadlines: 0, critical: 0, completed: 0, unlinked: 0 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null } };
      else if (p === "/api/publications") body = { publications: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 } };
      else if (p === "/api/publications/report") body = { from: "2026-10-31", to: "2026-11-29", total: 336, byStatus: [{ status: "new", total: 300 }, { status: "completed", total: 36 }], byLawyer: [{ lawyerId: "l1", lawyerName: "Kariny Bianca Rodrigues da Silva", total: 200 }], byAssignee: [{ assignedUserId: null, assignedUserName: "Sem responsável", total: 336 }], byTribunal: [{ tribunal: "TJAM", total: 300 }, { tribunal: "TRT11", total: 36 }], deadlines: { onTime: 33, missed: 0, pending: 0, noDeadline: 303 } };
      else if (p === "/api/publications/report/items") { itemsQuery = url.search; body = { from: "2026-10-31", to: "2026-11-29", total: 336, shown: 3, truncated: true, items }; }
      else if (p === "/api/publications/lawyers") body = { lawyers: [] };
    else if (p === "/api/settings/users") body = { users: [] };
    else if (p === "/api/processes") body = { processes: [] };
      else if (p === "/api/settings/users") body = { users: [{ id: "u-k", name: "Dra. Kariny" }] };
      else if (p === "/api/processes") body = { processes: [] };
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.setViewportSize({ width: 1300, height: 950 });
    await page.goto("/?view=publications");
    await page.getByRole("button", { name: /Gerar relatório/ }).click();
    const modal = page.locator(".report-modal");
    await expect(modal).toContainText("336 intimações encontradas");
    await expect(modal.getByLabel(/Incluir o texto e todos os dados/)).not.toBeChecked();
    await modal.getByLabel(/Incluir o texto e todos os dados/).check();
    await modal.screenshot({ path: `tmp/report-modal-${theme}.png` });
    // Contraste da caixa de resumo (era claro sobre claro no tema escuro): razão mínima 4.5:1 entre texto e fundo.
    const ratio = await modal.locator(".publication-report-preview-box").evaluate((box) => {
      const lum = (css: string) => { const m = css.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0]; const [r, g, bl] = m.slice(0, 3).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
      const text = lum(getComputedStyle(box.querySelector(".publication-report-preview") as Element).color);
      const bg = lum(getComputedStyle(box).backgroundColor);
      return (Math.max(text, bg) + 0.05) / (Math.min(text, bg) + 0.05);
    });
    expect(ratio).toBeGreaterThan(4.5);
    await modal.getByRole("button", { name: "Gerar PDF" }).click();
    await expect.poll(() => itemsQuery).toContain("from=");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light"); // imprime sempre no tema claro, mesmo com o sistema no escuro
    const printView = page.locator(".publication-report-print");
    await expect(printView.locator(".prt-item")).toHaveCount(3);
    await expect(printView).toContainText("Texto da intimação");
    await expect(printView).toContainText("JULGO PARCIALMENTE PROCEDENTES");
    await expect(printView).toContainText("Do que se trata");
    await expect(printView).toContainText("BANCO EXEMPLO S.A.");
    await expect(printView).toContainText("Ata de sessão de julgamento: o texto é muito extenso");
    await expect(printView).toContainText("3 primeiras intimações do período (de 336)");
    {
      await page.emulateMedia({ media: "print" });
      await page.setViewportSize({ width: 794, height: 1123 });
      await page.screenshot({ path: `tmp/report-print-${theme}.png`, fullPage: true });
      await page.pdf({ path: `tmp/relatorio-intimacoes-${theme}.pdf`, format: "A4", printBackground: true, preferCSSPageSize: true });
    }
  });
}

test("PDF sem a opção: continua só com o resumo (sem lista de intimações)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "PDF só no desktop");
  let itemsCalled = false;
  await page.addInitScript(() => { window.print = () => { (window as unknown as { __printed: number }).__printed = ((window as unknown as { __printed?: number }).__printed ?? 0) + 1; }; });
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/publications/summary") body = { stats: { receivedToday: 0, pendingReading: 0, awaitingReading: 0, read: 0, pendingAction: 0, upcomingDeadlines: 0, critical: 0, completed: 0, unlinked: 0 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null } };
    else if (p === "/api/publications") body = { publications: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 } };
    else if (p === "/api/publications/report") body = { from: "2026-10-31", to: "2026-11-29", total: 5, byStatus: [], byLawyer: [], byAssignee: [], byTribunal: [], deadlines: { onTime: 0, missed: 0, pending: 0, noDeadline: 5 } };
    else if (p === "/api/publications/report/items") { itemsCalled = true; body = { items: [] }; }
    else if (p === "/api/publications/lawyers") body = { lawyers: [] };
    else if (p === "/api/settings/users") body = { users: [] };
    else if (p === "/api/processes") body = { processes: [] };
      else if (p === "/api/settings/users") body = { users: [{ id: "u-k", name: "Dra. Kariny" }] };
      else if (p === "/api/processes") body = { processes: [] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=publications");
  await page.getByRole("button", { name: /Gerar relatório/ }).click();
  await page.locator(".report-modal").getByRole("button", { name: "Gerar PDF" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed?: number }).__printed ?? 0)).toBe(1);
  await expect(page.locator(".publication-report-print .prt-item")).toHaveCount(0);
  expect(itemsCalled).toBe(false);
});
