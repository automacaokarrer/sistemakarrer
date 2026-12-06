import { expect, test } from "@playwright/test";

const now = new Date().toISOString();
const referral = (id: string, name: string, phone: string, status: "pending" | "filed") => ({
  id, conversationId: "c-" + id, contactId: "k-" + id, taskId: null, message: null, status, filedAt: status === "filed" ? now : null,
  createdAt: now, updatedAt: now, createdByName: "Andrezza", contactName: name, contactPhone: phone, contactCpf: null, contactEmail: null,
  contactCity: null, contactState: null, contactBank: null, conversationClassification: "hot", assigneeName: "Ana", taskTitle: null, taskStatus: null,
  taskDueAt: null, taskAssigneeName: null, process: null, publicationCount: 0, criminalPublicationCount: 0,
});

test("encaminhamentos jurídicos: modal de status persiste via PATCH e atualiza indicadores e filtros", async ({ page }) => {
  const referrals = [referral("a", "DeniScorpion75", "559284108667", "pending"), referral("b", "Joana Prado", "5592991112222", "filed")];
  const patches: unknown[] = [];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "light");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: "/karrer-logo.png", professionalRole: "Administradora", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true, publications: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: { googleDrive: false } };
    else if (path === "/api/legal-referrals" && method === "GET") body = { referrals };
    else if (path === "/api/legal-referrals/team") body = { team: [{ id: "admin-1", name: "Ana Karrer" }, { id: "u2", name: "Dra. Kariny" }] };
    else if (/^\/api\/legal-referrals\/[^/]+$/.test(path) && method === "PATCH") {
      const payload = route.request().postDataJSON() as { status?: "pending" | "filed" };
      patches.push(payload);
      const target = referrals.find((item) => path.endsWith(item.id));
      if (target && payload.status) { target.status = payload.status; target.filedAt = payload.status === "filed" ? now : null; }
    }
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  await expect(page.getByRole("heading", { name: "Encaminhamentos para o Jurídico" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Aguardando protocolo/ })).toContainText("1");

  await page.getByRole("button", { name: "Marcar como protocolado" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("DeniScorpion75");
  await expect(dialog).toContainText("Aguardando protocolo");
  await dialog.getByRole("radio", { name: "Protocolado" }).click();
  await dialog.getByRole("button", { name: "Salvar status" }).click();
  // Protocolado: pede quem protocolou e o dia antes de cadastrar o processo.
  const protocolDialog = page.getByRole("dialog", { name: "Dados do protocolo" });
  await expect(protocolDialog).toBeVisible();
  await expect(protocolDialog).toContainText("DeniScorpion75");
  await expect(protocolDialog.getByLabel("Quem protocolou")).toHaveValue("admin-1");
  await expect(protocolDialog.getByLabel("Data do protocolo")).not.toHaveValue("");
  if (test.info().project.name === "desktop") await page.screenshot({ path: "tmp/legal-protocol-modal.png" });
  await protocolDialog.getByLabel("Quem protocolou").selectOption("u2");
  await protocolDialog.getByLabel("Data do protocolo").fill("2026-11-20");
  await expect(protocolDialog.getByRole("button", { name: "Salvar protocolo" })).toBeDisabled();
  await protocolDialog.getByLabel("Número do processo").fill("00000010020268040001");
  await expect(protocolDialog.getByRole("alert")).toContainText("Número inválido");
  await protocolDialog.getByLabel("Número do processo").fill("00000018620268040001");
  await expect(protocolDialog.getByLabel("Número do processo")).toHaveValue("0000001-86.2026.8.04.0001");
  await expect(protocolDialog).toContainText("o cliente recebe na hora");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${test.info().project.name}-legal-protocol-number-${process.env.UI_THEME ?? "light"}.png` });
  await protocolDialog.getByRole("button", { name: "Salvar protocolo" }).click();
  await expect(protocolDialog).toBeHidden();
  expect(patches).toEqual([{ status: "filed", filedOn: "2026-11-20", filedByUserId: "u2", processNumber: "0000001-86.2026.8.04.0001" }]);
  await expect(page.getByRole("status")).toContainText("Protocolado");
  await expect(page.getByRole("tab", { name: /Protocolados/ })).toContainText("2");
  await expect(page.getByRole("tab", { name: /Aguardando protocolo/ })).toContainText("0");
  await page.getByRole("tab", { name: /Aguardando protocolo/ }).click();
  await expect(page.getByText("Nada encontrado")).toBeVisible();
});

test("protocolado → cadastrar processo: abre o formulário com o cliente e manda o id do encaminhamento", async ({ page }) => {
  const referrals = [{ ...referral("a", "Marcelle Salviano", "5592984078295", "pending"), contactCpf: "12345678909" }];
  const created: Array<Record<string, unknown>> = [];
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true, processes: true, publications: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/legal-referrals" && method === "GET") body = { referrals };
    else if (path === "/api/legal-referrals/team") body = { team: [{ id: "admin-1", name: "Ana Karrer" }, { id: "u2", name: "Dra. Kariny" }] };
    else if (/^\/api\/legal-referrals\/[^/]+$/.test(path) && method === "PATCH") { referrals[0].status = "filed"; }
    else if (path === "/api/processes" && method === "POST") { created.push(route.request().postDataJSON() as Record<string, unknown>); body = { ok: true, processId: "p1", internalCode: "KRR-1", linkedContactName: "Marcelle Salviano" }; }
    else if (path === "/api/processes" && method === "GET") body = { processes: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/draft") body = { draft: null };
    else if (path === "/api/processes/options") body = { lawyers: [], users: [], processes: [] };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  await page.getByRole("button", { name: "Marcar como protocolado" }).first().click();
  await page.getByRole("dialog").getByRole("radio", { name: "Protocolado" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Salvar status" }).click();
  const protocol = page.getByRole("dialog", { name: "Dados do protocolo" });
  await protocol.getByLabel("Quem protocolou").selectOption("u2");
  await protocol.getByLabel("Data do protocolo").fill("2026-11-20");
  await protocol.getByLabel("Número do processo").fill("0000001-86.2026.8.04.0001");
  await protocol.getByRole("button", { name: "Salvar e cadastrar processo" }).click();
  await expect(page.getByRole("heading", { name: "Novo processo" })).toBeVisible();
  await expect(page.locator(".process-form-modal").getByLabel("Protocolo", { exact: true })).toHaveValue("2026-11-20");
  await expect(page.locator(".process-form-modal").getByLabel("Cliente", { exact: true })).toHaveValue("Marcelle Salviano");
  await expect(page.locator(".process-form-modal").getByLabel("Número CNJ")).toHaveValue("0000001-86.2026.8.04.0001");
  await page.locator(".process-form-modal").getByLabel("Título ou identificação interna").fill("Salviano x Banco");
  await page.locator(".process-form-modal").getByRole("button", { name: "Cadastrar processo" }).click();
  await expect.poll(() => created.length).toBe(1);
  expect(created[0]).toMatchObject({ legalReferralId: "a", clientContactId: "k-a", clientParty: "Marcelle Salviano", filingDate: "2026-11-20", responsibleUserId: "u2" });
  await expect(page.getByRole("status")).toContainText("A equipe foi avisada no chat");
});

test("jurídico: tempo entre a assinatura do contrato e o protocolo (cartões, detalhe e média)", async ({ page }, info) => {
  const day = (offset: number) => { const date = new Date(); date.setUTCDate(date.getUTCDate() + offset); return date.toISOString(); };
  const iso = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Manaus", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(day(offset)));
  const base = (id: string, name: string, status: "pending" | "filed", signedOffset: number, filedOffset: number | null) => ({
    ...referral(id, name, "5592991110000", status), createdAt: day(signedOffset), filedOn: filedOffset === null ? null : iso(filedOffset), filedAt: filedOffset === null ? null : day(filedOffset), filedByName: filedOffset === null ? null : "Rodrigo",
  });
  const referrals = [
    base("b", "Cliente Rápido", "filed", -10, -10),
    base("c", "Cliente Três Dias", "filed", -9, -6),
    base("d", "Cliente Cinco Dias", "filed", -12, -7),
    base("a", "Cliente Aguardando", "pending", -6, null),
  ];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/legal-referrals") body = { referrals };
    else if (path === "/api/legal-referrals/team") body = { team: [] };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  const card = (name: string) => page.locator(".lgl-card", { hasText: name });
  // Mesmo que o servidor devolva os protocolados primeiro, quem aguarda protocolo aparece no topo.
  await expect(page.locator(".lgl-card").first()).toContainText("Cliente Aguardando");
  await expect(card("Cliente Rápido")).toContainText("Assinatura → protocolo: no mesmo dia");
  await expect(card("Cliente Três Dias")).toContainText("Assinatura → protocolo: 3 dias");
  await expect(card("Cliente Cinco Dias")).toContainText("Assinatura → protocolo: 5 dias");
  await expect(card("Cliente Aguardando")).toContainText("Aguardando protocolo há 6 dias");
  await expect(card("Cliente Aguardando").locator(".lgl-tag.timing.waiting.late")).toHaveCount(1);
  // média = (0 + 3 + 5) / 3 = 2,7 dias; o indicador não é filtro
  await expect(page.locator(".lgl-kpi-stat")).toContainText("2,7 dias");
  await expect(page.locator(".lgl-kpi-stat")).toContainText("em 3 protocolados");
  await expect(page.getByRole("tab")).toHaveCount(3);
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${info.project.name}-legal-timing-${process.env.UI_THEME ?? "dark"}.png` });
  await card("Cliente Três Dias").click();
  await expect(page.locator(".legal-referral-filed-note")).toContainText("3 dias após a assinatura");
});

