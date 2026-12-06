import { expect, test } from "@playwright/test";

const card = (id: string, n: number, over: Record<string, unknown> = {}) => ({
  id, internalCode: `KRR-2026-${n}A`, cnj: `000047${n}-75.2025.8.04.2200`.replace(/\D/g, "").padEnd(20, "0"), title: `CLIENTE ${n} x AMBAR ENERGIA AMAZONAS S.A.`, clientNames: `CLIENTE ${n}`, responsible: "Rodrigo", responsibleId: "u-r",
  phase: "Conhecimento", stage: "Instrução", situation: "Aguardando sentença", lawyers: ["Kariny Bianca Rodrigues da Silva"], lastActivityOn: "2026-08-20", lastActivityKind: "linha do tempo", stalledDays: 100 - n, stalledMonths: Math.floor((100 - n) / 30), stalledRestDays: (100 - n) % 30, neverMoved: false,
  activeParties: [`CLIENTE ${n}`], passiveParties: ["AMBAR ENERGIA AMAZONAS S.A."], court: "TJAM", comarca: "Anamã", lastTitle: "Juntada de petição", movementCount: 4, publicationCount: 2,
  classe: "Procedimento Comum Cível", assunto: "Indenização por Dano Moral", orgaoJulgador: "Vara Única de Anamã",
  openTasks: n % 2, nextTask: n % 2 ? { title: "Conferir andamento no tribunal", dueAt: "2026-12-02T12:00:00Z" } : null, ...over,
});

