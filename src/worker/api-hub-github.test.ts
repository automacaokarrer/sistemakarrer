import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api-hub-secrets", () => ({ getApiHubSecret: vi.fn(async () => "github_pat_teste") }));
import { testGitHubToken } from "./api-hub-github";
import { getApiHubSecret } from "./api-hub-secrets";
import type { AppEnv } from "./types";

const env = {} as AppEnv;
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function mockGitHub(user: Response, repo: Response) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).endsWith("/user") ? user : repo)));
}
afterEach(() => vi.unstubAllGlobals());

describe("teste do token do GitHub no API Hub", () => {
  it("token com escrita no repositório: ok, sem nunca devolver o token", async () => {
    mockGitHub(reply(200, { login: "automacaokarrer" }), reply(200, { full_name: "automacaokarrer/sistemakarrer", private: true, default_branch: "main", permissions: { push: true } }));
    const body = await (await testGitHubToken(env)).json() as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, canPush: true, login: "automacaokarrer", repository: "automacaokarrer/sistemakarrer", defaultBranch: "main" });
    expect(JSON.stringify(body)).not.toContain("github_pat_teste");
  });

  it("token recusado, sem acesso ao repositório ou só leitura: explica o motivo", async () => {
    mockGitHub(reply(401, {}), reply(401, {}));
    expect(await (await testGitHubToken(env)).json()).toMatchObject({ ok: false, reason: expect.stringContaining("recusou") });
    mockGitHub(reply(200, { login: "x" }), reply(404, {}));
    expect(await (await testGitHubToken(env)).json()).toMatchObject({ ok: false, reason: expect.stringContaining("Repository access") });
    mockGitHub(reply(200, { login: "x" }), reply(200, { full_name: "automacaokarrer/sistemakarrer", permissions: { push: false } }));
    expect(await (await testGitHubToken(env)).json()).toMatchObject({ ok: false, canPush: false, reason: expect.stringContaining("Read and write") });
  });

  it("sem token cadastrado: pede para cadastrar", async () => {
    vi.mocked(getApiHubSecret).mockResolvedValueOnce(undefined);
    await expect(testGitHubToken(env)).rejects.toThrow(/Cadastre o token/);
  });
});
