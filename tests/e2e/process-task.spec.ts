import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const task = { id: "t1", processId: "p1", contactId: null, title: "PETICIONAR NOS AUTOS", description: null, status: "todo", priority: "normal", dueAt: now, assigneeId: "u2", assigneeName: "Andrezza", createdByName: "Karyny", creationSource: null, linkUrl: null, processInternalCode: "KRR-1", processTitle: "Processo teste" };

test("aba Tarefas e agenda do processo: edita a tarefa no próprio processo, sem ir para a página Tarefas", async ({ page }) => {
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: "/karrer-logo.png", professionalRole: "Administradora", permissions: { chat: true, leads: true, clients: true, settings: true, processes: true, tasks: true } };
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "light");
  const taskUrls: string[] = [];
  const patches: unknown[] = [];
  let detailLoads = 0;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: { googleDrive: false } };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/processes") body = { processes: [{ id: "p1", internalCode: "KRR-1", normalizedCnj: null, cnjNumber: null, protocolNumber: null, title: "Processo teste", nature: "judicial", legalArea: null, actionGroup: null, actionType: null, processType: null, processTypeDetails: null, subject: null, phase: null, stage: null, situation: null, court: null, branch: null, comarca: null, courtDivision: null, courtBody: null, instance: null, distributionDate: null, filingDate: null, requestDate: null, notes: null, internalNotes: null, clientNames: null, clientOrigin: null, clientReferrerName: null, originProcessId: null, originProcessInternalCode: null, originProcessTitle: null, originProcessCnjNumber: null, childProcessCount: 0, status: "active", responsibleUserId: null, responsibleUserName: null, lawyers: [], partiesCount: 0, publicationCount: 0, taskCount: 1, eventCount: 0, createdAt: now, updatedAt: now }], pagination: { page: 1, limit: 20, total: 1, pages: 1 } };
    else if (path === "/api/processes/options") body = { lawyers: [], users: [], processes: [] };
    else if (path === "/api/tasks/t1" && route.request().method() === "PATCH") patches.push(route.request().postDataJSON());
    else if (path === "/api/processes/p1") { detailLoads += 1; body = { process: { deletedTasks: [{ id: "gone", title: "RÉPLICA À CONTESTAÇÃO", status: "done", assigneeName: "Rodrigo", dueAt: null, deletedAt: now, deletedByName: "Kariny" }], id: "p1", internalCode: "KRR-1", normalizedCnj: null, cnjNumber: null, protocolNumber: null, title: "Processo teste", nature: "judicial", legalArea: null, actionGroup: null, actionType: null, processType: null, processTypeDetails: null, subject: null, phase: null, stage: null, situation: null, court: null, branch: null, comarca: null, courtDivision: null, courtBody: null, instance: null, distributionDate: null, filingDate: null, requestDate: null, notes: null, internalNotes: null, clientNames: null, clientOrigin: null, clientReferrerName: null, originProcessId: null, originProcessInternalCode: null, originProcessTitle: null, originProcessCnjNumber: null, childProcessCount: 0, status: "active", responsibleUserId: null, responsibleUserName: null, lawyers: [], partiesCount: 0, publicationCount: 0, taskCount: 1, eventCount: 0, createdAt: now, updatedAt: now, lawyerDetails: [], parties: [], tasks: [{ id: "t1", title: "PETICIONAR NOS AUTOS", description: null, status: "todo", priority: "normal", dueAt: now, assigneeName: "Andrezza", createdByName: "Karyny", creationSource: null }, { id: "t2", title: "JUNTAR CUSTAS", description: null, status: "done", priority: "normal", dueAt: now, assigneeName: "Andrezza", createdByName: "Karyny", creationSource: null }], publications: [], events: [], timeline: [], childProcesses: [] } }; }
    else if (path === "/api/tasks") { taskUrls.push(url.search); body = { tasks: ["todo", null].includes(url.searchParams.get("status")) ? [task] : [], pagination: { page: 1, limit: 50, total: 1, pages: 1 } }; }
    else if (path === "/api/tasks/process-options") body = { processes: [] };
    else if (path === "/api/chat/attendants") body = { attendants: [{ id: "u2", name: "Andrezza" }] };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=processes");
  await page.getByText("Processo teste").first().click();
  await page.getByRole("button", { name: "Tarefas e agenda" }).or(page.getByText("Tarefas e agenda")).first().click();
  const row = page.getByRole("button", { name: /PETICIONAR NOS AUTOS/ });
  await expect(row).toBeVisible();
  await expect(row).toHaveClass(/task-row-todo/);
  // Concluída aparece riscada; a pendente não.
  await expect(page.locator(".task-row-done .process-task-title")).toHaveCSS("text-decoration-line", "line-through");
  await expect(row.locator(".process-task-title")).toHaveCSS("text-decoration-line", "none");
  await page.locator(".process-detail-block").first().screenshot({ path: "test-results/processo-concluida.png" });
  await row.screenshot({ path: "tmp/process-task-row.png" });
  // Tarefa removida da lista de Tarefas continua como histórico dentro do processo.
  const removed = page.locator(".process-linked-row.task-row-removed");
  await expect(removed).toContainText("RÉPLICA À CONTESTAÇÃO");
  await expect(removed).toContainText("removida das Tarefas");
  await expect(removed).toContainText("Concluída · histórico");
  if (process.env.CAPTURE_UI && test.info().project.name === "desktop") await page.locator(".process-detail-block").first().screenshot({ path: `tmp/process-removed-task-${process.env.UI_THEME ?? "dark"}.png` });
  await row.click();
  const dialog = page.getByRole("dialog", { name: /Editar tarefa PETICIONAR NOS AUTOS/ });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/view=processes/);
  expect(taskUrls.some((search) => search.includes("processId=p1"))).toBe(true);
  await dialog.locator("select[name=status]").selectOption("in_progress");
  await dialog.getByRole("button", { name: "Salvar" }).click();
  await expect(dialog).toBeHidden();
  expect(patches).toHaveLength(1);
  expect(patches[0]).toMatchObject({ status: "in_progress", title: "PETICIONAR NOS AUTOS" });
  await expect(page).toHaveURL(/view=processes/);
  expect(detailLoads).toBeGreaterThanOrEqual(2);
});
