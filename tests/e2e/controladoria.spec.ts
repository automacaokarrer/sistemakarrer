import { expect, test } from "@playwright/test";

const today = "2026-11-28";
const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, dueOn: "2026-11-30", businessDays: 1, done: false, titulo: "Embargos de declaração (sugerido)", tipo: "Sentença", categoria: "recurso", categoriaLabel: "Recurso",
  desfecho: "parcialmente_procedente", desfechoLabel: "Procedente em parte", cliente: "PAULA FRANCINETE PEREIRA DE SOUZA", contraparte: "MANAUS AMBIENTAL S.A.",
  cnj: "03026964720268041000", tribunal: "TJAM", responsavel: "ALYSSONN ANTONIO KARRER DE MELO MONTEIRO", origem: "regra", baseLegal: "CPC, art. 1.023 — prazo padrão, não validado",
  processId: null, officialUrl: null, audiencia: null, advogados: ["ALYSSONN ANTONIO KARRER DE MELO MONTEIRO"], tarefa: null, processCode: "KRR-2026-AB12", prazoDias: 10, prazoMetodo: "business", publicadaEm: "2026-11-20", copias: 1, ids: [id], ...over,
});
const dayItems = [
  item("a", { copias: 3, ids: ["a", "a2", "a3"] }),
  item("b", { titulo: "Prazo do texto · JUNTADA DE CERTIDÃO", tipo: "Intimação", categoria: "diligencia", categoriaLabel: "Diligência", desfecho: null, desfechoLabel: null, origem: "texto", baseLegal: null, contraparte: null, cnj: "00609248820268041000" }),
  item("c", { titulo: "Audiência de conciliação designada", tipo: "Despacho", categoria: "audiencia", categoriaLabel: "Audiência", desfecho: null, desfechoLabel: null, origem: "texto", baseLegal: null, audiencia: "2026-12-10 09:30" }),
];
const lostItems = [item("l1", { tarefa: { id: "t1", status: "todo", origem: "controladoria", responsavel: "Dra. Kariny" }, dueOn: "2026-11-27", businessDays: -1, titulo: "Prazo do texto · JUNTADA DE ATO ORDINATÓRIO", tipo: "Intimação", categoria: "diligencia", categoriaLabel: "Diligência", desfecho: null, desfechoLabel: null, origem: "texto", baseLegal: null })];