test("jurídico: mensagem ao cliente que falhou aparece no cartão e pode ser reenviada", async ({ page }, info) => {
  const referrals = [{ ...referral("a", "Cliente Fictício", "5592991110000", "filed"), processNumber: "0000001-86.2026.8.04.0001", filedOn: "2026-11-20", clientNoticeStatus: "failed", clientNoticeError: "Z-API fora do ar" }];
  let resent = 0;
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/legal-referrals") body = { referrals };
    else if (path === "/api/legal-referrals/a/client-notice") { resent += 1; referrals[0].clientNoticeStatus = "sent"; body = { ok: true, clientNotice: { status: "sent", error: null } }; }
    else if (path === "/api/legal-referrals/team") body = { team: [] };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  const card = page.locator(".lgl-card").first();
  await expect(card).toContainText("Mensagem ao cliente não enviada");
  await expect(card).toContainText("0000001-86.2026.8.04.0001");
  if (process.env.CAPTURE_UI) await card.screenshot({ path: `tmp/${info.project.name}-legal-notice-${process.env.UI_THEME ?? "dark"}.png` });
  await card.getByRole("button", { name: "Reenviar mensagem" }).click();
  await expect(card).toContainText("Cliente avisado");
  await expect(page.getByRole("status")).toContainText("Mensagem enviada ao cliente");
  expect(resent).toBe(1);
});

