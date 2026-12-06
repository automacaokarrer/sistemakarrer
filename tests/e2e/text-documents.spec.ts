import { expect, test } from "@playwright/test";
import JSZip from "jszip";

test("contestação aceita Word e texto: envia as páginas de texto e recusa .doc antigo", async ({ page }) => {
  const sent: Array<{ path: string; type: string; body: string }> = [];
  await page.routeWebSocket(/\/api\/team-chat\/ws$/,() => undefined);
  const user = { id: "a", name: "Ana", email: "a@k.t", role: "admin", isOwner: true, avatarUrl: null, professionalRole: "Adm", permissions: { chat: true, legal: true, settings: true } };
  const detail = { id: "c1", title: "Caso", status: "draft", createdByName: "Ana", updatedAt: new Date().toISOString(), reviewedAt: null, reviewedByName: null, files: [], data: { fields: {}, requests: [], pendencies: [] }, missingFields: [], missingDocuments: [] };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); const p = url.pathname; let body: unknown = { ok: true };
    if (route.request().method() === "POST" && p.includes("/contestation-cases/c1/files")) sent.push({ path: p, type: route.request().headers()["content-type"] ?? "", body: route.request().postData() ?? "" });
    if (p === "/api/auth/status") body = { setupRequired: false, user, features: {} };
    else if (p === "/api/contestation-cases") body = { cases: [{ ...detail, files: 0 }] };
    else if (p === "/api/contestation-cases/c1") body = detail;
    else if (p === "/api/contestation-claude") body = { configured: true };
    else if (p === "/api/contestation-theses") body = { theses: [] };
    else if (p === "/api/initial-cases") body = { cases: [] };
    else if (p === "/api/conversations") body = { conversations: [] };
    else if (p === "/api/contacts") body = { contacts: [] };
    else if (p === "/api/team-chat/summary") body = { members: [], unreadCount: 0, mentionCount: 0 };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=agents");
  await page.getByText("Contestação e cálculo").first().click();
  await page.locator(".ia-cases li button").first().click();
  await expect(page.getByRole("heading", { name: "Caso", exact: true })).toBeVisible();
  const zip = new JSZip();
  zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>Minuta anterior</w:t></w:r></w:p></w:body></w:document>");
  await page.getByLabel("Escolher documentos").first().setInputFiles([
    { name: "conversa.txt", mimeType: "text/plain", buffer: Buffer.from("[10/11] Cliente: bom dia") },
    { name: "peca.docx", mimeType: "application/octet-stream", buffer: await zip.generateAsync({ type: "nodebuffer" }) },
    { name: "antigo.doc", mimeType: "application/msword", buffer: Buffer.from("x") },
  ]);
  await expect(page.locator(".ia-uploads li.ok")).toHaveCount(2, { timeout: 20_000 });
  await expect(page.locator(".ia-uploads li.bad")).toContainText("salve como .docx");
  const originals = sent.filter((item) => item.path.endsWith("/files")).map((item) => item.type);
  expect(originals).toEqual(["text/plain", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);
  expect(sent.filter((item) => item.path.includes("/pages/")).map((item) => item.body).join(" ")).toContain("Minuta anterior");
});
