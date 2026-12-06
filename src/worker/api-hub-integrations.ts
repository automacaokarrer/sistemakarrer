/**
 * Integrações cadastradas pela tela do API Hub: nome, URL base, tipo de autenticação e credenciais (cifradas em api_hub_secrets).
 * Ao salvar, o sistema testa a conexão e registra o resultado. O código e os agentes usam a integração por getIntegration(env, "slug"),
 * sem depender de deploy para cadastrar ou trocar uma credencial.
 */
import { getApiHubSecret, persistApiHubSecret } from "./api-hub-secrets";
import { HttpError, json, readJson } from "./http";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

export type IntegrationAuth = "bearer" | "header" | "query" | "basic" | "none";
const AUTH_TYPES: IntegrationAuth[] = ["bearer", "header", "query", "basic", "none"];
const GROUP = "Integrações";

interface Row {
  id: string; slug: string; name: string; base_url: string; auth_type: IntegrationAuth; auth_name: string | null; test_path: string | null; notes: string | null; extras_json: string;
  last_test_status: string | null; last_test_code: number | null; last_test_ms: number | null; last_test_at: string | null; last_test_detail: string | null; created_at: string; updated_at: string;
}

const tokenSecret = (slug: string) => `INTEGRACAO_${slug.toUpperCase()}_TOKEN`;
const extraSecret = (slug: string, key: string) => `INTEGRACAO_${slug.toUpperCase()}__${key.toUpperCase()}`;

export function slugify(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
}

