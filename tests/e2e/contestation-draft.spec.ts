import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const now = "2026-12-02 12:00:00";
const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };

async function pdfText(file: string): Promise<{ pages: number; text: string }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), useSystemFonts: true }).promise;
  let text = "";
  for (let n = 1; n <= doc.numPages; n += 1) text += (await (await doc.getPage(n)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ") + " ";
  return { pages: doc.numPages, text: text.replace(/\s+/g, " ") };
}

async function prepare(page: Page, handler: (url: URL, method: string, body: string | null) => { status?: number; body: unknown } | null) {
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); localStorage.setItem("karrer.agents-tab", "contestation"); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  page.on("pageerror", (error) => console.log("PAGEERR", error.message.slice(0, 400)));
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

test("minuta: partes do Claude + biblioteca + cálculo, pendências, edição, revisão e download em Word e PDF", async ({ page }, info) => {
  const src = (n: number) => ({ fileId: "f1", fileName: "inicial.pdf", page: n });
  const fields: Record<string, unknown> = {
    "processo.rito": { value: "comum", source: src(1) }, "processo.cnj": { value: "0000000-00.2026.8.04.0001", source: src(1) }, "processo.juizo": { value: "Vara Cível Teste", source: src(1) }, "processo.comarca": { value: "Manaus", source: null },
    "processo.gratuidade": { value: "pedida", source: src(2) }, "partes.autor_nome": { value: "Fulano de Tal", source: src(1) }, "partes.reus": { value: "Empresa Teste Ltda.", source: null },
    "citacao.data_ciencia": { value: "2026-09-02", source: src(5) }, "contrato.valor_total": { value: 5_000_000, source: src(3) }, "financeiro.saldo_devedor": { value: 4_000_000, source: src(6) },
  };
  let data: Record<string, any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
    fields, requests: [{ text: "Danos morais", valueCents: 1_000_000, source: src(1) }], pendencies: [], strategy: { overrides: {}, settlement: null },
    draft: { claude: {
      tempestividade: { text: "O prazo vai de {{calc.prazo_inicio}} até {{calc.prazo_final}}.", sources: [src(5)], savedAt: now },
      sintese_fatos: { text: "O autor {{partes.autor_nome}} pede a rescisão do contrato de {{contrato.valor_total}}.", sources: [src(1)], savedAt: now },
    }, edits: {}, reviewedBy: null, reviewedAt: null },
  };
  const patches: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const theses = [
    { id: "t1", key: "impugnacao_gratuidade", scopeRito: "any", scopeEmpreendimento: null, title: "Da impugnação à gratuidade", body: "Impugna-se a gratuidade pedida por {{partes.autor_nome}}.", status: "reviewed", version: 2, reviewedBy: "u", reviewedByName: "Dra. Teste", reviewedAt: now, source: "manual", updatedAt: now },
    { id: "t2", key: "danos_morais", scopeRito: "any", scopeEmpreendimento: null, title: "Da inexistência de danos morais", body: "Não há dano moral.", status: "draft", version: 1, reviewedBy: null, reviewedByName: null, reviewedAt: null, source: "claude", updatedAt: now },
  ];
  const detail = () => ({ id: "c1", title: "Caso Fictício", status: "read", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: now, reviewedAt: now, reviewedByName: "Ana Karrer", files: [{ id: "f1", fileName: "inicial.pdf", mime: "application/pdf", size: 420_000, pages: 6, readPages: 6, docType: "peticao_inicial" }], data, missingFields: [], missingDocuments: [] });
  await prepare(page, (url, method, body) => {
    if (url.pathname === "/api/contestation-cases" && method === "GET") return { body: { cases: [{ id: "c1", title: "Caso Fictício", status: "read", createdByName: "Ana Karrer", updatedAt: now, files: 1, reviewedAt: now }] } };
    if (url.pathname === "/api/contestation-cases/c1" && method === "GET") return { body: detail() };
    if (url.pathname === "/api/contestation-cases/c1/data" && method === "PATCH") {
      const parsed = JSON.parse(body ?? "{}"); patches.push(parsed);
      if (parsed.data) data = { ...parsed.data, draft: { ...parsed.data.draft, claude: data.draft.claude, reviewedBy: null, reviewedAt: null } };
      if (parsed.draftReviewed !== undefined) data = { ...data, draft: { ...data.draft, reviewedBy: parsed.draftReviewed ? "Ana Karrer" : null, reviewedAt: parsed.draftReviewed ? now : null } };
      return { body: detail() };
    }
    if (url.pathname === "/api/contestation-theses" && method === "GET") return { body: { catalog: [], theses } };
    return null;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.locator(".ia-cases li button").first().click();

  // Com a minuta pronta, o que aparece primeiro é o download; os detalhes ficam recolhidos.
  const ready = page.locator(".ct-ready");
  await expect(ready).toContainText("Contestação pronta");
  await expect(page.locator(".ct-draft")).toBeHidden();
  const [word] = await Promise.all([page.waitForEvent("download"), ready.getByRole("button", { name: /Baixar contestação/ }).click()]);
  expect(word.suggestedFilename()).toMatch(/^contestacao-.*.docx$/);
  const [points] = await Promise.all([page.waitForEvent("download"), ready.getByRole("button", { name: "Pontos a conferir" }).click()]);
  expect(points.suggestedFilename()).toMatch(/^pontos-a-conferir-.*.docx$/);
  await page.screenshot({ path: `test-results/contestacao-pronta-${info.project.name}.png` });
  await page.getByText("Ver dados, cálculo e conferência (opcional)").click();

  const panel = page.locator(".ct-draft");
  await expect(panel).toContainText("Minuta da contestação");
  await expect(panel).toContainText("2/7 partes do Claude");
  const section = (title: string) => panel.locator(".ct-sec", { hasText: title });
  // Valores vêm do sistema: prazo e valor do contrato nunca são digitados pelo Claude.
  await expect(section("DA TEMPESTIVIDADE").locator(".ct-sec-text")).toContainText("03/09/2026 até 24/09/2026");
  await expect(section("SÍNTESE DOS FATOS").locator(".ct-sec-text")).toContainText("Fulano de Tal pede a rescisão do contrato de R$ 50.000,00");
  await expect(section("SÍNTESE DOS FATOS").locator(".ct-source")).toContainText("inicial.pdf · p. 1");
  // Biblioteca: revisada x rascunho; parte não escrita aparece como pendência.
  await expect(section("DA IMPUGNAÇÃO À GRATUIDADE").locator(".ct-origin")).toContainText("Biblioteca · v2 · revisada");
  await expect(section("DA INEXISTÊNCIA DE DANOS MORAIS").locator(".ct-notice-line")).toContainText("RASCUNHO");
  await expect(section("DA REALIDADE DOS FATOS")).toContainText("Sem texto");
  await panel.locator(".ct-pending-list summary").click();
  await expect(panel.locator(".ct-pending-list")).toContainText("O Claude ainda não escreveu esta parte");
  await expect(panel.locator(".ct-pending-list")).toContainText("Texto da biblioteca em rascunho");

  // Edição do advogado: vira "editada", pode voltar ao original e só grava ao salvar.
  await section("DA TEMPESTIVIDADE").getByRole("button", { name: "Editar" }).click();
  await panel.getByLabel(/Editar: DA TEMPESTIVIDADE/).fill("Texto da tempestividade ajustado pelo advogado.");
  await panel.getByRole("button", { name: "Aplicar edição" }).click();
  await expect(section("DA TEMPESTIVIDADE")).toContainText("editada");
  expect(patches).toHaveLength(0);
  await panel.getByRole("button", { name: "Salvar edições" }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0].data.draft.edits).toEqual({ tempestividade: "Texto da tempestividade ajustado pelo advogado." });
  await section("DA TEMPESTIVIDADE").getByRole("button", { name: "Voltar ao texto original" }).click();
  await expect(section("DA TEMPESTIVIDADE").locator(".ct-sec-text")).toContainText("03/09/2026 até 24/09/2026");
  await panel.getByRole("button", { name: "Salvar edições" }).click();
  await expect.poll(() => patches.length).toBe(2);

  if (process.env.CAPTURE_UI) await panel.screenshot({ path: `tmp/${info.project.name}-ct-draft-${process.env.UI_THEME ?? "dark"}.png` });

  // Revisão da minuta.
  await panel.getByRole("button", { name: "Marcar minuta como revisada" }).click();
  await expect.poll(() => patches.some((patch) => patch.draftReviewed === true)).toBe(true);
  await expect(panel).toContainText("Revisada por Ana Karrer");

  // Downloads de verdade: Word, PDF no timbrado e memória de cálculo.
  const [docx] = await Promise.all([page.waitForEvent("download"), panel.getByRole("button", { name: "Baixar Word" }).click()]);
  expect(docx.suggestedFilename()).toBe("contestacao-Caso-Ficticio.docx");
  await docx.saveAs("tmp/e2e-minuta.docx");
  expect(fs.readFileSync("tmp/e2e-minuta.docx").subarray(0, 2).toString("latin1")).toBe("PK");
  const [pdf] = await Promise.all([page.waitForEvent("download"), panel.getByRole("button", { name: "Baixar PDF (timbrado)" }).click()]);
  expect(pdf.suggestedFilename()).toBe("contestacao-Caso-Ficticio.pdf");
  await pdf.saveAs("tmp/e2e-minuta.pdf");
  const text = await pdfText("tmp/e2e-minuta.pdf");
  for (const expected of ["DA TEMPESTIVIDADE", "03/09/2026", "R$ 50.000,00", "Fulano de Tal", "[RASCUNHO"]) expect(text.text, expected).toContain(expected);
  const [memo] = await Promise.all([page.waitForEvent("download"), panel.getByRole("button", { name: "Memória de cálculo (PDF)" }).click()]);
  expect(memo.suggestedFilename()).toBe("memoria-de-calculo-Caso-Ficticio.pdf");
  await memo.saveAs("tmp/e2e-memoria.pdf");
  expect((await pdfText("tmp/e2e-memoria.pdf")).text).toContain("24/09/2026");
});
