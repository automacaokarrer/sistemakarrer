import { expect, test } from "@playwright/test";
const base = Date.parse("2026-11-01T10:00:00Z");
const mk = (i: number) => ({ id: `m${String(i).padStart(4, "0")}`, conversationId: "c1", direction: i % 2 ? "outbound" : "inbound", type: "text", body: `Mensagem número ${i} — ` + "texto longo ".repeat(6), status: "read", createdAt: new Date(base + i * 60_000).toISOString(), payload: null, kind: null, canEdit: false, canDelete: false });
const all = Array.from({ length: 200 }, (_, i) => mk(i));
test("chat de atendimento abre nas mensagens mais recentes, inclusive ao voltar a uma conversa em cache, e só carrega antigas ao rolar", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  const now = new Date().toISOString();
  const conv = (id: string, name: string) => ({ id, contactId: "k" + id, createdAt: now, name, phone: "559299999000" + id.slice(-1), isGroup: false, classification: "warm", stage: "x", score: 1, lastMessage: "oi", lastMessageType: "text", lastMessageAt: now, unreadCount: 0, online: false, lastSeenAt: now, serviceStatus: "new", assigneeId: "a", assigneeName: "Ana", avatarUrl: null, lunaAutonomousEnabled: false, instanceRef: "x" });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: { googleDrive: false } };
    else if (p === "/api/conversations") body = { conversations: [conv("c1", "Maria"), conv("c2", "João")], hasMore: false, nextCursor: null };
    else if (p.endsWith("/tags")) body = { tags: [], history: [] };
    else if (/\/api\/conversations\/c[12]\/messages$/.test(p)) {
      const before = url.searchParams.get("before"); const limit = Number(url.searchParams.get("limit") ?? 40);
      const end = before ? all.findIndex((m) => m.id === before) : all.length; const start = Math.max(0, end - limit);
      const slice = all.slice(start, end).map((m) => ({ ...m, conversationId: p.split("/")[3] }));
      body = { messages: slice, hasMore: start > 0, nextCursor: start > 0 ? slice[0].id : null };
    }
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/chat/attendants") body = { attendants: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  const metrics = () => page.evaluate(() => { const e = document.querySelector(".messages") as HTMLElement; return { top: Math.round(e.scrollTop), max: Math.round(e.scrollHeight - e.clientHeight), count: e.querySelectorAll(".message-row").length }; });
  await page.goto("/?view=chat");
  await page.locator(".conversation-row").first().click();
  await page.locator(".message-row").first().waitFor();
  await page.waitForTimeout(800);
  const box = await page.locator(".messages").boundingBox(); await page.mouse.click(box!.x + box!.width - 120, box!.y + box!.height / 2);
  await page.waitForTimeout(600);
  expect((await metrics()).top).toBe((await metrics()).max);
  await page.locator(".conversation-row").nth(1).click();
  await page.waitForTimeout(900);
  expect((await metrics()).top).toBe((await metrics()).max);
  await page.locator(".conversation-row").first().click();
  await page.waitForTimeout(900);
  expect((await metrics()).top).toBe((await metrics()).max);
  await page.evaluate(() => { (document.querySelector(".messages") as HTMLElement).scrollTop = 0; });
  await page.waitForTimeout(1200);
  const after = await metrics();
  expect(after.count).toBeGreaterThan(40);
  expect(after.top).toBeLessThan(after.max - 300);
  await page.waitForTimeout(800);
  const later = await metrics();
  expect(later.top).toBeLessThan(later.max - 300);
});

test("rolando para cima o histórico segue sozinho até o outro número, com datas e sem avisos soltos no topo", async ({ page }, info) => {
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  const now = new Date().toISOString();
  const conv = { id: "c1", contactId: "k1", createdAt: now, name: "Maria", phone: "5592999990001", isGroup: false, classification: "warm", stage: "x", score: 1, lastMessage: "oi", lastMessageType: "text", lastMessageAt: now, unreadCount: 0, online: false, lastSeenAt: now, serviceStatus: "new", assigneeId: "a", assigneeName: "Ana", avatarUrl: null, lunaAutonomousEnabled: false, instanceRef: "x" };
  const rows = all.slice(0, 90).map((m, i) => (i < 60 ? { ...m, conversationId: "c9", otherChannelRef: "y" } : m));
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: { googleDrive: false } };
    else if (p === "/api/conversations") body = { conversations: [conv], hasMore: false, nextCursor: null };
    else if (p.endsWith("/tags")) body = { tags: [], history: [] };
    else if (p.endsWith("/entry-events") && route.request().method() === "GET") body = { events: [{ id: "e1", conversationId: "c1", userId: "a", userName: "Aviso Antigo", createdAt: new Date(base - 86_400_000 * 3).toISOString() }] };
    else if (p === "/api/chat/zapi-channels") body = { channels: [{ instanceRef: "x", label: "Karrer" }, { instanceRef: "y", label: "Principal" }] };
    else if (p === "/api/conversations/c1/messages") {
      const history = url.searchParams.get("history") === "all" ? rows : rows.slice(60);
      const before = url.searchParams.get("before"); const end = before ? history.findIndex((m) => m.id === before) : history.length; const start = Math.max(0, end - 40);
      body = { messages: history.slice(start, end), hasMore: start > 0, nextCursor: start > 0 ? history[start].id : null };
    }
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/chat/attendants") body = { attendants: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=chat");
  await page.locator(".conversation-row").first().click();
  await page.locator(".message-row").first().waitFor();
  await page.waitForTimeout(800);
  await expect(page.getByText("Aviso Antigo", { exact: false })).toHaveCount(0);
  await expect(async () => {
    await page.evaluate(() => { const pane = document.querySelector(".messages") as HTMLElement; pane.scrollTop = 60; pane.scrollTop = 0; });
    expect(await page.locator(".message-row").count()).toBe(90);
  }).toPass({ timeout: 15_000 });
  await expect(page.getByText("Aviso Antigo", { exact: false })).toHaveCount(1);
  await expect(page.locator(".message-channel-tag")).toHaveCount(60);
  await expect(page.locator(".message-channel-tag").first()).toHaveText("Pelo número Principal");
  await page.evaluate(() => { const tags = document.querySelectorAll(".message-channel-tag"); tags[tags.length - 1].scrollIntoView({ block: "center" }); });
  await page.screenshot({ path: `test-results/chat-history-${info.project.name}.png` });
});
