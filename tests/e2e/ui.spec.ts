import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";

const now = new Date().toISOString();

async function mockAnonymous(page: Page) {
  await page.route("**/api/auth/status", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ setupRequired: false, user: null, features: { googleDrive: false } }),
  }));
}

async function mockDashboard(
  page: Page,
  additionalConversations: () => unknown[] = () => [],
  messagePage: (url: URL) => unknown = () => ({ messages: [], hasMore: false, nextCursor: null }),
  permissions = { chat: true, leads: true, clients: true, settings: true },
) {
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: "/karrer-logo.png", professionalRole: "Administradora", permissions };
  const conversationOverrides = new Map<string, Record<string, unknown>>();
  const availableTags = [
    { id: "tag-waiting-contract", name: "Aguardando contrato", color: "#9b6a35" },
    { id: "tag-contract-signed", name: "Contrato assinado", color: "#3e7c4a" },
  ];
  const selectedTags = new Set<string>();
  const tagHistory: Array<Record<string, unknown>> = [];
  const conversations = [{
    id: "conversation-1", contactId: "contact-1", createdAt: now, name: "Maria Oliveira", phone: "5592999999999",
    bank: "Banco Exemplo", stage: "Documentação", classification: "hot", score: 86, lastMessage: "Enviei os documentos",
    lastMessageType: "text", lastMessageAt: now, unreadCount: 2, online: false, lastSeenAt: now, waitingSince: now, serviceStatus: "new", assigneeId: "admin-1", assigneeName: "Ana Karrer", avatarUrl: "/karrer-logo.png",
    firstResponseMinutes: 279, firstResponderId: "admin-1", firstResponderName: "Ana Karrer",
    lunaAutonomousEnabled: false,
  }];
  const contacts = [{
    id: "contact-1", phone: "5592999999999", name: "Maria Oliveira", cpf: null, rg: null, rgIssuer: null,
    birthDate: null, email: "maria@example.com", addressLine: null, city: "Manaus", state: "AM", postalCode: null,
    bank: "Banco Exemplo", ccb: null, profileComplete: true, createdAt: now,
  }];
  const users = [
    { ...user, active: true, emailVerified: true, instagram: "@anakarrer", online: true, lastSeenAt: now, createdAt: now },
    { id: "user-2", name: "João Lima", email: "joao@karrer.test", role: "attendant", avatarUrl: null, professionalRole: "Advogado", permissions: { chat: true, leads: true, clients: true, settings: false }, active: true, emailVerified: true, instagram: "@joaolima", online: false, lastSeenAt: now, createdAt: now },
  ];

  await page.route("**/api/**", async (route) => {
    const requestUrl = new URL(route.request().url());
    const path = requestUrl.pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: { googleDrive: false } };
    else if (path === "/api/team-chat/summary") body = { members: users.map((member) => ({ id: member.id, name: member.name, online: member.online })), unreadCount: 0, mentionCount: 0 };
    else if (path === "/api/team-chat/messages" && route.request().method() === "GET") body = { messages: [], hasMore: false, nextCursor: null };
    else if (path === "/api/team-chat/read") body = { lastReadId: 0 };
    else if (path === "/api/conversations") body = { conversations: [...conversations, ...additionalConversations()].map((conversation: any) => ({ ...conversation, ...(conversationOverrides.get(conversation.id) ?? {}) })) };
    else if (path === "/api/tasks" && route.request().method() === "GET") {
      const requestedPage = Number(requestUrl.searchParams.get("page") ?? 1) || 1;
      const requestedLimit = Number(requestUrl.searchParams.get("limit") ?? 50) || 50;
      body = { tasks: [], pagination: { page: requestedPage, limit: requestedLimit, total: 0, pages: 0 } };
    }
    else if (path === "/api/calendar/events" && route.request().method() === "GET") body = { events: [] };
    else if (path === "/api/tasks" && route.request().method() === "POST") body = { task: { id: "task-created" } };
    else if (path === "/api/tasks/process-options" && route.request().method() === "GET") body = { processes: [{ id: "process-1", internalCode: "KRR-2026-0001", cnjNumber: "0000000-00.2026.8.04.0001", title: "Processo teste" }] };
    else if (path === "/api/processes" && route.request().method() === "GET") body = { processes: [] };
    else if (path === "/api/contacts") body = { contacts };
    else if (path === "/api/contacts/contact-1" && route.request().method() === "PATCH") {
      const input = route.request().postDataJSON() as Record<string, string>;
      Object.assign(contacts[0], input, { profileComplete: Boolean(input.name && input.cpf) });
      body = { ok: true, id: "contact-1", profileComplete: contacts[0].profileComplete };
    }
    else if (path === "/api/leads/summary") body = { total: 1, hot: 1, warm: 0, cold: 0, averageFirstResponseMinutes: 4, daily: [] };
    else if (path === "/api/leads/attendants") body = { attendants: [
      { id: "admin-1", name: "Ana Karrer", avatarUrl: "/karrer-logo.png", online: true, activeCount: 1, waitingCount: 0 },
      { id: "user-2", name: "João Lima", avatarUrl: null, online: false, activeCount: 1, waitingCount: 0 },
      { id: "user-3", name: "Lia Costa", avatarUrl: null, online: false, activeCount: 0, waitingCount: 0 },
    ] };
    else if (path === "/api/chat/attendants") body = { attendants: users.filter((member) => member.active && member.permissions.chat).map(({ id, name }) => ({ id, name })) };
    else if (path === "/api/link-preview") body = {
      url: requestUrl.searchParams.get("url"), title: "Documento compartilhado", description: "Confira o documento enviado pelo cliente.", siteName: "Adobe Acrobat",
    };
    else if (path === "/api/settings/users") body = { users };
    else if (/\/api\/leads\/[^/]+\/stage$/.test(path) && route.request().method() === "PATCH") {
      const conversationId = path.split("/").at(-2)!;
      const input = route.request().postDataJSON() as { stage: string };
      conversationOverrides.set(conversationId, { ...(conversationOverrides.get(conversationId) ?? {}), stage: input.stage });
      body = { ok: true, stage: input.stage };
    }
    else if (/\/api\/conversations\/[^/]+\/read$/.test(path) && route.request().method() === "POST") {
      const conversationId = path.split("/").at(-2)!;
      conversationOverrides.set(conversationId, { ...(conversationOverrides.get(conversationId) ?? {}), unreadCount: 0, waitingSince: null, serviceStatus: "in_progress", assigneeId: user.id, assigneeName: user.name });
      body = { ok: true, unreadCount: 0, serviceStatus: "in_progress", assigneeId: user.id, assigneeName: user.name };
    }
    else if (/\/api\/conversations\/[^/]+\/assignment-events$/.test(path) && route.request().method() === "GET") body = { events: [] };
    else if (/\/api\/conversations\/[^/]+\/assignee$/.test(path) && route.request().method() === "PATCH") {
      const conversationId = path.split("/").at(-2)!;
      const input = route.request().postDataJSON() as { userId: string | null };
      const assignee = users.find((item) => item.id === input.userId) ?? null;
      conversationOverrides.set(conversationId, { ...(conversationOverrides.get(conversationId) ?? {}), assigneeId: assignee?.id ?? null, assigneeName: assignee?.name ?? null, ...(assignee ? { lunaAutonomousEnabled: false } : {}) });
      body = { ok: true, assigneeName: assignee?.name ?? null };
    }
    else if (/\/api\/conversations\/[^/]+\/luna$/.test(path) && route.request().method() === "PATCH") {
      const conversationId = path.split("/").at(-2)!;
      const input = route.request().postDataJSON() as { enabled: boolean };
      conversationOverrides.set(conversationId, { ...(conversationOverrides.get(conversationId) ?? {}), lunaAutonomousEnabled: input.enabled, ...(input.enabled ? { assigneeId: null, assigneeName: null } : {}) });
      body = { ok: true, lunaAutonomousEnabled: input.enabled };
    }
    else if (/\/api\/conversations\/[^/]+\/status$/.test(path) && route.request().method() === "PATCH") {
      const conversationId = path.split("/").at(-2)!;
      const input = route.request().postDataJSON() as { status: string };
      conversationOverrides.set(conversationId, { ...(conversationOverrides.get(conversationId) ?? {}), serviceStatus: input.status });
      body = { ok: true, status: input.status };
    }
    else if (/\/api\/conversations\/[^/]+\/tags$/.test(path)) {
      if (route.request().method() === "PATCH") {
        const input = route.request().postDataJSON() as { tagId: string; active: boolean };
        if (input.active) selectedTags.add(input.tagId); else selectedTags.delete(input.tagId);
        const tag = availableTags.find((item) => item.id === input.tagId)!;
        tagHistory.unshift({ id: `history-${tagHistory.length + 1}`, tagId: tag.id, name: tag.name, color: tag.color,
          action: input.active ? "added" : "removed", actorName: "Ana Karrer", createdAt: now });
      }
      body = { tags: availableTags.map((tag) => ({ ...tag, selected: selectedTags.has(tag.id), assignedAt: selectedTags.has(tag.id) ? now : null,
        assignedByName: selectedTags.has(tag.id) ? "Ana Karrer" : null })), history: tagHistory };
    }
    else if (path.endsWith("/media") && route.request().method() === "POST") body = { message: { id: "message-upload", conversationId: "conversation-1", direction: "outbound", type: "image", body: "Imagem de teste", fileName: "foto.png", mediaKey: "uploads/test/foto.png", duration: null, status: "sent", createdAt: now } };
    else if (path.endsWith("/messages")) body = messagePage(requestUrl);
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width + 1);
}

