import { expect, test, type Page } from "@playwright/test";

const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const now = "2026-12-01 12:00:00";
const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };

async function prepare(page: Page, handler: (url: URL, method: string, body: string | null) => { status?: number; body: unknown } | null) {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); localStorage.setItem("karrer.agents-tab", "contestation"); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith("/content")) { await route.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }); return; }
    let result = handler(url, method, route.request().postData());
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

test("contestação: dados extraídos com origem, pendências, correção e conferência", async ({ page }, testInfo) => {
  const source = { fileId: "f1", fileName: "inicial.pdf", page: 2 };
  let reviewedAt: string | null = null;
  const patches: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  let data: Record<string, any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
    fields: {
      "processo.cnj": { value: "0000000-00.0000.0.00.0000", source },
      "processo.rito": { value: "juizado", source },
      "contrato.valor_total": { value: 7506350, source: { fileId: "f1", fileName: "inicial.pdf", page: 3 } },
      "citacao.data_ciencia": { value: "2026-10-16", source: null },
    },
    requests: [{ text: "Suspensão das parcelas", valueCents: null, source }, { text: "Danos morais", valueCents: 1000000, source }],
    pendencies: ["Relatório financeiro não enviado"],
  };
  const detail = () => ({
    id: "c1", title: "Caso Fictício", status: "read", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: now, reviewedAt, reviewedByName: reviewedAt ? "Ana Karrer" : null,
    files: [{ id: "f1", fileName: "inicial.pdf", mime: "application/pdf", size: 420_000, pages: 3, readPages: 3, docType: "peticao_inicial" }],
    data, missingFields: [], missingDocuments: ["citacao", "contrato", "relatorio_financeiro"],
  });
  await prepare(page, (url, method, body) => {
    if (url.pathname === "/api/contestation-cases" && method === "GET") return { body: { cases: [{ id: "c1", title: "Caso Fictício", status: "read", createdByName: "Ana Karrer", updatedAt: now, files: 1, reviewedAt }] } };
    if (url.pathname === "/api/contestation-cases/c1/data" && method === "PATCH") {
      const parsed = JSON.parse(body ?? "{}");
      patches.push(parsed);
      if (parsed.data) { data = parsed.data; reviewedAt = null; }
      if (parsed.reviewed !== undefined) reviewedAt = parsed.reviewed ? now : null;
      return { body: detail() };
    }
    if (url.pathname === "/api/contestation-cases/c1" && method === "GET") return { body: detail() };
    return null;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.locator(".ia-cases li button").first().click();

  // Documentos exigidos: o que foi encontrado e o que falta.
  await expect(page.locator(".ct-docs li.ok")).toHaveCount(1);
  await expect(page.locator(".ct-docs li.missing")).toHaveCount(3);
  await expect(page.locator(".ia-files li").first()).toContainText("Petição inicial");

  // Dados com origem, pendências do Claude e campos vazios marcados.
  await expect(page.locator(".ct-pend")).toContainText("Relatório financeiro não enviado");
  await expect(page.getByLabel("Número do processo (CNJ)")).toHaveValue("0000000-00.0000.0.00.0000");
  await expect(page.getByLabel("Rito", { exact: true })).toHaveValue("juizado");
  await expect(page.locator(".ct-field.ct-blank").first()).toContainText("Pendente");
  await page.locator(".ct-section").nth(4).locator("summary").click(); // contrato
  await expect(page.getByLabel("Valor total", { exact: true })).toHaveValue("75.063,50");
  await expect(page.locator(".ct-data header small")).toContainText("4 de ");

  // A origem abre a página do documento.
  await page.locator(".ct-source", { hasText: "p.2" }).first().click();
  await expect(page.locator(".ct-page-image")).toBeVisible();
  await page.getByRole("button", { name: "Fechar" }).click();

  // Corrigir um dado e salvar: manda o dado completo; a conferência só depois de salvar.
  await expect(page.getByRole("button", { name: "Marcar como conferido" })).toBeEnabled();
  await page.getByLabel("Número do processo (CNJ)").fill("1111111-11.2026.8.04.1000");
  await expect(page.getByRole("button", { name: "Marcar como conferido" })).toBeDisabled();
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-ct-data-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });
  if (process.env.CAPTURE_UI) await page.locator(".ct-data").screenshot({ path: `tmp/${testInfo.project.name}-ct-block-${process.env.UI_THEME ?? "dark"}.png` });
  await page.getByRole("button", { name: "Salvar correções" }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0].data.fields["processo.cnj"].value).toBe("1111111-11.2026.8.04.1000");
  expect(patches[0].data.requests).toHaveLength(2);
  await page.getByRole("button", { name: "Marcar como conferido" }).click();
  await expect.poll(() => patches.length).toBe(2);
  expect(patches[1]).toEqual({ reviewed: true });
  await expect(page.locator(".ct-review")).toContainText("Conferido por Ana Karrer");
  await expect(page.getByRole("button", { name: "Reabrir conferência" })).toBeVisible();
});

