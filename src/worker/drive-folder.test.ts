import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDriveFolder, downloadDriveFile, renameDriveFile, thumbnailDriveFile, uploadDriveFiles } from "./drive";
import type { AppEnv, SessionUser } from "./types";

function buildEnv(sqlite: DatabaseSync, overrides: Partial<AppEnv> = {}): AppEnv {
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
    ...overrides,
  } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  for (const migration of ["0001_initial.sql", "0043_google_oauth_tokens.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("criação de pastas no Google Drive", () => {
  it("cria uma pasta na raiz quando nenhum parentId é informado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Admin", "admin@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      let folderRequestBody: Record<string, unknown> | null = null;
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
        if (url.includes("/drive/v3/files") && init?.method === "POST") {
          const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
          folderRequestBody = parsed;
          return new Response(JSON.stringify({ id: "folder-1", name: parsed.name, mimeType: "application/vnd.google-apps.folder" }), { status: 200 });
        }
        throw new Error(`fetch não esperado: ${url}`);
      }));

      const request = new Request("https://crmkarrer.com.br/api/drive/folders", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Processos 2026" }),
      });
      const response = await createDriveFolder(request, env, user);
      expect(response.status).toBe(201);
      const body = await response.json() as { file: { id: string; name: string; isFolder: boolean } };
      expect(body.file).toMatchObject({ id: "folder-1", name: "Processos 2026", isFolder: true });
      expect(folderRequestBody).toMatchObject({ name: "Processos 2026", mimeType: "application/vnd.google-apps.folder" });
      expect((folderRequestBody as Record<string, unknown> | null)?.parents).toBeUndefined();

      const auditRow = sqlite.prepare("SELECT action, entity_type AS entityType, entity_id AS entityId FROM audit_logs WHERE entity_type = 'drive_file'").get();
      expect(auditRow).toMatchObject({ action: "drive.folder.create", entityId: "folder-1" });
    } finally { sqlite.close(); }
  });

  it("cria subpasta dentro do parentId informado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Admin", "admin@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      let folderRequestBody: Record<string, unknown> | null = null;
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
        if (url.includes("/drive/v3/files") && init?.method === "POST") {
          const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
          folderRequestBody = parsed;
          return new Response(JSON.stringify({ id: "folder-2", name: parsed.name, mimeType: "application/vnd.google-apps.folder" }), { status: 200 });
        }
        throw new Error(`fetch não esperado: ${url}`);
      }));

      const request = new Request("https://crmkarrer.com.br/api/drive/folders", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Subpasta", parentId: "parent-folder-id-0123456789" }),
      });
      const response = await createDriveFolder(request, env, user);
      expect(response.status).toBe(201);
      expect(folderRequestBody).toMatchObject({ parents: ["parent-folder-id-0123456789"] });
    } finally { sqlite.close(); }
  });

  it("envia documentos para a pasta atual quando parentId é informado", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Admin", "admin@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      let uploadBody = "";
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
        if (url.includes("upload/drive/v3/files") && init?.method === "POST") {
          uploadBody = new TextDecoder().decode(init.body as Uint8Array);
          return new Response(JSON.stringify({ id: "file-123", name: "contrato.pdf", mimeType: "application/pdf", size: "3" }), { status: 200 });
        }
        throw new Error(`fetch não esperado: ${url}`);
      }));

      const form = new FormData();
      form.append("files", new File(["pdf"], "contrato.pdf", { type: "application/pdf" }));
      const request = new Request("https://crmkarrer.com.br/api/drive/files?parentId=parent-folder-id-0123456789", { method: "POST", body: form });
      const response = await uploadDriveFiles(request, env, user, new URL(request.url));

      expect(response.status).toBe(201);
      expect(uploadBody).toContain('"parents":["parent-folder-id-0123456789"]');
    } finally { sqlite.close(); }
  });

  it("preserva o MIME de PDF quando o navegador envia File.type vazio", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Admin", "admin@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      let uploadBody = "";
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
        if (url.includes("upload/drive/v3/files") && init?.method === "POST") {
          uploadBody = new TextDecoder().decode(init.body as Uint8Array);
          return new Response(JSON.stringify({ id: "file-pdf-123", name: "contrato.pdf", mimeType: "application/octet-stream", size: "3" }), { status: 200 });
        }
        throw new Error(`fetch não esperado: ${url}`);
      }));

      const form = new FormData();
      form.append("files", new File(["pdf"], "contrato.pdf"));
      const response = await uploadDriveFiles(new Request("https://crmkarrer.com.br/api/drive/files", { method: "POST", body: form }), env, user, new URL("https://crmkarrer.com.br/api/drive/files"));
      const body = await response.json() as { files: Array<{ mimeType: string }> };
      expect(uploadBody).toContain("Content-Type: application/pdf");
      expect(body.files[0]?.mimeType).toBe("application/pdf");
    } finally { sqlite.close(); }
  });

  it("devolve PDF inline com o MIME correto quando o Drive retorna octet-stream", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
        return new Response("%PDF-1.7", { status: 200, headers: { "Content-Type": "application/octet-stream" } });
      }));

      const response = await downloadDriveFile(env, "file-pdf-123", "contrato.pdf", true);
      expect(response.headers.get("Content-Type")).toBe("application/pdf");
      expect(response.headers.get("Content-Disposition")).toContain("inline");
    } finally { sqlite.close(); }
  });

  it("proxy a miniatura privada do Google Drive sem expor o link original", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const requested: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
        const url = String(input);
        requested.push(url);
        if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
        if (url.includes("/drive/v3/files/file-thumb-123")) return new Response(JSON.stringify({ id: "file-thumb-123", name: "peticao.pdf", mimeType: "application/pdf", thumbnailLink: "https://thumb.private.example/abc" }), { status: 200 });
        if (url.includes("thumb.private.example")) return new Response("thumbnail", { status: 200, headers: { "Content-Type": "image/jpeg" } });
        throw new Error(`fetch não esperado: ${url}`);
      }));

      const response = await thumbnailDriveFile(env, "file-thumb-123");
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("image/jpeg");
      expect(requested).toContain("https://thumb.private.example/abc");
    } finally { sqlite.close(); }
  });

  it("move uma pasta existente para outra pasta usando addParents e removeParents", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Admin", "admin@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      let requestedUrl: URL | null = null;
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "token-xyz" }), { status: 200 });
        if (url.includes("/drive/v3/files/folder-source-012345") && init?.method === "PATCH") {
          requestedUrl = new URL(url);
          return new Response(JSON.stringify({ id: "folder-source-012345", name: "Pasta antiga", mimeType: "application/vnd.google-apps.folder", parents: ["folder-target-012345"] }), { status: 200 });
        }
        throw new Error(`fetch não esperado: ${url}`);
      }));

      const request = new Request("https://crmkarrer.com.br/api/drive/files/folder-source-012345", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ parentId: "folder-target-012345", previousParentId: "root" }),
      });
      const response = await renameDriveFile(request, env, user, "folder-source-012345");
      expect(response.status).toBe(200);
      expect(requestedUrl).not.toBeNull();
      const moveUrl = requestedUrl as unknown as URL;
      expect(moveUrl.searchParams.get("addParents")).toBe("folder-target-012345");
      expect(moveUrl.searchParams.get("removeParents")).toBe("root");
      expect(sqlite.prepare("SELECT action FROM audit_logs WHERE entity_id = ?").get("folder-source-012345")).toMatchObject({ action: "drive.file.move" });
    } finally { sqlite.close(); }
  });

  it("rejeita nome vazio e parentId com formato inválido", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      vi.stubGlobal("fetch", vi.fn());

      const emptyNameRequest = new Request("https://crmkarrer.com.br/api/drive/folders", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "   " }),
      });
      await expect(createDriveFolder(emptyNameRequest, env, user)).rejects.toThrow();

      const badParentRequest = new Request("https://crmkarrer.com.br/api/drive/folders", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Pasta", parentId: "x" }),
      });
      await expect(createDriveFolder(badParentRequest, env, user)).rejects.toThrow();
    } finally { sqlite.close(); }
  });
});