test("login e cadastro público permanecem utilizáveis", async ({ page }) => {
  await mockAnonymous(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Entrar no sistema" })).toBeVisible();
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.getByRole("heading", { name: "Cadastre-se" })).toBeVisible();
  await expect(page.getByLabel("Foto de perfil *")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("tema claro e escuro persistem sem alterar o fluxo de login", async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem("karrer.theme")) localStorage.setItem("karrer.theme", "light"); });
  await mockAnonymous(page);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Ativar modo escuro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("karrer.theme"))).toBe("dark");
  await expect(page.locator(".auth-card")).toHaveCSS("background-color", "rgb(33, 30, 27)");
  await expect(page.getByRole("heading", { name: "Entrar no sistema" })).toHaveCSS("color", "rgb(255, 247, 237)");
  await expect(page.getByText("Acesso seguro")).toHaveCSS("color", "rgb(224, 180, 91)");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Ativar modo claro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("boas-vindas apresenta trilha guiada e tutorial navegável", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("karrer.theme", "dark"));
  await mockDashboard(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Bem-vindo", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Bem-vindo(a) ao Sistema Karrer", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Uma trilha simples para começar", exact: true })).toBeVisible();
  await expect(page.getByText("3 movimentos", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Chat de atendimento.*Ver tutorial passo a passo/ }).click();
  const dialog = page.getByRole("dialog", { name: "Chat de atendimento" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Etapa 1 de 6", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("img", { name: "Ilustração do módulo Chat de atendimento" })).toBeVisible();
  await dialog.getByRole("button", { name: "Próximo passo" }).click();
  await expect(dialog.getByText("Etapa 2 de 6", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Anterior" }).click();
  await expect(dialog.getByText("Etapa 1 de 6", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("modo escuro mantém superfícies internas legíveis nas páginas principais", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("karrer.theme", "dark"));
  await mockDashboard(page);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  async function expectDarkSurface(selector: string) {
    const styles = await page.locator(selector).first().evaluate((element) => {
      const computed = getComputedStyle(element);
      return `${computed.backgroundColor} ${computed.backgroundImage}`;
    });
    expect(styles).not.toMatch(/255,\s*255,\s*255|255,\s*253,\s*250|252,\s*250,\s*247/);
  }

  await expectDarkSurface(".chat-welcome");
  await page.getByRole("button", { name: "Clientes", exact: true }).click();
  await page.getByRole("button", { name: "Novo cliente" }).click();
  await page.getByRole("button", { name: /Cliente novo/ }).click();
  await expect(page.locator(".client-origin-field")).toBeVisible();
  await expectDarkSurface(".client-origin-field");
  await expectDarkSurface(".clients-page .client-form .form-actions");
  await page.getByRole("button", { name: "Fechar", exact: true }).first().click();
  await page.getByRole("button", { name: "Agenda", exact: true }).click();
  await expect(page.locator(".planning-hero")).toBeVisible();
  await expectDarkSurface(".planning-hero");
  await expectDarkSurface(".calendar-shell");
});

test("página de tarefas cria uma demanda com chave idempotente", async ({ page }) => {
  await mockDashboard(page);
  let submitted: Record<string, unknown> | null = null;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/tasks") && request.method() === "POST") submitted = request.postDataJSON() as Record<string, unknown>;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Tarefas", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tarefas e demandas", exact: true })).toBeVisible();
  await expect(page.locator(".task-board .task-column")).toHaveCount(4);
  await expect(page.locator(".task-column-todo > header")).toContainText("A fazer");
  await expect(page.locator(".task-column-in_progress > header")).toContainText("Em andamento");
  await page.getByRole("textbox", { name: "Processo", exact: true }).click();
  await expect(page.getByRole("option", { name: /KRR-2026-0001/ })).toBeVisible({ timeout: 2000 });
  await page.getByRole("option", { name: /KRR-2026-0001/ }).click();
  await page.getByLabel("Título").fill("Conferir contrato do cliente");
  await page.getByLabel("Responsável").selectOption("user-2");
  await page.getByLabel("Prioridade").selectOption("high");
  await page.getByLabel("Prazo").fill("2026-10-31T10:00");
  await page.getByLabel("Descrição").fill("Revisar documentos e retornar ao cliente.");
  await page.getByRole("button", { name: "Criar tarefa", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Demanda encaminhada para a equipe.");
  expect(submitted).toMatchObject({ title: "Conferir contrato do cliente", assigneeId: "user-2", priority: "high", description: "Revisar documentos e retornar ao cliente.", processId: "process-1" });
  expect(typeof submitted?.idempotencyKey).toBe("string");
  expect(String(submitted?.idempotencyKey ?? "")).not.toHaveLength(0);
  await expectNoHorizontalOverflow(page);
});

test("cadastro preserva banco e CCB ao trocar a área antes de salvar", async ({ page }) => {
  await mockDashboard(page);
  let submitted: Record<string, unknown> | null = null;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/contacts/contact-1") && request.method() === "PATCH") submitted = request.postDataJSON() as Record<string, unknown>;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Clientes", exact: true }).click();
  await page.locator(".lead-card", { hasText: "Maria Oliveira" }).getByRole("button", { name: /Editar/ }).first().click();
  await page.locator('.client-form [name="bank"]').fill("Banco Atualizado");
  await page.locator('.client-form [name="ccb"]').fill("CCB-123");
  await page.locator('.client-form [name="serviceArea"]').selectOption("labor");
  await page.locator('.client-form [name="sad_employer"]').fill("Karrer Logística");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page.getByRole("status")).toContainText("Dados do cliente atualizados no banco.");
  expect(submitted).toMatchObject({ bank: "Banco Atualizado", ccb: "CCB-123", serviceArea: "labor", serviceAreaDetails: { employer: "Karrer Logística" } });
});

test("agenda mensal exibe resumo e calendário sem overflow", async ({ page }) => {
  await mockDashboard(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Agenda da Karrer", exact: true })).toBeVisible();
  await expect(page.locator(".calendar-summary-card")).toHaveCount(4);
  await expect(page.locator(".calendar-shell")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("chat interno marca pessoa e toda a equipe sem cobrir a navegação", async ({ page }, testInfo) => {
  await mockDashboard(page);
  const submissions: string[] = [];
  await page.route("**/api/team-chat/messages", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const data = route.request().postData() ?? "";
    submissions.push(data);
    const all = data.includes('name="mentionAll"\r\n\r\ntrue');
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ message: {
      id: submissions.length, authorId: "admin-1", authorName: "Ana Karrer", body: submissions.length === 1 ? "Pode revisar?" : "Reunião agora",
      authorAvatarUrl: "/karrer-logo.png", imageUrl: null, mentionAll: all, mentions: all ? [] : [{ id: "user-2", name: "João Lima" }], createdAt: now,
    } }) });
  });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Chat interno da equipe" });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Chat interno da equipe" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("1 online na equipe");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-team-chat.png`, fullPage: true });
  await dialog.getByRole("button", { name: "Marcar pessoas" }).click();
  await dialog.getByRole("option", { name: /João Lima/ }).click();
  await expect(dialog.locator(".team-chat-selected-mentions")).toContainText("@João Lima");
  await dialog.getByLabel("Mensagem para a equipe").fill("Pode revisar?");
  await dialog.getByRole("button", { name: "Enviar ao chat interno" }).click();
  await expect(dialog).toContainText("Pode revisar?");
  await expect(dialog.locator(".team-chat-message .team-chat-avatar img")).toHaveCount(1);
  expect(submissions[0]).toContain("user-2");
  await dialog.getByRole("button", { name: "Marcar pessoas" }).click();
  await dialog.getByRole("option", { name: "@todos" }).click();
  await dialog.getByLabel("Mensagem para a equipe").fill("Reunião agora");
  await dialog.getByRole("button", { name: "Enviar ao chat interno" }).click();
  await expect(dialog).toContainText("Reunião agora");
  expect(submissions[1]).toContain('name="mentionAll"\r\n\r\ntrue');
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole("button", { name: "Fechar chat interno" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeVisible();
});

test("print colado no chat interno mostra prévia antes do envio", async ({ page }) => {
  await mockDashboard(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Chat interno da equipe" }).click();
  const dialog = page.getByRole("dialog", { name: "Chat interno da equipe" });
  await dialog.getByLabel("Mensagem para a equipe").evaluate((element) => {
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "print.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
  });
  await expect(dialog.getByAltText("Prévia do print")).toBeVisible();
  await expect(dialog.getByText("print.png")).toBeVisible();
  await dialog.getByRole("button", { name: "Remover print" }).click();
  await expect(dialog.getByAltText("Prévia do print")).toHaveCount(0);
});

test("links colados no chat interno ficam clicáveis", async ({ page }) => {
  const sharedUrl = "https://example.com/guia";
  await mockDashboard(page);
  await page.route("**/api/team-chat/messages", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({
      messages: [{ id: 1, authorId: "user-2", authorName: "João Lima", authorAvatarUrl: null, body: `Acesse ${sharedUrl}.`, imageUrl: null, audioUrl: null, mentionAll: false, mentions: [], createdAt: now }],
      hasMore: false,
      nextCursor: null,
    }) });
  });
  const previewRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/link-preview")) previewRequests.push(request.url());
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Chat interno da equipe" }).click();
  const dialog = page.getByRole("dialog", { name: "Chat interno da equipe" });
  const messageLink = dialog.getByRole("link", { name: sharedUrl });
  await expect(messageLink).toHaveAttribute("href", sharedUrl);
  await expect(messageLink).toHaveAttribute("target", "_blank");
  await expect(messageLink).toHaveAttribute("rel", /noopener/);
  expect(previewRequests).toEqual([]);
});

test("painel principal abre todos os módulos autorizados", async ({ page }, testInfo) => {
  await mockDashboard(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Conversas", exact: true })).toBeVisible();
  await expect(page.getByAltText("Foto de Maria Oliveira").first()).toBeVisible();
  await expect(page.getByLabel("2 mensagens não lidas")).toBeVisible();
  await expect(page.getByText("Suas conversas em um só lugar")).toBeVisible();
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await expect(page.locator(".conversation-assignee")).toContainText("Ana Karrer atendendo");
  await expect(page.getByLabel("2 mensagens não lidas")).toHaveCount(0);
  await page.getByRole("button", { name: "Direcionar atendimento" }).click();
  await page.getByRole("option", { name: "João Lima" }).click();
  await expect(page.locator(".conversation-assignee")).toContainText("João Lima atendendo");
  await page.getByRole("button", { name: "Status do atendimento" }).click();
  for (const label of ["Aguardando contrato", "Contrato enviado", "Contrato assinado", "Encaminhado ao Jurídico"]) await expect(page.getByRole("radiogroup", { name: "Etapa do lead" }).getByRole("button", { name: label })).toBeVisible();
  await page.getByRole("button", { name: "Aguardando cliente" }).click();
  await page.getByRole("button", { name: "Salvar status" }).click();
  await expect(page.locator(".conversation-service-status")).toContainText("Aguardando cliente");
  await expect(page.locator(".chat-contact .badge")).toHaveCount(1);
  if (testInfo.project.name === "mobile") await page.getByRole("button", { name: "Voltar às conversas" }).click();
  await page.getByRole("button", { name: "Minhas" }).click();
  await expect(page.locator(".conversation-list .conversation-row").filter({ hasText: "Maria Oliveira" })).toHaveCount(0);
  await page.getByRole("button", { name: "Todas" }).click();
  await page.getByRole("button", { name: "Clientes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Clientes", exact: true })).toBeVisible();
  await expect(page.getByText("(92) 99999-9999")).toBeVisible();
  await page.getByRole("button", { name: "Filtrar por hora de entrada" }).click();
  await expect(page.getByRole("dialog", { name: "Hora de entrada" })).toBeVisible();
  await page.getByRole("button", { name: /Todos os horários/ }).click();
  if (testInfo.project.name === "desktop") await testInfo.attach("leads-page", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-leads-page.png`, fullPage: true });

  await expect(page.getByText("Cadastros completos")).toBeVisible();
  await expect(page.getByText("Com banco informado")).toBeVisible();
  const mariaCard = page.locator(".lead-card", { hasText: "Maria Oliveira" });
  await mariaCard.getByRole("button", { name: /Editar/ }).first().click();
  await expect(page.getByRole("heading", { name: "Editar cliente" })).toBeVisible();
  await expect(page.locator('.client-form [name="phone"]')).toHaveValue("(92) 99999-9999");
  await page.locator('.client-form [name="cpf"]').fill("11144477735");
  await page.locator('.client-form [name="bank"]').fill("Banco Atualizado");
  await page.locator('.client-form [name="rgIssuer"]').fill("SSP-AM");
  await page.locator('.client-form [name="classification"]').selectOption("cold");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page.getByRole("status")).toContainText("Dados do cliente atualizados no banco.");
  await mariaCard.getByRole("button", { name: /Editar/ }).first().click();
  await expect(page.locator('.client-form [name="cpf"]')).toHaveValue("111.444.777-35");
  await expect(page.locator('.client-form [name="rgIssuer"]')).toHaveValue("SSP-AM");
  await expect(page.locator('.client-form [name="classification"]')).toHaveValue("cold");
  if (testInfo.project.name === "desktop") await testInfo.attach("clients-page", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-clients-page.png`, fullPage: true });

  await page.getByRole("button", { name: "Fechar", exact: true }).first().click();
  await page.getByRole("button", { name: "Configurações" }).click();
  await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();
  await expect(page.getByText("Equipe online")).toBeVisible();
  if (process.env.CAPTURE_UI) await page.locator(".online-team").screenshot({ path: `tmp/${testInfo.project.name}-online-team-${process.env.UI_THEME ?? "dark"}.png` });
  await page.getByRole("button", { name: "Ver informações de João Lima" }).click();
  const userDialog = page.getByRole("dialog", { name: "Informações do usuário" });
  await expect(userDialog).toBeVisible();
  await expect(userDialog.getByText("@joaolima", { exact: true })).toBeVisible();
  await expect(page.getByText("As permissões só podem ser alteradas pelo administrador master.")).toBeVisible();
  const chatPermission = userDialog.getByRole("checkbox", { name: "Permissão Chat de atendimento de João Lima" });
  const clientsPermission = userDialog.getByRole("checkbox", { name: "Permissão Cadastro de clientes de João Lima" });
  await expect(chatPermission).toBeChecked();
  await expect(clientsPermission).toBeChecked();
  await clientsPermission.locator("..").click();
  await userDialog.getByRole("button", { name: "Salvar permissões" }).click();
  await expect(page.getByText("Permissões de João Lima atualizadas no banco.")).toBeVisible();
  await expect(clientsPermission).not.toBeChecked();
  // A função agora se troca na central do usuário (modal), junto com ativar, convite e excluir.
  const roleSelect = userDialog.getByRole("combobox", { name: "Função de João Lima" });
  await expect(roleSelect).toHaveValue("attendant");
  await roleSelect.selectOption("manager");
  await expect(roleSelect).toHaveValue("manager");
  await expectNoHorizontalOverflow(page);
});

test("configurações mantêm contraste e navegação nos dois temas", async ({ page }) => {
  await mockDashboard(page);
  await page.goto("/?view=settings");
  await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();
  await expect(page.getByText("Ambiente protegido")).toBeVisible();
  await expect(page.getByText("Saúde da Z-API")).toBeVisible();
  await expect(page.getByText("Usuários e permissões")).toBeVisible();
  await page.getByRole("button", { name: "Ver informações de Ana Karrer" }).click();
  await expect(page.getByRole("dialog", { name: "Informações do usuário" })).toBeVisible();
  await page.getByRole("dialog", { name: "Informações do usuário" }).getByRole("button", { name: "Abrir foto de Ana Karrer" }).click();
  await expect(page.getByRole("dialog", { name: "Foto do usuário em tamanho completo" })).toBeVisible();
  await page.getByRole("button", { name: "Fechar foto" }).click();
  await page.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Ver informações de João Lima" }).click();
  const permissionsDialog = page.getByRole("dialog", { name: "Informações do usuário" });
  const clientsPermission = permissionsDialog.getByRole("checkbox", { name: "Permissão Cadastro de clientes de João Lima" });
  await expect(clientsPermission).toBeChecked();
  await clientsPermission.locator("..").click();
  await permissionsDialog.getByRole("button", { name: "Salvar permissões" }).click();
  await expect(page.getByText("Permissões de João Lima atualizadas no banco.")).toBeVisible();
  await expect(clientsPermission).not.toBeChecked();
  await page.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Ativar modo escuro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".settings-page")).toBeVisible();
  await page.getByRole("button", { name: "Ver informações de Ana Karrer" }).click();
  await expect(page.locator(".user-profile-hero")).toBeVisible();
  const profileSurface = await page.locator(".user-profile-hero").evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(profileSurface).not.toMatch(/255,\s*255,\s*255|255,\s*253,\s*250|252,\s*250,\s*247/);
  await page.getByRole("button", { name: "Fechar" }).click();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Ativar modo claro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("lista de leads exibe somente 20 registros por página", async ({ page }) => {
  await mockDashboard(page, () => Array.from({ length: 24 }, (_, index) => ({
    id: `conversation-${index + 2}`,
    contactId: `contact-${index + 2}`,
    createdAt: now,
    name: `Lead paginação ${String(index + 1).padStart(2, "0")}`,
    phone: `55929${String(10000000 + index)}`,
    bank: null,
    stage: "Primeiro contato",
    classification: "warm",
    score: 50,
    lastMessage: "Olá",
    lastMessageType: "text",
    lastMessageAt: now,
    unreadCount: 0,
    online: false,
    lastSeenAt: null,
    waitingSince: null,
    serviceStatus: "new",
    assigneeId: null,
    assigneeName: null,
    avatarUrl: null,
    firstResponseMinutes: null,
    firstResponderId: null,
    firstResponderName: null,
  })));
  await page.goto("/");
  await page.getByRole("button", { name: "Clientes", exact: true }).click();

  const rows = page.locator(".lead-card");
  await expect(rows).toHaveCount(20);
  await expect(page.getByText("Mostrando 1–20 de 25 pessoas")).toBeVisible();
  await expect(page.getByText("Página 1 de 2")).toBeVisible();
  await expect(page.getByRole("button", { name: "Página anterior" })).toBeDisabled();

  await page.getByRole("button", { name: "Próxima página" }).click();
  await expect(rows).toHaveCount(5);
  await expect(page.getByText("Mostrando 21–25 de 25 pessoas")).toBeVisible();
  await expect(page.getByText("Página 2 de 2")).toBeVisible();

  await page.getByPlaceholder("Buscar lead").fill("Maria Oliveira");
  await expect(rows).toHaveCount(1);
  await expect(page.getByText("Mostrando 1–1 de 1 pessoas")).toBeVisible();
  await expect(page.getByText("Página 1 de 1")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("administrador autoriza a Luna por conversa e atendimento humano a desativa", async ({ page }) => {
  await mockDashboard(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Ativar atendimento da Luna" }).click();
  await expect(page.getByRole("button", { name: "Desativar atendimento da Luna" })).toBeVisible();
  await expect(page.getByText("Luna ativa").first()).toBeVisible();
  await expect(page.locator(".conversation-assignee")).toHaveCount(0);

  await page.getByRole("button", { name: "Direcionar atendimento" }).click();
  await page.getByRole("option", { name: "João Lima" }).click();
  await expect(page.getByRole("button", { name: "Ativar atendimento da Luna" })).toBeVisible();
  await expect(page.locator(".conversation-luna")).toHaveCount(0);
  await expect(page.locator(".conversation-assignee")).toContainText("João Lima atendendo");
  await expectNoHorizontalOverflow(page);
});

test("etiquetas do chat mantêm histórico de inclusão e remoção", async ({ page }) => {
  await mockDashboard(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await page.getByRole("button", { name: "Gerenciar etiquetas" }).click();
  const modal = page.getByRole("dialog", { name: "Etiquetas do lead" });
  await expect(modal).toBeVisible();
  const waitingContract = modal.getByRole("button", { name: "Aguardando contrato" });
  await waitingContract.click();
  await expect(waitingContract).toHaveAttribute("aria-pressed", "true");
  await expect(modal).toContainText("Adicionada por Ana Karrer");
  await page.getByRole("button", { name: "Fechar" }).click();
  await expect(page.getByLabel("Etiquetas ativas")).toContainText("Aguardando contrato");
  await page.getByRole("button", { name: "Gerenciar etiquetas" }).click();
  await modal.getByRole("button", { name: "Aguardando contrato" }).click();
  await expect(modal).toContainText("Removida por Ana Karrer");
  await expectNoHorizontalOverflow(page);
});

test("média da primeira resposta muda conforme o atendente", async ({ page }, testInfo) => {
  await mockDashboard(page, () => [{
    id: "conversation-2", contactId: "contact-2", createdAt: now, name: "Contato de João", phone: "5592888888888",
    bank: null, stage: "Primeiro contato", classification: "warm", score: 50, lastMessage: "Respondido",
    lastMessageType: "text", lastMessageAt: now, unreadCount: 0, online: false, lastSeenAt: null,
    waitingSince: null, serviceStatus: "in_progress", assigneeId: "user-2", assigneeName: "João Lima", avatarUrl: null,
    firstResponseMinutes: 14.9, firstResponderId: "user-2", firstResponderName: "João Lima",
  }]);
  await page.goto("/");
  await page.getByRole("button", { name: "Clientes", exact: true }).click();
  await expect(page.locator(".response-time strong")).toContainText("2h 27min");
  const team = page.getByRole("region", { name: "Tempo médio por atendente" });
  await expect(team.locator(".attendant-response-person")).toHaveCount(3);
  await expect(team.getByText("Ana Karrer")).toBeVisible();
  await expect(team.getByText("João Lima")).toBeVisible();
  await expect(team.getByText("Lia Costa")).toBeVisible();
  await expect(team.locator(".attendant-response-person").filter({ hasText: "Ana Karrer" })).toContainText("4h 39min");
  await expect(team.locator(".attendant-response-person").filter({ hasText: "João Lima" })).toContainText("14,9 min");
  await expect(team.locator(".attendant-response-person").filter({ hasText: "Lia Costa" })).toContainText("Nenhuma resposta no período");
  await expect(team.locator(".attendant-response-person").filter({ hasText: "Ana Karrer" })).toContainText("Online");
  await expect(team.locator(".attendant-response-person").filter({ hasText: "Ana Karrer" })).toContainText("Atendendo 1 lead");
  await expect(team.locator(".attendant-response-person").filter({ hasText: "João Lima" })).toContainText("Offline");
  await expect(team.locator(".attendant-response-person").filter({ hasText: "João Lima" })).toContainText("1 lead em andamento");
  await expect(team.locator(".attendant-response-person").filter({ hasText: "Lia Costa" })).toContainText("Sem atendimento ativo");
  await expect(team.locator(".attendant-response-person").filter({ hasText: "Ana Karrer" }).getByRole("img", { name: "Foto de Ana Karrer" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-lead-presence.png`, fullPage: true });
  await page.getByRole("combobox", { name: "Atendente responsável" }).selectOption("admin-1");
  await expect(page.locator(".response-time strong")).toContainText("4h 39min");
  await page.getByRole("combobox", { name: "Atendente responsável" }).selectOption("user-2");
  await expect(page.locator(".response-time strong")).toContainText("14,9 min");
  await page.getByRole("combobox", { name: "Atendente responsável" }).selectOption("unassigned");
  await expect(page.locator(".response-time strong")).toHaveText("—");
});

