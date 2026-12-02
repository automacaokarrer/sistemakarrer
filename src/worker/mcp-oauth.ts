// OAuth 2.1 (PKCE S256, clientes públicos com registro dinâmico) para o servidor MCP do CRM.
// Cada autorização liga um aplicativo (Claude, Codex...) a UM usuário do CRM. O token nunca vale mais que as permissões
// atuais dessa pessoa: ela perde acesso no CRM, perde no MCP. Códigos e tokens são guardados só como hash SHA-256.

import { loadSessionUserById, currentUser } from "./auth";
import { HttpError } from "./http";
import { audit } from "./repository";
import { isMaintenanceActive } from "./maintenance";
import { clientIp, consumeHit } from "./rate-limit";
import type { AppEnv, SessionUser } from "./types";

const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 60 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 5 * 60 * 1000;
const MAX_CLIENT_REGISTRATIONS_PER_HOUR = 60;
export const MCP_SCOPE = "mcp";

const FIXED_REDIRECTS = new Set([
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
]);

export function appOrigin(env: AppEnv, request?: Request): string {
  const configured = env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  return request ? new URL(request.url).origin : "";
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function randomToken(prefix: string, bytes = 32): string {
  return `${prefix}${base64Url(crypto.getRandomValues(new Uint8Array(bytes)))}`;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

function jsonResponse(payload: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
}

function oauthError(error: string, description: string, status = 400): Response {
  return jsonResponse({ error, error_description: description }, status);
}

// ---------------------------------------------------------------- metadados (RFC 9728 e RFC 8414)

export function protectedResourceMetadata(env: AppEnv, request: Request): Response {
  const origin = appOrigin(env, request);
  return jsonResponse({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Karrer Atendimento (MCP)",
  }, 200, { "Cache-Control": "public, max-age=300" });
}

export function authorizationServerMetadata(env: AppEnv, request: Request): Response {
  const origin = appOrigin(env, request);
  return jsonResponse({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [MCP_SCOPE],
  }, 200, { "Cache-Control": "public, max-age=300" });
}

// ---------------------------------------------------------------- registro dinâmico de clientes

function isLoopbackUrl(value: URL): boolean {
  return value.protocol === "http:" && (value.hostname === "localhost" || value.hostname === "127.0.0.1" || value.hostname === "[::1]");
}

/** Só aceitamos retorno para o Claude (claude.ai/claude.com) ou para o computador da própria pessoa (loopback). */
export function isAllowedRedirectUri(value: string): boolean {
  if (FIXED_REDIRECTS.has(value)) return true;
  try {
    const parsed = new URL(value);
    return isLoopbackUrl(parsed) && !parsed.hash;
  } catch {
    return false;
  }
}

export function redirectUriMatches(registered: string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  try {
    const wanted = new URL(requested);
    if (!isLoopbackUrl(wanted)) return false;
    // Loopback: a porta muda a cada execução do Claude Code/Codex; compara tudo menos a porta.
    return registered.some((entry) => {
      try {
        const candidate = new URL(entry);
        return isLoopbackUrl(candidate) && candidate.hostname === wanted.hostname && candidate.pathname === wanted.pathname && candidate.search === wanted.search;
      } catch { return false; }
    });
  } catch { return false; }
}

export async function registerOAuthClient(request: Request, env: AppEnv): Promise<Response> {
  let body: { client_name?: unknown; redirect_uris?: unknown };
  try { body = await request.json(); } catch { return oauthError("invalid_client_metadata", "Corpo JSON inválido."); }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((item): item is string => typeof item === "string") : [];
  if (!uris.length || uris.length > 5) return oauthError("invalid_redirect_uri", "Informe de 1 a 5 redirect_uris.");
  if (!uris.every(isAllowedRedirectUri)) return oauthError("invalid_redirect_uri", "Retorno não permitido. Use o Claude (claude.ai) ou localhost.");
  await consumeHit(env, `mcp-register:${clientIp(request)}`, 10, 3_600_000);
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM mcp_oauth_clients WHERE created_at > ?1").bind(new Date(Date.now() - 3_600_000).toISOString()).first<{ n: number }>();
  if (Number(recent?.n ?? 0) >= MAX_CLIENT_REGISTRATIONS_PER_HOUR) return oauthError("temporarily_unavailable", "Muitos registros recentes. Tente de novo em instantes.", 429);
  const name = (typeof body.client_name === "string" ? body.client_name.replace(/\s+/g, " ").trim().slice(0, 100) : "") || "Aplicativo MCP";
  const clientId = randomToken("mcp_", 18);
  await env.DB.prepare("INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris_json) VALUES (?1, ?2, ?3)").bind(clientId, name, JSON.stringify(uris)).run();
  return jsonResponse({
    client_id: clientId, client_name: name, redirect_uris: uris, token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: MCP_SCOPE,
  }, 201);
}

async function loadClient(env: AppEnv, clientId: string | null): Promise<{ clientId: string; name: string; redirectUris: string[] } | null> {
  if (!clientId) return null;
  const row = await env.DB.prepare("SELECT client_id AS clientId, client_name AS name, redirect_uris_json AS uris FROM mcp_oauth_clients WHERE client_id = ?1").bind(clientId).first<{ clientId: string; name: string; uris: string }>();
  if (!row) return null;
  let redirectUris: string[] = [];
  try { const parsed = JSON.parse(row.uris); if (Array.isArray(parsed)) redirectUris = parsed.filter((item): item is string => typeof item === "string"); } catch { /* vazio */ }
  return { clientId: row.clientId, name: row.name, redirectUris };
}

// ---------------------------------------------------------------- tela de autorização

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function htmlResponse(html: string, nonce: string, status = 200): Response {
  return new Response(html, { status, headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
  } });
}

const PAGE_STYLE = `
:root{color-scheme:light dark;--bg:#f6f1e9;--card:#fffdfa;--ink:#2d2721;--muted:#7b7064;--line:#e6dccd;--gold:#b9862f;--red:#a74337}
@media (prefers-color-scheme:dark){:root{--bg:#17130e;--card:#211b14;--ink:#f3ebdd;--muted:#a99b86;--line:#3a3025;--gold:#d3a24a;--red:#e0584d}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:var(--bg);color:var(--ink);font:15px/1.5 "Segoe UI",system-ui,sans-serif}
main{width:min(460px,100%);padding:28px;border:1px solid var(--line);border-radius:18px;background:var(--card);box-shadow:0 18px 50px rgb(0 0 0 / 12%)}
h1{margin:0 0 4px;font-size:21px}p{margin:8px 0;color:var(--muted)}.brand{color:var(--gold);font-weight:700;letter-spacing:.08em;font-size:12px;text-transform:uppercase}
ul{margin:12px 0;padding-left:20px;color:var(--ink)}li{margin:5px 0}.who{margin:14px 0;padding:11px 13px;border:1px solid var(--line);border-radius:12px;background:rgb(185 134 47 / 8%)}
label{display:grid;gap:5px;margin:10px 0;font-size:13px;color:var(--muted)}input{padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--ink);font:inherit}
.row{display:flex;gap:10px;margin-top:18px}button{flex:1;padding:12px 14px;border:1px solid var(--line);border-radius:11px;background:transparent;color:var(--ink);font:inherit;font-weight:600;cursor:pointer}
button.primary{border-color:var(--gold);background:var(--gold);color:#fff}button:disabled{opacity:.6;cursor:wait}.err{color:var(--red);font-size:13px;min-height:18px}.hidden{display:none}
`;

interface AuthorizeParams { clientId: string; redirectUri: string; state: string | null; codeChallenge: string; scope: string }

export async function authorizePage(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url);
  const nonce = randomToken("", 12);
  const fail = (message: string) => htmlResponse(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Karrer — conexão MCP</title><style nonce="${nonce}">${PAGE_STYLE}</style></head><body><main><span class="brand">Karrer Atendimento</span><h1>Não foi possível conectar</h1><p>${escapeHtml(message)}</p></main></body></html>`, nonce, 400);
  const client = await loadClient(env, url.searchParams.get("client_id"));
  const redirectUri = url.searchParams.get("redirect_uri") ?? "";
  if (!client) return fail("Aplicativo não reconhecido. Remova o conector e adicione de novo.");
  if (!redirectUriMatches(client.redirectUris, redirectUri)) return fail("O endereço de retorno não confere com o registrado.");
  if (url.searchParams.get("response_type") !== "code") return fail("Tipo de resposta não suportado.");
  const challenge = url.searchParams.get("code_challenge") ?? "";
  if (url.searchParams.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) return fail("O aplicativo não enviou a proteção PKCE (S256) exigida.");
  const params: AuthorizeParams = { clientId: client.clientId, redirectUri, state: url.searchParams.get("state"), codeChallenge: challenge, scope: MCP_SCOPE };
  const payload = JSON.stringify({ ...params, clientName: client.name }).replace(/</g, "\\u003c");
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Karrer — conectar ${escapeHtml(client.name)}</title><style nonce="${nonce}">${PAGE_STYLE}</style></head><body><main>
<span class="brand">Karrer Atendimento</span><h1>Conectar <span id="app"></span></h1>
<p>Este aplicativo quer acessar o CRM em nome de uma pessoa da equipe. Retorno após autorizar: <strong id="host"></strong>. Só autorize se foi você quem iniciou a conexão.</p>
<section id="login" class="hidden"><p>Entre com o seu usuário do CRM para continuar.</p>
<label>E-mail<input id="email" type="email" autocomplete="username"></label><label>Senha<input id="password" type="password" autocomplete="current-password"></label>
<div class="row"><button class="primary" id="signin" type="button">Entrar</button></div></section>
<section id="consent" class="hidden"><div class="who">Você será conectado como <strong id="who"></strong>.</div>
<p>Ao autorizar, o aplicativo poderá, com as suas permissões:</p><ul><li>ler intimações, prazos e processos;</li><li>enviar o relatório diário de intimações por WhatsApp para a Dra. Kariny.</li></ul>
<p>Por padrão não altera dados. Sugerir prazos e distribuir tarefas só funcionam se você ligar "Permitir ações" em API Hub → MCP, e a distribuição sempre pede autorização antes. Nunca envia mensagens a clientes. Você pode revogar quando quiser.</p>
<div class="row"><button id="deny" type="button">Cancelar</button><button class="primary" id="approve" type="button">Autorizar</button></div></section>
<p class="err" id="err"></p></main>
<script nonce="${nonce}">
const P=${payload};
document.getElementById("app").textContent=P.clientName;
try{document.getElementById("host").textContent=new URL(P.redirectUri).host}catch(e){}
const $=(id)=>document.getElementById(id), err=(m)=>{$("err").textContent=m||""};
async function status(){const r=await fetch("/api/auth/status",{credentials:"same-origin"});return r.ok?r.json():{}}
async function show(){const s=await status();if(s.user){$("login").classList.add("hidden");$("consent").classList.remove("hidden");$("who").textContent=s.user.name+" ("+s.user.email+")"}else{$("consent").classList.add("hidden");$("login").classList.remove("hidden")}}
$("signin").onclick=async()=>{err("");$("signin").disabled=true;try{const r=await fetch("/api/auth/login",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("email").value,password:$("password").value})});if(!r.ok){const j=await r.json().catch(()=>({}));err(j.error||"E-mail ou senha inválidos.")}else{$("password").value="";await show()}}catch(e){err("Falha de rede.")}$("signin").disabled=false};
$("approve").onclick=async()=>{err("");$("approve").disabled=true;try{const r=await fetch("/oauth/authorize/approve",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({client_id:P.clientId,redirect_uri:P.redirectUri,state:P.state,code_challenge:P.codeChallenge})});const j=await r.json().catch(()=>({}));if(r.ok&&j.redirect){location.assign(j.redirect)}else{err(j.error||"Não foi possível autorizar.");$("approve").disabled=false}}catch(e){err("Falha de rede.");$("approve").disabled=false}};
$("deny").onclick=()=>{const u=new URL(P.redirectUri);u.searchParams.set("error","access_denied");if(P.state)u.searchParams.set("state",P.state);location.assign(u.toString())};
show();
</script></body></html>`;
  return htmlResponse(html, nonce);
}

export async function approveAuthorization(request: Request, env: AppEnv): Promise<Response> {
  const origin = appOrigin(env, request);
  const requestOrigin = request.headers.get("Origin");
  if (requestOrigin && requestOrigin !== origin) throw new HttpError("Origem não permitida.", 403);
  if (!(request.headers.get("Content-Type") ?? "").includes("application/json")) throw new HttpError("Requisição inválida.", 415);
  const user = await currentUser(request, env);
  if (!user) throw new HttpError("Entre no CRM para autorizar.", 401);
  if (await isMaintenanceActive(env) && user.role !== "admin") throw new HttpError("O sistema está em manutenção.", 503);
  const input = await request.json<{ client_id?: unknown; redirect_uri?: unknown; state?: unknown; code_challenge?: unknown }>().catch(() => ({} as Record<string, unknown>));
  const client = await loadClient(env, typeof input.client_id === "string" ? input.client_id : null);
  const redirectUri = typeof input.redirect_uri === "string" ? input.redirect_uri : "";
  const challenge = typeof input.code_challenge === "string" ? input.code_challenge : "";
  if (!client || !redirectUriMatches(client.redirectUris, redirectUri)) throw new HttpError("Aplicativo ou retorno inválido.", 400);
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) throw new HttpError("Proteção PKCE inválida.", 400);
  const state = typeof input.state === "string" ? input.state.slice(0, 500) : null;
  const code = randomToken("mc_", 32);
  await env.DB.prepare("INSERT INTO mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(await sha256Hex(code), client.clientId, user.id, redirectUri, challenge, MCP_SCOPE, new Date(Date.now() + CODE_TTL_MS).toISOString()).run();
  await env.DB.prepare("DELETE FROM mcp_oauth_codes WHERE expires_at < ?1").bind(new Date(Date.now() - 86_400_000).toISOString()).run();
  const target = new URL(redirectUri);
  target.searchParams.set("code", code);
  if (state) target.searchParams.set("state", state);
  return jsonResponse({ redirect: target.toString() });
}

// ---------------------------------------------------------------- token

async function pkceMatches(verifier: string, challenge: string): Promise<boolean> {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest)) === challenge;
}

