import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const now = new Date().toISOString();

function contractSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200"><rect width="900" height="1200" fill="#fff"/>
  <text x="60" y="110" font-family="Arial" font-size="26" font-weight="700">CUSTO EFETIVO TOTAL    PROPOSTA 122988625</text>
  <text x="60" y="140" font-family="Arial" font-size="15">CRÉDITO DO TRABALHADOR - NOVO DIGITAL  CONTRATO 267786880000</text>
  <rect x="60" y="170" width="480" height="440" fill="none" stroke="#999"/>
  ${["Contrato                         122988625", "Valor liberado ao cliente      R$ 731,78", "Quitação da dívida              R$ 0,00", "Tarifa de cadastro               R$ 0,00", "Seguro Prestamista                R$ 95,13", "IOF                                      R$ 23,40", "Total financiado                R$ 850,31"].map((line, index) => `<text x="76" y="${210 + index * 58}" font-family="Arial" font-size="19">${line}</text>`).join("")}
  <text x="60" y="760" font-family="Arial" font-size="14" fill="#888">(restante da página do contrato)</text></svg>`;
}

const izaura = {
  court: "SANTA CECÍLIA/SC",
  author: { name: "IZAURA GONÇALVES DOS SANTOS", cpf: "114.113.479-94", rg: "7265089 SSP/SC", gender: "F", maritalStatus: "Solteira", profession: "Atendente", street: "Rua VICENTE ALVES DA SILVA, 23 FUNDOS", district: "MARCLIANO FERNANDES", zip: "89540-000", city: "SANTA CECÍLIA", state: "SC" },
  bank: { name: "FACTA FINANCEIRA S.A. CRÉDITO, FINANCIAMENTO E INVESTIMENTO", companyType: "Sociedade Anônima Fechada", cnpj: "15.581.638/0001-30", address: "Rua dos Andradas, n° 1409, Sala 701 e 702, bairro: Centro Histórico, Cep: 90020-011, Porto Alegre/RS" },
  product: "Seguro Prestamista",
  contracts: [{ contractNumber: "267786880000", proposalNumber: "122988625", insuranceCents: 9513, fileId: "f1", page: 1, crop: { x: 0.05, y: 0.08, w: 0.6, h: 0.42 }, highlight: { x: 0.07, y: 0.37, w: 0.55, h: 0.045 } }],
};

function detail(data: unknown, causeValueCents: number | null = null) {
  return {
    id: "c1", title: "Izaura Gonçalves", status: "read", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: now,
    files: [{ id: "f1", fileName: "contrato-facta.pdf", mime: "application/pdf", size: 420_000, pages: 2, readPages: 2, pageList: [] }, { id: "f2", fileName: "rg.jpg", mime: "image/jpeg", size: 90_000, pages: 1, readPages: 1, pageList: [] }],
    petitions: [{ id: "p1", position: 1, bankName: (data as typeof izaura).bank.name, bankCnpj: "15.581.638/0001-30", data, causeValueCents, reviewed: false, updatedAt: now }],
  };
}

async function setup(page: Page, data: unknown, patches: unknown[]) {
  await page.addInitScript(() => {
    (window as unknown as { __printed: number }).__printed = 0; window.print = () => { (window as unknown as { __printed: number }).__printed += 1; };
    // A emulação de mídia "print" dispara afterprint sozinha e desmontaria o documento: engole esse ouvinte.
    const original = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListener, options?: unknown) => { if (type === "afterprint") return; original(type, listener, options as boolean); }) as typeof window.addEventListener;
  });
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  let current = detail(data);
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/initial-cases") body = { cases: [{ id: "c1", title: "Izaura Gonçalves", status: "read", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, files: 2, petitions: 1, generationByName: "Andrezza Bezerra", generationAt: now }] };
    else if (url.pathname === "/api/initial-cases/c1" && route.request().method() === "GET") body = current;
    else if (/\/api\/initial-cases\/c1\/files\/f1\/content$/.test(url.pathname)) return route.fulfill({ contentType: "image/svg+xml", body: contractSvg() });
    else if (/\/api\/initial-cases\/c1\/petitions\/p1$/.test(url.pathname) && route.request().method() === "PATCH") {
      const sent = route.request().postDataJSON() as { data?: unknown; causeValueCents?: number | null };
      patches.push(sent);
      const wasReviewed = current.petitions[0].reviewed;
      current = detail(sent.data ?? data, sent.causeValueCents ?? null);
      current.petitions[0].reviewed = (sent as { reviewed?: boolean }).reviewed ?? wasReviewed;
      // Como o servidor real: cada gravação muda a data de atualização (era o que escondia o erro da impressão).
      current.petitions[0].updatedAt = new Date(Date.now() + patches.length * 1000).toISOString();
      body = current;
    }
    else if (url.pathname === "/api/initial-claude") {
      const method = route.request().method();
      (globalThis as { __claudeCalls?: string[] }).__claudeCalls?.push(method + " " + url.pathname);
      body = { configured: method === "PUT" || !(globalThis as { __missingTask?: boolean }).__missingTask, updatedAt: now, today: 1 };
    }
    else if (url.pathname === "/api/contestation-claude") (globalThis as { __claudeCalls?: string[] }).__claudeCalls?.push(route.request().method() + " " + url.pathname);
    else if (url.pathname === "/api/initial-cases/c1/generate" && route.request().method() === "POST") {
      current = { ...current, status: "awaiting_read", readAt: null, generationByName: "Andrezza Bezerra", generationAt: new Date().toISOString(), generationUrl: "https://claude.ai/code/session_1", generation: { stage: "reading", pagesRead: 3, pagesTotal: 10, current: "contrato-facta.pdf", lastAt: new Date().toISOString() } } as typeof current;
      body = current;
    }
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Inicial de venda casada" })).toBeVisible();
  const card = page.locator(".ia-cases li button").first();
  // O card mostra quem criou o caso e quem gerou a inicial, além dos números.
  await expect(card.locator(".ia-case-avatar")).toHaveText("IG");
  await expect(card.locator(".ia-case-owner")).toContainText("Criado por Ana Karrer");
  await expect(card.locator(".ia-case-gen")).toContainText("Gerada por Andrezza Bezerra");
  await expect(card.locator(".ia-case-pills")).toContainText("2 arquivos");
  await expect(card.locator(".ia-case-pills")).toContainText("1 petição");
  if (process.env.CAPTURE_UI) await page.locator(".ia-cases").screenshot({ path: `tmp/ia-cards-${process.env.UI_THEME ?? "dark"}-${test.info().project.name}.png` });
  await card.click();
  await expect(page.locator(".ia-ready-item")).toBeVisible();
}

test("agente de inicial: só pré-visualização: causa calculada, aprovação e geração do PDF", async ({ page }, testInfo) => {
  const patches: Array<{ data?: unknown; causeValueCents?: number | null; reviewed?: boolean }> = [];
  await setup(page, izaura, patches);
  await expect(page.locator(".ia-files li")).toHaveCount(2);
  // Sem campos para editar e sem valor da causa digitado: só conferir, aprovar e imprimir.
  await expect(page.getByLabel("Valor da causa")).toHaveCount(0);
  await expect(page.locator(".ia-grid input")).toHaveCount(0);
  await expect(page.locator(".ia-ready-item")).toContainText("causa R$ 20.190,26");
  const generate = page.getByRole("button", { name: "Gerar PDF" });
  await expect(generate).toBeDisabled(); // falta aprovar
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-ia-ready-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });

  await page.getByRole("button", { name: "Pré-visualizar" }).click();
  const sheet = page.locator(".ia-sheet");
  await expect(sheet).toContainText("AO DOUTO JUÍZO DA __ VARA DO JUIZADO ESPECIAL CÍVEL DA COMARCA DE SANTA CECÍLIA/SC");
  await expect(sheet).toContainText("IZAURA GONÇALVES DOS SANTOS");
  await expect(sheet).toContainText("1 contrato de empréstimo consignado");
  await expect(sheet).toContainText("R$ 95,13 (noventa e cinco reais, e treze centavos)");
  await expect(sheet).toContainText("R$ 190,26 (cento e noventa reais, e vinte e seis centavos)");
  await expect(sheet).toContainText("R$ 20.190,26 (vinte mil, cento e noventa reais, e vinte e seis centavos)");
  await expect(sheet).not.toContainText("105,84");
  await expect(sheet).not.toContainText("121824094");
  await expect(sheet).not.toContainText("em ambas situações");
  await expect(sheet.locator(".ip-figure img")).toBeVisible();
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-ia-preview-${process.env.UI_THEME ?? "dark"}.png` });
  await page.getByRole("button", { name: "Aprovar petição" }).click();
  await expect(page.getByText("Aprovada", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Fechar" }).click();
  await expect(generate).toBeEnabled();
  await generate.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
  expect(patches.at(-1)).toMatchObject({ causeValueCents: 2019026, reviewed: true });
  // Word no timbrado, com o mesmo texto e o recorte do contrato, para o advogado editar
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator(".ia-ready-item").getByRole("button", { name: "Baixar Word" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^inicial-izaura.*.docx$/);
  const file = await download.path();
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(fs.readFileSync(file!));
  const xml = await zip.file("word/document.xml")!.async("string");
  expect(xml).toContain("IZAURA GONÇALVES DOS SANTOS");
  expect(xml).toContain("AÇÃO DECLARATÓRIA DE NULIDADE DE CLÁUSULA ABUSIVA");
  expect(xml).toContain("20.190,26");
  expect(Object.keys(zip.files).filter((name) => name.startsWith("word/media/")).length).toBeGreaterThanOrEqual(2); // recorte do contrato + timbrado
  await expect(page.locator(".ia-ready-item")).toContainText("Word baixado");
});

test("agente de inicial: vários contratos do mesmo banco, autor masculino e geração do PDF paginado com timbrado repetido", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "PDF só no desktop");
  const patches: unknown[] = [];
  const many = { ...izaura, author: { ...izaura.author, name: "JOSÉ DE SOUZA LIMA", gender: "M", maritalStatus: "Casado", profession: "Pedreiro" }, contracts: [izaura.contracts[0], { ...izaura.contracts[0], contractNumber: "555111", proposalNumber: "999", insuranceCents: 5000 }, { ...izaura.contracts[0], contractNumber: "777222", proposalNumber: null, insuranceCents: 12345 }] };
  await setup(page, many, patches);
  await page.getByRole("button", { name: "Pré-visualizar" }).click();
  const sheet = page.locator(".ia-sheet");
  await expect(sheet).toContainText("3 (três) contratos de empréstimo consignado, aos quais fora vinculada");
  await expect(sheet).toContainText("Residente e Domiciliado na");
  await expect(sheet).toContainText("o autor viu-se compelido");
  await expect(sheet).toContainText("vinculados aos contratos nº 267786880000, 555111 e 777222");
  await expect(sheet).toContainText("em nenhum dos contratos");
  await expect(sheet).toContainText("R$ 268,58 (duzentos e sessenta e oito reais, e cinquenta e oito centavos)"); // 95,13 + 50,00 + 123,45
  await expect(sheet).toContainText("R$ 537,16 (quinhentos e trinta e sete reais, e dezesseis centavos)"); // em dobro
  await expect(sheet.locator(".ip-figure")).toHaveCount(3);
  await expect(sheet).toContainText("R$ 20.537,16"); // valor da causa calculado: 537,16 + 20.000
  await page.getByRole("button", { name: "Aprovar petição" }).click();
  await expect(page.getByText("Aprovada", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Fechar" }).click();

  // PDF real: gera com o CSS de impressão e confere páginas e timbrado repetido em todas.
  await page.getByRole("button", { name: "Gerar PDF" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
  await page.emulateMedia({ media: "print" });
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  fs.writeFileSync("tmp/ia-sample.pdf", pdf);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), useSystemFonts: true }).promise;
  expect(doc.numPages).toBeGreaterThan(8);
  for (let number = 1; number <= doc.numPages; number += 1) {
    // O timbrado REAL (imagem da página inteira do PDF modelo) tem que aparecer em todas as páginas.
    const page = await doc.getPage(number);
    const ops = await page.getOperatorList();
    const images = ops.fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintInlineImageXObject).length;
    expect(images, `página ${number}: timbrado`).toBeGreaterThan(0);
  }
  expect((await (await doc.getPage(doc.numPages)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("").replace(/\s+/g, "")).toContain("OAB/AM6.310");
});

const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("agente de inicial: abas por agente, novo caso com nome do cliente e envio de documentos (arrastar ou clicar)", async ({ page }, testInfo) => {
  const calls: string[] = [];
  let created: { title: string } | null = null;
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  const caseDetail = () => ({ id: "c2", title: created?.title ?? "", status: "draft", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: null, files: calls.some((call) => call.startsWith("POST /files")) ? [{ id: "f9", fileName: "rg.png", mime: "image/png", size: 70, pages: 1, readPages: 1, pageList: [] }] : [], petitions: [] });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/initial-cases" && method === "POST") { created = route.request().postDataJSON() as { title: string }; calls.push("POST /cases"); body = caseDetail(); }
    else if (url.pathname === "/api/initial-cases") body = { cases: created ? [{ id: "c2", title: created.title, status: "draft", createdByName: "Ana Karrer", updatedAt: now, files: 1, petitions: 0 }] : [] };
    else if (url.pathname === "/api/initial-cases/c2/files" && method === "POST") { calls.push("POST /files"); body = { id: "f9", fileName: "rg.png", mime: "image/png", size: 70, pages: 1 }; }
    else if (/\/api\/initial-cases\/c2\/files\/[^/]+\/pages\/1$/.test(url.pathname)) { calls.push("POST /page"); body = { ok: true, page: 1 }; }
    else if (url.pathname === "/api/initial-cases/c2") body = caseDetail();
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();

  // Abas por agente.
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(3);
  await expect(page.getByRole("tab", { name: /Inicial de venda casada/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: /Prazos/ })).toContainText("Em breve");

  // Novo caso: nome do cliente + área de documentos já visíveis, com mãozinha no hover.
  const drop = page.locator(".ia-drop");
  await expect(page.getByLabel("Nome do cliente")).toBeVisible();
  await expect(drop).toBeVisible();
  await expect(drop).toHaveCSS("cursor", "pointer");
  await expect(page.locator(".ia-guide li")).toHaveCount(4);
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-ia-new-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });

  // Sem nome, não envia e avisa.
  await page.getByLabel("Escolher documentos").setInputFiles({ name: "rg.png", mimeType: "image/png", buffer: PNG_1X1 });
  await expect(page.locator(".ia-name small")).toContainText("Informe o nome do cliente");
  expect(calls).toEqual([]);

  // Com nome: cria o caso e envia o arquivo.
  await page.getByLabel("Nome do cliente").fill("Izaura Gonçalves dos Santos");
  await page.getByLabel("Escolher documentos").setInputFiles({ name: "rg.png", mimeType: "image/png", buffer: PNG_1X1 });
  await expect.poll(() => calls).toEqual(["POST /cases", "POST /files", "POST /page"]);
  expect(created).toMatchObject({ title: "Izaura Gonçalves dos Santos" });
  await expect(page.locator(".ia-case-title h2")).toContainText("Izaura Gonçalves dos Santos"); // o cliente aparece no caso
  await expect(page.locator(".ia-cases li button").first()).toContainText("Izaura Gonçalves dos Santos"); // e na lista
  await expect(page.locator(".ia-files li")).toHaveCount(1);
  if (process.env.CAPTURE_UI) await page.screenshot({ path: `tmp/${testInfo.project.name}-ia-case-${process.env.UI_THEME ?? "dark"}.png`, fullPage: true });

  // Outra aba.
  await page.getByRole("tab", { name: /Prazos/ }).click();
  await expect(page.getByRole("heading", { name: "Agente de prazos" })).toBeVisible();
});