for (const theme of ["dark", "light"] as const) {
  test(`Controladoria › Processos parados (${theme}): lista, filtros e abrir processo`, async ({ page }, info) => {
    const queries: string[] = [];
    let runs = 0;
    const reviews: unknown[] = [];
    let refreshes = 0;
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/controladoria/stalled") {
        queries.push(url.search);
        const pageNumber = Number(url.searchParams.get("page") ?? 1);
        const all = [card("s1", 1, { inSample: true, diagnosis: { situation: "pagamento", label: "Pagamento / alvará", confidence: "provavel", source: "DJEN", date: "2026-08-20", evidence: "expeca-se alvara em favor do patrono", reviewedBy: null, reviewVerdict: null, detected: "Pagamento / alvará" } }), card("s2", 2, { neverMoved: true, lastActivityKind: "cadastro", stalledDays: 120, responsible: null, responsibleId: null }), ...Array.from({ length: 21 }, (_, index) => card(`s${index + 3}`, index + 3))];
        body = { today: "2026-11-30", sample: { total: 100, reviewed: 4, correct: 3 }, situations: [{ key: "pagamento", label: "Pagamento / alvará", total: 21 }, { key: "arquivado", label: "Arquivado", total: 203 }, { key: "nao_identificado", label: "Não identificado", total: 289 }], options: [{ key: "acordo", label: "Acordo homologado" }], unclassified: 0, days: Number(url.searchParams.get("days") ?? 30), kpis: { parados: 23, semTarefaAberta: 11, maisDe90: 6, nuncaMovimentados: 1 }, byResponsible: [{ id: "u-r", name: "Rodrigo", total: 22 }, { id: null, name: "Sem responsável", total: 1 }],
          pagination: { page: pageNumber, limit: 10, total: 23, pages: 3 }, items: all.slice((pageNumber - 1) * 10, pageNumber * 10) };
      }
      else if (p === "/api/controladoria/diagnosis/review") reviews.push(route.request().postDataJSON());
      else if (p === "/api/controladoria/process-movements/refresh") { refreshes += 1; body = { queued: true, djenInserted: 2, djenError: null, datajudQueued: true }; }
      else if (p === "/api/controladoria/process-movements") body = { process: { id: "s1", code: "KRR-2026-1A", title: "CLIENTE 1", cnj: "00004717520258042200" }, totals: { timeline: 4, publications: 2 },
        datajud: { status: "ok", classe: "Procedimento Comum Cível", assuntos: ["Indenização por Dano Moral"], orgao: "Vara Única de Anamã", ajuizamento: "2025-06-10", atualizacao: "2026-10-13T09:00:00.000Z", fetchedAt: "2026-11-30T10:00:00.000Z", message: null }, sync: null,
        movements: [{ id: "m1", date: "2026-10-13T12:00:00.000Z", kind: "djen", title: "Despacho publicada no DJEN", description: "1ª Vara — Despacho de mero expediente" }, { id: "m2", date: "2026-10-01T12:00:00.000Z", kind: "datajud", title: "Conclusão", description: null }, { id: "m3", date: "2026-09-20T12:00:00.000Z", kind: "equipe", title: "Cliente contatado", description: null }] };
      else if (p === "/api/processes/s1") body = { process: { id: "s1", internalCode: "KRR-2026-1A", normalizedCnj: null, cnjNumber: "0000471-75.2025.8.04.2200", protocolNumber: null, title: "CLIENTE 1 x AMBAR", nature: "judicial", legalArea: null, actionGroup: null, actionType: null, processType: null, processTypeDetails: null, subject: null, phase: null, stage: null, situation: null, court: null, branch: null, comarca: null, courtDivision: null, courtBody: null, instance: null, distributionDate: null, filingDate: null, requestDate: null, notes: null, internalNotes: null, clientNames: "CLIENTE 1", clientOrigin: null, clientReferrerName: null, originProcessId: null, originProcessInternalCode: null, originProcessTitle: null, originProcessCnjNumber: null, childProcessCount: 0, status: "active", responsibleUserId: null, responsibleUserName: null, lawyers: [], partiesCount: 0, publicationCount: 0, taskCount: 0, eventCount: 0, createdAt: "2026-01-01T10:00:00Z", updatedAt: "2026-01-01T10:00:00Z", lawyerDetails: [], parties: [], deletedTasks: [], tasks: [], publications: [], events: [], timeline: [], childProcesses: [] } };
      else if (p === "/api/controladoria/history-sync/run") { runs += 1; body = { queued: true }; }
      else if (p === "/api/controladoria/history-sync") body = { totalWithCnj: 2624, synced: 180, pending: 2400, failing: 12, notFound: 32, events: 5230, lastRunAt: "2026-11-30T15:30:00.000Z" };
      else if (p === "/api/processes") body = { processes: [], pagination: { page: 1, limit: 12, total: 0, pages: 1 } };
      else if (p === "/api/processes/options") body = { lawyers: [], users: [], processes: [] };
      else if (p === "/api/conversations") body = { conversations: [], hasMore: false, nextCursor: null };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      else if (p === "/api/controladoria/overview") body = { today: "2026-11-30", kpis: { intimacoesDoDia: 0, venceHoje: 0, venceAmanha: 0, abertos: 0, perdidos: 0, audiencias7d: 0 }, month: { ref: "2026-11", total: 0, days: [] }, selectedDay: { date: "2026-11-30", items: [] }, lost: { total: 0, items: [] }, responsaveis: [], chegadas: { dia: "2026-11-30", hoje: true, total: 0, itens: [] }, filtros: { tribunais: [], tipos: [] }, regras: { sugeridasNaoValidadas: 0 } };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.setViewportSize({ width: 1500, height: 1000 });
    await page.goto("/");
    await page.getByRole("button", { name: "Controladoria" }).click();
    await page.getByRole("tab", { name: "Processos parados" }).click();
    await expect(page.getByRole("tab", { name: "Processos parados" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".controladoria-stalled-card")).toHaveCount(10);
    await expect(page.locator(".controladoria-kpi").first()).toContainText("23");
    await expect(page.locator(".controladoria-stalled-card").first()).toContainText(/\d+ ?meses? (e \d+ dias? )?parado/);
    await expect(page.locator(".controladoria-stalled-card").first()).toContainText("1 tarefa aberta");
    await expect(page.locator(".controladoria-stalled-card").nth(1)).toContainText("Sem tarefa aberta");
    await expect(page.locator(".controladoria-stalled-card").nth(1)).toContainText("Nenhuma movimentação desde o cadastro");
    await expect(page.locator(".controladoria-stalled-card").nth(1)).toContainText("Sem responsável");
    if (info.project.name === "desktop") await page.screenshot({ path: `tmp/controladoria-stalled-${theme}.png`, fullPage: true });
    // Cartão enriquecido: partes, vara, classe/assunto do DataJud, última movimentação e contagens.
    const first = page.locator(".controladoria-stalled-card").first();
    await expect(first).toContainText("CLIENTE 1 × AMBAR ENERGIA AMAZONAS S.A.");
    await expect(first).toContainText("Procedimento Comum Cível · Indenização por Dano Moral");
    await expect(first).toContainText("Vara Única de Anamã");
    await expect(first).toContainText("Juntada de petição");
    await expect(first).toContainText("4 movimentos");
    await expect(first).toContainText("2 intimações");
    // Aba de movimentações dentro do cartão (DJEN primeiro, DataJud completando) e "Atualizar agora".
    await first.getByRole("button", { name: "Ver movimentações" }).click();
    const panel = first.getByRole("region", { name: "Últimas movimentações do processo" });
    await expect(panel).toContainText("3 movimentos".replace("3", "4").replace("movimentos", "na linha do tempo"));
    await expect(panel.locator("li")).toHaveCount(3);
    await expect(panel.locator(".kind-djen")).toHaveText("DJEN");
    await expect(panel.locator(".kind-datajud")).toHaveText("DataJud");
    await expect(panel).toContainText("DataJud: Procedimento Comum Cível");
    if (info.project.name === "desktop") await page.locator(".controladoria-stalled-card").first().screenshot({ path: `tmp/controladoria-stalled-card-${theme}.png` });
    await panel.getByRole("button", { name: "Atualizar agora" }).click();
    await expect.poll(() => refreshes).toBe(1);
    await expect(panel).toContainText("DJEN: 2 movimentos novos");
    // "Abrir processo" abre o modal do processo AQUI, sem sair da Controladoria.
    const before = queries.length;
    await first.getByRole("button", { name: "Abrir processo" }).click();
    const processModal = page.locator(".process-detail-modal");
    await expect(processModal).toBeVisible();
    await expect(processModal).toContainText("KRR-2026-1A");
    await expect(page.getByRole("tab", { name: "Processos parados" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".processes-chrome")).toBeHidden();
    if (info.project.name === "desktop") await page.screenshot({ path: `tmp/controladoria-stalled-modal-${theme}.png` });
    await processModal.locator("header button").first().click();
    await expect(processModal).toBeHidden();
    await expect.poll(() => queries.length).toBeGreaterThan(before); // ao fechar, a lista recarrega
    // Filtros e paginação mandam os parâmetros certos ao servidor.
    // Andamento do preenchimento do histórico (DataJud + DJEN) e botão para o administrador.
    const strip = page.locator(".controladoria-history");
    await expect(strip).toContainText("212 de 2.624 consultados (8%)");
    await expect(strip).toContainText("5.230");
    await strip.getByRole("button", { name: "Buscar agora" }).click();
    await expect.poll(() => runs).toBe(1);
    // Menus suspensos próprios: abrem por cima, com descrição e contagem.
    await page.locator(".controladoria-stalled-filters").evaluate((node) => node.scrollIntoView({ block: "start" }));
    await page.getByRole("button", { name: /Mostrar/ }).click();
    const menu = page.getByRole("listbox", { name: "Mostrar" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("option")).toHaveCount(4);
    await expect(menu.getByRole("option", { name: /Sem nenhum registro/ })).toContainText("1");
    if (info.project.name === "desktop") await page.screenshot({ path: `tmp/controladoria-dropdown-${theme}.png` });
    const top = await menu.evaluate((node) => { const box = node.getBoundingClientRect(); const hit = document.elementFromPoint(box.left + 20, box.top + 20); return node.contains(hit); });
    expect(top).toBe(true); // nada por cima do menu
    await menu.getByRole("option", { name: /Com histórico/ }).click();
    await page.getByRole("button", { name: /Parado há/ }).click();
    await page.getByRole("option", { name: "90 dias" }).click();
    await expect.poll(() => queries.at(-1) ?? "").toContain("days=90");
    await page.getByLabel("Só os sem tarefa aberta").check();
    await expect.poll(() => queries.at(-1) ?? "").toContain("withoutTask=1");
    await page.getByRole("button", { name: /Responsável/ }).click();
    await page.getByRole("option", { name: /Rodrigo/ }).click();
    await page.getByRole("button", { name: /Mostrar/ }).click();
    await page.getByRole("option", { name: /Sem nenhum registro/ }).click();
    await expect.poll(() => queries.at(-1) ?? "").toContain("scope=sem-registro");
    await expect.poll(() => queries.at(-1) ?? "").toContain("responsibleId=u-r");
    await page.getByRole("button", { name: "Próxima página" }).click();
    await expect.poll(() => queries.at(-1) ?? "").toContain("page=2");
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    await expect.poll(() => queries.at(-1) ?? "").not.toContain("withoutTask");
    // Situação identificada, com a prova, e conferência da amostra.
    await expect(first.locator(".controladoria-situation")).toContainText("Pagamento / alvará");
    await expect(first.locator(".controladoria-situation")).toContainText("Provável");
    await expect(first.locator(".controladoria-situation")).toContainText("expeca-se alvara");
    await expect(page.locator(".controladoria-diagnosis")).toContainText("75% (3 de 4 conferidos)");
    await page.getByRole("button", { name: /Conferência da amostra/ }).click();
    await expect.poll(() => queries.at(-1) ?? "").toContain("scope=amostra");
    await first.getByRole("button", { name: "Não confere" }).click();
    await first.getByLabel("Situação correta").selectOption("acordo");
    await page.screenshot({ path: `test-results/diagnostico-${theme}-${info.project.name}.png` });
    await first.getByRole("button", { name: "Salvar correção" }).click();
    await expect.poll(() => reviews.length).toBe(1);
    expect(reviews[0]).toMatchObject({ processId: "s1", verdict: "wrong", situation: "acordo" });
    await page.getByRole("button", { name: /Arquivado 203/ }).click();
    await expect.poll(() => queries.at(-1) ?? "").toContain("situation=arquivado");
  });
}