test("jurídico: detalhe mostra o responsável pelo ajuizamento e permite informar a quantidade de contratos", async ({ page }, info) => {
  const referrals = [{ ...referral("a", "Cliente Fictício", "5592991110000", "pending"), taskTitle: "Dar entrada no processo", taskStatus: "todo", taskAssigneeName: "Advogado Fictício", contractCount: 1 }];
  const patches: unknown[] = [];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/legal-referrals") body = { referrals };
    else if (path === "/api/legal-referrals/a") { patches.push(route.request().postDataJSON()); referrals[0].contractCount = 3; }
    else if (path === "/api/legal-referrals/team") body = { team: [] };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  const card = page.locator(".lgl-card").first();
  await expect(card).toContainText("Ajuizamento: Advogado Fictício");
  await expect(card).toContainText("1 contrato");
  await card.getByRole("button", { name: "Ver detalhes", exact: true }).click();
  const filing = page.locator(".lgl-filing");
  await expect(filing).toContainText("Responsável pelo ajuizamento");
  await expect(filing).toContainText("Advogado Fictício");
  await expect(page.locator(".lgl-missing")).toContainText("Falta no cadastro: CPF, e-mail, cidade/UF, banco");
  await expect(page.getByRole("button", { name: "Completar cadastro" })).toBeVisible();
  await filing.getByLabel("Quantidade de contratos").fill("3");
  await filing.getByRole("button", { name: "Salvar" }).click();
  await expect.poll(() => patches).toEqual([{ contractCount: 3 }]);
  await expect(card).toContainText("3 contratos");
  await expect(filing.getByLabel("Quantidade de contratos")).toHaveValue("3");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${info.project.name}-legal-filing-${process.env.UI_THEME ?? "dark"}.png` });
});

test("jurídico: completar cadastro abre a ficha do cliente com a quantidade de contratos", async ({ page }, info) => {
  const referrals = [{ ...referral("a", "Cliente Fictício", "5592991110000", "pending"), contractCount: 3 }];
  const contact = { id: "k-a", phone: "5592991110000", phone2: null, name: "Cliente Fictício", origin: null, referrerName: null, cpf: null, rg: null, rgIssuer: null, birthDate: null, email: null, email2: null, addressLine: null, city: null, state: null, postalCode: null, bank: null, ccb: null, serviceArea: null, serviceAreaDetails: {}, processType: null, processTypeDetails: {}, profileComplete: false, classification: "warm", leadStage: "contract_signed", signedContracts: 3, createdAt: now };
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/legal-referrals") body = { referrals };
    else if (path === "/api/legal-referrals/team") body = { team: [] };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [contact] };
    else if (path === "/api/contacts/k-a") body = { contact };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  await page.locator(".lgl-card").first().getByRole("button", { name: "Ver detalhes", exact: true }).click();
  await page.getByRole("button", { name: "Completar cadastro" }).click();
  await expect(page.getByRole("heading", { name: "Editar cliente" })).toBeVisible();
  await expect(page.locator(".client-contracts-badge")).toHaveText("3 contratos assinados");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${info.project.name}-client-contracts-${process.env.UI_THEME ?? "dark"}.png` });
});

