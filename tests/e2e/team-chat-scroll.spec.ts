import { expect, test } from "@playwright/test";
const base = Date.parse("2026-11-01T10:00:00Z");
const msgs = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, authorId: i % 2 ? "a" : "b", authorName: i % 2 ? "Ana" : "Bia", authorAvatarUrl: null, body: `Mensagem interna ${i + 1} ` + "texto ".repeat(12), imageUrl: null, audioUrl: null, mentionAll: false, mentions: [], createdAt: new Date(base + i * 60_000).toISOString() }));
test("chat interno abre nas mensagens mais recentes e não pula para as antigas", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: { googleDrive: false } };
    else if (p === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") { await new Promise((r) => setTimeout(r, 400)); body = { members: [], unreadCount: 0, mentionCount: 0 }; }
    else if (p === "/api/team-chat/messages") body = { messages: msgs, hasMore: false, nextCursor: null };
    else if (p === "/api/team-chat/read") { await new Promise((r) => setTimeout(r, 400)); body = { lastReadId: 50 }; }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  const m = () => page.evaluate(() => { const e = document.querySelector(".team-chat-history") as HTMLElement; return { top: Math.round(e.scrollTop), max: Math.round(e.scrollHeight - e.clientHeight) }; });
  await page.goto("/?view=welcome");
  await page.getByRole("button", { name: "Chat interno da equipe" }).click();
  await page.locator(".team-chat-message").first().waitFor();
  const early = await m();
  expect(early.top).toBe(early.max);
  await page.waitForTimeout(1200);
  const later = await m();
  expect(later.top).toBe(later.max);
  const box = await page.locator(".team-chat-history").boundingBox();
  await page.mouse.click(box!.x + box!.width - 60, box!.y + 200);
  await page.waitForTimeout(500);
  expect((await m()).top).toBe(later.max);
  await page.locator(".team-chat-history").evaluate((e) => { e.scrollTop = 0; });
  await page.waitForTimeout(500);
  expect((await m()).top).toBe(0);
});
