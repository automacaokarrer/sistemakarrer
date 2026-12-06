import fs from "node:fs";
import { expect, test } from "@playwright/test";

async function readPdfText(bytes: Buffer): Promise<{ pages: number; text: string }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  let text = "";
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    text += content.items.map((i) => ("str" in i ? i.str : "")).join(" ") + " ";
  }
  return { pages: doc.numPages, text: text.replace(/\s+/g, " ") };
}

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
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/publications/summary") body = { stats: { receivedToday: 0, pendingReading: 0, awaitingReading: 0, read: 0, pendingAction: 0, upcomingDeadlines: 0, critical: 0, completed: 0, unlinked: 0 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null } };
      else if (p === "/api/publications") body = { publications: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 } };
      else if (p === "/api/publications/report") body = { from: "2026-10-31", to: "2026-11-29", total: 336, byStatus: [{ status: "new", total: 300 }, { status: "completed", total: 36 }], byLawyer: [{ lawyerId: "l1", lawyerName: "Kariny Bianca Rodrigues da Silva", total: 200 }], byAssignee: [{ assignedUserId: null, assignedUserName: "Sem responsável", total: 336 }], byTribunal: [{ tribunal: "TJAM", total: 300 }, { tribunal: "TRT11", total: 36 }], deadlines: { onTime: 33, missed: 0, pending: 0, noDeadline: 303 } };
      else if (p === "/api/publications/report/items") { itemsQuery = url.search; body = { from: "2026-10-31", to: "2026-11-29", total: 336, shown: 3, truncated: true, items }; }
      else if (p === "/api/publications/lawyers") body = { lawyers: [] };
    else if (p === "/api/team/members") body = { users: [] };
    else if (p === "/api/processes") body = { processes: [] };
      else if (p === "/api/team/members") body = { users: [{ id: "u-k", name: "Dra. Kariny" }] };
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
    const [download] = await Promise.all([page.waitForEvent("download"), modal.getByRole("button", { name: "Gerar PDF" }).click()]);
    expect(itemsQuery).toContain("from=");
    expect(download.suggestedFilename()).toBe("relatorio-intimacoes-" + (await modal.locator('input[type="date"]').first().inputValue()) + "-a-" + (await modal.locator('input[type="date"]').nth(1).inputValue()) + ".pdf");
    const file = `tmp/relatorio-intimacoes-${theme}.pdf`;
    await download.saveAs(file);
    const bytes = fs.readFileSync(file);
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const pdf = await readPdfText(bytes);
    expect(pdf.pages).toBeGreaterThanOrEqual(2);
    for (const expected of ["Relatório de intimações", "Intimações no período", "Prazos cumpridos", "Por status", "Por tribunal", "Texto da intimação", "JULGO PARCIALMENTE PROCEDENTES", "Do que se trata", "BANCO EXEMPLO S.A.", "Ata de sessão de julgamento: o texto é muito extenso", "3 primeiras intimações do período (de 336)", "CRIMINAL", "Página 1 de " + pdf.pages]) {
      expect(pdf.text, "faltou no PDF: " + expected).toContain(expected);
    }
    await expect(modal.locator(".report-done")).toContainText("PDF gerado e baixado");
  });
}

test("PDF sem a opção: continua só com o resumo (sem lista de intimações)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "PDF só no desktop");
  let itemsCalled = false;
  await page.addInitScript(() => { window.print = () => { (window as unknown as { __printed: number }).__printed = ((window as unknown as { __printed?: number }).__printed ?? 0) + 1; }; });
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/publications/summary") body = { stats: { receivedToday: 0, pendingReading: 0, awaitingReading: 0, read: 0, pendingAction: 0, upcomingDeadlines: 0, critical: 0, completed: 0, unlinked: 0 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null } };
    else if (p === "/api/publications") body = { publications: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 } };
    else if (p === "/api/publications/report") body = { from: "2026-10-31", to: "2026-11-29", total: 5, byStatus: [], byLawyer: [], byAssignee: [], byTribunal: [], deadlines: { onTime: 0, missed: 0, pending: 0, noDeadline: 5 } };
    else if (p === "/api/publications/report/items") { itemsCalled = true; body = { items: [] }; }
    else if (p === "/api/publications/lawyers") body = { lawyers: [] };
    else if (p === "/api/team/members") body = { users: [] };
    else if (p === "/api/processes") body = { processes: [] };
      else if (p === "/api/team/members") body = { users: [{ id: "u-k", name: "Dra. Kariny" }] };
      else if (p === "/api/processes") body = { processes: [] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=publications");
  await page.getByRole("button", { name: /Gerar relatório/ }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator(".report-modal").getByRole("button", { name: "Gerar PDF" }).click()]);
  await download.saveAs("tmp/relatorio-sem-texto.pdf");
  const pdf = await readPdfText(fs.readFileSync("tmp/relatorio-sem-texto.pdf"));
  expect(pdf.text).toContain("Relatório de intimações");
  expect(pdf.text).not.toContain("Intimações do período");
  expect(itemsCalled).toBe(false);
});

test("PDF com 300 intimações de texto longo e caracteres especiais gera o arquivo inteiro", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "PDF só no desktop");
  test.setTimeout(120000);
  const long = "PODER JUDICIÁRIO. “Trata-se” de ação – julgo procedentes os pedidos (condenação) ✓ 😀 ń. Ante o exposto, condeno a parte ré ao pagamento de indenização, com correção monetária e juros de mora. ".repeat(9);
  const many = Array.from({ length: 300 }, (_, i) => item("s" + i, i + 1, { text: long, isCriminal: i % 7 === 0 }));
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/publications/summary") body = { stats: { receivedToday: 0, pendingReading: 0, awaitingReading: 0, read: 0, pendingAction: 0, upcomingDeadlines: 0, critical: 0, completed: 0, unlinked: 0 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null } };
    else if (p === "/api/publications") body = { publications: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 } };
    else if (p === "/api/publications/report") body = { from: "2026-10-31", to: "2026-11-29", total: 393, byStatus: [{ status: "new", total: 300 }], byLawyer: [], byAssignee: [], byTribunal: [{ tribunal: "TJAM", total: 300 }], deadlines: { onTime: 3, missed: 0, pending: 0, noDeadline: 0 } };
    else if (p === "/api/publications/report/items") body = { from: "2026-10-31", to: "2026-11-29", total: 393, shown: 300, truncated: true, items: many };
    else if (p === "/api/publications/lawyers") body = { lawyers: [] };
    else if (p === "/api/team/members") body = { users: [] };
    else if (p === "/api/processes") body = { processes: [] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=publications");
  await page.getByRole("button", { name: /Gerar relatório/ }).click();
  const modal = page.locator(".report-modal");
  await modal.getByLabel(/Incluir o texto e todos os dados/).check();
  const started = Date.now();
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), modal.getByRole("button", { name: "Gerar PDF" }).click()]);
  await download.saveAs("tmp/relatorio-300.pdf");
  const elapsed = Date.now() - started;
  const pdf = await readPdfText(fs.readFileSync("tmp/relatorio-300.pdf"));
  expect(pdf.pages).toBeGreaterThan(100);
  expect(pdf.text).toContain("Intimações do período - 300 de 393");
  expect(pdf.text).toContain('"Trata-se" de ação - julgo procedentes os pedidos (condenação)');
  expect(pdf.text).toContain("Página " + pdf.pages + " de " + pdf.pages);
  expect(elapsed).toBeLessThan(60000);
});
