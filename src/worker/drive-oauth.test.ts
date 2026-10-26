import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { completeDriveOAuth, listDriveFiles, startDriveOAuth } from "./drive";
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
    ...overrides,
  } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  for (const migration of ["0001_initial.sql", "0043_google_oauth_tokens.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("reconexão do Google Drive via botão", () => {
  it("inicia o fluxo redirecionando para o Google com state salvo no banco", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Admin", "admin@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      const response = await startDriveOAuth(env, user);
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get("Location")!);
      expect(location.origin + location.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
      expect(location.searchParams.get("client_id")).toBe("client-id-123");
      expect(location.searchParams.get("redirect_uri")).toBe("https://crmkarrer.com.br/api/drive/oauth-callback");
      expect(location.searchParams.get("access_type")).toBe("offline");
      expect(location.searchParams.get("prompt")).toBe("consent");
      const state = location.searchParams.get("state");
      expect(state).toBeTruthy();
      const stored = sqlite.prepare("SELECT created_by AS createdBy FROM google_oauth_states WHERE state = ?").get(state);
      expect(stored).toMatchObject({ createdBy: "user-1" });
    } finally { sqlite.close(); }
  });

  it("troca o código por um refresh token, grava no banco e redireciona com sucesso", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Admin", "admin@example.test", "hash", "salt");
      sqlite.prepare("INSERT INTO google_oauth_states (state, created_by, created_at) VALUES (?, ?, ?)")
        .run("state-abc", "user-1", new Date().toISOString());
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;

      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ refresh_token: "brand-new-refresh-token" }), { status: 200 })));

      const request = new Request("https://crmkarrer.com.br/api/drive/oauth-callback?code=auth-code&state=state-abc");
      const response = await completeDriveOAuth(request, env, user);
      expect(response.status).toBe(302);
      const location = new URL(response.headers.get("Location")!);
      expect(location.searchParams.get("driveAuth")).toBe("connected");

      const row = sqlite.prepare("SELECT refresh_token AS refreshToken, updated_by AS updatedBy FROM google_oauth_tokens WHERE id = 'default'").get() as { refreshToken: string; updatedBy: string };
      expect(row.refreshToken).toBe("brand-new-refresh-token");
      expect(row.updatedBy).toBe("user-1");

      const stateLeft = sqlite.prepare("SELECT state FROM google_oauth_states WHERE state = 'state-abc'").get();
      expect(stateLeft).toBeUndefined();
    } finally { sqlite.close(); }
  });

  it("recusa um state desconhecido ou de outro usuário", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)")
        .run("user-1", "Admin", "admin@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);

      const request = new Request("https://crmkarrer.com.br/api/drive/oauth-callback?code=auth-code&state=unknown-state");
      const response = await completeDriveOAuth(request, env, user);
      const location = new URL(response.headers.get("Location")!);
      expect(location.searchParams.get("driveAuth")).toBe("error");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { sqlite.close(); }
  });

  it("redireciona com erro quando o Google nega a autorização", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const env = buildEnv(sqlite);
      const user = { id: "user-1" } as SessionUser;
      const request = new Request("https://crmkarrer.com.br/api/drive/oauth-callback?error=access_denied");
      const response = await completeDriveOAuth(request, env, user);
      const location = new URL(response.headers.get("Location")!);
      expect(location.searchParams.get("driveAuth")).toBe("error");
    } finally { sqlite.close(); }
  });

  it("usa o refresh token gravado no banco em vez do secret antigo nas chamadas ao Drive", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      const now = new Date().toISOString();
      sqlite.prepare("INSERT INTO google_oauth_tokens (id, refresh_token, updated_at) VALUES ('default', ?, ?)").run("db-refresh-token", now);
      const env = buildEnv(sqlite, { GOOGLE_OAUTH_REFRESH_TOKEN: "stale-env-refresh-token" });

      let sentRefreshToken: string | null = null;
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) {
          sentRefreshToken = new URLSearchParams(String(init?.body)).get("refresh_token");
          return new Response(JSON.stringify({ access_token: "access-token-xyz" }), { status: 200 });
        }
        return new Response(JSON.stringify({ files: [], nextPageToken: null }), { status: 200 });
      }));

      const response = await listDriveFiles(env, new URL("https://crmkarrer.com.br/api/drive/files"));
      expect(response.status).toBe(200);
      expect(sentRefreshToken).toBe("db-refresh-token");
    } finally { sqlite.close(); }
  });
});
