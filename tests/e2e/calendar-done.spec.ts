import { expect, test } from "@playwright/test";

const at = (hour: number) => { const d = new Date(); d.setDate(15); d.setHours(hour, 0, 0, 0); return d.toISOString(); };
const task = (id: string, status: string, title: string, hour: number, publicationId: string | null = null) => ({ id, processId: null, contactId: null, conversationId: null, title, description: null, status, priority: "high", dueAt: at(hour), assigneeId: "u2", assigneeName: "Andrezza", publicationId, publicationCnj: null, createdAt: at(8), updatedAt: at(8) });
const suggestion = (id: string, publicationId: string, status: string, title: string, hour: number) => ({ id, googleEventId: "", calendarId: "primary", processId: null, contactId: null, conversationId: null, title, description: null, location: null, startsAt: at(hour), endsAt: at(hour + 1), allDay: true, htmlLink: null, eventType: "Intimação", status, publicationId, source: "suggestion", suggestionId: id, suggestionStatus: "pending", deadlineKind: "critical", createdAt: at(8), updatedAt: at(8) });

for (const theme of ["light", "dark"] as const) {
  test(`agenda (${theme}): concluída fica verde e riscada; parcial mostra a contagem`, async ({ page }, info) => {
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, tasks: true, processes: true, calendar: true } };
    await page.route("**/api/**", async (route) => {
      const p = new URL(route.request().url()).pathname;
      let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/calendar/events") body = { events: [suggestion("s1", "pub-ok", "completed", "Manifestação entregue", 9), suggestion("s2", "pub-half", "action_started", "Réplica com pendência", 10)] };
      else if (p === "/api/tasks") body = { tasks: [task("t1", "done", "Protocolar manifestação", 9, "pub-ok"), task("t2", "done", "Juntar documentos", 10, "pub-half"), task("t3", "todo", "Revisar réplica", 11, "pub-half"), task("t4", "done", "Ligar para o cliente", 12), task("t5", "todo", "Conferir custas", 13), task("t6", "done", "Arquivar comprovante", 14)] };
      else if (p === "/api/tasks/process-options") body = { processes: [] };
      else if (p === "/api/chat/attendants" || p === "/api/leads/attendants") body = { attendants: [{ id: "u2", name: "Andrezza" }] };
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto("/?view=calendar");
    const card = (text: string) => page.locator(".calendar-day .calendar-event-row", { hasText: text });
    await expect(card("Manifestação entregue")).toHaveClass(/calendar-event-done/);
    await expect(card("Ligar para o cliente")).toHaveClass(/calendar-event-done/);
    await expect(card("Ligar para o cliente").locator("strong")).toHaveCSS("text-decoration-line", "line-through");
    await expect(card("Conferir custas")).not.toHaveClass(/calendar-event-done/);
    await expect(card("Réplica com pendência")).not.toHaveClass(/calendar-event-done/);
    await expect(card("Réplica com pendência")).toContainText("1 de 2 concluídas");
    await card("Ligar para o cliente").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/agenda-${theme}-${info.project.name}.png` });
    await page.locator(".calendar-more").click();
    const modal = page.locator(".calendar-day-events-modal");
    await expect(modal.locator(".calendar-day-event-detail.calendar-event-done")).toHaveCount(3);
    await page.screenshot({ path: `test-results/agenda-dia-${theme}-${info.project.name}.png` });
  });
}

test("agenda traz todas as tarefas quando o período passa de uma página", async ({ page }) => {
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, tasks: true, processes: true, calendar: true } };
  const all = Array.from({ length: 450 }, (_, index) => task("p" + index, index < 400 ? "todo" : "done", "Tarefa " + index, 9));
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/calendar/events") body = { events: [] };
    else if (p === "/api/tasks") { const number = Number(url.searchParams.get("page") ?? 1); body = { tasks: all.slice((number - 1) * 200, number * 200), pagination: { page: number, limit: 200, total: 450, pages: 3 } }; }
    else if (p === "/api/tasks/process-options") body = { processes: [] };
    else if (p === "/api/chat/attendants" || p === "/api/leads/attendants") body = { attendants: [] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=calendar");
  await expect(page.locator(".calendar-summary-card-tasks strong")).toHaveText("450");
  await expect(page.locator(".calendar-more")).toHaveText("+446 mais");
});
