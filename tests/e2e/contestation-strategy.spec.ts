import { expect, test, type Page } from "@playwright/test";

const now = "2026-12-02 12:00:00";
const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
const src = (page: number) => ({ fileId: "f1", fileName: "inicial.pdf", page });

/* Caso FICTÍCIO: nenhum dado de cliente real. */
const baseFields: Record<string, unknown> = {
  "processo.rito": { value: "juizado", source: src(1) },
  "processo.gratuidade": { value: "pedida", source: src(2) },
  "decisoes.tutela": { value: "deferida", source: src(4) },
  "contrato.data": { value: "2020-05-10", source: src(3) },
  "financeiro.saldo_devedor": { value: 7_000_000, source: src(5) },
  "partes.empreendimento": { value: "Loteamento Teste", source: null },
};

async function prepare(page: Page, handler: (url: URL, method: string, body: string | null) => { status?: number; body: unknown } | null) {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); localStorage.setItem("karrer.agents-tab", "contestation"); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let result = handler(url, route.request().method(), route.request().postData());
    if (!result) {
      let body: unknown = { ok: true };
      if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
      else if (url.pathname === "/api/contacts") body = { contacts: [] };
      else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
      else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
      else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      result = { body };
    }
    await route.fulfill({ status: result.status ?? 200, contentType: "application/json", body: JSON.stringify(result.body) });
  });
}

