import { HttpError, json } from "./http";
import { getApiHubSecret } from "./api-hub-secrets";
import type { AppEnv } from "./types";

/** Repositório do sistema no GitHub (onde o código é enviado). */
export const SYSTEM_REPOSITORY = "automacaokarrer/sistemakarrer";

/** Confere o token do GitHub salvo no API Hub: quem é o dono e se abre o repositório do sistema com permissão de escrita. Nunca devolve o token. */
export async function testGitHubToken(env: AppEnv): Promise<Response> {
  const token = await getApiHubSecret(env, "GITHUB_TOKEN");
  if (!token) throw new HttpError("Cadastre o token do GitHub antes de testar.", 422);
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Karrer-Atendimento-API-Hub" };
  const [userResponse, repoResponse] = await Promise.all([
    fetch("https://api.github.com/user", { headers }).catch(() => null),
    fetch(`https://api.github.com/repos/${SYSTEM_REPOSITORY}`, { headers }).catch(() => null),
  ]);
  if (!userResponse || !repoResponse) throw new HttpError("Não foi possível falar com o GitHub agora. Tente de novo em instantes.", 502);
  if (userResponse.status === 401) return json({ ok: false, reason: "O GitHub recusou o token (inválido, revogado ou vencido)." });
  const user = await userResponse.json().catch(() => null) as { login?: string } | null;
  if (repoResponse.status === 404 || repoResponse.status === 403) return json({ ok: false, login: user?.login ?? null, repository: SYSTEM_REPOSITORY, reason: "O token é válido, mas não tem acesso a este repositório. Inclua o repositório em Repository access." });
  if (!repoResponse.ok) return json({ ok: false, login: user?.login ?? null, repository: SYSTEM_REPOSITORY, reason: `O GitHub respondeu HTTP ${repoResponse.status}.` });
  const repo = await repoResponse.json().catch(() => null) as { full_name?: string; private?: boolean; default_branch?: string; permissions?: { push?: boolean; admin?: boolean } } | null;
  const canPush = Boolean(repo?.permissions?.push || repo?.permissions?.admin);
  return json({ ok: canPush, login: user?.login ?? null, repository: repo?.full_name ?? SYSTEM_REPOSITORY, private: Boolean(repo?.private), defaultBranch: repo?.default_branch ?? null, canPush, reason: canPush ? null : "O token abre o repositório, mas sem permissão de escrita. Marque Contents: Read and write." });
}
