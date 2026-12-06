import { expect, test } from "@playwright/test";

const summary = (id: string, code: string, title: string, cnj: string, clients: string) => ({
  id, internalCode: code, normalizedCnj: null, cnjNumber: cnj, protocolNumber: null, title, nature: "judicial", legalArea: "Cível", actionGroup: null, actionType: "Indenização", processType: null, processTypeDetails: null,
  subject: null, phase: "Conhecimento", stage: "Instrução", situation: "Aguardando sentença", court: "TJAM", branch: null, comarca: "Anamã", courtDivision: null, courtBody: null, instance: "1º grau",
  distributionDate: "2025-06-10", filingDate: null, requestDate: null, notes: null, internalNotes: null, clientNames: clients, clientOrigin: null, clientReferrerName: null, originProcessId: null,
  originProcessInternalCode: null, originProcessTitle: null, originProcessCnjNumber: null, childProcessCount: 0, status: "active", responsibleUserId: "u1", responsibleUserName: "Dra. Kariny", lawyers: [], partiesCount: 2,
  publicationCount: 1, taskCount: 1, eventCount: 0, createdAt: "2025-06-01T10:00:00Z", updatedAt: "2026-11-20T10:00:00Z",
});
const all = [
  summary("p1", "KRR-2026-D50ECA22", "ELZINEIA SILVA DO CARMO x AMBAR ENERGIA AMAZONAS S.A.", "0000476-75.2025.8.04.2200", "ELZINEIA SILVA DO CARMO"),
  summary("p2", "KRR-2026-1222D43E", "ELZINEIA SILVA DO CARMO x BANCO X", "0000484-52.2025.8.04.2200", "ELZINEIA SILVA DO CARMO"),
  summary("p3", "ASTR-00189", "Luziane Rubens Nunes x Amazonas Distri De Energia Sa", "0000538-18.2025.8.04.2200", "Luziane Rubens Nunes"),
];
const detail = (item: ReturnType<typeof summary>) => ({
  ...item, lawyerDetails: [{ id: "l1", fullName: "Kariny Bianca Rodrigues da Silva", oabNumber: "18377", oabState: "AM", relationType: "responsible" }],
  parties: [{ id: `${item.id}a`, name: "ELZINEIA SILVA DO CARMO", role: "client", document: "123.456.789-00", phone: "(92) 99999-0000", email: null }, { id: `${item.id}b`, name: "AMBAR ENERGIA AMAZONAS S.A.", role: "passive", document: null, phone: null, email: null }],
  tasks: [{ id: `${item.id}t`, title: "Minutar réplica", description: "Prazo vindo da Controladoria.", status: "todo", priority: "high", dueAt: "2026-12-01T12:00:00Z", assigneeName: "Dra. Kariny", createdByName: "Controladoria", creationSource: "controladoria" }],
  deletedTasks: [{ id: `${item.id}d`, title: "Tarefa antiga", status: "done", assigneeName: "Rodrigo", dueAt: null, deletedAt: "2026-11-10T10:00:00Z", deletedByName: "Ana" }],
  publications: [{ id: `${item.id}p`, cnjNumber: item.cnjNumber, tribunal: "TJAM", courtBody: "Vara Única de Anamã", proceduralClass: "PROCEDIMENTO COMUM", communicationType: "Intimação", status: "new", publishedOn: "2026-11-20", excerpt: "SENTENÇA Julgo parcialmente procedente o pedido para condenar a ré ao pagamento de indenização.", isCriminal: false }],
  events: [{ id: `${item.id}e`, title: "Audiência de conciliação", startsAt: "2026-12-10T13:30:00Z", endsAt: "2026-12-10T14:00:00Z", allDay: 0 }],
  timeline: Array.from({ length: 6 }, (_, index) => ({ id: `${item.id}m${index}`, eventType: "note", title: `Movimentação ${index + 1}: juntada de petição`, description: index === 0 ? "Petição inicial protocolada pelo escritório." : null, source: index % 2 ? "judicial" : "internal", happenedAt: `2026-11-${String(10 + index).padStart(2, "0")}T12:00:00Z`, createdByName: "Ana" })),
  childProcesses: [],
});