test("nova conversa aparece em tempo real sem recarregar a página", async ({ page }) => {
  let additionalConversations: unknown[] = [];
  let inboxSocket: WebSocketRoute | null = null;
  await page.routeWebSocket(/\/api\/conversations\/ws$/, (socket) => { inboxSocket = socket; });
  await page.routeWebSocket(/\/api\/conversations\/[^/]+\/ws$/, () => undefined);
  await mockDashboard(page, () => additionalConversations);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Maria Oliveira/ })).toBeVisible();
  await expect.poll(() => Boolean(inboxSocket)).toBe(true);

  additionalConversations = [{
    id: "conversation-2", contactId: "contact-2", createdAt: new Date().toISOString(), name: "Contato em tempo real", phone: "5592888888888",
    bank: null, stage: "Primeiro contato", classification: "warm", score: 50, lastMessage: "Mensagem recebida agora",
    lastMessageType: "text", lastMessageAt: new Date().toISOString(), unreadCount: 1, online: false, lastSeenAt: null, waitingSince: new Date(new Date(now).getTime() - 5 * 60_000).toISOString(), serviceStatus: "new", assigneeId: null, assigneeName: null, avatarUrl: "/karrer-logo.png",
  }];
  inboxSocket!.send(JSON.stringify({ type: "conversation.updated" }));

  await expect(page.getByRole("button", { name: /Contato em tempo real/ })).toBeVisible();
  await expect(page.getByLabel("1 mensagem não lida")).toBeVisible();
  await expect(page.getByRole("button", { name: /Contato em tempo real/ }).locator(".conversation-waiting")).toContainText(/Aguardando há \d+ min/);
  await page.getByRole("button", { name: "Ordenar" }).click();
  await page.getByRole("option", { name: "Maior espera" }).click();
  await expect(page.locator(".conversation-row").first()).toContainText("Contato em tempo real");
  await page.getByRole("button", { name: "Não atribuídas" }).click();
  await expect(page.getByRole("button", { name: /Maria Oliveira/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Todas" }).click();
  const mobileBack = page.getByRole("button", { name: "Voltar às conversas" });
  if (await mobileBack.isVisible()) await mobileBack.click();
  await page.getByRole("button", { name: /Contato em tempo real/ }).click();
  await expect(page.getByLabel("1 mensagem não lida")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Contato em tempo real/ }).locator(".conversation-assignee")).toContainText("Ana Karrer atendendo");
});

