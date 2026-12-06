import { expect, test } from "@playwright/test";

const description = ["PRAZO: Embargos de declaração (sugerido)", "Vence em 30/11/2026 (faltam 1 dia útil).", "Origem do prazo: prazo padrão SUGERIDO pela regra do sistema — NÃO validado.", "", "ATO: Sentença · resultado: Procedente em parte", "PROCESSO: 0302696-47.2026.8.04.1000 · TJAM", "Partes: PAULA × MANAUS AMBIENTAL", "Responsável pela tarefa: Dra. Kariny", "", "Criada pela Controladoria em 28/11/2026. Revise o prazo, dê seguimento ou redirecione a tarefa."].join("\n");
const mk = (id: string, title: string, source: string | null) => ({ id, processId: null, contactId: null, title, description: source ? description : "Descrição manual", status: "todo", priority: "high", dueAt: new Date().toISOString(), assigneeId: "u2", assigneeName: "Dra. Kariny", createdByName: source ? "Controladoria" : "Ana", creationSource: source, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), completedAt: null, publicationId: source ? "p1" : null, publicationCnj: source ? "0302696-47.2026.8.04.1000" : null, isCriminal: false });

test("Tarefa criada pela Controladoria aparece em azul e com a descrição rica", async ({ page }) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, tasks: true, publications: true, processes: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/tasks") body = { tasks: url.searchParams.get("status") === "todo" ? [mk("t1", "Controladoria · Embargos de declaração (sugerido) · PAULA", "controladoria"), mk("t2", "Tarefa manual", null)] : [], pagination: { page: 1, limit: 50, total: 2, pages: 1 } };
    else if (p === "/api/tasks/process-options") body = { processes: [] };
    else if (p === "/api/tasks/summary") body = { counts: {} };
    else if (p === "/api/chat/attendants" || p === "/api/leads/attendants") body = { attendants: [{ id: "u2", name: "Dra. Kariny" }] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto("/?view=tasks");
  const card = page.locator(".task-card.task-from-controladoria");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Controladoria · revisar");
  await expect(card).toContainText("Responsável pela tarefa: Dra. Kariny");
  const bar = await card.evaluate((node) => getComputedStyle(node).borderLeftColor);
  const manual = await page.locator(".task-card:not(.task-from-controladoria)").first().evaluate((node) => getComputedStyle(node).borderLeftColor);
  expect(bar).not.toBe(manual);
  expect(bar).toMatch(/rgb\((74|107), (111|143), (220|240)\)/);
  if (test.info().project.name === "desktop") await page.locator(".task-card").first().locator("xpath=ancestor::section[1]").screenshot({ path: `tmp/controladoria-task-${process.env.UI_THEME ?? "dark"}.png` });
});
