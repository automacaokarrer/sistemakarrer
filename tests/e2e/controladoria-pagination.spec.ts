import { expect, test } from "@playwright/test";

const mkItem = (id: string, n: number, over: Record<string, unknown> = {}) => ({
  id, dueOn: "2026-11-30", businessDays: 1, done: false, titulo: `Prazo número ${n}`, tipo: "Sentença", categoria: "recurso", categoriaLabel: "Recurso", desfecho: "extinto", desfechoLabel: "Extinto",
  cliente: "CLIENTE EXEMPLO", contraparte: "BANCO EXEMPLO S.A.", cnj: "03392654720268041000", tribunal: "TJAM", responsavel: "Dr. Alysson", advogados: ["Dr. Alysson"], origem: "regra",
  baseLegal: "CPC, art. 1.023", processId: null, officialUrl: null, audiencia: null, tarefa: null, ...over,
});
const dayAll = Array.from({ length: 23 }, (_, index) => mkItem(`d${index + 1}`, index + 1));
const lostAll = Array.from({ length: 25 }, (_, index) => mkItem(`l${index + 1}`, index + 1, { dueOn: "2026-11-20", businessDays: -6, titulo: `Perdido ${index + 1}` }));

for (const theme of ["dark", "light"] as const) {
  test(`Controladoria (${theme}): paginação de 10 em 10 e modal de inteiro teor enriquecido`, async ({ page }, info) => {
    const offsets: string[] = [];
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/controladoria/overview") {
        const offset = Number(url.searchParams.get("lostOffset") ?? 0);
        offsets.push(String(offset));
        body = {
          today: "2026-11-28", kpis: { intimacoesDoDia: 0, venceHoje: 0, venceAmanha: 0, abertos: 23, perdidos: 25, audiencias7d: 0 },
          month: { ref: "2026-11", total: 23, days: [{ date: "2026-11-30", open: 23, done: 0 }] },
          selectedDay: { date: "2026-11-30", items: dayAll }, lost: url.searchParams.get("lostEvidence") === "com" ? { total: 1, items: [{ ...lostAll[0], indicio: { titulo: "Protocolar embargos", em: "2026-11-19", responsavel: "Andrezza" } }], comIndicio: 1, semIndicio: 24 } : { total: 25, items: lostAll.slice(offset, offset + 10), comIndicio: 1, semIndicio: 24 }, responsaveis: [],
          chegadas: { dia: "2026-11-28", hoje: true, total: 0, itens: [] }, filtros: { tribunais: [], tipos: [] }, regras: { sugeridasNaoValidadas: 0 },
        };
      }
      else if (p === "/api/controladoria/publication" && url.searchParams.get("id") === "d1") body = { publication: {
        originalText: "DISPOSITIVO:\n\nAnte o exposto, JULGO EXTINTO o processo, sem resolução do mérito.\n\nP. I. C.", officialUrl: "https://example.test/oficial", courtBody: "Juizado Especial Cível", proceduralClass: "PROCEDIMENTO DO JUIZADO ESPECIAL CÍVEL",
        availableOn: "2026-11-25", publishedOn: "2026-11-26", deadlines: { ideal: "2026-11-24", critical: "2026-11-27", legal: "2026-11-30", legalStatus: "suggested" },
        insights: { determination: "Processo extinto sem resolução do mérito.", suggestedAction: "Avaliar embargos de declaração ou recurso inominado.", attention: ["Prazo sugerido por regra padrão: confira a contagem.", "Juizado: prazo em dias úteis."], parties: { ativo: ["CLIENTE EXEMPLO"], passivo: ["BANCO EXEMPLO S.A."] }, outcomeLabel: "Extinto" },
      } };
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.setViewportSize({ width: 1500, height: 1000 });
    await page.goto("/");
    await page.getByRole("button", { name: "Controladoria" }).click();
    const rows = page.locator(".controladoria-row:not(.controladoria-arrival)");
    const pagers = page.locator(".controladoria-pager");
    await expect(pagers).toHaveCount(2);
    // Prazos do dia: 23 → páginas de 10, 10 e 3 (corte na tela).
    await expect(pagers.first()).toContainText("1–10 de 23");
    await expect(rows).toHaveCount(20); // 10 do dia + 10 perdidos
    await expect(rows.first()).toContainText("Prazo número 1");
    await pagers.first().getByRole("button", { name: "Próxima página" }).click();
    await expect(pagers.first()).toContainText("11–20 de 23");
    await expect(rows.first()).toContainText("Prazo número 11");
    await pagers.first().getByRole("button", { name: "3", exact: true }).click();
    await expect(pagers.first()).toContainText("21–23 de 23");
    await expect(rows).toHaveCount(13);
    // Perdidos: o servidor devolve só a página pedida (lostOffset 10, depois 20).
    await expect(pagers.last()).toContainText("1–10 de 25");
    await pagers.last().getByRole("button", { name: "Próxima página" }).click();
    await expect.poll(() => offsets.at(-1)).toBe("10");
    await expect(pagers.last()).toContainText("11–20 de 25");
    await expect(page.locator(".controladoria-row.lost").first()).toContainText("Perdido 11");
    await pagers.last().getByRole("button", { name: "3", exact: true }).click();
    await expect.poll(() => offsets.at(-1)).toBe("20");
    await expect(page.locator(".controladoria-row.lost")).toHaveCount(5);
    // Trocar de página não perde a do outro bloco.
    await expect(pagers.first()).toContainText("21–23 de 23");

    await page.getByRole("button", { name: /Com indício de cumprimento/ }).click();
    await expect(page.locator(".controladoria-row.lost")).toHaveCount(1);
    await expect(page.locator(".controladoria-indicio")).toContainText("Protocolar embargos");
    await page.locator(".controladoria-evidence").locator("..").screenshot({ path: `test-results/vencidos-${theme}-${info.project.name}.png` });

    // Modal enriquecido (volta ao dia página 1 para abrir o item d1).
    await pagers.first().getByRole("button", { name: "1", exact: true }).click();
    await rows.first().getByRole("button", { name: /Inteiro teor/ }).click();
    const modal = page.getByRole("dialog");
    await expect(modal).toContainText("Processo extinto sem resolução do mérito.");
    await expect(modal).toContainText("Providência sugerida");
    await expect(modal).toContainText("Pontos de atenção");
    await expect(modal).toContainText("Juizado: prazo em dias úteis.");
    await expect(modal).toContainText("Juizado Especial Cível");
    await expect(modal).toContainText("Polo passivo: BANCO EXEMPLO S.A.");
    await expect(modal.locator(".controladoria-detail-steps")).toContainText("Crítico");
    await modal.getByRole("tab", { name: /Inteiro teor/ }).click();
    await expect(modal.locator(".controladoria-text p").first()).toContainText("DISPOSITIVO");
    await modal.getByRole("tab", { name: "Resumo" }).click();
    await expect(modal.getByRole("link", { name: "Fonte oficial" })).toBeVisible();
    await expect(modal.getByRole("button", { name: /Criar tarefa/ })).toBeVisible();
    await expect(modal.getByRole("button", { name: /Andamento/ })).toBeVisible();
    await expect(modal.getByRole("button", { name: /Cumprido/ })).toBeVisible();
    if (info.project.name === "desktop") await modal.screenshot({ path: `tmp/controladoria-modal-${theme}.png` });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
