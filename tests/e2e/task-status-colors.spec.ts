import { expect, test } from "@playwright/test";

const now = new Date(Date.now() + 5 * 86_400_000).toISOString();
const mk = (id: string, status: string, title: string) => ({ id, processId: null, contactId: null, title, description: "Descrição da tarefa para conferir a leitura do texto.", status, priority: "normal", dueAt: now, assigneeId: "u2", assigneeName: "Andrezza", createdByName: "Karyny", creationSource: null, linkUrl: null, processInternalCode: null, processTitle: null });
const all = [mk("t1", "todo", "Diligenciar desbloqueio"), mk("t2", "in_progress", "Dar entrada no processo"), mk("t3", "done", "Analisar acórdão")];

function channels(color: string): [number, number, number] {
  const m = color.match(/\d+(\.\d+)?/g)!.map(Number);
  return [m[0], m[1], m[2]];
}

for (const theme of ["dark", "light"] as const) {
  test(`cards de tarefa (${theme}): a fazer vermelho, em andamento laranja, concluída verde`, async ({ page }, info) => {
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, tasks: true, processes: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/tasks") { const status = url.searchParams.get("status"); body = { tasks: all.filter((t) => !status || t.status === status), pagination: { page: 1, limit: 50, total: 1, pages: 1 } }; }
      else if (p === "/api/tasks/process-options") body = { processes: [] };
      else if (p === "/api/tasks/summary") body = { counts: {} };
      else if (p === "/api/chat/attendants" || p === "/api/leads/attendants") body = { attendants: [{ id: "u2", name: "Andrezza" }] };
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto("/?view=tasks");
    const todo = page.locator(".task-card.task-status-todo").first();
    const doing = page.locator(".task-card.task-status-in_progress").first();
    const done = page.locator(".task-card.task-status-done").first();
    await expect(todo).toBeVisible();
    await expect(doing).toBeVisible();
    await expect(done).toBeVisible();
    const bar = (locator: typeof todo) => locator.evaluate((element) => getComputedStyle(element).borderLeftColor);
    const [tr, tg, tb] = channels(await bar(todo));
    const [or, og, ob] = channels(await bar(doing));
    const [dr, dg, db] = channels(await bar(done));
    expect(tr).toBeGreaterThan(tg + 60); expect(tr).toBeGreaterThan(tb + 60);          // vermelho
    expect(or).toBeGreaterThan(og); expect(og).toBeGreaterThan(ob + 60);                // laranja
    expect(dg).toBeGreaterThan(dr + 30); expect(dg).toBeGreaterThan(db + 30);           // verde
    // O texto continua legível: título e descrição têm contraste suficiente com o fundo do cartão.
    for (const card of [todo, doing, done]) {
      const ratio = await card.evaluate((element) => {
        const lum = (rgb: string) => { const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? ["0", "0", "0"]).slice(0, 3).map(Number).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const bg = lum(getComputedStyle(element).backgroundColor);
        const text = lum(getComputedStyle(element.querySelector(":scope > strong")!).color);
        const [hi, lo] = bg > text ? [bg, text] : [text, bg];
        return (hi + 0.05) / (lo + 0.05);
      });
      expect(ratio).toBeGreaterThan(4.5);
    }
    // Nada além dos cartões de tarefa foi pintado: o cabeçalho da página mantém o fundo do tema.
    const heroBg = await page.locator(".planning-hero").evaluate((element) => getComputedStyle(element).backgroundColor);
    const [hr, hg, hb] = channels(heroBg);
    expect(Math.abs(hr - hg) + Math.abs(hg - hb)).toBeLessThan(60);
    await page.locator(".task-board").screenshot({ path: `tmp/task-colors-${theme}-${info.project.name}.png` });
  });
}

test("pop-up de tarefas pendentes segue as mesmas cores (a fazer vermelho, em andamento laranja)", async ({ page }, info) => {
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, tasks: true, processes: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/tasks") body = { tasks: all.filter((t) => t.status !== "done"), pagination: { page: 1, limit: 50, total: 2, pages: 1 } };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    else if (p === "/api/chat/attendants" || p === "/api/leads/attendants") body = { attendants: [] };
    else if (p === "/api/processes/alerts") body = { alerts: [] };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  const modal = page.locator(".task-alert-modal").first();
  if (!(await modal.isVisible().catch(() => false))) await page.locator("button", { hasText: /Tarefas da equipe|Minhas tarefas/ }).first().click();
  await expect(modal).toBeVisible();
  const todo = modal.locator(".task-alert-task-todo").first();
  const doing = modal.locator(".task-alert-task-in_progress").first();
  await expect(todo).toBeVisible();
  await expect(doing).toBeVisible();
  const [tr, tg, tb] = channels(await todo.evaluate((el) => getComputedStyle(el).borderLeftColor));
  const [or, og, ob] = channels(await doing.evaluate((el) => getComputedStyle(el).borderLeftColor));
  expect(tr).toBeGreaterThan(tg + 60); expect(tr).toBeGreaterThan(tb + 60);
  expect(or).toBeGreaterThan(og); expect(og).toBeGreaterThan(ob + 60);
  if (info.project.name === "desktop") await modal.screenshot({ path: "tmp/task-popup.png" });
});
