import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`Controladoria › Caixas e cobrança (${theme})`, async ({ page }, info) => {
    const posts: Array<{ path: string; body: unknown }> = [];
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, publications: true, processes: true, settings: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (route.request().method() === "POST" && p.startsWith("/api/controladoria/")) posts.push({ path: p, body: route.request().postDataJSON() });
      else if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/controladoria/boxes") body = { totals: { triagem: 4, ajuizado: 124, prazo_recurso: 28, alvara_expedido: 13, arquivado: 189, sem_dados: 1533 }, total: 1891, referrals: 1, classified: 2644, updatedAt: "2026-12-04T20:00:00Z", owners: [{ box: "ajuizado", userId: "u2" }], users: [{ id: "u2", name: "Andrezza" }],
        list: url.searchParams.get("box") ? { box: url.searchParams.get("box"), page: 1, limit: 10, total: 1, referrals: [], items: [{ id: "p1", code: "KRR-1", title: "CLIENTE EXEMPLO x BANCO EXEMPLO", cnj: "00004717520258042200", autoBox: "prazo_recurso", confidence: "confirmado", source: "DataJud", date: "2026-11-20", evidence: "Procedência", manualBox: null, movedAt: null, movedBy: null, responsible: "Andrezza", box: url.searchParams.get("box"), court: "TJAM", comarca: "Anamã", clients: "CLIENTE EXEMPLO", openTasks: 1, nextTask: "Preparar contrarrazões", nextTaskOwner: "Andrezza Exemplo", publications: 2 }] } : null };
      else if (p === "/api/controladoria/charge") body = { enabled: false, lastDay: null, charges: [{ userId: "u2", name: "Andrezza", total: 2, message: "Aqui é a Controladoria. Olá, @Andrezza! Tudo bem?", tasks: [{ title: "Manifestação sobre exceção de pré-executividade", code: "KRR-1", due: "2026-11-11", daysLate: 23 }, { title: "Acompanhar despacho inicial", code: null, due: "2026-12-02", daysLate: 2 }] }] };
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      else if (p === "/api/controladoria/overview") body = { today: "2026-12-04", kpis: { intimacoesDoDia: 0, venceHoje: 0, venceAmanha: 0, abertos: 0, perdidos: 0, audiencias7d: 0 }, month: { ref: "2026-12", total: 0, days: [] }, selectedDay: { date: "2026-12-04", items: [] }, lost: { total: 0, items: [] }, responsaveis: [], chegadas: { dia: "2026-12-04", hoje: true, total: 0, itens: [] }, filtros: { tribunais: [], tipos: [] }, regras: { sugeridasNaoValidadas: 0 } };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Controladoria" }).click();
    await page.getByRole("tab", { name: "Caixas" }).click();
    await expect(page.locator(".box-card")).toHaveCount(26);
    await expect(page.getByRole("button", { name: /Ajuizado 124 Andrezza/ })).toBeVisible();
    await page.getByRole("button", { name: /Prazo de recurso/ }).click();
    await expect(page.locator(".boxes-item")).toContainText("Confirmado");
    await page.locator(".boxes-item").screenshot({ path: `test-results/cartao-caixa-${theme}-${info.project.name}.png` });
    await page.screenshot({ path: `test-results/caixas-${theme}-${info.project.name}.png` });
    await page.getByLabel("Mover KRR-1").selectOption("contrarrazoes");
    await expect.poll(() => posts.at(-1)?.body).toMatchObject({ processId: "p1", box: "contrarrazoes" });
    await page.getByRole("button", { name: /Sem dados do tribunal/ }).click();
    await page.getByLabel("Só até 2019").check();
    await expect(page.getByRole("button", { name: "Baixar planilha" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.getByRole("tab", { name: "Painel" }).click();
    await expect(page.locator(".charge-card li")).toHaveCount(2);
    await page.locator("#controladoria-panel").screenshot({ path: `test-results/cartao-cobranca-${theme}-${info.project.name}.png` });
    await page.getByText("Ver a mensagem que será enviada").click();
    await expect(page.locator(".charge-card pre")).toContainText("Aqui é a Controladoria");
    await page.getByRole("button", { name: "Ligar cobrança" }).click();
    expect(posts.some((entry) => entry.path.endsWith("/charge"))).toBe(false); // pede confirmação antes
    await page.screenshot({ path: `test-results/cobranca-${theme}-${info.project.name}.png` });
  });
}
