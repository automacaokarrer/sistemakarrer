import { expect, test } from "@playwright/test";

const card = (id: string, n: number, over: Record<string, unknown> = {}) => ({
  id, internalCode: `KRR-2026-${n}A`, cnj: `000047${n}-75.2025.8.04.2200`.replace(/\D/g, "").padEnd(20, "0"), title: `CLIENTE ${n} x AMBAR ENERGIA AMAZONAS S.A.`, clientNames: `CLIENTE ${n}`, responsible: "Rodrigo", responsibleId: "u-r",
  phase: "Conhecimento", stage: "Instrução", situation: "Aguardando sentença", lawyers: ["Kariny Bianca Rodrigues da Silva"], lastActivityOn: "2026-08-20", lastActivityKind: "linha do tempo", stalledDays: 100 - n, neverMoved: false,
  openTasks: n % 2, nextTask: n % 2 ? { title: "Conferir andamento no tribunal", dueAt: "2026-12-02T12:00:00Z" } : null, ...over,
});

for (const theme of ["dark", "light"] as const) {
  test(`Controladoria › Processos parados (${theme}): lista, filtros e abrir processo`, async ({ page }, info) => {
    const queries: string[] = [];
    let opened = "";
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/controladoria/stalled") {
        queries.push(url.search);
        const pageNumber = Number(url.searchParams.get("page") ?? 1);
        const all = [card("s1", 1), card("s2", 2, { neverMoved: true, lastActivityKind: "cadastro", stalledDays: 120, responsible: null, responsibleId: null }), ...Array.from({ length: 21 }, (_, index) => card(`s${index + 3}`, index + 3))];
        body = { today: "2026-11-30", days: Number(url.searchParams.get("days") ?? 30), kpis: { parados: 23, semTarefaAberta: 11, maisDe90: 6, nuncaMovimentados: 1 }, byResponsible: [{ id: "u-r", name: "Rodrigo", total: 22 }, { id: null, name: "Sem responsável", total: 1 }],
          pagination: { page: pageNumber, limit: 10, total: 23, pages: 3 }, items: all.slice((pageNumber - 1) * 10, pageNumber * 10) };
      }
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
    await expect(page.locator(".controladoria-stalled-card").first()).toContainText("dias parado");
    await expect(page.locator(".controladoria-stalled-card").first()).toContainText("1 tarefa aberta");
    await expect(page.locator(".controladoria-stalled-card").nth(1)).toContainText("Sem tarefa aberta");
    await expect(page.locator(".controladoria-stalled-card").nth(1)).toContainText("Nenhuma movimentação desde o cadastro");
    await expect(page.locator(".controladoria-stalled-card").nth(1)).toContainText("Sem responsável");
    if (info.project.name === "desktop") await page.screenshot({ path: `tmp/controladoria-stalled-${theme}.png`, fullPage: true });
    // Filtros e paginação mandam os parâmetros certos ao servidor.
    await page.getByLabel("Parado há pelo menos").selectOption("90");
    await expect.poll(() => queries.at(-1) ?? "").toContain("days=90");
    await page.getByLabel("Só os sem tarefa aberta").check();
    await expect.poll(() => queries.at(-1) ?? "").toContain("withoutTask=1");
    await page.getByLabel("Responsável").selectOption("u-r");
    await page.getByLabel("Mostrar").selectOption("sem-registro");
    await expect.poll(() => queries.at(-1) ?? "").toContain("scope=sem-registro");
    await expect.poll(() => queries.at(-1) ?? "").toContain("responsibleId=u-r");
    await page.getByRole("button", { name: "Próxima página" }).click();
    await expect.poll(() => queries.at(-1) ?? "").toContain("page=2");
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    await expect.poll(() => queries.at(-1) ?? "").not.toContain("withoutTask");
  });
}