test("agente de inicial: envio robusto (repete sozinho, ignora desktop.ini e oferece 'Tentar de novo' sem duplicar)", async ({ page }) => {
  test.setTimeout(60_000);
  const fileCalls: Array<{ id: string | null; status: number }> = [];
  let fileFailuresLeft = 2;
  let pagesAlwaysFail = false;
  const pageCalls: number[] = [];
  await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, process.env.UI_THEME ?? "dark");
  await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
  const user = { id: "admin-1", name: "Ana Karrer", email: "ana@karrer.test", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, legal: true } };
  const detail = () => ({ id: "c3", title: "Cliente Teste", status: "draft", createdBy: "admin-1", createdByName: "Ana Karrer", createdAt: now, updatedAt: now, readAt: null, files: [], petitions: [] });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    let status = 200;
    let body: unknown = { ok: true };
    if (url.pathname === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (url.pathname === "/api/initial-cases" && method === "POST") { status = 201; body = detail(); }
    else if (url.pathname === "/api/initial-cases") body = { cases: [] };
    else if (url.pathname === "/api/initial-cases/c3/files" && method === "POST") {
      const failing = fileFailuresLeft > 0; if (failing) fileFailuresLeft -= 1;
      status = failing ? 500 : 201;
      fileCalls.push({ id: url.searchParams.get("id"), status });
      body = failing ? { error: "Não foi possível gravar o arquivo (D1_ERROR: teste)" } : { id: url.searchParams.get("id"), fileName: "rg.png", mime: "image/png", size: 70, pages: 1 };
    } else if (/\/api\/initial-cases\/c3\/files\/[^/]+\/pages\/1$/.test(url.pathname)) {
      pageCalls.push(1);
      if (pagesAlwaysFail) { status = 500; body = { error: "Não foi possível gravar a página 1 (D1_ERROR: teste)" }; } else body = { ok: true, page: 1 };
    } else if (url.pathname === "/api/initial-cases/c3") body = detail();
    else if (url.pathname === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
    else if (url.pathname === "/api/contacts") body = { contacts: [] };
    else if (url.pathname === "/api/tasks") body = { tasks: [], pagination: { page: 1, limit: 50, total: 0, pages: 0 } };
    else if (url.pathname === "/api/processes/alerts") body = { alerts: [] };
    else if (url.pathname === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.getByLabel("Nome do cliente").fill("Cliente Teste");

  // 1) desktop.ini é ignorado com aviso; o envio do arquivo falha 2x no servidor e a 3ª tentativa passa, sozinho.
  await page.getByLabel("Escolher documentos").setInputFiles([
    { name: "desktop.ini", mimeType: "application/octet-stream", buffer: Buffer.from("[.ShellClassInfo]") },
    { name: "rg.png", mimeType: "image/png", buffer: PNG_1X1 },
  ]);
  await expect(page.locator(".ia-notice")).toContainText("1 arquivo(s) de sistema ignorado(s)");
  await expect.poll(() => fileCalls.length, { timeout: 15_000 }).toBe(3);
  expect(fileCalls.map((call) => call.status)).toEqual([500, 500, 201]);
  expect(new Set(fileCalls.map((call) => call.id)).size).toBe(1); // mesmo id nas 3 tentativas (sem duplicar)
  await expect.poll(() => pageCalls.length).toBe(1);

  // 2) página que continua falhando: mostra o motivo e o botão; ao consertar, "Tentar de novo" reaproveita o mesmo id.
  pagesAlwaysFail = true;
  await page.getByLabel("Escolher documentos").setInputFiles({ name: "contrato.png", mimeType: "image/png", buffer: PNG_1X1 });
  const failedRow = page.locator(".ia-uploads li.bad");
  await expect(failedRow).toContainText("1 de 1 página(s) não foram enviadas", { timeout: 20_000 });
  await expect(failedRow).toContainText("D1_ERROR: teste"); // o motivo aparece
  const idsBefore = fileCalls.map((call) => call.id);
  pagesAlwaysFail = false;
  await failedRow.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.locator(".ia-uploads li.bad")).toHaveCount(0, { timeout: 10_000 });
  expect(fileCalls.at(-1)?.id).toBe(idsBefore.at(-1)); // reaproveitou o mesmo arquivo no servidor
});

test("agente de inicial: botão Gerar dispara o Claude e mostra as etapas", async ({ page }) => {
  await setup(page, izaura, []);
  const button = page.getByRole("button", { name: /^Gerar( de novo)?$/ });
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByRole("list", { name: "Andamento da geração" })).toContainText("Lendo documentos");
  await expect(page.getByRole("status").filter({ hasText: "Página 3 de 10" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Gerando..." })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Acompanhar no Claude" })).toBeVisible();
  await expect(page.locator(".gen-by")).toContainText("Gerada por Andrezza Bezerra em");
  await expect(page.getByRole("button", { name: "Cancelar espera" })).toBeVisible();
});

test("agente de inicial: a tela da inicial não tem campos de cadastro da tarefa (ficam no API Hub)", async ({ page }) => {
  await setup(page, izaura, []);
  await expect(page.getByLabel("Fire URL")).toHaveCount(0);
  await expect(page.getByLabel("Token da tarefa")).toHaveCount(0);
});
