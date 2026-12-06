import { expect, test } from "@playwright/test";

const base = {
  source: "djen", sourcePublicationId: "s", certificateUrl: null, officialUrl: null, processingStatus: "needs_review", operationalStatus: "new",
  classification: "Intimação", classificationConfidence: 0.5, classificationReason: null, suggestedAction: null, urgencyLevel: null,
  assignedUserId: null, assignedUserName: null, needsReview: true, updatedAt: "2026-11-19T10:00:00Z", createdAt: "2026-11-19T10:01:00Z",
  tribunal: "TJAM", communicationType: "Intimação", documentType: null, availableOn: "2026-11-19", publishedOn: "2026-11-20", tasks: [], actions: [],
  summary: { subject: "Intimação", whatHappened: "Para advogados de AMBAR ENERGIA AMAZONAS S.A. com prazo de 15 dias úteis - Referente ao evento JUNTADA DE CERTIDÃO (18/11/2026).", determination: "Não identificado com segurança no texto.", suggestedAction: "Conferir o teor original e registrar a providência necessária.", risk: "Não utilizar esta classificação para encerrar a demanda ou confirmar prazo legal sem conferência." },
  deadlines: { ideal: "2026-12-02", critical: "2026-12-10", legal: "2026-12-14", legalStatus: "suggested" },
};
const publications = [
  { ...base, insights: { determination: "Pedido julgado parcialmente procedente. Condeno a ré ao pagamento de danos morais e materiais.", suggestedAction: "Analisar a decisão e decidir sobre o recurso cabível — prazos padrão sugeridos: embargos de declaração (5 dias úteis); apelação (15 dias úteis). Conferir contagem e base legal.", attention: ["Não há prazo escrito: os prazos recursais acima são o padrão da lei e não foram validados.", "Parte contrária não informada pelo DJEN.", "Valores citados no texto: R$ 3.000,00."], parties: { cliente: "AMBAR ENERGIA AMAZONAS S.A.", contraparte: "ANALICE DE CARVALHO BASTOS", ativo: [], passivo: [] }, outcomeLabel: "Pedido julgado parcialmente procedente" }, id: "p1", processId: null, cnjNumber: "0000639-21.2026.8.04.3200", courtBody: "Vara Única da Comarca de Anamã - Cível", proceduralClass: "PROCEDIMENTO COMUM CÍVEL", lawyers: ["Alyssonn Antonio Karrer de Melo Monteiro"], isCriminal: false },
  { ...base, id: "p2", processId: "proc-1", cnjNumber: "0001211-81.2026.8.04.3200", courtBody: "Vara Única da Comarca de Borba - Criminal", proceduralClass: "AÇÃO PENAL DE COMPETÊNCIA DO JÚRI", lawyers: ["Alyssonn Antonio Karrer de Melo Monteiro", "Kariny Bianca Rodrigues da Silva"], isCriminal: true, operationalStatus: "read" },
];

for (const theme of ["dark", "light"] as const) {
  test(`cards de intimação (${theme}): identidade nova, alerta de processo sem vínculo e sugestão manual`, async ({ page }, info) => {
    await page.addInitScript((value) => { try { localStorage.setItem("karrer.theme", value); } catch { /* ignore */ } }, theme);
    await page.routeWebSocket(/\/api\/team-chat\/ws$/, () => undefined);
    const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, leads: true, clients: true, settings: true, publications: true, processes: true } };
    let linked: unknown = null;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
      if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
      else if (p === "/api/publications/summary") body = { stats: { receivedToday: 1, pendingReading: 1, awaitingReading: 1, read: 1, pendingAction: 0, upcomingDeadlines: 2, critical: 0, completed: 0, unlinked: 1 }, source: { name: "DJEN / CNJ", active: true, intervalMinutes: 60, lookbackDays: 7, lastSync: null } };
      else if (p === "/api/publications") body = { publications, pagination: { page: 1, limit: 20, total: 2, pages: 1 } };
      else if (p === "/api/publications/p1") body = { publication: { ...publications[0], originalText: "Texto", tasks: [], actions: [], deadlines: [], history: [] } };
      else if (p === "/api/publications/p1/process-suggestions") body = { suggestions: [{ id: "proc-9", title: "Ambar Energia x Banco", cnj: "0000639-21.2026.8.04.3200", reason: "Parte \"AMBAR ENERGIA\" consta neste processo" }] };
      else if (p === "/api/publications/p1/process" && route.request().method() === "POST") { linked = route.request().postDataJSON(); body = { ok: true }; }
      else if (p === "/api/processes") body = { processes: [] };
      else if (p === "/api/conversations") body = { conversations: [] };
      else if (p === "/api/contacts") body = { contacts: [] };
      else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
      else if (p === "/api/publications/lawyers") body = { lawyers: [] };
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    });
    await page.goto("/?view=publications");
    const cards = page.locator(".publication-card-v2");
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0).locator(".publication-link-alert")).toBeVisible();
    await expect(cards.nth(0).locator(".publication-unlinked-badge")).toBeVisible();
    await expect(cards.nth(0).locator(".publication-card-parties")).toContainText("ANALICE DE CARVALHO BASTOS");
    await expect(cards.nth(0).locator(".publication-attention-list li")).toHaveCount(3);
    await expect(cards.nth(0)).toContainText("Pontos de atenção");
    await expect(cards.nth(1).locator(".publication-link-alert")).toHaveCount(0);
    await expect(cards.nth(1)).toHaveClass(/criminal/);
    await expect(page.getByRole("button", { name: "Filtrar intimações: Sem processo" })).toBeVisible();
    await page.screenshot({ path: `tmp/pub-cards-${theme}-${info.project.name}.png`, fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    await cards.nth(0).getByRole("button", { name: "Vincular processo" }).click();
    await expect(page.getByText("Sugestões do sistema")).toBeVisible();
    await page.getByRole("button", { name: "Vincular", exact: true }).click();
    await expect.poll(() => linked).toMatchObject({ processId: "proc-9" });
  });
}
