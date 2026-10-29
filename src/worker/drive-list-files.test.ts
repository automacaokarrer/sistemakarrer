import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureDriveWatch, listDriveFiles } from "./drive";
import type { AppEnv } from "./types";

function buildEnv(sqlite: DatabaseSync): AppEnv {
  const prepare = (query: string) => ({
    all: async () => ({ results: sqlite.prepare(query).all() }),
    first: async () => sqlite.prepare(query).get(),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run().changes) } }),
    bind: (...values: unknown[]) => ({
      query, values,
      first: async () => sqlite.prepare(query).get(...values as []),
      all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
    }),
  });
  return {
    DB: { prepare },
    APP_BASE_URL: "https://crmkarrer.com.br",
    GOOGLE_OAUTH_CLIENT_ID: "client-id-123",
    GOOGLE_OAUTH_CLIENT_SECRET: "client-secret-456",
    GOOGLE_OAUTH_REFRESH_TOKEN: "env-refresh-token",
  } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  for (const migration of ["0031_google_drive_watch.sql", "0043_google_oauth_tokens.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

async function captureListQuery(env: AppEnv, url: URL): Promise<{ q: string; orderBy: string; response: Response }> {
  let capturedUrl: URL | null = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const requestUrl = String(input);
    if (requestUrl.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
    capturedUrl = new URL(requestUrl);
    return new Response(JSON.stringify({ files: [], nextPageToken: null }), { status: 200 });
  }));
  const response = await listDriveFiles(env, url);
  const captured = capturedUrl as unknown as URL;
  return { q: captured.searchParams.get("q") ?? "", orderBy: captured.searchParams.get("orderBy") ?? "", response };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("listagem do Drive — busca, filtros e ordenação", () => {
  it("mantém o watcher do Drive ativo sem parâmetros inválidos no endpoint de changes", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const requestedUrls: URL[] = [];
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
        const url = new URL(String(input));
        if (url.hostname === "oauth2.googleapis.com") return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
        requestedUrls.push(url);
        if (url.pathname.endsWith("/changes/getStartPageToken")) return new Response(JSON.stringify({ startPageToken: "start-123" }), { status: 200 });
        if (url.pathname.endsWith("/changes/watch")) return new Response(JSON.stringify({ resourceId: "resource-123", expiration: String(Date.now() + 60 * 60 * 1000) }), { status: 200 });
        throw new Error(`fetch não esperado: ${url}`);
      }));

      await ensureDriveWatch(env);

      expect(requestedUrls[0].searchParams.get("supportsAllDrives")).toBeNull();
      expect(requestedUrls[0].searchParams.get("includeItemsFromAllDrives")).toBeNull();
      expect(requestedUrls[1].searchParams.get("supportsAllDrives")).toBeNull();
      const row = sqlite.prepare("SELECT channel_id AS channelId, resource_id AS resourceId FROM google_drive_watch_channels").get();
      expect(row).toMatchObject({ channelId: expect.any(String), resourceId: "resource-123" });
    } finally { sqlite.close(); }
  });

  it("busca em todo o Drive mesmo sem marcar 'Todo o Drive' quando há termo de busca", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const { q } = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?search=replica&parentId=some-folder-id-0123"));
      expect(q).not.toContain("in parents");
    } finally { sqlite.close(); }
  });

  it("sem busca, continua restrito à pasta atual quando 'Todo o Drive' não está marcado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const { q } = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?parentId=some-folder-id-0123"));
      expect(q).toContain("'some-folder-id-0123' in parents");
    } finally { sqlite.close(); }
  });

  it("inclui a variante sem acento do termo buscado, junto com busca no conteúdo (fullText)", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const { q } = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?search=" + encodeURIComponent("réplica")));
      expect(q).toContain("name contains 'réplica'");
      expect(q).toContain("fullText contains 'réplica'");
      expect(q).toContain("name contains 'replica'");
      expect(q).toContain("fullText contains 'replica'");
    } finally { sqlite.close(); }
  });

  it("não duplica a variante quando o termo já não tem acento", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const { q } = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?search=replica"));
      expect(q.match(/name contains 'replica'/g)).toHaveLength(1);
    } finally { sqlite.close(); }
  });

  it("filtra só pastas ou só arquivos quando o parâmetro type é informado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const folderResult = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?type=folder"));
      expect(folderResult.q).toContain("mimeType = 'application/vnd.google-apps.folder'");

      const fileResult = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?type=file"));
      expect(fileResult.q).toContain("mimeType != 'application/vnd.google-apps.folder'");
    } finally { sqlite.close(); }
  });

  it("aplica a ordenação pedida (nome, data) via orderBy do Drive", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const nameDesc = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?sort=name_desc"));
      expect(nameDesc.orderBy).toBe("folder,name_natural desc");

      const modifiedDesc = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?sort=modified_desc"));
      expect(modifiedDesc.orderBy).toBe("folder,modifiedTime desc");

      const fallback = await captureListQuery(env, new URL("https://crmkarrer.com.br/api/drive/files?sort=invalido"));
      expect(fallback.orderBy).toBe("folder,name_natural");
    } finally { sqlite.close(); }
  });
});
