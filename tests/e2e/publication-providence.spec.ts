import { expect, test } from "@playwright/test";

const publication = {
  id: "p1", source: "djen", sourcePublicationId: "s", certificateUrl: null, officialUrl: null, processingStatus: "needs_review", operationalStatus: "new",
  classification: "Sentença", classificationConfidence: 0.8, classificationReason: null, suggestedAction: "Analisar a sentença e avaliar a medida processual cabível.", urgencyLevel: null,
  assignedUserId: null, assignedUserName: "Dra. Kariny", needsReview: true, updatedAt: "2026-12-03T10:00:00Z", createdAt: "2026-12-03T10:01:00Z",
  tribunal: "TJAM", courtBody: "22º Juizado Especial Cível da Comarca de Manaus", communicationType: "Intimação", documentType: "Sentença", availableOn: "2026-12-02", publishedOn: "2026-12-03", cnjNumber: "0600111-67.2025.8.04.3300",
  processId: "proc-1", proceduralClass: "PROCEDIMENTO DO JUIZADO ESPECIAL CÍVEL", lawyers: ["Alyssonn Antonio Karrer de Melo Monteiro"], isCriminal: false,
  summary: { subject: "Sentença / decisão", whatHappened: "Sentença proferida nos autos.", determination: "Ante o exposto, julgo procedente o pedido para condenar a ré à restituição em dobro dos valores descontados e ao pagamento de R$ 20.000,00 a título de danos morais, com correção monetária e juros.", suggestedAction: "Analisar a sentença e avaliar a medida processual cabível.", identifiedDeadline: "", risk: "O resumo não substitui a publicação original.", responsibleLawyer: "" },
  insights: { determination: "Ante o exposto, julgo procedente o pedido para condenar a ré à restituição em dobro dos valores descontados e ao pagamento de R$ 20.000,00 a título de danos morais, com correção monetária e juros.", suggestedAction: "Analisar a sentença.", attention: ["Confira o teor e o prazo no sistema do tribunal."], parties: { cliente: "ANA BRIGIDA MORAES DE SIQUEIRA", contraparte: "321 SOCIEDADE DE CREDITO DIRETO S.A.", ativo: [], passivo: [] }, outcomeLabel: "Pedido julgado procedente" },
  deadlines: { ideal: null, critical: null, legal: "2026-12-14", legalStatus: "suggested" },
};