test("estratégia: blocos sugeridos com o motivo, liga/desliga, cobertura da biblioteca e acordo", async ({ page }, info) => {
  let data: Record<string, any> = { fields: baseFields, requests: [{ text: "Danos morais", valueCents: 2_000_000, source: src(1) }], pendencies: [], strategy: { overrides: {}, settlement: null } }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const patches: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const thesis = { id: "t1", key: "impugnacao_gratuidade", scopeRito: "any", scopeEmpreendimento: null, title: "Impugnação à gratuidade", body: "Texto aprovado.", status: "reviewed", version: 2, reviewedBy: "admin-1", reviewedByName: "Dra. Teste", reviewedAt: now, source: "manual", updatedAt: now };
  const draftThesis = { ...thesis, id: "t2", key: "tutela_revogacao", title: "Revogação da tutela", status: "draft", reviewedBy: null, reviewedByName: null, reviewedAt: null };
  const detail = () => ({ id: "c1", title: "Caso Fictício", status: "read", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: now, reviewedAt: now, reviewedByName: "Ana Karrer", files: [{ id: "f1", fileName: "inicial.pdf", mime: "application/pdf", size: 420_000, pages: 6, readPages: 6, docType: "peticao_inicial" }], data, missingFields: [], missingDocuments: [] });
  await prepare(page, (url, method, body) => {
    if (url.pathname === "/api/contestation-cases" && method === "GET") return { body: { cases: [{ id: "c1", title: "Caso Fictício", status: "read", createdByName: "Ana Karrer", updatedAt: now, files: 1, reviewedAt: now }] } };
    if (url.pathname === "/api/contestation-cases/c1" && method === "GET") return { body: detail() };
    if (url.pathname === "/api/contestation-cases/c1/data" && method === "PATCH") { const parsed = JSON.parse(body ?? "{}"); patches.push(parsed); if (parsed.data) data = parsed.data; return { body: detail() }; }
    if (url.pathname === "/api/contestation-theses" && method === "GET") return { body: { catalog: [], theses: [thesis, draftThesis] } };
    return null;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.locator(".ia-cases li button").first().click();

  const panel = page.locator(".ct-strategy");
  await expect(panel).toContainText("Estratégia da defesa");
  const block = (title: string) => panel.locator(".ct-block", { hasText: title });
  // Motivos: cada bloco mostra por que entrou (ou o que falta).
  await expect(block("Impugnação à gratuidade da justiça").locator(".ct-reason")).toContainText("pediu a gratuidade");
  await expect(block("Impugnação à gratuidade da justiça").locator(".ct-cov")).toContainText("Texto revisado (v2) por Dra. Teste");
  await expect(block("Revogação ou modificação da tutela").locator(".ct-cov")).toContainText("rascunho");
  await expect(block("Incompetência pelo valor").locator(".ct-reason")).toContainText("acima da alçada"); // 70.000 + 20.000 > 64.840
  await expect(block("Incompetência pelo valor").locator(".ct-state")).toHaveText("Sugerido");
  await expect(block("Restituição pelo art. 32-A").locator(".ct-reason")).toContainText("posterior à Lei 13.786/2018");
  await expect(block("Decadência").locator(".ct-state")).toHaveText("Sem dados");
  await expect(block("Pedido contraposto").locator(".ct-state")).toHaveText("Sem dados");
  await expect(block("Danos morais").locator(".ct-cov")).toContainText("Sem texto na biblioteca");
  // Origem do motivo abre a página do documento.
  await expect(block("Impugnação à gratuidade da justiça").locator(".ct-source")).toHaveCount(1);

  if (process.env.CAPTURE_UI) await panel.screenshot({ path: `tmp/${info.project.name}-ct-strategy-${process.env.UI_THEME ?? "dark"}.png` });

  // Desligar um bloco sugerido e ligar um que não era: vira escolha do advogado; sem salvar nada é gravado.
  await block("Impugnação à gratuidade da justiça").getByLabel(/Incluir na peça/).uncheck();
  await expect(block("Impugnação à gratuidade da justiça").locator(".ct-reset")).toContainText("ajustado por você");
  await block("Decadência").getByLabel(/Incluir na peça/).check();
  await panel.getByLabel(/Texto da proposta/).fill("Proposta fictícia do advogado");
  expect(patches).toHaveLength(0);
  await panel.getByRole("button", { name: "Salvar estratégia e correções" }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0].data.strategy).toEqual({ overrides: { impugnacao_gratuidade: "off", decadencia: "on" }, settlement: "Proposta fictícia do advogado" });
  // Salvar só a estratégia não derruba a conferência dos dados.
  await expect(page.getByText("Conferido por Ana Karrer")).toBeVisible();
  // Voltar à sugestão.
  await block("Impugnação à gratuidade da justiça").locator(".ct-reset").click();
  await expect(block("Impugnação à gratuidade da justiça").getByLabel(/Incluir na peça/)).toBeChecked();
});

test("biblioteca de teses: criar rascunho, variável inválida, revisar e histórico", async ({ page }, info) => {
  type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  let rows: Row[] = [];
  const calls: string[] = [];
  await prepare(page, (url, method, body) => {
    if (url.pathname === "/api/contestation-cases" && method === "GET") return { body: { cases: [] } };
    if (url.pathname === "/api/contestation-theses" && method === "GET") return { body: { catalog: [], theses: rows } };
    if (url.pathname === "/api/contestation-theses" && method === "POST") {
      calls.push("POST");
      const input = JSON.parse(body ?? "{}");
      const row = { id: "t9", key: input.key, scopeRito: input.scopeRito, scopeEmpreendimento: input.scopeEmpreendimento, title: input.title, body: input.body, status: "draft", version: 1, reviewedBy: null, reviewedByName: null, reviewedAt: null, source: "manual", updatedAt: now };
      rows = [row];
      return { status: 201, body: { thesis: row, created: true } };
    }
    if (url.pathname === "/api/contestation-theses/t9" && method === "PATCH") {
      const input = JSON.parse(body ?? "{}");
      calls.push("PATCH " + JSON.stringify(input));
      if (input.reviewed !== undefined) rows = [{ ...rows[0], status: input.reviewed ? "reviewed" : "draft", reviewedBy: input.reviewed ? "admin-1" : null, reviewedByName: input.reviewed ? "Ana Karrer" : null, reviewedAt: input.reviewed ? now : null }];
      return { body: { thesis: rows[0] } };
    }
    if (url.pathname === "/api/contestation-theses/t9/versions") return { body: { current: rows[0], versions: [{ version: 1, title: "x", body: "Texto antigo", status: "draft", savedAt: now, savedByName: "Ana Karrer" }] } };
    return null;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.getByRole("tab", { name: "Biblioteca de teses" }).click();
  const lib = page.locator(".ct-library");
  await expect(lib).toContainText("Começa vazia");
  await lib.getByRole("button", { name: /Selic/ }).click();
  await expect(lib).toContainText("ainda não tem texto");
  await lib.getByRole("button", { name: "Novo texto" }).click();
  await lib.getByLabel(/Texto do bloco/).fill("Texto sobre {{campo.inventado}}");
  await expect(lib.locator(".ct-warning")).toContainText("Campo desconhecido");
  await expect(lib.getByRole("button", { name: "Salvar como rascunho" })).toBeDisabled();
  await lib.getByLabel(/Texto do bloco/).fill("Texto aprovado sobre {{partes.cliente}}");
  await lib.getByLabel("Inserir campo do caso").selectOption("contrato.numero");
  await expect(lib.getByLabel(/Texto do bloco/)).toHaveValue(/\{\{contrato\.numero\}\}/);
  await lib.getByLabel(/Texto do bloco/).fill("Texto aprovado sobre {{partes.cliente}}");
  await lib.getByRole("button", { name: "Salvar como rascunho" }).click();
  await expect(lib.locator(".ia-notice")).toContainText("rascunho");
  await expect(lib.locator(".ct-variants button.active")).toContainText("rascunho");
  await lib.getByRole("button", { name: "Marcar como revisada" }).click();
  await expect(lib.locator(".ct-variants button.active")).toContainText("revisada");
  await expect(lib).toContainText("revisada por Ana Karrer");
  await expect(lib.getByRole("button", { name: "Excluir" })).toBeDisabled();
  await lib.getByRole("button", { name: "Histórico" }).click();
  await expect(lib.locator(".ct-history")).toContainText("v1");
  expect(calls[0]).toBe("POST");
  if (process.env.CAPTURE_UI) await lib.screenshot({ path: `tmp/${info.project.name}-ct-library-${process.env.UI_THEME ?? "dark"}.png` });
});