for (const theme of ["dark", "light"] as const) {
  test(`relatório de processos (${theme}): busca por nome da parte, seleciona vários e gera PDF detalhado`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "PDF só no desktop");
    const searches: string[] = [];
    let detailsUrl = "";
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } (window as unknown as { __printed: number }).__printed = 0; window.print = () => { (window as unknown as { __printed: number }).__printed += 1; }; }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/processes") {
        const q = url.searchParams.get("q") ?? "";
        searches.push(q);
        const found = q ? all.filter((item) => `${item.title} ${item.cnjNumber} ${item.internalCode} ${item.clientNames}`.toLowerCase().includes(q.toLowerCase())) : all;
        body = { processes: found, pagination: { page: 1, limit: 50, total: found.length, pages: 1 } };
      }
      else if (p === "/api/processes/options") body = { lawyers: [], users: [], processes: [] };
      else if (p === "/api/processes/report/details") { detailsUrl = url.search; const ids = (url.searchParams.get("processIds") ?? "").split(","); body = { total: ids.length, shown: ids.length, truncated: false, items: all.filter((item) => ids.includes(item.id)).map(detail) }; }
      else if (p === "/api/processes/report") body = { total: 2, processes: all.slice(0, 2).map((item) => ({ ...item, responsibleUserName: "Dra. Kariny", openTaskCount: 1, movementCount: 6, latestMovementTitle: "Movimentação 6", latestMovementAt: "2026-11-15T12:00:00Z", latestMovementSource: "internal", nextTaskTitle: null, nextTaskDueAt: null })), byStatus: [{ status: "active", total: 2 }], byProcessType: [], byResponsible: [{ responsibleUserName: "Dra. Kariny", total: 2 }], byPhase: [{ phase: "Conhecimento", total: 2 }], byStage: [], bySituation: [], movements: [] };
      else if (p === "/api/processes/alerts") body = { alerts: [] };
      else if (p === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.setViewportSize({ width: 1300, height: 950 });
    await page.goto("/?view=processes");
    await page.getByRole("button", { name: /Gerar relatório/ }).click();
    const modal = page.locator(".process-report-modal");
    await modal.getByRole("button", { name: /Selecionar processos/ }).click();
    // Busca pelo NOME DA PARTE no servidor (antes só filtrava os 50 primeiros pelo código/título).
    await modal.getByPlaceholder(/nome da parte/).fill("elzineia");
    await expect.poll(() => searches.at(-1)).toBe("elzineia");
    await expect(modal.locator(".process-multiselect-option")).toHaveCount(2);
    await expect(modal.locator(".process-multiselect-bar")).toContainText("2 processos encontrados");
    await modal.getByRole("button", { name: /Selecionar os 2 listados/ }).click();
    await expect(modal.getByRole("button", { name: /2 processos selecionados/ })).toBeVisible();
    await expect(modal.locator(".process-multiselect-chip")).toHaveCount(2);
    await expect(modal.getByLabel(/Incluir a ficha completa/)).toBeChecked();
    await modal.locator("legend", { hasText: "Conteúdo do PDF" }).scrollIntoViewIfNeeded();
    await modal.screenshot({ path: `tmp/process-report-modal-${theme}.png` });
    await modal.getByRole("button", { name: "Gerar PDF" }).click();
    await expect.poll(() => detailsUrl).toContain("processIds=p1%2Cp2");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
    const view = page.locator(".process-report-print");
    await expect(view.locator(".prt-dossier")).toHaveCount(2);
    await expect(view).toContainText("Movimentações e histórico (6)");
    await expect(view).toContainText("Petição inicial protocolada pelo escritório.");
    await expect(view).toContainText("Criada pela Controladoria");
    await expect(view).toContainText("Tarefas excluídas (1)");
    await expect(view).toContainText("Intimações vinculadas (1)");
    await expect(view).toContainText("Audiência de conciliação");
    await expect(view).toContainText("Kariny Bianca Rodrigues da Silva (OAB/AM 18377)");
    if (theme === "light") {
      await page.emulateMedia({ media: "print" });
      await page.setViewportSize({ width: 794, height: 1123 });
      await page.screenshot({ path: "tmp/process-report-print.png", fullPage: true });
      await page.pdf({ path: "tmp/relatorio-processos.pdf", format: "A4", printBackground: true, preferCSSPageSize: true });
    }
  });
}