test("usuário somente de Leads recebe novas conversas pelo WebSocket", async ({ page }) => {
  let additionalConversations: unknown[] = [];
  let inboxSocket: WebSocketRoute | null = null;
  await page.routeWebSocket(/\/api\/conversations\/ws$/, (socket) => { inboxSocket = socket; });
  await mockDashboard(page, () => additionalConversations, undefined, { chat: false, leads: true, clients: false, settings: false });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Clientes", exact: true })).toBeVisible();
  await expect.poll(() => Boolean(inboxSocket)).toBe(true);
  additionalConversations = [{
    id: "conversation-2", contactId: "contact-2", createdAt: now, name: "Lead novo", phone: "5592888888888",
    bank: null, stage: "Primeiro contato", classification: "warm", score: 50, lastMessage: "Olá",
    lastMessageType: "text", lastMessageAt: now, unreadCount: 1, online: false, lastSeenAt: null,
    waitingSince: now, serviceStatus: "new", assigneeId: null, assigneeName: null, avatarUrl: null,
  }];
  inboxSocket!.send(JSON.stringify({ type: "conversation.updated" }));
  await expect(page.getByText("Lead novo")).toBeVisible();
});

test("ao voltar para a aba recupera conversa e mensagem sem evento WebSocket", async ({ page }) => {
  let additionalConversations: unknown[] = [];
  let recentMessages: unknown[] = [];
  await page.routeWebSocket(/\/api\/conversations\/ws$/, () => undefined);
  await page.routeWebSocket(/\/api\/conversations\/[^/]+\/ws$/, () => undefined);
  await mockDashboard(page, () => additionalConversations, () => ({ messages: recentMessages, hasMore: false, nextCursor: null }));
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  additionalConversations = [{
    id: "conversation-2", contactId: "contact-2", createdAt: now, name: "Conversa recuperada", phone: "5592888888888",
    bank: null, stage: "Primeiro contato", classification: "warm", score: 50, lastMessage: "Nova mensagem",
    lastMessageType: "text", lastMessageAt: now, unreadCount: 1, online: false, lastSeenAt: null,
    waitingSince: now, serviceStatus: "new", assigneeId: null, assigneeName: null, avatarUrl: null,
  }];
  recentMessages = [{ id: "missed-1", conversationId: "conversation-1", direction: "inbound", type: "text", body: "Mensagem recuperada", fileName: null, mediaKey: null, duration: null, status: "received", createdAt: now }];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("button", { name: /Conversa recuperada/ })).toBeVisible();
  await expect(page.getByText("Mensagem recuperada")).toBeVisible();
});

