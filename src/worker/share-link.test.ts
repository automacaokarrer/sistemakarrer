import { describe, expect, it } from "vitest";
import { createShareToken, formatBytes, PROVIDER_DOCUMENT_LIMIT_BYTES, readShareToken, shareDownload, shareLandingPage, SHARE_LINK_TTL_SECONDS, shareUrl } from "./share-link";
import type { AppEnv } from "./types";

const mb = 1024 * 1024;
const conteudo = new TextEncoder().encode("conteudo do processo");

function fakeEnv(): AppEnv {
  return {
    API_HUB_ENCRYPTION_KEY: "chave-de-teste-apenas",
    APP_BASE_URL: "https://crmkarrer.com.br",
    MEDIA: {
      async head(key: string) { return key === "uploads/2026-12-14/abc-processo.pdf" ? { size: conteudo.byteLength } : null; },
      async get(key: string, options?: { range?: { offset: number; length: number } }) {
        if (key !== "uploads/2026-12-14/abc-processo.pdf") return null;
        const slice = options?.range ? conteudo.slice(options.range.offset, options.range.offset + options.range.length) : conteudo;
        return { body: new Blob([slice]).stream() };
      },
    },
  } as unknown as AppEnv;
}

const arquivo = { k: "uploads/2026-12-14/abc-processo.pdf", n: "processo da DNA.pdf", m: "application/pdf", s: 203 * mb };