for (const theme of ["dark", "light"] as const) {
  test(`intimação (${theme}): sem "Registrar ciência"; providência com contexto, calendário próprio e payload completo`, async ({ page }, info) => {
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    let sent: Record<string, unknown> | null = null;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/publications/summary") body = { stats: { receivedToday: 1, pendingReading: 1, awaitingReading: 1, read: 0, pendingAction: 0, upcomingDeadlines: 1, critical: 0, completed: 0, unlinked: 0 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null }, lawyers: [] };
      else if (p === "/api/publications") body = { publications: [publication], pagination: { page: 1, limit: 20, total: 1, pages: 1 } };
      else if (p === "/api/publications/p1" && route.request().method() === "GET") body = { publication: { ...publication, originalText: "Texto integral.", tasks: [], actions: [], lawyerDetails: [], deadlines: [] } };
      else if (p === "/api/publications/p1/providence") { sent = route.request().postDataJSON() as Record<string, unknown>; body = { ok: true, status: "action_started", taskId: "t9", assigneeName: "Dra. Kariny" }; }
      else if (p === "/api/processes") body = { processes: [] };
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      else if (p === "/api/publications/lawyers") body = { lawyers: [] };
    else if (p === "/api/team/members") body = { users: [{ id: "a", name: "Ana" }, { id: "k", name: "Dra. Kariny" }] };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto("/?view=publications");
    await expect(page.getByRole("button", { name: "Registrar ciência" })).toHaveCount(0); // some do cartão
    await page.locator(".publication-card-main").first().click();
    const detail = page.getByRole("dialog", { name: "Detalhes da intimação" });
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("button", { name: "Registrar ciência" })).toHaveCount(0);
    await expect(detail.locator(".pv-decision-card")).toContainText("Pedido julgado procedente");
    await expect(detail.locator(".pv-decision-card")).toContainText("julgo procedente o pedido");
    await expect(detail.locator(".pv-decision-card")).toContainText("ANA BRIGIDA MORAES DE SIQUEIRA × 321 SOCIEDADE DE CREDITO DIRETO S.A.");
    if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/pv-summary-${theme}-${info.project.name}.png` });

    await detail.getByRole("button", { name: "Registrar providência" }).click();
    const modal = page.locator(".providence-modal");
    await expect(modal).toBeVisible();
    await expect(modal.locator(".pv-context")).toContainText("0600111-67.2025.8.04.3300");
    await expect(modal.locator(".pv-context")).toContainText("O que a decisão determina");
    await expect(modal.locator(".pv-context")).toContainText("Pedido julgado procedente");
    // Só o básico: nada de "o que foi feito", "quando", situação ou protocolo na ciência.
    await expect(modal.locator("textarea[name=whatWasDone]")).toHaveCount(0);
    await expect(modal.getByRole("radio", { name: /Demanda resolvida/ })).toHaveCount(0);
    await expect(modal.getByRole("radio", { name: "Sim, houve protocolo" })).toHaveCount(0);
    // A intimação não trouxe prazo: o campo aparece e é obrigatório.
    await modal.getByRole("radio", { name: "Recurso interposto" }).click();
    await modal.getByRole("radio", { name: /Dra\. Kariny/ }).click();
    await modal.getByRole("button", { name: "Salvar e encaminhar" }).click();
    await expect(modal.getByRole("alert")).toContainText("informe a data do prazo");
    expect(sent).toBeNull();
    await modal.locator("button.df-trigger[aria-label='Data do prazo']").click();
    await expect(page.locator(".df-pop")).toBeVisible();
    if (process.env.CAPTURE_UI) await page.waitForTimeout(400), await page.screenshot({ path: `tmp/pv-calendar-${theme}-${info.project.name}.png` });
    await page.locator(".df-pop").getByRole("button", { name: "Em 10 dias" }).click();
    await expect(page.locator(".df-pop")).toHaveCount(0);
    await expect(modal.getByRole("alert")).toHaveCount(0);
    await modal.getByPlaceholder("Ex.: Juntar o comprovante de pagamento enviado pelo cliente.").fill("Usar o modelo de recurso inominado.");
    if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/pv-form-${theme}-${info.project.name}.png`, fullPage: true });
    await modal.getByRole("button", { name: "Salvar e encaminhar" }).click();
    await expect.poll(() => sent).not.toBeNull();
    expect(sent).toMatchObject({ measureType: "appeal", assigneeId: "k", note: "Usar o modelo de recurso inominado." });
    expect(String(sent!.dueOn)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(String(sent!.idempotencyKey)).toMatch(/.{8,}/);
    await expect(page.locator(".providence-modal")).toHaveCount(0);
    await expect(page.getByText("tarefa encaminhada a Dra. Kariny")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("Concluir tarefa que veio de intimação pede o relatório e não faz o PATCH genérico", async ({ page }, info) => {
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "u2", name: "Andrezza", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, tasks: true, processes: true, publications: true } };
  const due = new Date(Date.now() + 5 * 86_400_000).toISOString();
  const task = { id: "t1", processId: null, contactId: null, title: "Petição protocolada — 0600111-67.2025.8.04.3300", description: "Orientação: juntar comprovante.", status: "todo", priority: "high", dueAt: due, assigneeId: "u2", assigneeName: "Andrezza", createdByName: "Dra. Kariny", creationSource: null, linkUrl: null, processInternalCode: null, processTitle: null, publicationId: "p1", publicationCnj: "0600111-67.2025.8.04.3300" };
  let report: Record<string, unknown> | null = null; let patched = false;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/tasks") { const status = url.searchParams.get("status"); body = { tasks: [task].filter((t) => !status || t.status === status), pagination: { page: 1, limit: 50, total: 1, pages: 1 } }; }
    else if (p === "/api/tasks/t1/providence") { report = route.request().postDataJSON() as Record<string, unknown>; body = { ok: true, publicationStatus: "completed" }; }
    else if (p === "/api/tasks/t1" && route.request().method() === "PATCH") patched = true;
    else if (p === "/api/tasks/process-options") body = { processes: [] };
    else if (p === "/api/chat/attendants" || p === "/api/leads/attendants") body = { attendants: [{ id: "u2", name: "Andrezza" }] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=tasks");
  const card = page.locator(".task-card").first();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Concluir" }).click();
  const modal = page.locator(".providence-modal");
  await expect(modal).toBeVisible();
  await expect(modal.locator("textarea[name=whatWasDone]")).toHaveValue(/Petição protocolada no processo 0600111-67/);
  // Cancelar não conclui nada.
  await modal.getByRole("button", { name: "Cancelar" }).click();
  await expect(modal).toHaveCount(0);
  expect(report).toBeNull(); expect(patched).toBe(false);
  await card.getByRole("button", { name: "Concluir" }).click();
  await modal.getByPlaceholder("Ex.: 1234567").fill("554433");
  await modal.locator(".dtf-root .df-trigger").click();
  await page.locator(".df-pop").getByRole("button", { name: "Ontem" }).click();
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/pv-conclude-${info.project.name}.png`, fullPage: true });
  await modal.getByRole("button", { name: "Concluir tarefa" }).click();
  await expect.poll(() => report).not.toBeNull();
  expect(report).toMatchObject({ situation: "completed", protocolStatus: "yes", protocolNumber: "554433", protocolSystem: "PJe", resolved: true });
  expect(String(report!.doneAt)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  expect(patched).toBe(false);
  await expect(modal).toHaveCount(0);
});

test("Direcionar prazo usa o calendário próprio e envia a data escolhida", async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem("karrer.theme", "dark"); } catch { /* ignore */ } });
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
  let sent: Record<string, unknown> | null = null;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/publications/summary") body = { stats: { receivedToday: 1, pendingReading: 1, awaitingReading: 1, read: 0, pendingAction: 0, upcomingDeadlines: 1, critical: 0, completed: 0, unlinked: 0 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null }, lawyers: [] };
    else if (p === "/api/publications") body = { publications: [publication], pagination: { page: 1, limit: 20, total: 1, pages: 1 } };
    else if (p === "/api/publications/p1" && route.request().method() === "GET") body = { publication: { ...publication, originalText: "Texto.", tasks: [], actions: [], lawyerDetails: [], deadlines: [{ id: "d1", kind: "legal", dueOn: "2026-12-14", daysCount: 10, countingMethod: "business", ruleKey: null, status: "suggested", sourceText: null, notes: null, validatedBy: null, validatedAt: null, createdAt: "2026-12-03T10:00:00Z" }] } };
    else if (p === "/api/publications/p1/tasks") { sent = route.request().postDataJSON() as Record<string, unknown>; body = { ok: true }; }
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/processes") body = { processes: [] };
    else if (p === "/api/publications/lawyers") body = { lawyers: [] };
    else if (p === "/api/team/members") body = { users: [{ id: "a", name: "Ana" }, { id: "k", name: "Dra. Kariny" }] };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=publications");
  await page.locator(".publication-card-main").first().click();
  await page.getByRole("dialog", { name: "Detalhes da intimação" }).getByRole("button", { name: "Direcionar prazo" }).click();
  const modal = page.locator(".task-action-modal");
  await expect(modal.locator(".df-trigger")).toContainText("14/12/2026");
  await modal.locator(".df-trigger").click();
  await page.locator(".df-pop").getByRole("button", { name: "Amanhã" }).click();
  await expect(modal.locator(".df-trigger")).not.toContainText("14/12/2026");
  await modal.getByRole("button", { name: "Direcionar prazo" }).click();
  await expect.poll(() => sent).not.toBeNull();
  expect(String(sent!.dueAt ?? sent!.dueOn)).toMatch(/^\d{4}-\d{2}-\d{2}/);
  expect(String(sent!.dueAt ?? sent!.dueOn)).not.toContain("2026-12-14");
});

test("Regras de prazo: propostas nascem inativas, a advogada ativa e reprocessa", async ({ page }, info) => {
  await page.addInitScript(() => { try { localStorage.setItem("karrer.theme", "dark"); } catch { /* ignore */ } });
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  page.on("dialog", (dialog) => void dialog.accept());
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
  const rules = [
    { id: "prop-sentenca-juizado", actType: "sentenca", classLike: null, courtLike: "%juizado%", days: 10, method: "business", active: false, validated: false, notes: "PROPOSTA: recurso inominado (Lei 9.099/95, arts. 42 e 12-A)", proposal: true },
    { id: "prop-acordao-civel", actType: "acordao", classLike: null, courtLike: "%cível%", days: 15, method: "business", active: false, validated: false, notes: "PROPOSTA: recurso especial/extraordinário (CPC, art. 1.003, §5º)", proposal: true },
  ];
  const patches: Array<Record<string, unknown>> = []; let backfilled = 0;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; const method = route.request().method(); let body: unknown = { ok: true };
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/publications/summary") body = { stats: { receivedToday: 0, pendingReading: 0, awaitingReading: 0, read: 0, pendingAction: 0, upcomingDeadlines: 0, critical: 0, completed: 0, unlinked: 0 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null }, lawyers: [] };
    else if (p === "/api/publications") body = { publications: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 } };
    else if (p === "/api/publications/deadline-rules" && method === "GET") body = { rules };
    else if (p.startsWith("/api/publications/deadline-rules/") && method === "PATCH") { const sent = route.request().postDataJSON() as Record<string, unknown>; patches.push(sent); const rule = rules.find((item) => p.endsWith(item.id))!; rule.active = sent.active === true; rule.validated = rule.active || rule.validated; body = { rules }; }
    else if (p === "/api/publications/backfill-deadlines") { backfilled += 1; body = { scanned: 40, updated: 6 }; }
    else if (p === "/api/team/members") body = { users: [] };
    else if (p === "/api/publications/lawyers") body = { lawyers: [] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/processes") body = { processes: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=publications");
  await page.getByRole("button", { name: "Regras de prazo" }).click();
  const modal = page.locator(".deadline-rules-modal");
  await expect(modal).toContainText("Você define, o sistema aplica");
  await expect(modal.locator(".dr-rule")).toHaveCount(2);
  await expect(modal.locator(".dr-chip").first()).toContainText("Proposta · não validada");
  await expect(modal).toContainText("0 regra(s) ativa(s) · 2 proposta(s) para revisar");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/dr-modal-${info.project.name}.png` });
  await modal.locator(".dr-rule").first().getByRole("button", { name: "Ativar" }).click();
  await expect(modal.locator(".dr-rule").first()).toContainText("Ativa");
  await expect(modal).toContainText("1 regra(s) ativa(s) · 1 proposta(s) para revisar");
  expect(patches[0]).toEqual({ active: true });
  await expect(modal.locator(".dr-apply")).toBeVisible();
  await modal.getByRole("button", { name: "Reprocessar prazos agora" }).click();
  await expect.poll(() => backfilled).toBe(1);
});