for (const theme of ["dark", "light"] as const) {
  test(`Controladoria (${theme}): menu, números reais, calendário, prazos e baixa`, async ({ page }, info) => {
    const done: Array<Record<string, unknown>> = [];
    const created: Array<Record<string, unknown>> = [];
    const undone: Array<Record<string, unknown>> = [];
    const rows = page.locator(".controladoria-row:not(.controladoria-arrival)");
    const redistribution: Array<Record<string, unknown>> = [];
    const queries: string[] = [];
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/controladoria/overview") {
        queries.push(url.search);
        body = {
          today, kpis: { intimacoesDoDia: 0, venceHoje: 0, venceAmanha: 0, abertos: 132, perdidos: 73, audiencias7d: 1 },
          month: { ref: "2026-11", total: 18, days: [{ date: "2026-11-17", open: 0, done: 3 }, { date: "2026-11-26", open: 0, done: 4 }, { date: "2026-11-30", open: 18, done: 0 }] },
          selectedDay: { date: url.searchParams.get("day") ?? "2026-11-30", items: dayItems },
          lost: { total: 73, items: lostItems }, responsaveis: [
            { nome: "ALYSSONN ANTONIO KARRER DE MELO MONTEIRO", abertos: 114, hojeAmanha: 0, perdidos: 73, audiencias: 1, audienciasLista: [{ id: "h1", quando: "2026-12-10 09:30", titulo: "Audiência de conciliação designada", cliente: "PAULA FRANCINETE PEREIRA DE SOUZA", contraparte: "MANAUS AMBIENTAL S.A.", cnj: "03026964720268041000", processCode: "KRR-2026-AB12", tribunal: "TJAM" }], tipos: [{ tipo: "Intimação", total: 80 }, { tipo: "Sentença", total: 30 }], proximos: Array.from({ length: 60 }, (_, index) => ({ ...dayItems[index % 3], id: `px${index}`, dueOn: "2026-11-30", businessDays: 1 })), atrasados: lostItems },
            { nome: "Sem responsável", abertos: 18, hojeAmanha: 0, perdidos: 0, audiencias: 0, tipos: [{ tipo: "Intimação", total: 18 }], proximos: [], atrasados: [] },
            { nome: "RODRIGO ALENCAR DE ARRUDA CAMARA", origem: "equipe", userId: "u-r", abertos: 1, hojeAmanha: 0, perdidos: 0, audiencias: 0, tipos: [{ tipo: "Intimação", total: 1 }], proximos: [item("rod1", { advogados: [], responsavel: null })], atrasados: [], tarefas: { abertas: 3, vencidas: 1, hoje: 0, lista: [{ id: "tk1", title: "Minutar réplica", dueOn: "2026-11-30", status: "todo", processCode: "KRR-2026-AB12", client: "CLIENTE DO RODRIGO", priority: "high" }, { id: "tk2", title: "Tarefa atrasada", dueOn: "2026-11-20", status: "todo", processCode: null, client: null, priority: "normal" }] } },
            ...["Dra. Kariny Exemplo", "Andresa Exemplo", "Rodrigo Exemplo", "Celine Exemplo"].map((nome) => ({ nome, abertos: 3, hojeAmanha: 1, perdidos: 0, audiencias: 0, tipos: [{ tipo: "Despacho", total: 3 }], proximos: [item("z-" + nome, { advogados: [nome], responsavel: nome })], atrasados: [] })),
          ],
          chegadas: { dia: "2026-11-27", hoje: false, total: 2, dias: [{ dia: "2026-11-27", total: 2 }, { dia: "2026-11-26", total: 1 }], itens: [
            { ...item("arr1", { advogados: ["ALYSSONN ANTONIO KARRER DE MELO MONTEIRO"] }), capturadaEm: "2026-11-27T15:10:00.000Z", publicadaEm: "2026-11-27", orgao: "1ª Vara Cível", classe: "PROCEDIMENTO COMUM CÍVEL", determinacao: "Pedido julgado parcialmente procedente; condena o réu ao pagamento de indenização.", providencia: "Avaliar embargos de declaração ou apelação.", atencao: ["Prazo sugerido por regra padrão: confira a contagem."] },
            { ...item("arr2", { titulo: "Despacho", tipo: "Despacho", dueOn: null, businessDays: null, origem: "texto", baseLegal: null, advogados: [] , responsavel: null }), dueOn: null, businessDays: null, capturadaEm: "2026-11-27T14:00:00.000Z", publicadaEm: "2026-11-27", orgao: null, classe: null, determinacao: null, providencia: null, atencao: [] },
          ] },
          filtros: { tribunais: ["TJAM", "TJBA"], tipos: ["Intimação", "Sentença"] }, regras: { sugeridasNaoValidadas: 5 },
        };
      }
      else if (p === "/api/controladoria/publication" && url.searchParams.get("id") === "a") body = { publication: { originalText: "PODER JUDICI&Aacute;RIO DO ESTADO DO AMAZONAS\r\n\r\nSENTEN&Ccedil;A Trata-se de a&ccedil;&atilde;o de indeniza&ccedil;&atilde;o. Ante o exposto, JULGO PARCIALMENTE PROCEDENTE o pedido. Publique-se. Intime-se.", officialUrl: "https://exemplo.test/fonte" } };
      else if (p === "/api/publications/b/complete") { done.push(route.request().postDataJSON() as Record<string, unknown>); }
      else if (p === "/api/controladoria/assignees") body = { suggestedId: "u-k", users: [{ id: "u-k", name: "Dra. Kariny", lawyer: true }, { id: "u-a", name: "Andresa", lawyer: false }] };
      else if (p === "/api/controladoria/tasks/undo") { undone.push(route.request().postDataJSON() as Record<string, unknown>); body = { undone: true }; }
      else if (p === "/api/controladoria/tasks") { created.push(route.request().postDataJSON() as Record<string, unknown>); body = { created: (created.at(-1)?.publicationIds as string[]).length, existing: 0, skipped: 0, results: [{ assigneeName: "Andresa" }] }; }
      else if (p === "/api/controladoria/datajud") body = { cnj: "03026964720268041000", datajud: { status: "ok", classe: "Procedimento Comum Cível", assuntos: ["Indenização"], orgaoJulgador: "1ª Vara", sistema: "PJe", dataAjuizamento: "2025-03-10", ultimaAtualizacao: null, totalMovimentos: 12, fetchedAt: "2026-11-28T12:00:00.000Z", message: null, facts: { ultimaMovimentacao: { nome: "Conclusão", data: "2026-11-20" }, aguardandoConclusao: { desde: "2026-11-20" }, sentenca: null, transitoEmJulgado: null, arquivadoEm: null, recursosInterpostos: 0, audiencias: [] }, movimentos: [{ codigo: 51, nome: "Conclusão", dataHora: "2026-11-20T12:00:00.000Z", complementos: [] }] } };
      else if (p === "/api/controladoria/redistribution") { redistribution.push(route.request().postDataJSON() as Record<string, unknown>); }
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.setViewportSize({ width: 1500, height: 1000 });
    await page.goto("/");
    // Menu: a página aparece e abre.
    await page.getByRole("button", { name: "Controladoria" }).click();
    await expect(page.getByRole("heading", { name: "Controladoria", exact: true })).toBeVisible();
    await expect(page.getByText("Ferramenta auxiliar:")).toBeVisible();
    // Guias: a primeira é a página construída; as demais mostram "Disponível em breve".
    const tabs = page.getByRole("tablist", { name: "Seções da Controladoria" });
    await expect(tabs.getByRole("tab")).toHaveText([/Prazos e intimações/, /^Fases dos clientes$/, /^Processos parados$/, /^Caixas$/, /^Painel$/, /Meus prazos.*em breve/]);
    await expect(tabs.getByRole("tab", { name: /Prazos e intimações/ })).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab", { name: /Meus prazos/ }).click();
    await expect(page.getByRole("tabpanel")).toContainText("Disponível em breve");
    await expect(page.locator(".controladoria-kpis")).toHaveCount(0);
    if (info.project.name === "desktop") await page.screenshot({ path: `tmp/controladoria-soon-${theme}.png` });
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.getByRole("tab", { name: /Painel/ })).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab", { name: /Prazos e intimações/ }).click();
    await expect(page.locator(".controladoria-kpis")).toBeVisible();
    await expect(page.locator(".controladoria-kpi").filter({ has: page.getByText("Prazos em aberto", { exact: true }) })).toContainText("132");
    await expect(page.locator(".controladoria-kpi").filter({ has: page.getByText("Vencidos sem baixa", { exact: true }) })).toContainText("73");
    await expect(page.locator(".controladoria-day.selected")).toContainText("30");
    await expect(rows.first()).toContainText("Embargos de declaração (sugerido)");
    await expect(rows.first()).toContainText("MANAUS AMBIENTAL S.A.");
    await expect(rows.first()).toContainText("Prazo sugerido · conferir");
    await expect(rows.nth(1)).toContainText("parte contrária não informada no DJEN");
    await expect(page.locator(".controladoria-hearing")).toContainText("Audiência em 10/12/2026 às 09:30");
    await expect(page.locator(".controladoria-row.lost")).toContainText("venceu há 1 dia út.");
    if (info.project.name === "desktop") await page.screenshot({ path: `tmp/controladoria-${theme}.png`, fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    // Layout novo: responsáveis (5 colunas, largura total) ACIMA das intimações do dia (largura total).
    const peopleBox = await page.locator(".controladoria-people").boundingBox();
    const arrivalsBox = await page.locator(".controladoria-arrival").first().boundingBox();
    expect(peopleBox && arrivalsBox && peopleBox.y < arrivalsBox.y).toBe(true);
    const cards = page.locator(".controladoria-people article");
    expect(await cards.count()).toBe(8); // 6 advogados + Rodrigo (equipe) + cartão Panorama da equipe
    const firstRowTops = await cards.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
    expect(firstRowTops.slice(0, 3).every((top) => top === firstRowTops[0])).toBe(true);
    await expect(cards.first()).toContainText("Em aberto");
    await expect(cards.first()).toContainText("Vencidos");
    // Rodrigo: não é advogado monitorado, mas tem cartão de equipe com as tarefas dele.
    const rodrigo = page.locator(".controladoria-people article.is-team");
    await expect(rodrigo).toContainText("RODRIGO ALENCAR DE ARRUDA CAMARA");
    await expect(rodrigo).toContainText("Equipe ·");
    await rodrigo.getByRole("tab", { name: /Tarefas/ }).click();
    await expect(rodrigo.locator(".controladoria-task-row").first()).toContainText("Minutar réplica");
    await expect(rodrigo.locator(".controladoria-task-row").nth(1)).toContainText("venceu há 8 dias");
    await rodrigo.getByRole("tab", { name: /Em aberto/ }).click();
    const scroller = cards.first().locator(".controladoria-person-scroll");
    expect(await scroller.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true); // rolagem interna
    await expect(cards.first().locator(".controladoria-pager")).toContainText("1–50 de 60");
    expect(await cards.first().locator(".controladoria-person-scroll li").count()).toBe(50);
    await cards.first().getByRole("tab", { name: /Vencidos/ }).click();
    await expect(cards.first().locator(".controladoria-person-scroll li").first()).toContainText("venceu há 1 dia út.");
    await cards.first().getByRole("tab", { name: /^Em aberto/ }).click();
    const heights = await page.locator(".controladoria-people article:not(.controladoria-summary)").evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return `${Math.round(box.top + window.scrollY)}:${Math.round(box.height)}`; }));
    const byRow = new Map<string, Set<string>>();
    for (const entry of heights) { const [top, height] = entry.split(":"); byRow.set(top, (byRow.get(top) ?? new Set()).add(height)); }
    expect([...byRow.values()].every((set) => set.size === 1)).toBe(true); // na mesma linha, todos do mesmo tamanho (a lista rola por dentro)
    await expect(page.locator(".controladoria-summary")).toContainText("Quem tem mais prazos vencidos");
    await expect(cards.first()).toContainText("PAULA FRANCINETE PEREIRA DE SOUZA");
    await expect(page.locator(".controladoria-arrival").first()).toContainText("1ª Vara Cível");
    await expect(page.locator(".controladoria-arrival").nth(1)).toContainText("Sem prazo identificado");
    await expect(page.locator(".controladoria-arrival").first()).toContainText("Do que se trata");
    await expect(page.locator(".controladoria-arrival").first()).toContainText("Pedido julgado parcialmente procedente");
    await expect(page.locator(".controladoria-arrival").first()).toContainText("Providência sugerida");
    if (info.project.name === "desktop") await page.locator(".controladoria-arrivals").screenshot({ path: `tmp/controladoria-arrivals-${theme}.png` });
    // O cartão inteiro é clicável: abre a intimação para leitura.
    await page.locator(".controladoria-arrival").first().click({ position: { x: 40, y: 60 } });
    await expect(page.getByRole("dialog")).toContainText("Inteiro teor");
    await page.getByRole("dialog").getByRole("button", { name: "Fechar", exact: true }).last().click();
    await expect(page.getByText("Capturadas em 27/11/2026. Clique para ler.")).toBeVisible();
    // Navegação por dia e filtros das intimações do dia.
    const dayChips = page.getByRole("tablist", { name: "Dia de captura" });
    await expect(dayChips.getByRole("tab")).toHaveText([/Hoje.*0/, /27\/11.*2/, /26\/11.*1/]);
    await expect(dayChips.getByRole("tab", { name: /27\/11/ })).toHaveAttribute("aria-selected", "true");
    const filters = page.getByRole("group", { name: "Filtrar intimações" });
    await expect(filters).toContainText("Com prazo");
    await filters.getByRole("button", { name: /Sem prazo/ }).click();
    await expect(page.locator(".controladoria-arrival")).toHaveCount(1);
    await filters.getByRole("button", { name: /^Todas/ }).click();
    await expect(page.locator(".controladoria-arrival")).toHaveCount(2);
    // Prazos dos advogados: título, prazo exato, partes, CNJ e processo; audiências no cartão.
    const lawyerCard = page.locator(".controladoria-people article").first();
    await expect(lawyerCard.locator(".controladoria-person-hearings")).toContainText("10/12 09:30");
    await expect(lawyerCard.locator(".controladoria-person-hearings")).toContainText("PAULA FRANCINETE PEREIRA DE SOUZA");
    await expect(lawyerCard.locator("li .deadline-info").first()).toContainText("30/11/2026 · prazo de 10 dias úteis");
    await expect(lawyerCard.locator("li .deadline-info").first()).toContainText("KRR-2026-AB12");
    await expect(page.locator(".controladoria-summary")).toContainText("Próximas audiências da equipe");
    if (info.project.name === "desktop") await page.locator(".controladoria-people").screenshot({ path: `tmp/controladoria-cards-${theme}.png` });
    // Prazo reúne intimações iguais e explica de onde vem.
    await expect(rows.first()).toContainText("3 intimações iguais reunidas");
    await expect(rows.first()).toContainText("10 dias úteis a partir da publicação de 20/11/2026");

    // Criar tarefa (uma e em lote do dia).
    await rows.first().getByRole("button", { name: /Criar tarefa/ }).click();
    const createModal = page.getByRole("dialog");
    await expect(createModal).toContainText("Criar tarefa do prazo");
    await expect(createModal.getByLabel("Responsável pela tarefa")).toHaveValue("u-k"); // sugerido: advogado da intimação
    await createModal.getByLabel("Responsável pela tarefa").selectOption("u-a");
    await createModal.getByLabel(/Observação/).fill("Priorizar esta semana.");
    if (info.project.name === "desktop") await createModal.screenshot({ path: `tmp/controladoria-create-${theme}.png` });
    await createModal.getByRole("button", { name: "Criar tarefa" }).click();
    await expect.poll(() => created.length).toBe(1);
    expect(created[0]).toEqual({ publicationIds: ["a"], assigneeId: "u-a", note: "Priorizar esta semana." });
    await expect(page.getByText("Tarefa criada para Andresa")).toBeVisible();
    await page.getByRole("button", { name: /Criar tarefas do dia \(3\)/ }).click();
    await expect.poll(() => created.length).toBe(2);
    expect(created[1]).toEqual({ publicationIds: ["a", "b", "c"] });

    // Tarefa da Controladoria ainda "a fazer": clicar no selo desfaz e o prazo volta a ficar pendente.
    await page.locator(".controladoria-row.lost").first().getByRole("button", { name: /Tarefa a fazer · Dra. Kariny/ }).click();
    await expect.poll(() => undone.length).toBe(1);
    expect(undone[0]).toEqual({ publicationId: "l1" });
    await expect(page.getByText("Tarefa desfeita")).toBeVisible();

    // Andamento (DataJud em cache).
    await rows.first().getByRole("button", { name: /Andamento/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Procedimento Comum Cível");
    await expect(page.getByRole("dialog")).toContainText("Aguardando conclusão");
    await page.getByRole("dialog").getByRole("button", { name: "Fechar", exact: true }).last().click();

    // Inteiro teor formatado (entidades decodificadas, parágrafos separados).
    await rows.first().getByRole("button", { name: /Inteiro teor/ }).click();
    const modal = page.getByRole("dialog");
    await expect(modal).toContainText("Prazo 30/11/2026"); // abre na hora com o que o cartão já sabe
    await modal.getByRole("tab", { name: /Inteiro teor/ }).click();
    await expect(modal).toContainText("PODER JUDICIÁRIO DO ESTADO DO AMAZONAS");
    await expect(modal).toContainText("SENTENÇA");
    await expect(modal.locator(".controladoria-text p").first()).toContainText("PODER JUDICIÁRIO");
    expect(await modal.locator(".controladoria-text p").count()).toBeGreaterThanOrEqual(2);
    await expect(modal).not.toContainText("&Aacute;");
    if (info.project.name === "desktop") await modal.screenshot({ path: `tmp/controladoria-text-${theme}.png` });
    await modal.getByRole("button", { name: "Fechar", exact: true }).last().click();

    // Baixa como cumprido.
    await rows.nth(1).getByRole("button", { name: /Cumprido/ }).click();
    const doneModal = page.getByRole("dialog");
    await doneModal.locator("textarea[name=whatWasDone]").fill("Manifestação protocolada.");
    await doneModal.locator(".dtf-root .df-trigger").click();
    await page.locator(".df-pop").getByRole("button", { name: "Ontem" }).click();
    await doneModal.getByRole("button", { name: "Marcar como cumprido" }).click();
    await expect.poll(() => done.length).toBe(1);
    expect(done[0]).toMatchObject({ whatWasDone: "Manifestação protocolada.", protocolStatus: "not_applicable", resolved: true });

    // Pedido de redistribuição.
    await rows.nth(2).getByRole("button", { name: /Pedir redistribuição/ }).click();
    await page.getByRole("dialog").getByLabel("Motivo (opcional)").fill("Audiência no mesmo dia");
    await page.getByRole("dialog").getByRole("button", { name: "Enviar pedido" }).click();
    await expect.poll(() => redistribution.length).toBe(1);
    expect(redistribution[0]).toMatchObject({ publicationId: "c", reason: "Audiência no mesmo dia" });

    // Filtros e navegação por mês mandam os parâmetros certos ao servidor.
    await page.getByLabel("Tribunal").selectOption("TJBA");
    await expect.poll(() => queries.at(-1) ?? "").toContain("tribunal=TJBA");
    await page.getByRole("button", { name: "Mês anterior" }).click();
    await expect.poll(() => queries.at(-1) ?? "").toContain("month=2026-10");
  });
}