describe("token do link público", () => {
  it("vai e volta com os dados do arquivo", async () => {
    const env = fakeEnv();
    const payload = await readShareToken(env, await createShareToken(env, arquivo));
    expect(payload.k).toBe(arquivo.k);
    expect(payload.n).toBe(arquivo.n);
    expect(payload.s).toBe(arquivo.s);
    expect(payload.e).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it("recusa token adulterado — ninguém troca a chave do arquivo", async () => {
    const env = fakeEnv();
    const token = await createShareToken(env, arquivo);
    const [corpo, assinatura] = token.split(".");
    const outro = Buffer.from(JSON.stringify({ ...arquivo, k: "uploads/2026-12-14/segredo.pdf", e: 99_999_999_999 })).toString("base64url");
    await expect(readShareToken(env, `${outro}.${assinatura}`)).rejects.toMatchObject({ status: 404 });
    await expect(readShareToken(env, `${corpo}.${"0".repeat(64)}`)).rejects.toMatchObject({ status: 404 });
    await expect(readShareToken(env, "qualquer-coisa")).rejects.toMatchObject({ status: 404 });
  });

  it("recusa token de outra instalação (chave diferente)", async () => {
    const token = await createShareToken(fakeEnv(), arquivo);
    const outroEnv = { ...fakeEnv(), API_HUB_ENCRYPTION_KEY: "outra-chave" } as AppEnv;
    await expect(readShareToken(outroEnv, token)).rejects.toMatchObject({ status: 404 });
  });

  it("expira depois do prazo", async () => {
    const env = fakeEnv();
    const token = await createShareToken(env, arquivo, -10);
    await expect(readShareToken(env, token)).rejects.toMatchObject({ status: 410 });
  });

  it("o prazo combinado é de 30 dias", () => {
    expect(SHARE_LINK_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
  });

  it("o endereço aponta para o domínio do escritório", async () => {
    const env = fakeEnv();
    expect(shareUrl(env, await createShareToken(env, arquivo))).toMatch(/^https:\/\/crmkarrer\.com\.br\/arquivo\//);
  });
});

describe("página que o cliente abre", () => {
  it("mostra nome e tamanho, traz a prévia e não é indexada", async () => {
    const env = fakeEnv();
    const response = await shareLandingPage(env, await createShareToken(env, arquivo));
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("processo da DNA.pdf");
    expect(html).toContain("203,0 MB");
    expect(html).toContain('property="og:title"');
    expect(html).toContain('property="og:image"');
    expect(html).toContain('content="noindex, nofollow"');
    expect(html).toContain("Baixar arquivo");
  });

  it("escapa o nome do arquivo em vez de injetar na página", async () => {
    const env = fakeEnv();
    const token = await createShareToken(env, { ...arquivo, n: '<script>alert(1)</script>.pdf' });
    const html = await (await shareLandingPage(env, token)).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("link vencido explica o que fazer, sem erro técnico", async () => {
    const env = fakeEnv();
    const response = await shareLandingPage(env, await createShareToken(env, arquivo, -10));
    expect(response.status).toBe(410);
    expect(await response.text()).toContain("Este link expirou");
  });
});

describe("download pelo link", () => {
  it("entrega o arquivo como anexo, com nome original e retomada", async () => {
    const env = fakeEnv();
    const token = await createShareToken(env, { ...arquivo, s: conteudo.byteLength });
    const response = await shareDownload(env, token, new Request("https://crmkarrer.com.br/arquivo/x/baixar"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain("processo%20da%20DNA.pdf");
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(await response.text()).toBe("conteudo do processo");
  });

  it("atende pedido por faixa de bytes", async () => {
    const env = fakeEnv();
    const token = await createShareToken(env, { ...arquivo, s: conteudo.byteLength });
    const response = await shareDownload(env, token, new Request("https://crmkarrer.com.br/arquivo/x/baixar", { headers: { Range: "bytes=0-7" } }));
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe(`bytes 0-7/${conteudo.byteLength}`);
    expect(await response.text()).toBe("conteudo");
  });

  it("não entrega nada com link vencido", async () => {
    const env = fakeEnv();
    const token = await createShareToken(env, arquivo, -10);
    await expect(shareDownload(env, token, new Request("https://crmkarrer.com.br/arquivo/x/baixar"))).rejects.toMatchObject({ status: 410 });
  });
});

describe("regra de quando usar o link", () => {
  it("o teto é o do fornecedor: 100 MB", () => {
    expect(PROVIDER_DOCUMENT_LIMIT_BYTES).toBe(100 * mb);
    expect(203 * mb).toBeGreaterThan(PROVIDER_DOCUMENT_LIMIT_BYTES);
    expect(87.5 * mb).toBeLessThan(PROVIDER_DOCUMENT_LIMIT_BYTES);
  });

  it("mostra o tamanho em português", () => {
    expect(formatBytes(203 * mb)).toBe("203,0 MB");
    expect(formatBytes(2 * 1024 * mb)).toBe("2,0 GB");
    expect(formatBytes(400 * 1024)).toBe("400 KB");
  });
});

// ---- Link curto (/a/<código>) ----

import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { createShareLink, newShareCode, shortDownload, shortLandingPage } from "./share-link";

function fixtureCurto() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE share_links (id TEXT PRIMARY KEY, media_key TEXT, file_name TEXT, mime TEXT, size INTEGER,
    conversation_id TEXT, message_id TEXT, created_by TEXT, created_at TEXT, expires_at TEXT, revoked_at TEXT,
    download_count INTEGER DEFAULT 0, last_download_at TEXT, drive_file_id TEXT, drive_web_url TEXT);`);
  const base = fakeEnv();
  const env = {
    ...base,
    DB: { prepare: (sql: string) => ({ bind: (...values: SQLInputValue[]) => {
      const statement = db.prepare(sql);
      return { first: async () => statement.get(...values) ?? null, run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }) };
    } }) },
  } as unknown as AppEnv;
  return { db, env };
}

describe("link curto", () => {
  it("o código é curto, sorteado e sem caracteres que se confundem", () => {
    const codigo = newShareCode();
    expect(codigo).toHaveLength(12);
    expect(codigo).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(codigo).not.toMatch(/[0OIl1]/);
    expect(new Set(Array.from({ length: 200 }, () => newShareCode())).size).toBe(200);
  });

  it("o endereço fica pequeno — menos de 40 caracteres", async () => {
    const { env } = fixtureCurto();
    const link = await createShareLink(env, { mediaKey: arquivo.k, fileName: arquivo.n, mime: arquivo.m, size: arquivo.s });
    expect(link.url).toMatch(/^https:\/\/crmkarrer\.com\.br\/a\/[A-Za-z0-9]{12}$/);
    expect(link.url.length).toBeLessThan(40);
  });

  it("abre a página com nome, tamanho e botão de baixar", async () => {
    const { env } = fixtureCurto();
    const link = await createShareLink(env, { mediaKey: arquivo.k, fileName: arquivo.n, mime: arquivo.m, size: arquivo.s });
    const html = await (await shortLandingPage(env, link.id)).text();
    expect(html).toContain("processo da DNA.pdf");
    expect(html).toContain("203,0 MB");
    expect(html).toContain(`href="/a/${link.id}/baixar"`);
  });

  it("conta o download, para o escritório saber se o cliente baixou", async () => {
    const { db, env } = fixtureCurto();
    const link = await createShareLink(env, { mediaKey: arquivo.k, fileName: arquivo.n, mime: arquivo.m, size: conteudo.byteLength });
    await shortDownload(env, link.id, new Request("https://crmkarrer.com.br/a/x/baixar"));
    const row = db.prepare("SELECT download_count AS n, last_download_at AS quando FROM share_links").get() as { n: number; quando: string | null };
    expect(row.n).toBe(1);
    expect(row.quando).toBeTruthy();
  });

  it("link revogado e link vencido não abrem nem baixam", async () => {
    const { db, env } = fixtureCurto();
    const revogado = await createShareLink(env, { mediaKey: arquivo.k, fileName: arquivo.n, mime: arquivo.m, size: arquivo.s });
    db.prepare("UPDATE share_links SET revoked_at = ?").run(new Date().toISOString());
    expect((await shortLandingPage(env, revogado.id)).status).toBe(404);
    await expect(shortDownload(env, revogado.id, new Request("https://crmkarrer.com.br/a/x/baixar"))).rejects.toMatchObject({ status: 404 });

    const vencido = await createShareLink(env, { mediaKey: arquivo.k, fileName: arquivo.n, mime: arquivo.m, size: arquivo.s }, -10);
    db.prepare("UPDATE share_links SET revoked_at = NULL WHERE id = ?").run(vencido.id);
    expect((await shortLandingPage(env, vencido.id)).status).toBe(410);
  });

  it("código inexistente ou com formato estranho dá página de link inválido", async () => {
    const { env } = fixtureCurto();
    expect((await shortLandingPage(env, "naoexiste123")).status).toBe(404);
    expect((await shortLandingPage(env, "../../segredo")).status).toBe(404);
  });
});
