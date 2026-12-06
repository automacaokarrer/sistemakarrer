import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const today = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
const day = (delta: number) => new Date(Date.parse(`${today}T12:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);

function report(origin: string) {
  const daily = Array.from({ length: 30 }, (_, index) => ({ day: day(index - 29), signed: (index * 7) % 5, sent: (index * 3) % 4 }));
  const factor = origin === "traffic" ? 1 : origin === "karrer" ? 0 : 1;
  return {
    range: { from: day(-29), to: today, origin, today },
    cards: { signedToday: 2 * factor, signedWeek: 5 * factor, signedMonth: 18 * factor, signedPeriod: 42 * factor, signedClientsPeriod: 31 * factor, sentPeriod: 57, sentClientsPeriod: 40, pendingContracts: 9, pendingClients: 6 },
    daily,
    weekly: [4, 3, 2, 1, 0].map((back, index) => ({ weekStart: day(-7 * back - 6), signed: 8 + index, sent: 10 + index })),
    monthly: Array.from({ length: 12 }, (_, index) => ({ month: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - (11 - index), 1)).toISOString().slice(0, 7), signed: index * 3, sent: index * 4 })),
    signed: [{ id: "s1", contactId: "k1", createdAt: new Date().toISOString(), day: today, clientName: "ELISANGELA FIGUEIREDO MARINHO", clientPhone: "5592911946544", quantity: 2, origin: "traffic", byName: "Maninho Criativos", source: "chat" }, { id: "s2", contactId: "k2", createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(), day: day(-3), clientName: "Marcelle Salviano", clientPhone: "5592984078295", quantity: 1, origin: "karrer", byName: null, source: "backfill" }],
    pending: [{ id: "p1", contactId: "k3", day: day(-12), clientName: "João Pereira", clientPhone: "5592900000001", sent: 3, signed: 1, missing: 2, origin: "traffic", daysWaiting: 12 }, { id: "p2", contactId: "k4", day: today, clientName: "Maria Lima", clientPhone: "5592900000002", sent: 1, signed: 0, missing: 1, origin: "karrer", daysWaiting: 0 }],
  };
}

test("página Contratos: cards, filtros, gráfico e tabelas; atualiza sozinha", async ({ page }) => {
  const requests: string[] = [];
  const edits: Array<{ url: string; body: unknown }> = [];
  await page.clock.install();
  await page.addInitScript(() => { (window as unknown as { __printed: number }).__printed = 0; window.print = () => { (window as unknown as { __printed: number }).__printed += 1; };
    // A emulação de mídia "print" do Playwright dispara afterprint sozinha: guarda os ouvintes para disparar só quando o teste quiser.
    const handlers: EventListener[] = []; (window as unknown as { __afterprint: EventListener[] }).__afterprint = handlers;
    const original = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListener, options?: unknown) => { if (type === "afterprint") { handlers.push(listener); return; } original(type, listener, options as boolean); }) as typeof window.addEventListener;
  });
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/contracts/report") { requests.push(url.search); body = report(url.searchParams.get("origin") ?? "all"); }
    else if (/^\/api\/contracts\/events\//.test(url.pathname)) { edits.push({ url: url.pathname, body: route.request().postDataJSON() }); body = { ok: true }; }
    else if (/^\/api\/contracts\/client\//.test(url.pathname)) body = { generatedAt: new Date().toISOString(), contact: { id: "k1", name: "ELISANGELA FIGUEIREDO MARINHO", phone: "5592911946544" }, leadStage: "contract_signed", contracts: { sent: 3, signed: 2, sentOn: day(-20), signedOn: day(-5), status: "partial" }, referral: { status: "filed", sentOn: day(-5), filedOn: day(-2) }, processes: [{ id: "p1", internalCode: "KRR-2026-0001", cnj: "00012345620268040001", title: "Elisangela x Banco Exemplo S.A.", status: "active", phase: "Conhecimento", stage: "Inicial", situation: "Aguardando citação do réu", court: "TJAM", comarca: "Manaus", lastMovementOn: day(-2), lastMovementTitle: "Petição inicial protocolada", responsible: "Dra. Kariny", parties: "Elisangela × Banco Exemplo S.A." }] };
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Contratos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Contratos", exact: true })).toBeVisible();
  const cards = page.locator(".contracts-card");
  await expect(cards).toHaveCount(6);
  await expect(cards.filter({ hasText: "Assinados hoje" }).locator("strong")).toHaveText("2");
  await expect(cards.filter({ hasText: "Assinados no mês" }).locator("strong")).toHaveText("18");
  await expect(cards.filter({ hasText: "Enviados, sem assinar" }).locator("strong")).toHaveText("9");
  await expect(page.locator(".contracts-chart svg rect.bar.signed")).toHaveCount(30);
  await expect(page.locator(".contracts-table").first()).toContainText("João Pereira");
  await expect(page.locator(".contracts-table").last()).toContainText("Histórico anterior");

  // Filtros refazem a consulta com a origem e o período escolhidos.
  await page.getByRole("button", { name: "Tráfego", exact: true }).click();
  await expect.poll(() => requests.some((search) => search.includes("origin=traffic"))).toBe(true);
  await page.getByRole("button", { name: "Hoje", exact: true }).click();
  await expect.poll(() => requests.some((search) => search.includes(`from=${today}&to=${today}`))).toBe(true);
  await page.getByRole("button", { name: "30 dias", exact: true }).click();
  await page.getByRole("button", { name: "Por semana" }).click();
  await expect(page.locator(".contracts-chart svg rect.bar.signed")).toHaveCount(5);
  await page.getByRole("button", { name: "Por mês" }).click();
  await expect(page.locator(".contracts-chart svg rect.bar.signed")).toHaveCount(12);
  await page.getByRole("button", { name: "Por dia" }).click();
  await page.locator(".contracts-chart svg g[tabindex]").nth(10).hover();
  await expect(page.locator(".contracts-chart-tip")).toContainText("Assinados:");
  await page.getByRole("button", { name: "Todas as origens" }).click();

  // Todo o período
  await page.getByRole("button", { name: "Todo o período" }).click();
  await expect.poll(() => requests.some((search) => search.includes("all=1"))).toBe(true);
  await page.getByRole("button", { name: "30 dias", exact: true }).click();

  // Editar a quantidade de um contrato assinado
  const signedTable = page.locator(".contracts-table").last();
  await signedTable.getByRole("button", { name: "Editar" }).first().click();
  const editModal = page.getByRole("dialog", { name: "Contratos assinados" });
  await editModal.getByRole("button", { name: "Aumentar" }).click();
  await expect(editModal.locator("output")).toHaveText("3");
  await editModal.getByRole("button", { name: "Salvar" }).click();
  await expect.poll(() => edits.length).toBe(1);
  expect(edits[0]).toEqual({ url: "/api/contracts/events/s1", body: { quantity: 3 } });

  // Relatório em PDF do cliente: monta a folha e chama a impressão
  await signedTable.getByRole("button", { name: "PDF" }).first().click();
  await expect(page.locator(".contract-client-print")).toContainText("ELISANGELA FIGUEIREDO MARINHO");
  await expect(page.locator(".contract-client-print")).toContainText("Parcialmente assinado");
  await expect(page.locator(".contract-client-print")).toContainText("0001234-56.2026.8.04.0001");
  await expect(page.locator(".contract-client-print")).toContainText("Petição inicial protocolada");
  expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
  await page.evaluate(() => (window as unknown as { __afterprint: EventListener[] }).__afterprint.forEach((handler) => handler(new Event("afterprint"))));
  await expect(page.locator(".contract-client-print")).toHaveCount(0);

  // Atualização automática: sem clicar em nada, a página volta a consultar.
  const before = requests.length;
  await page.clock.fastForward(31_000);
  await expect.poll(() => requests.length).toBeGreaterThan(before);
  if (test.info().project.name === "desktop") await page.screenshot({ path: `tmp/contracts-page-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
  else await page.screenshot({ path: `tmp/contracts-page-mobile-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("chat: marcar Contrato assinado pela etiqueta pergunta quantos contratos e envia a quantidade", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  const conversation = { id: "c1", contactId: "k1", name: "Cliente Teste", phone: "5592990000001", createdAt: now, bank: null, stage: "awaiting_contract", classification: "warm", score: 50, lastMessage: "oi", lastMessageType: "text", lastMessageAt: now, unreadCount: 0, online: false, lastSeenAt: now, waitingSince: null, serviceStatus: "in_progress", assigneeId: null, assigneeName: null, avatarUrl: null, instanceRef: "env-default", isGroup: false, archived: false };
  const tags = [{ id: "awaiting_contract", name: "Aguardando contrato", color: "#c79a1e", selected: true, assignedAt: null, assignedByName: null }, { id: "contract_sent", name: "Contrato enviado", color: "#d9731c", selected: false, assignedAt: null, assignedByName: null }, { id: "contract_signed", name: "Contrato assinado", color: "#3e8f4f", selected: false, assignedAt: null, assignedByName: null }];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/conversations") body = { conversations: [conversation], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (/\/api\/conversations\/[^/]+\/tags$/.test(url.pathname)) { if (route.request().method() === "PATCH") patches.push(route.request().postDataJSON() as Record<string, unknown>); body = { tags, history: [], contracts: { sent: null, signed: null } }; }
    else if (/\/api\/conversations\/[^/]+\/messages$/.test(url.pathname)) body = { messages: [], hasMore: false, nextCursor: null };
    else if (/\/api\/conversations\/[^/]+\/(assignment|entry)-events$/.test(url.pathname)) body = { events: [] };
    else if (url.pathname === "/api/chat/zapi-channels") body = { channels: [] };
    else if (url.pathname === "/api/chat/attendants") body = { attendants: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=chat");
  await page.getByRole("button", { name: /Cliente Teste/ }).click();
  await page.getByRole("button", { name: "Gerenciar etiquetas" }).click();
  await page.getByRole("dialog", { name: "Etiquetas do lead" }).getByRole("button", { name: "Contrato assinado" }).click();
  const prompt = page.getByRole("dialog", { name: "Contrato assinado" });
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Aumentar" }).click();
  await prompt.getByRole("button", { name: "Aumentar" }).click();
  await expect(prompt.locator("output")).toHaveText("3");
  await page.waitForTimeout(250);
  if (test.info().project.name === "desktop") await page.screenshot({ path: `tmp/contracts-count-modal-${process.env.UI_THEME ?? "dark"}.png` });
  await prompt.getByRole("button", { name: "Confirmar" }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0]).toEqual({ tagId: "contract_signed", active: true, contractCount: 3 });

  // Status do atendimento também pede a quantidade.
  await page.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Status do atendimento" }).click();
  const status = page.getByRole("dialog", { name: "Status do atendimento" });
  await status.getByRole("button", { name: "Contrato enviado" }).click();
  await expect(status.getByText("Quantos contratos?")).toBeVisible();
});

test("relatório em PDF do cliente: folha de impressão legível (claro, fundo branco)", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __printed: number }).__printed = 0; window.print = () => { (window as unknown as { __printed: number }).__printed += 1; };
    const original = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListener, options?: unknown) => { if (type === "afterprint") return; original(type, listener, options as boolean); }) as typeof window.addEventListener;
  });
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/contracts/report") body = report("all");
    else if (/^\/api\/contracts\/client\//.test(url.pathname)) body = { generatedAt: new Date().toISOString(), contact: { id: "k1", name: "ELISANGELA FIGUEIREDO MARINHO", phone: "5592911946544" }, leadStage: "contract_signed", contracts: { sent: 3, signed: 2, sentOn: day(-20), signedOn: day(-5), status: "partial" }, referral: { status: "filed", sentOn: day(-5), filedOn: day(-2) }, processes: [{ id: "p1", internalCode: "KRR-2026-0001", cnj: "00012345620268040001", title: "Elisangela x Banco Exemplo S.A.", status: "active", phase: "Conhecimento", stage: "Inicial", situation: "Aguardando citação do réu", court: "TJAM", comarca: "Manaus", lastMovementOn: day(-2), lastMovementTitle: "Petição inicial protocolada", responsible: "Dra. Kariny", parties: "Elisangela × Banco Exemplo S.A." }, { id: "p2", internalCode: "KRR-2026-0002", cnj: null, title: "Elisangela x Financeira Y", status: "active", phase: null, stage: null, situation: null, court: null, comarca: null, lastMovementOn: null, lastMovementTitle: null, responsible: null, parties: null }] };
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=contracts");
  await page.locator(".contracts-table").last().getByRole("button", { name: "PDF" }).first().click();
  const sheet = page.locator(".contract-client-print");
  await expect(sheet).toContainText("Parcialmente assinado");
  expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
  if (test.info().project.name === "desktop") {
    await page.emulateMedia({ media: "print" });
    await page.screenshot({ path: "tmp/contracts-pdf.png", fullPage: true });
    await page.pdf({ path: "tmp/contracts-pdf.pdf", printBackground: true });
  }
});

test("relatório geral em PDF: todos os contratos, horário, gráficos de dias e meses", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __printed: number }).__printed = 0; window.print = () => { (window as unknown as { __printed: number }).__printed += 1; };
    const original = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListener, options?: unknown) => { if (type === "afterprint") return; original(type, listener, options as boolean); }) as typeof window.addEventListener;
  });
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true } };
  const many = report("all");
  many.signed = Array.from({ length: 38 }, (_, index) => ({ id: "m" + index, contactId: "k" + index, createdAt: new Date(Date.now() - (38 - index) * 20 * 3_600_000).toISOString(), day: day(-Math.floor((38 - index) / 1.3)), clientName: "Cliente Número " + (index + 1) + " da Silva", clientPhone: null, quantity: index % 7 === 0 ? 2 : 1, origin: "traffic" as const, byName: index % 3 === 0 ? null : "Maninho Criativos", source: index % 3 === 0 ? "backfill" : "chat" }));
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/contracts/report") body = many;
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=contracts");
  await page.getByRole("button", { name: "Relatório geral em PDF" }).click();
  const sheet = page.locator(".contracts-overview-print");
  await expect(sheet).toContainText("Relatório geral de contratos");
  await expect(sheet).toContainText("Dias com mais contratos");
  await expect(sheet).toContainText("crescimento e queda");
  await expect(sheet).toContainText("Cliente Número 38 da Silva");
  await expect(sheet.locator(".cop-rows tbody tr")).toHaveCount(38);
  expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
  if (test.info().project.name === "desktop") {
    await page.emulateMedia({ media: "print" });
    await sheet.screenshot({ path: "tmp/contracts-overview.png" });
    await page.pdf({ path: "tmp/contracts-overview.pdf", printBackground: true });
  }
});