test("contestação: criar caso e enviar documento usa as rotas do próprio agente", async ({ page }) => {
  const calls: string[] = [];
  const detail = () => ({ id: "c2", title: "Novo Caso", status: "draft", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: null, reviewedAt: null, reviewedByName: null, files: [], data: { fields: {}, requests: [], pendencies: [] }, missingFields: [], missingDocuments: [] });
  await prepare(page, (url, method) => {
    if (url.pathname === "/api/contestation-cases" && method === "POST") { calls.push("POST /cases"); return { status: 201, body: detail() }; }
    if (url.pathname === "/api/contestation-cases") return { body: { cases: [] } };
    if (url.pathname === "/api/contestation-cases/c2/files" && method === "POST") { calls.push("POST /files"); return { status: 201, body: { id: url.searchParams.get("id"), fileName: "inicial.png", mime: "image/png", size: 70, pages: 1 } }; }
    if (/\/api\/contestation-cases\/c2\/files\/[^/]+\/pages\/1$/.test(url.pathname)) { calls.push("POST /page"); return { body: { ok: true, page: 1 } }; }
    if (url.pathname === "/api/contestation-cases/c2") return { body: detail() };
    if (url.pathname.startsWith("/api/initial-cases")) { calls.push("INICIAL!"); return { body: { cases: [] } }; }
    return null;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.getByLabel("Nome do caso").fill("Novo Caso");
  await page.getByLabel("Escolher documentos").setInputFiles({ name: "inicial.png", mimeType: "image/png", buffer: PNG_1X1 });
  await expect.poll(() => calls).toEqual(["POST /cases", "POST /files", "POST /page"]);
  await expect(page.locator(".ia-case-title h2")).toContainText("Novo Caso");
  expect(calls).not.toContain("INICIAL!"); // agente individual: não chama as rotas da inicial
});

test("contestação: cálculo de prazo, valor da causa, teto do Juizado e restituição", async ({ page }, testInfo) => {
  const patches: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  let data: Record<string, any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
    fields: {
      "processo.rito": { value: "juizado", source: null },
      "citacao.data_ciencia": { value: "2026-09-02", source: null },
      "contrato.valor_total": { value: 6840300, source: null },
      "contrato.qtd_parcelas": { value: 169, source: null },
      "financeiro.total_pago": { value: 4108525, source: null },
      "financeiro.parcelas_pagas": { value: 74, source: null },
      "financeiro.parcelas_abertas": { value: 80, source: null },
      "financeiro.primeiro_atraso": { value: "2024-12-30", source: null },
      "processo.data_distribuicao": { value: "2026-10-01", source: null },
    },
    requests: [{ text: "Danos morais", valueCents: 1000000, source: null }],
    pendencies: [],
  };
  const detail = () => ({ id: "c9", title: "Caso de cálculo", status: "read", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: now, reviewedAt: null, reviewedByName: null, files: [], data, missingFields: [], missingDocuments: [] });
  await prepare(page, (url, method, body) => {
    if (url.pathname === "/api/contestation-cases" && method === "GET") return { body: { cases: [{ id: "c9", title: "Caso de cálculo", status: "read", createdByName: "Ana Karrer", updatedAt: now, files: 0, reviewedAt: null }] } };
    if (url.pathname === "/api/contestation-cases/c9/data" && method === "PATCH") { const parsed = JSON.parse(body ?? "{}"); patches.push(parsed); if (parsed.data) data = parsed.data; return { body: detail() }; }
    if (url.pathname === "/api/contestation-cases/c9" && method === "GET") return { body: detail() };
    return null;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.locator(".ia-cases li button").first().click();
  const calc = page.locator(".ct-calc");

  // Prazo: 15 dias úteis a partir do dia útil seguinte a 02/09/2026, pulando o feriado de 07/09.
  await expect(calc).toContainText("Último dia para contestar");
  await expect(calc.locator(".ct-calc-row.strong").first()).toContainText("24/09/2026 (quinta-feira)");
  await expect(calc.locator(".ct-chips")).toContainText("07/09/2026");
  await calc.getByRole("button", { name: "Adicionar período" }).click();
  await calc.getByLabel("Início do período 1").fill("2026-09-10");
  await calc.getByLabel("Fim do período 1").fill("2026-09-10");
  await calc.getByLabel("Motivo do período 1").fill("Feriado local do juízo");
  await expect(calc.locator(".ct-calc-row.strong").first()).toContainText("25/09/2026");
  await calc.getByLabel("Remover período 1").click();
  await expect(calc.locator(".ct-calc-row.strong").first()).toContainText("24/09/2026");

  // Valor da causa corrigido e teto do Juizado (40 x R$ 1.621,00 = R$ 64.840,00).
  await expect(calc).toContainText("R$ 78.403,00");
  await expect(calc).toContainText("R$ 64.840,00");
  await expect(calc.locator(".ct-warning", { hasText: "ultrapassa o teto" })).toBeVisible();

  // Quadro financeiro: 30/12/2024 até 01/10/2026 passa de 60 dias.
  await calc.locator("summary", { hasText: "Quadro financeiro" }).click();
  await expect(calc).toContainText("passou de 60");

  // Restituição: 10% de R$ 41.085,25 = R$ 4.108,53 (arredondado para cima) => R$ 36.976,72.
  await calc.locator("summary", { hasText: "Restituição" }).click();
  await expect(calc).toContainText("Informe o percentual de retenção que está na cláusula");
  await calc.getByLabel("Retenção da cláusula contratual (%)").fill("10");
  await expect(calc.locator(".ct-scenario").first()).toContainText("R$ 36.976,72");
  await calc.getByLabel("Parcelas do acordo (opcional)").fill("12");
  await expect(calc.locator(".ct-scenario").first()).toContainText("12x de R$ 3.081,39");
  await expect(calc.locator(".ct-scenario").nth(1)).toContainText("Fruição");
  if (process.env.CAPTURE_UI) await calc.screenshot({ path: `tmp/${testInfo.project.name}-ct-calc-${process.env.UI_THEME ?? "dark"}.png` });

  // Os parâmetros digitados são salvos junto com os dados do caso.
  await page.getByRole("button", { name: "Salvar correções" }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0].data.calc.restitution.contractualBp).toBe(1000);
  expect(patches[0].data.calc.installments).toBe(12);
});