/** Só https público: bloqueia localhost, IP literal, credenciais na URL e portas fora do padrão. */
export function validateBaseUrl(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  let url: URL;
  try { url = new URL(text); } catch { throw new HttpError("Informe a URL base completa, começando com https://", 422); }
  if (url.protocol !== "https:") throw new HttpError("A URL base deve usar https.", 422);
  if (url.username || url.password) throw new HttpError("Não coloque usuário ou senha na URL: use o campo do token.", 422);
  if (url.port && url.port !== "443") throw new HttpError("Use a porta padrão (443).", 422);
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[")) throw new HttpError("Use o endereço público do serviço (nome de domínio), não IP nem endereço interno.", 422);
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

function cleanPath(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  if (!text.startsWith("/") || text.includes("://") || text.length > 300) throw new HttpError("O caminho de teste deve começar com / (ex.: /v1/me).", 422);
  return text;
}

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

async function present(env: AppEnv, row: Row) {
  const extras = (JSON.parse(row.extras_json || "[]") as string[]);
  return {
    id: row.id, slug: row.slug, name: row.name, baseUrl: row.base_url, authType: row.auth_type, authName: row.auth_name, testPath: row.test_path, notes: row.notes, extras,
    tokenConfigured: row.auth_type === "none" ? true : Boolean(await getApiHubSecret(env, tokenSecret(row.slug))),
    lastTest: row.last_test_at ? { status: row.last_test_status, code: row.last_test_code, ms: row.last_test_ms, at: row.last_test_at, detail: row.last_test_detail } : null,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export async function listIntegrations(env: AppEnv): Promise<Response> {
  const rows = (await env.DB.prepare("SELECT * FROM api_hub_integrations ORDER BY name COLLATE NOCASE").all<Row>()).results ?? [];
  return json({ integrations: await Promise.all(rows.map((row) => present(env, row))) });
}

/** Monta a requisição autenticada. Usado pelo teste e por getIntegration. */
function authenticate(type: IntegrationAuth, authName: string | null, token: string | undefined, url: URL, headers: Headers): void {
  if (type === "none" || !token) return;
  if (type === "bearer") headers.set(authName || "Authorization", authName && authName.toLowerCase() !== "authorization" ? token : `Bearer ${token}`);
  else if (type === "header") headers.set(authName || "X-API-Key", token);
  else if (type === "query") url.searchParams.set(authName || "api_key", token);
  else if (type === "basic") headers.set("Authorization", `Basic ${btoa(token.includes(":") ? token : `${token}:`)}`);
}

export async function testIntegration(env: AppEnv, row: Row, send: typeof fetch = fetch) {
  const token = row.auth_type === "none" ? undefined : await getApiHubSecret(env, tokenSecret(row.slug));
  const target = new URL(`${row.base_url}${row.test_path ?? ""}`);
  const headers = new Headers({ Accept: "application/json, text/plain, */*", "User-Agent": "Karrer-ApiHub/1.0" });
  authenticate(row.auth_type, row.auth_name, token, target, headers);
  const started = Date.now();
  let status = "fail"; let code: number | null = null; let detail = "";
  try {
    const response = await send(target.toString(), { method: "GET", headers, redirect: "manual", signal: AbortSignal.timeout(10_000) });
    code = response.status;
    if (response.status >= 200 && response.status < 400) { status = "ok"; detail = "Conexão estabelecida."; }
    else if (response.status === 401 || response.status === 403) { status = "auth"; detail = "O serviço respondeu, mas recusou a credencial. Confira o token e o tipo de autenticação."; }
    else if (response.status === 404) { status = "warn"; detail = "O serviço respondeu 404: a URL existe, mas o caminho de teste não. Ajuste o caminho de teste."; }
    else if (response.status < 500) { status = "warn"; detail = `O serviço respondeu ${response.status}. A conexão existe; confira o caminho de teste.`; }
    else detail = `O serviço respondeu com erro ${response.status}.`;
  } catch (reason) {
    detail = reason instanceof Error && reason.name === "TimeoutError" ? "O serviço não respondeu em 10 segundos." : "Não foi possível conectar ao endereço informado.";
  }
  const ms = Date.now() - started;
  await env.DB.prepare("UPDATE api_hub_integrations SET last_test_status = ?1, last_test_code = ?2, last_test_ms = ?3, last_test_at = ?4, last_test_detail = ?5 WHERE id = ?6").bind(status, code, ms, new Date().toISOString(), detail, row.id).run();
  return { status, code, ms, detail };
}

async function load(env: AppEnv, id: string): Promise<Row> {
  const row = await env.DB.prepare("SELECT * FROM api_hub_integrations WHERE id = ?1").bind(id).first<Row>();
  if (!row) throw new HttpError("Integração não encontrada.", 404);
  return row;
}

export async function saveIntegration(request: Request, env: AppEnv, user: SessionUser, existingId: string | null = null, send: typeof fetch = fetch): Promise<Response> {
  const input = await readJson<{ name?: unknown; baseUrl?: unknown; authType?: unknown; authName?: unknown; token?: unknown; testPath?: unknown; notes?: unknown; extras?: unknown }>(request, 60_000);
  const name = clean(input.name, 80);
  if (!name) throw new HttpError("Dê um nome à integração.", 422);
  const baseUrl = validateBaseUrl(input.baseUrl);
  const authType = AUTH_TYPES.includes(input.authType as IntegrationAuth) ? input.authType as IntegrationAuth : "bearer";
  const authName = clean(input.authName, 60) || null;
  if (authName && !/^[A-Za-z0-9_-]+$/.test(authName)) throw new HttpError("O nome do cabeçalho ou parâmetro deve ter só letras, números, _ e -.", 422);
  const testPath = cleanPath(input.testPath);
  const token = typeof input.token === "string" ? input.token.trim() : "";
  const previous = existingId ? await load(env, existingId) : null;
  const slug = previous?.slug ?? slugify(name);
  if (!slug) throw new HttpError("Use letras ou números no nome.", 422);
  if (!previous && await env.DB.prepare("SELECT 1 FROM api_hub_integrations WHERE slug = ?1").bind(slug).first()) throw new HttpError("Já existe uma integração com esse nome.", 409);
  if (authType !== "none" && !token && !(previous && await getApiHubSecret(env, tokenSecret(slug)))) throw new HttpError("Cole o token ou a chave da integração.", 422);

  const extrasInput = Array.isArray(input.extras) ? input.extras as Array<{ key?: unknown; value?: unknown }> : [];
  const extras: string[] = previous ? JSON.parse(previous.extras_json || "[]") as string[] : [];
  for (const item of extrasInput.slice(0, 8)) {
    const key = clean(item.key, 40).toUpperCase().replace(/[^A-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    const value = typeof item.value === "string" ? item.value.trim() : "";
    if (!key || !value) continue;
    await persistApiHubSecret(env, user, { name: extraSecret(slug, key), integration: GROUP, label: `${name} · ${key}`, description: `Campo extra da integração ${name}.`, value });
    if (!extras.includes(key)) extras.push(key);
  }
  if (token) await persistApiHubSecret(env, user, { name: tokenSecret(slug), integration: GROUP, label: `${name} · token`, description: `Credencial da integração ${name}.`, value: token });

  const id = previous?.id ?? crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO api_hub_integrations (id, slug, name, base_url, auth_type, auth_name, test_path, notes, extras_json, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, base_url = excluded.base_url, auth_type = excluded.auth_type, auth_name = excluded.auth_name, test_path = excluded.test_path, notes = excluded.notes, extras_json = excluded.extras_json, updated_at = datetime('now')`)
    .bind(id, slug, name, baseUrl, authType, authName, testPath, clean(input.notes, 500) || null, JSON.stringify(extras), user.id).run();
  await audit(env, user, previous ? "api_hub.integration.update" : "api_hub.integration.create", "api_hub_integration", id, { slug });
  const test = await testIntegration(env, await load(env, id), send);
  return json({ integration: await present(env, await load(env, id)), test }, { status: previous ? 200 : 201 });
}

export async function testIntegrationById(env: AppEnv, user: SessionUser, id: string, send: typeof fetch = fetch): Promise<Response> {
  const test = await testIntegration(env, await load(env, id), send);
  await audit(env, user, "api_hub.integration.test", "api_hub_integration", id, { status: test.status });
  return json({ integration: await present(env, await load(env, id)), test });
}

export async function deleteIntegration(env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const row = await load(env, id);
  const names = [tokenSecret(row.slug), ...(JSON.parse(row.extras_json || "[]") as string[]).map((key) => extraSecret(row.slug, key))];
  for (const name of names) await env.DB.prepare("DELETE FROM api_hub_secrets WHERE name = ?1").bind(name).run();
  await env.DB.prepare("DELETE FROM api_hub_integrations WHERE id = ?1").bind(id).run();
  await audit(env, user, "api_hub.integration.delete", "api_hub_integration", id, { slug: row.slug });
  return listIntegrations(env);
}

export interface IntegrationClient {
  slug: string; name: string; baseUrl: string; token: string | undefined; extras: Record<string, string>;
  /** Faz a chamada à integração com a autenticação já aplicada. `path` começa com /. */
  request: (path: string, init?: RequestInit) => Promise<Response>;
}

/** Entrega a integração pronta para o código e para os agentes. Lança erro claro se o nome não existir. */
export async function getIntegration(env: AppEnv, slugValue: string, send: typeof fetch = fetch): Promise<IntegrationClient> {
  const slug = slugify(slugValue);
  const row = await env.DB.prepare("SELECT * FROM api_hub_integrations WHERE slug = ?1").bind(slug).first<Row>();
  if (!row) throw new HttpError(`Integração "${slugValue}" não cadastrada no API Hub.`, 404);
  const token = row.auth_type === "none" ? undefined : await getApiHubSecret(env, tokenSecret(row.slug));
  const extras: Record<string, string> = {};
  for (const key of JSON.parse(row.extras_json || "[]") as string[]) {
    const value = await getApiHubSecret(env, extraSecret(row.slug, key));
    if (value) extras[key.toLowerCase()] = value;
  }
  return {
    slug: row.slug, name: row.name, baseUrl: row.base_url, token, extras,
    request: (path, init = {}) => {
      if (!path.startsWith("/") || path.includes("://")) throw new HttpError("O caminho deve começar com / e ser relativo à URL base.", 422);
      const url = new URL(`${row.base_url}${path}`);
      const headers = new Headers(init.headers);
      authenticate(row.auth_type, row.auth_name, token, url, headers);
      return send(url.toString(), { ...init, headers, redirect: "manual" });
    },
  };
}
