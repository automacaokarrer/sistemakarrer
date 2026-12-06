import { expect, test } from "@playwright/test";

const mk = (id: string, status: string, title: string) => ({ id, processId: null, contactId: null, title, description: "Descrição", status, priority: "normal", dueAt: null, assigneeId: "u2", assigneeName: "Andrezza", createdByName: "Ana", creationSource: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), completedAt: null });

test("Tarefas: filtro por data (prazo, criação, conclusão) manda o intervalo ao servidor e limpa", async ({ page }) => {
  const requests: string[] = [];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, tasks: true, processes: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/tasks") {
      if (url.searchParams.get("status") === "todo") requests.push(url.search);
      body = { tasks: url.searchParams.get("status") === "todo" ? [mk("t1", "todo", "Tarefa do dia")] : [], pagination: { page: 1, limit: 50, total: 1, pages: 1 } };
    }
    else if (p === "/api/tasks/process-options") body = { processes: [] };
    else if (p === "/api/tasks/summary") body = { counts: {} };
    else if (p === "/api/chat/attendants" || p === "/api/leads/attendants") body = { attendants: [{ id: "u2", name: "Andrezza" }] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=tasks");
  const filter = page.getByRole("group", { name: "Filtrar por data" });
  await expect(filter).toBeVisible();
  expect(requests.at(-1)).not.toContain("dateFrom");

  await filter.getByLabel("De").fill("2026-11-26");
  await filter.getByLabel("Até").fill("2026-11-27");
  await expect.poll(() => requests.at(-1) ?? "").toContain("dateFrom=2026-11-26");
  expect(requests.at(-1)).toContain("dateTo=2026-11-27");
  expect(requests.at(-1)).toContain("dateField=due");

  await filter.getByLabel("Data a filtrar").selectOption("created");
  await expect.poll(() => requests.at(-1) ?? "").toContain("dateField=created");

  await filter.getByRole("button", { name: "Hoje" }).click();
  await expect.poll(() => requests.at(-1) ?? "").toMatch(/dateFrom=(\d{4}-\d{2}-\d{2})&dateTo=\1/);
  if (test.info().project.name === "desktop") await page.locator(".task-date-card").screenshot({ path: `tmp/task-date-filter-${process.env.UI_THEME ?? "dark"}.png` });

  await page.getByRole("button", { name: "Limpar filtros" }).click();
  await expect.poll(() => requests.at(-1) ?? "").not.toContain("dateFrom");
  await expect(filter.getByLabel("De")).toHaveValue("");
});