test("histórico carrega 40 mensagens e busca as anteriores ao rolar", async ({ page }) => {
  let initialLimit = "";
  let olderRequested = false;
  const makeMessage = (id: string, body: string, minute: number) => ({
    id, conversationId: "conversation-1", direction: "inbound", type: "text", body,
    fileName: null, mediaKey: null, duration: null, status: "received", createdAt: new Date(Date.now() - minute * 60_000).toISOString(),
  });
  await mockDashboard(page, () => [], (url) => {
    initialLimit = url.searchParams.get("limit") ?? "";
    if (url.searchParams.has("before")) {
      olderRequested = true;
      return { messages: [makeMessage("older-1", "Mensagem mais antiga carregada", 42)], hasMore: false, nextCursor: null };
    }
    return {
      messages: Array.from({ length: 40 }, (_, index) => makeMessage(`recent-${index}`, `Mensagem recente ${index + 1}`, 40 - index)),
      hasMore: true,
      nextCursor: "cursor-40",
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await expect(page.getByText("Mensagem recente 40", { exact: true })).toBeVisible();
  expect(initialLimit).toBe("40");

  await page.locator(".messages").evaluate((element) => { element.scrollTop = 0; element.dispatchEvent(new Event("scroll")); });
  await expect.poll(() => olderRequested).toBe(true);
  await expect(page.getByText("Mensagem mais antiga carregada")).toBeAttached();
});

test("links recebidos ficam clicáveis e mostram prévia", async ({ page }) => {
  const adobeUrl = "https://acrobat.adobe.com/id/urn:aaid:test";
  await mockDashboard(page, () => [], () => ({
    messages: [{ id: "link-1", conversationId: "conversation-1", direction: "inbound", type: "text", body: `Confira o documento: ${adobeUrl}.`, fileName: null, mediaKey: null, duration: null, status: "received", createdAt: now }],
    hasMore: false,
    nextCursor: null,
  }));
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  const messageLink = page.getByRole("link", { name: adobeUrl });
  await expect(messageLink).toHaveAttribute("href", adobeUrl);
  await expect(messageLink).toHaveAttribute("target", "_blank");
  await expect(page.getByRole("link", { name: "Abrir prévia: Documento compartilhado" })).toContainText("Adobe Acrobat");
  await expect(page.getByText("Confira o documento enviado pelo cliente.")).toBeVisible();
});

test("ícone de imagem envia arquivo pelo compositor", async ({ page }) => {
  await page.routeWebSocket(/\/api\/conversations\/ws$/, () => undefined);
  await page.routeWebSocket(/\/api\/conversations\/[^/]+\/ws$/, () => undefined);
  await mockDashboard(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Enviar imagem" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: "foto.png", mimeType: "image/png", buffer: Buffer.from("imagem") });
  await expect(page.getByRole("region", { name: "Prévia dos arquivos" })).toBeVisible();
  await expect(page.getByAltText("Prévia de foto.png")).toBeVisible();
  await page.getByLabel("Mensagem").fill("Posso continuar escrevendo durante a prévia");
  await expect(page.getByLabel("Mensagem")).toBeEditable();
  await page.getByRole("button", { name: "Enviar 1 arquivo" }).click();
  await expect(page.locator('img[alt="Imagem de teste"]')).toBeVisible();
  await page.getByRole("button", { name: "Abrir imagem em tamanho completo" }).click();
  await expect(page.getByRole("dialog", { name: "Imagem em tamanho completo" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Imagem em tamanho completo" }).getByAltText("Imagem de teste")).toBeVisible();
  const download = page.getByRole("link", { name: "Baixar imagem" });
  await expect(download).toBeVisible();
  await expect(download).toHaveAttribute("download", "");
  await expect(download).toHaveAttribute("href", /download=1&filename=foto\.png$/);
  await page.getByRole("button", { name: "Fechar imagem" }).click();
  await expect(page.getByRole("dialog", { name: "Imagem em tamanho completo" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Anexar documento" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Gravar áudio" })).toBeEnabled();
});

test("dois anexos são enviados para a mesma conversa com legenda apenas no primeiro", async ({ page }) => {
  await mockDashboard(page);
  const forms: string[] = [];
  await page.route("**/api/conversations/conversation-1/media", async (route) => {
    forms.push(route.request().postData() ?? "");
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ message: {
      id: `upload-${forms.length}`, conversationId: "conversation-1", direction: "outbound", type: "image", body: forms.length === 1 ? "Legenda única" : null,
      fileName: `foto-${forms.length}.png`, mediaKey: null, duration: null, status: "sent", createdAt: now,
    } }) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await page.locator('input[type="file"][accept^="image/"]').setInputFiles([
    { name: "foto-a.png", mimeType: "image/png", buffer: Buffer.from("imagem-a") },
    { name: "foto-b.png", mimeType: "image/png", buffer: Buffer.from("imagem-b") },
  ]);
  await expect(page.getByRole("region", { name: "Prévia dos arquivos" })).toContainText("2 arquivos selecionados");
  await page.getByLabel("Mensagem").fill("Legenda única");
  await page.getByRole("button", { name: "Enviar 2 arquivos" }).click();
  await expect.poll(() => forms.length).toBe(2);
  expect(forms[0]).toContain("foto-a.png");
  expect(forms[0]).toContain("Legenda única");
  expect(forms[1]).toContain("foto-b.png");
  expect(forms[1]).not.toContain("Legenda única");
  await expect(page.getByRole("region", { name: "Prévia dos arquivos" })).toHaveCount(0);
});

test("print colado no compositor cria uma prévia e pode ser enviado", async ({ page }) => {
  await mockDashboard(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await expect(page.getByText("Enter envia · Shift + Enter quebra linha · Ctrl + V cola print", { exact: true })).toBeVisible();

  await page.getByLabel("Mensagem").evaluate((element) => {
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([new Uint8Array([137, 80, 78, 71])], "print-colado.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
  });

  const preview = page.getByRole("region", { name: "Prévia dos arquivos" });
  await expect(preview).toBeVisible();
  await expect(preview.getByAltText("Prévia de print-colado.png")).toBeVisible();
  await expect(preview).toContainText("print-colado.png");
  await page.getByRole("button", { name: "Enviar 1 arquivo" }).click();
  await expect(page.locator('img[alt="Imagem de teste"]')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("Enter envia a mensagem e Shift + Enter cria uma nova linha", async ({ page }) => {
  await mockDashboard(page);
  const sentBodies: string[] = [];
  await page.route("**/api/conversations/conversation-1/messages", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as { body: string };
    sentBodies.push(body.body);
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ message: {
      id: "keyboard-message", conversationId: "conversation-1", direction: "outbound", type: "text", body: body.body,
      fileName: null, mediaKey: null, duration: null, status: "sent", createdAt: now,
    } }) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await expect(page.getByText("Enter envia · Shift + Enter quebra linha · Ctrl + V cola print", { exact: true })).toBeVisible();
  const composer = page.getByLabel("Mensagem");
  await composer.fill("Primeira linha");
  await composer.press("Shift+Enter");
  await composer.type("Segunda linha");
  await expect(composer).toHaveValue("Primeira linha\nSegunda linha");
  expect(sentBodies).toHaveLength(0);
  await composer.press("Enter");
  await expect.poll(() => sentBodies).toEqual(["Primeira linha\nSegunda linha"]);
  await expect(composer).toHaveValue("");
});

test("áudio pode ser ouvido antes do envio sem bloquear a escrita", async ({ page }, testInfo) => {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.addInitScript(() => {
    const track = { stop: () => undefined };
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
    class MockMediaRecorder {
      static isTypeSupported() { return true; }
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["audio"], { type: this.mimeType }) }); this.onstop?.(); }
    }
    Object.defineProperty(window, "MediaRecorder", { configurable: true, value: MockMediaRecorder });
  });
  await mockDashboard(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await page.getByRole("button", { name: "Gravar áudio" }).click();
  await expect(page.getByRole("button", { name: "Parar gravação" })).toBeVisible();
  await page.getByLabel("Mensagem").fill("Texto continua liberado");
  await expect(page.getByLabel("Mensagem")).toBeEditable();
  await page.getByRole("button", { name: "Parar gravação" }).click();
  await expect(page.getByText("Ouça antes de enviar")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ouvir prévia do áudio" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Posição da prévia do áudio" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar áudio" })).toBeVisible();
  await expect(page.locator(".attachment-preview audio")).toBeAttached();
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-audio-preview-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
});

test("confirmação muda de enviado para entregue e lido em tempo real", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("karrer.theme", "dark"));
  let conversationSocket: WebSocketRoute | null = null;
  await page.routeWebSocket(/\/api\/conversations\/ws$/, () => undefined);
  await page.routeWebSocket(/\/api\/conversations\/conversation-1\/ws$/, (socket) => { conversationSocket = socket; });
  const message = { id: "outbound-1", conversationId: "conversation-1", direction: "outbound", type: "text", body: "Mensagem acompanhada", fileName: null, mediaKey: null, duration: null, status: "sent", senderName: "Ana Karrer", senderAvatarUrl: "/karrer-logo.png", createdAt: now };
  await mockDashboard(page, () => [], () => ({ messages: [message], hasMore: false, nextCursor: null }));
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await expect(page.locator(".message-status")).toContainText("Enviado");
  await expect(page.locator(".message-sender .avatar img")).toBeVisible();
  const messageContrast = await page.locator(".message-row.outbound .bubble").evaluate((element) => {
    const text = element.querySelector(".message-text p");
    const footer = element.querySelector("footer");
    return {
      background: getComputedStyle(element).backgroundColor,
      text: text ? getComputedStyle(text).color : "",
      footer: footer ? getComputedStyle(footer).color : "",
    };
  });
  expect(messageContrast).toEqual({ background: "rgb(234, 210, 160)", text: "rgb(33, 27, 21)", footer: "rgb(85, 67, 38)" });
  await expect(page.getByText(/Visto por último/)).toBeVisible();
  await expect.poll(() => Boolean(conversationSocket)).toBe(true);
  conversationSocket!.send(JSON.stringify({ type: "message.status", messageId: "outbound-1", status: "delivered" }));
  await expect(page.locator(".message-status")).toContainText("Entregue");
  conversationSocket!.send(JSON.stringify({ type: "message.status", messageId: "outbound-1", status: "read" }));
  await expect(page.locator(".message-status")).toContainText("Lido");
});

test("trocar de conversa não leva rascunho ou anexo ao outro destinatário", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "A troca direta de conversa ocorre na lista do desktop.");
  await mockDashboard(page, () => [{
    id: "conversation-2", contactId: "contact-2", createdAt: now, name: "João Cliente", phone: "5592888888888",
    bank: null, stage: "Novo contato", classification: "cold", score: 0, lastMessage: null, lastMessageType: null,
    lastMessageAt: now, unreadCount: 0, online: false, lastSeenAt: null, waitingSince: null, serviceStatus: "new",
    assigneeId: null, assigneeName: null, avatarUrl: "", firstResponseMinutes: null, firstResponderId: null,
    firstResponderName: null, lunaAutonomousEnabled: false,
  }]);
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await page.getByLabel("Mensagem").fill("Texto destinado à Maria");
  await page.locator('input[type="file"][accept^="image/"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71]) });
  await expect(page.getByRole("region", { name: "Prévia dos arquivos" })).toBeVisible();
  await page.getByRole("button", { name: /João Cliente/ }).click();
  await expect(page.getByLabel("Mensagem")).toHaveValue("");
  await expect(page.getByRole("region", { name: "Prévia dos arquivos" })).toHaveCount(0);
  await expect(page.getByLabel("Destinatário do envio")).toContainText("João Cliente");
  await expect(page.getByLabel("Destinatário do envio")).toContainText("(92) 88888-8888");
});

test("mensagem enviada pode ser editada e apagada com confirmação", async ({ page }) => {
  let currentMessage = {
    id: "editable-1", conversationId: "conversation-1", direction: "outbound", type: "text", body: "Mensagem original" as string | null,
    fileName: null, mediaKey: null, duration: null, status: "sent", createdAt: now,
    editedAt: null as string | null, deletedAt: null as string | null, canEdit: true, canDelete: true,
  };
  await mockDashboard(page, () => [], () => ({ messages: [currentMessage], hasMore: false, nextCursor: null }));
  await page.route("**/api/conversations/conversation-1/messages/editable-1", async (route) => {
    if (route.request().method() === "PATCH") {
      const input = route.request().postDataJSON() as { body: string };
      currentMessage = { ...currentMessage, body: input.body, editedAt: now };
    } else if (route.request().method() === "DELETE") {
      currentMessage = { ...currentMessage, body: null, deletedAt: now, canEdit: false, canDelete: false };
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ message: currentMessage }) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await page.getByLabel("Editar mensagem").fill("Mensagem corrigida");
  await page.getByRole("button", { name: "Salvar edição" }).click();
  await expect(page.getByText("Mensagem corrigida")).toBeVisible();
  await expect(page.locator(".message-edited")).toContainText("Editada");
  await page.getByRole("button", { name: "Apagar", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Apagar mensagem" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByText("Mensagem corrigida")).toBeVisible();
  await page.getByRole("button", { name: "Apagar", exact: true }).click();
  await page.getByRole("button", { name: "Apagar para todos" }).click();
  await expect(page.getByText("Mensagem apagada")).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar", exact: true })).toHaveCount(0);
});

test("balão mostra a mensagem citada pelo cliente e a marca de encaminhada", async ({ page }, testInfo) => {
  const base = { conversationId: "conversation-1", fileName: null, mediaKey: null, duration: null, createdAt: now };
  await mockDashboard(page, () => [], () => ({ hasMore: false, nextCursor: null, messages: [
    { ...base, id: "m-orig", direction: "outbound", type: "text", body: "Segue a guia para pagamento.", status: "read" },
    { ...base, id: "m-reply", direction: "inbound", type: "text", body: "Já paguei", status: "received", payload: { quoted: { messageId: "orig-1", found: true, fromMe: true, text: "Segue a guia para pagamento." } } },
    { ...base, id: "m-lost", direction: "inbound", type: "text", body: "ok", status: "received", payload: { quoted: { messageId: "x", found: false }, forwarded: true } },
  ] }));
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  const quotes = page.locator(".message-quote");
  await expect(quotes).toHaveCount(2);
  await expect(quotes.first()).toContainText("Karrer");
  await expect(quotes.first()).toContainText("Segue a guia para pagamento.");
  await expect(quotes.nth(1)).toContainText("não está neste histórico");
  await expect(page.locator(".message-forwarded")).toContainText("Encaminhada");
  if (testInfo.project.name === "desktop") await page.screenshot({ path: "tmp/quote-bubble.png" });
  await expectNoHorizontalOverflow(page);
});

test("Responder cita a mensagem escolhida e manda o identificador no envio", async ({ page }, testInfo) => {
  const base = { conversationId: "conversation-1", fileName: null, mediaKey: null, duration: null, createdAt: now };
  await mockDashboard(page, () => [], () => ({ hasMore: false, nextCursor: null, messages: [
    { ...base, id: "m-client", direction: "inbound", type: "text", body: "Quando vence a guia?", status: "received" },
  ] }));
  const sent: Array<Record<string, unknown>> = [];
  await page.route("**/api/conversations/conversation-1/messages", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const payload = route.request().postDataJSON() as Record<string, unknown>;
    sent.push(payload);
    await route.fulfill({ contentType: "application/json", status: 201, body: JSON.stringify({ message: {
      ...base, id: "m-out", direction: "outbound", type: "text", body: payload.body, status: "sent",
      payload: { quoted: { messageId: "cli-1", found: true, fromMe: false, text: "Quando vence a guia?" } },
    } }) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Maria Oliveira/ }).click();
  await page.getByRole("button", { name: "Responder", exact: true }).click();
  const preview = page.getByRole("region", { name: "Respondendo a uma mensagem" });
  await expect(preview).toContainText("Quando vence a guia?");
  if (testInfo.project.name === "desktop") await page.screenshot({ path: "tmp/reply-preview.png" });
  const composer = page.getByLabel("Mensagem", { exact: true });
  await composer.fill("Vence dia 10.");
  await composer.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ body: "Vence dia 10.", replyToMessageId: "m-client" });
  await expect(preview).toHaveCount(0);
  await expect(page.locator(".message-quote")).toContainText("Quando vence a guia?");
  await expectNoHorizontalOverflow(page);
});

test("grupo: marcar mensagem como tarefa concluída deixa o balão verde e dá para reabrir", async ({ page }, testInfo) => {
  const base = { conversationId: "group-1", fileName: null, mediaKey: null, duration: null, createdAt: now, status: "received" };
  await mockDashboard(page, () => [{
    id: "group-1", contactId: "contact-g", createdAt: now, name: "Clientes Apagão", phone: "120363019502650977-group", isGroup: true, bank: null, stage: "Primeiro contato",
    classification: "warm", score: 50, lastMessage: "Precisamos da guia", lastMessageType: "text", lastMessageAt: now, unreadCount: 0, online: false, lastSeenAt: null,
    waitingSince: null, serviceStatus: "new", assigneeId: null, assigneeName: null, avatarUrl: null, firstResponseMinutes: null, firstResponderId: null, firstResponderName: null,
  }], () => ({ hasMore: false, nextCursor: null, messages: [
    { ...base, id: "g-1", direction: "inbound", type: "text", body: "Precisamos da guia hoje", senderParticipant: "Maria Souza" },
    { ...base, id: "g-2", direction: "outbound", type: "text", body: "Enviada, pessoal.", status: "sent" },
  ] }));
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  await page.route("**/api/conversations/group-1/messages/*/task-done", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    posts.push({ url: route.request().url(), body });
    const id = route.request().url().split("/").at(-2)!;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ message: {
      ...base, id, direction: id === "g-1" ? "inbound" : "outbound", type: "text", body: id === "g-1" ? "Precisamos da guia hoje" : "Enviada, pessoal.",
      taskDoneAt: body.done ? new Date().toISOString() : null, taskDoneByName: body.done ? "Ana Karrer" : null,
    } }) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Clientes Apagão/ }).click();
  const first = page.locator(".message-row", { hasText: "Precisamos da guia hoje" }).locator(".bubble");
  await expect(first).toBeVisible();
  await first.getByRole("button", { name: "Tarefa concluída" }).click();
  await expect(first).toHaveClass(/task-done/);
  await expect(first.locator(".message-task-done-badge")).toContainText("Concluída por Ana Karrer");
  const bg = await first.evaluate((element) => getComputedStyle(element).backgroundColor);
  const [r, g, b] = (bg.match(/\d+/g) ?? ["0", "0", "0"]).map(Number);
  expect(g).toBeGreaterThan(r + 10); expect(g).toBeGreaterThan(b + 10);
  expect(posts[0].body).toEqual({ done: true });
  // a outra mensagem (enviada por nós) continua normal
  await expect(page.locator(".message-row", { hasText: "Enviada, pessoal." }).locator(".bubble")).not.toHaveClass(/task-done/);
  if (testInfo.project.name === "desktop") await page.screenshot({ path: "tmp/group-task-done.png" });
  await first.getByRole("button", { name: "Reabrir tarefa" }).click();
  await expect(first).not.toHaveClass(/task-done/);
  expect(posts[1].body).toEqual({ done: false });
  await expectNoHorizontalOverflow(page);
});