test("jurídico: histórico mostra a fase do cliente e as movimentações em português", async ({ page }, info) => {
  const referrals = [referral("a", "Cliente Fictício", "5592991110000", "pending")];
  const phase = (key: string, label: string, state: string, at: string | null) => ({ key, label, state, at });
  const journey = [phase("entry", "Cliente entrou em contato", "done", "2026-11-28T14:00:00Z"), phase("service", "Em atendimento", "done", "2026-11-30T19:24:00Z"), phase("documents", "Documentação", "done", null), phase("contract_sent", "Contrato enviado", "done", null), phase("contract_signed", "Contrato assinado", "done", "2026-11-30T20:35:00Z"), phase("legal", "No Jurídico", "current", "2026-11-30T20:35:00Z"), phase("filed", "Processo protocolado", "next", null), phase("process", "Processo em acompanhamento", "pending", null)];
  const event = (id: string, action: string, metadata: unknown = null) => ({ kind: "conversation", id, action, entityType: "conversation", entityId: "c-a", metadataJson: metadata ? JSON.stringify(metadata) : null, actorName: "Atendente", createdAt: "2026-11-30T20:35:00Z", stage: null, stageLabel: null });
  const timeline = [event("1", "legal.contract.alysson.message"), event("2", "legal.contract.team_notice"), event("3", "contract.recorded", { kind: "signed", quantity: 2 }), event("4", "algo.novo.desconhecido")];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { ok: true };
    if (path === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (path === "/api/legal-referrals") body = { referrals };
    else if (path === "/api/legal-referrals/a/history") body = { timeline, journey, processId: null };
    else if (path === "/api/legal-referrals/team") body = { team: [] };
    else if (path === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (path === "/api/contacts") body = { contacts: [] };
    else if (path === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (path === "/api/processes/alerts") body = { alerts: [] };
    else if (path === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=legal");
  await page.locator(".lgl-card").first().getByRole("button", { name: "Ver detalhes", exact: true }).click();
  await page.getByRole("button", { name: "Histórico", exact: true }).click();
  const journeyBox = page.locator(".lgl-journey");
  await expect(journeyBox.locator("header")).toContainText("No Jurídico");
  await expect(journeyBox.locator("header")).toContainText("Protocolar o processo");
  await expect(journeyBox.locator("li")).toHaveCount(8);
  await expect(journeyBox.locator("li.next")).toContainText("Pendente · próximo passo");
  const history = page.locator(".lgl-history");
  for (const title of ["Dr. Alysson avisado do contrato assinado", "Equipe avisada no chat interno", "2 contratos assinados", "Atualização no atendimento"]) await expect(history).toContainText(title);
  await expect(history).not.toContainText("legal.");
  await expect(history).not.toContainText("contract.");
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${info.project.name}-legal-journey-${process.env.UI_THEME ?? "dark"}.png` });
});