async function issueTokens(env: AppEnv, grantId: string): Promise<{ access: string; refresh: string }> {
  const access = randomToken("mat_");
  const refresh = randomToken("mrt_");
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO mcp_tokens (id, grant_id, token_hash, kind, expires_at) VALUES (?1, ?2, ?3, 'access', ?4)").bind(crypto.randomUUID(), grantId, await sha256Hex(access), new Date(now + ACCESS_TOKEN_TTL_MS).toISOString()),
    env.DB.prepare("INSERT INTO mcp_tokens (id, grant_id, token_hash, kind, expires_at) VALUES (?1, ?2, ?3, 'refresh', ?4)").bind(crypto.randomUUID(), grantId, await sha256Hex(refresh), new Date(now + REFRESH_TOKEN_TTL_MS).toISOString()),
  ]);
  return { access, refresh };
}

function tokenResponse(tokens: { access: string; refresh: string }): Response {
  return jsonResponse({ access_token: tokens.access, token_type: "Bearer", expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000), refresh_token: tokens.refresh, scope: MCP_SCOPE });
}

export async function tokenEndpoint(request: Request, env: AppEnv): Promise<Response> {
  const form = new URLSearchParams(await request.text());
  const grantType = form.get("grant_type");
  const now = new Date().toISOString();
  if (grantType === "authorization_code") {
    const code = form.get("code") ?? "";
    const row = await env.DB.prepare("SELECT code_hash AS hash, client_id AS clientId, user_id AS userId, redirect_uri AS redirectUri, code_challenge AS challenge FROM mcp_oauth_codes WHERE code_hash = ?1 AND used_at IS NULL AND expires_at > ?2")
      .bind(await sha256Hex(code), now).first<{ hash: string; clientId: string; userId: string; redirectUri: string; challenge: string }>();
    if (!row) return oauthError("invalid_grant", "Código inválido, expirado ou já usado.");
    // Uso único: marca antes de qualquer outra verificação para impedir repetição do mesmo código.
    const claimed = await env.DB.prepare("UPDATE mcp_oauth_codes SET used_at = ?1 WHERE code_hash = ?2 AND used_at IS NULL").bind(now, row.hash).run();
    if (!Number(claimed.meta?.changes ?? 0)) return oauthError("invalid_grant", "Código já usado.");
    if (form.get("client_id") !== row.clientId) return oauthError("invalid_client", "client_id não confere.", 401);
    if (form.get("redirect_uri") !== row.redirectUri) return oauthError("invalid_grant", "redirect_uri não confere.");
    if (!(await pkceMatches(form.get("code_verifier") ?? "", row.challenge))) return oauthError("invalid_grant", "Verificação PKCE falhou.");
    const client = await loadClient(env, row.clientId);
    if (!client) return oauthError("invalid_client", "Aplicativo removido.", 401);
    const grantId = crypto.randomUUID();
    // Reconectar o mesmo aplicativo não pode zerar a permissão que o usuário já deu: herda "Permitir ações" de outra conexão ATIVA do mesmo usuário e aplicativo.
    const inherited = await env.DB.prepare("SELECT 1 AS ok FROM mcp_grants WHERE user_id = ?1 AND client_name = ?2 AND allow_actions = 1 AND revoked_at IS NULL LIMIT 1").bind(row.userId, client.name).first<{ ok: number }>();
    await env.DB.prepare("INSERT INTO mcp_grants (id, user_id, client_id, client_name, scope, allow_actions) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(grantId, row.userId, row.clientId, client.name, MCP_SCOPE, inherited ? 1 : 0).run();
    return tokenResponse(await issueTokens(env, grantId));
  }
  if (grantType === "refresh_token") {
    const refresh = form.get("refresh_token") ?? "";
    const row = await env.DB.prepare(`SELECT t.id, t.grant_id AS grantId, t.used_at AS usedAt, g.client_id AS clientId FROM mcp_tokens t JOIN mcp_grants g ON g.id = t.grant_id
      WHERE t.token_hash = ?1 AND t.kind = 'refresh' AND t.expires_at > ?2 AND g.revoked_at IS NULL`).bind(await sha256Hex(refresh), now).first<{ id: string; grantId: string; usedAt: string | null; clientId: string }>();
    if (!row) return oauthError("invalid_grant", "Token de renovação inválido ou expirado.");
    if (row.usedAt) {
      // Refresh já usado sendo apresentado de novo = possível vazamento: derruba a conexão inteira.
      await env.DB.prepare("UPDATE mcp_grants SET revoked_at = ?1 WHERE id = ?2").bind(now, row.grantId).run();
      return oauthError("invalid_grant", "Token de renovação reutilizado; a conexão foi revogada por segurança.");
    }
    if (form.get("client_id") && form.get("client_id") !== row.clientId) return oauthError("invalid_client", "client_id não confere.", 401);
    // Rotação: cada refresh token vale uma vez. Reuso = suspeita de vazamento, derruba a conexão.
    const claimed = await env.DB.prepare("UPDATE mcp_tokens SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL").bind(now, row.id).run();
    if (!Number(claimed.meta?.changes ?? 0)) {
      await env.DB.prepare("UPDATE mcp_grants SET revoked_at = ?1 WHERE id = ?2").bind(now, row.grantId).run();
      return oauthError("invalid_grant", "Token de renovação reutilizado; a conexão foi revogada por segurança.");
    }
    return tokenResponse(await issueTokens(env, row.grantId));
  }
  return oauthError("unsupported_grant_type", "Use authorization_code ou refresh_token.");
}

export async function revokeEndpoint(request: Request, env: AppEnv): Promise<Response> {
  const form = new URLSearchParams(await request.text());
  const token = form.get("token") ?? "";
  if (token) {
    const row = await env.DB.prepare("SELECT grant_id AS grantId FROM mcp_tokens WHERE token_hash = ?1").bind(await sha256Hex(token)).first<{ grantId: string }>();
    if (row) await env.DB.prepare("UPDATE mcp_grants SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL").bind(new Date().toISOString(), row.grantId).run();
  }
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}

// ---------------------------------------------------------------- autenticação das chamadas /mcp

export interface McpPrincipal { user: SessionUser; grantId: string; clientName: string; allowActions: boolean }

export function unauthorizedResponse(env: AppEnv, request: Request, description = "Autenticação necessária."): Response {
  const origin = appOrigin(env, request);
  return new Response(JSON.stringify({ error: "unauthorized", error_description: description }), { status: 401, headers: {
    "Content-Type": "application/json; charset=utf-8",
    "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", error="invalid_token", error_description="${description}"`,
  } });
}

export async function authenticateMcp(request: Request, env: AppEnv): Promise<McpPrincipal | null> {
  const header = request.headers.get("Authorization") ?? "";
  const match = header.match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;
  const now = new Date().toISOString();
  const row = await env.DB.prepare(`SELECT g.id AS grantId, g.user_id AS userId, g.client_name AS clientName, g.allow_actions AS allowActions FROM mcp_tokens t JOIN mcp_grants g ON g.id = t.grant_id
    WHERE t.token_hash = ?1 AND t.kind = 'access' AND t.expires_at > ?2 AND g.revoked_at IS NULL`).bind(await sha256Hex(match[1]), now).first<{ grantId: string; userId: string; clientName: string; allowActions: number }>();
  if (!row) return null;
  const user = await loadSessionUserById(env, row.userId);
  if (!user) return null;
  if (await isMaintenanceActive(env) && user.role !== "admin") return null;
  void env.DB.prepare("UPDATE mcp_grants SET last_used_at = ?1 WHERE id = ?2").bind(now, row.grantId).run().catch(() => undefined);
  return { user, grantId: row.grantId, clientName: row.clientName, allowActions: Boolean(row.allowActions) };
}

// ---------------------------------------------------------------- gerenciamento pela tela (usuário logado no CRM)

export interface McpConnection { id: string; userId: string; userName: string; clientName: string; createdAt: string; lastUsedAt: string | null; allowActions: boolean; mine: boolean }

export async function listMcpConnections(env: AppEnv, user: SessionUser): Promise<McpConnection[]> {
  const scope = user.role === "admin" ? "" : "AND g.user_id = ?1";
  const statement = env.DB.prepare(`SELECT g.id, g.user_id AS userId, u.name AS userName, g.client_name AS clientName, g.created_at AS createdAt, g.last_used_at AS lastUsedAt, g.allow_actions AS allowActions
    FROM mcp_grants g JOIN users u ON u.id = g.user_id WHERE g.revoked_at IS NULL ${scope} ORDER BY g.created_at DESC LIMIT 100`);
  const result = user.role === "admin" ? await statement.all<Omit<McpConnection, "mine" | "allowActions"> & { allowActions: number }>() : await statement.bind(user.id).all<Omit<McpConnection, "mine" | "allowActions"> & { allowActions: number }>();
  return (result.results ?? []).map((row) => ({ ...row, allowActions: Boolean(row.allowActions), mine: row.userId === user.id }));
}

/** Liga/desliga as AÇÕES (sugerir prazo, distribuir tarefas, avisar equipe) de uma conexão. Só o dono da conexão ou um administrador. */
export async function setMcpConnectionActions(env: AppEnv, user: SessionUser, grantId: string, allow: boolean): Promise<void> {
  const grant = await env.DB.prepare("SELECT user_id AS userId FROM mcp_grants WHERE id = ?1 AND revoked_at IS NULL").bind(grantId).first<{ userId: string }>();
  if (!grant) throw new HttpError("Conexão não encontrada.", 404);
  if (grant.userId !== user.id && user.role !== "admin") throw new HttpError("Você só pode alterar as suas próprias conexões.", 403);
  await env.DB.prepare("UPDATE mcp_grants SET allow_actions = ?1 WHERE id = ?2").bind(allow ? 1 : 0, grantId).run();
  await audit(env, user, allow ? "mcp.actions.enabled" : "mcp.actions.disabled", "mcp_grant", grantId, { owner: grant.userId });
}

export async function revokeMcpConnection(env: AppEnv, user: SessionUser, grantId: string): Promise<void> {
  const grant = await env.DB.prepare("SELECT user_id AS userId FROM mcp_grants WHERE id = ?1 AND revoked_at IS NULL").bind(grantId).first<{ userId: string }>();
  if (!grant) throw new HttpError("Conexão não encontrada.", 404);
  if (grant.userId !== user.id && user.role !== "admin") throw new HttpError("Você só pode revogar as suas próprias conexões.", 403);
  await env.DB.prepare("UPDATE mcp_grants SET revoked_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), grantId).run();
}

