import { parseApiHubModules } from "../shared/api-hub-modules";
import { HttpError, cleanText, readJson } from "./http";
import { getApiHubSecret } from "./api-hub-secrets";
import { getMaintenanceState, isMaintenanceActive } from "./maintenance";
import { assertNotLimited, clearHits, clientIp, recordFailure } from "./rate-limit";
import type { AppEnv, Permissions, SessionUser } from "./types";

const encoder = new TextEncoder();
const SESSION_COOKIE = "karrer_session";
/** Sessão deslizante: vale 30 dias SEM uso e é renovada a cada uso (o sistema é usado todo dia e não pode derrubar ninguém no meio do trabalho). */
export const SESSION_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
/** Renova no máximo a cada 6 h por sessão (evita uma escrita no banco por requisição). */
const SESSION_RENEW_AFTER_MS = 6 * 60 * 60 * 1000;
/** O cookie vive bem mais que a sessão; quem manda é o expires_at do banco, que o servidor renova. */
const SESSION_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;
const ITERATIONS = 100_000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAILURES_PER_EMAIL = 5;
const LOGIN_FAILURES_PER_IP = 40;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64ToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

export async function digest(value: string): Promise<string> {
  return bytesToBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

export async function safeEqual(left: string, right: string): Promise<boolean> {
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  const leftBytes = new Uint8Array(leftHash);
  const rightBytes = new Uint8Array(rightHash);
  let difference = leftBytes.length ^ rightBytes.length;
  const length = Math.max(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return difference === 0;
}

async function passwordHash(password: string, salt: Uint8Array, iterations = ITERATIONS): Promise<string> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, material, 256);
  return bytesToBase64(new Uint8Array(bits));
}

type UserRow = Omit<SessionUser, "permissions" | "avatarUrl" | "isOwner"> & {
  isOwner?: number | null;
  avatarKey: string | null;
  canChat: number;
  canLeads: number;
  canClients: number;
  canPublications: number;
  canSettings: number;
  canAgenda: number;
  canTasks: number;
  canProcesses: number;
  canLegal: number;
  canAccessory: number;
  canDrive: number;
  canContracts?: number;
  canControladoria?: number;
  canAgents?: number;
  canPublicationsAll?: number;
  apiHubModules?: string | null;
};

function sessionUser(row: UserRow): SessionUser {
  // Master (administrador principal) tem tudo; o Mestre (role admin) segue os interruptores que o Master liberar.
  const elevated = Boolean(row.isOwner);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarUrl: row.avatarKey ? "/api/account/avatar" : null,
    professionalRole: row.professionalRole,
    isOwner: Boolean(row.isOwner),
    publicationsAll: Boolean(row.isOwner) || Boolean(row.canPublicationsAll),
    apiHubModules: parseApiHubModules(row.apiHubModules),
    permissions: {
      chat: elevated || Boolean(row.canChat),
      leads: elevated || Boolean(row.canLeads),
      clients: elevated || Boolean(row.canClients),
      publications: elevated || Boolean(row.canPublications),
      settings: elevated,
      agenda: elevated || Boolean(row.canAgenda),
      tasks: elevated || Boolean(row.canTasks),
      processes: elevated || Boolean(row.canProcesses),
      legal: elevated || Boolean(row.canLegal),
      accessory: elevated || Boolean(row.canAccessory),
      drive: elevated || Boolean(row.canDrive),
      contracts: elevated || Boolean(row.canContracts),
      controladoria: elevated || Boolean(row.canControladoria),
      agents: elevated || Boolean(row.canAgents),
    },
  };
}

export async function passwordRecord(passwordValue: unknown): Promise<{ hash: string; salt: string; iterations: number }> {
  const password = cleanText(passwordValue, 256, true)!;
  if (password.length < 10) throw new HttpError("A senha deve ter pelo menos 10 caracteres.", 422);
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  return { hash: await passwordHash(password, saltBytes), salt: bytesToBase64(saltBytes), iterations: ITERATIONS };
}

export function cookieValue(request: Request, name: string): string | null {
  const cookies = request.headers.get("cookie") ?? "";
  for (const part of cookies.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
}

export async function currentUser(request: Request, env: AppEnv): Promise<SessionUser | null> {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await env.DB.prepare(`
    SELECT u.id, u.name, u.email, u.role, u.avatar_key AS avatarKey, u.professional_role AS professionalRole, u.can_chat AS canChat, u.can_leads AS canLeads,
      u.can_clients AS canClients, u.can_publications AS canPublications, u.can_settings AS canSettings,
      u.can_agenda AS canAgenda, u.can_tasks AS canTasks, u.can_processes AS canProcesses, u.can_legal AS canLegal, u.can_accessory AS canAccessory, u.can_drive AS canDrive, u.can_contracts AS canContracts, u.can_controladoria AS canControladoria, u.can_agents AS canAgents, u.can_publications_all AS canPublicationsAll, u.api_hub_modules AS apiHubModules, u.is_owner AS isOwner,
      s.expires_at AS sessionExpiresAt
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND u.active = 1 AND u.email_verified = 1
  `).bind(tokenHash, new Date().toISOString()).first<UserRow & { sessionExpiresAt?: string }>();
  if (!row) return null;
  // Sessão deslizante: quem está usando o sistema não é derrubado. Falha na renovação nunca impede a requisição.
  const remaining = Date.parse(row.sessionExpiresAt ?? "") - Date.now();
  if (Number.isFinite(remaining) && remaining < SESSION_IDLE_MS - SESSION_RENEW_AFTER_MS) {
    await env.DB.prepare("UPDATE sessions SET expires_at = ?1, last_seen_at = ?2 WHERE token_hash = ?3")
      .bind(new Date(Date.now() + SESSION_IDLE_MS).toISOString(), new Date().toISOString(), tokenHash).run().catch(() => undefined);
  }
  return sessionUser(row);
}

/** Carrega o usuário ativo pelo id (usado pelo MCP: o token identifica a pessoa, as permissões são sempre as atuais). */
export async function loadSessionUserById(env: AppEnv, userId: string): Promise<SessionUser | null> {
  const row = await env.DB.prepare(`
    SELECT u.id, u.name, u.email, u.role, u.avatar_key AS avatarKey, u.professional_role AS professionalRole, u.can_chat AS canChat, u.can_leads AS canLeads,
      u.can_clients AS canClients, u.can_publications AS canPublications, u.can_settings AS canSettings,
      u.can_agenda AS canAgenda, u.can_tasks AS canTasks, u.can_processes AS canProcesses, u.can_legal AS canLegal, u.can_accessory AS canAccessory, u.can_drive AS canDrive, u.can_contracts AS canContracts, u.can_controladoria AS canControladoria, u.can_agents AS canAgents, u.can_publications_all AS canPublicationsAll, u.api_hub_modules AS apiHubModules, u.is_owner AS isOwner
    FROM users u WHERE u.id = ?1 AND u.active = 1 AND u.email_verified = 1
  `).bind(userId).first<UserRow>();
  return row ? sessionUser(row) : null;
}

export async function requireUser(request: Request, env: AppEnv): Promise<SessionUser> {
  const user = await currentUser(request, env);
  if (!user) throw new HttpError("Sessão expirada. Entre novamente.", 401);
  if (await isMaintenanceActive(env) && user.role !== "admin") {
    throw new HttpError("O sistema está em manutenção. Apenas o administrador mestre pode acessar.", 503);
  }
  return user;
}

export function requirePermission(user: SessionUser, permission: keyof Permissions): void {
  if (!user.permissions[permission]) throw new HttpError("Você não tem acesso a esta área.", 403);
}

export function requireAnyPermission(user: SessionUser, permissions: Array<keyof Permissions>): void {
  if (!permissions.some((permission) => user.permissions[permission])) throw new HttpError("Você não tem acesso a esta área.", 403);
}

export function requireAdmin(user: SessionUser): void {
  if (user.role !== "admin") throw new HttpError("Acesso exclusivo do administrador.", 403);
}

/** Só o administrador principal (o "mestre master"): Configurações, Atividade da equipe e o API Hub completo. Nem outro administrador passa. */
export function requireOwner(user: SessionUser): void {
  if (!user.isOwner) throw new HttpError("Acesso exclusivo do administrador principal.", 403);
}

export function requireSettings(user: SessionUser): void {
  requireOwner(user);
}

/** Quem pode ver e reconectar os números (QR Code) quando uma instância cai: a equipe que usa o atendimento. */
export function requireConnectionHelper(user: SessionUser): void {
  requireApiHubModule(user, "conexoes", "instancias");
}

/** API Hub por módulo: o principal passa sempre; os demais só nos módulos que ele liberou. */
export function requireApiHubModule(user: SessionUser, ...modules: string[]): void {
  if (user.isOwner) return;
  if (modules.some((module) => user.apiHubModules?.includes(module))) return;
  throw new HttpError("Você não tem acesso a esta parte do API Hub. Peça ao administrador principal.", 403);
}

async function createSession(userId: string, env: AppEnv): Promise<{ cookie: string }> {
  const token = bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await digest(token);
  const sessionId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const expires = new Date(Date.now() + SESSION_IDLE_MS).toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(sessionId, userId, tokenHash, expires, startedAt),
    env.DB.prepare("INSERT INTO user_login_sessions (id, user_id, started_at, last_seen_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(sessionId, userId, startedAt, startedAt),
  ]);
  return { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_COOKIE_MAX_AGE}` };
}

export async function authStatus(request: Request, env: AppEnv) {
  const token = cookieValue(request, SESSION_COOKIE);
  const tokenHash = token ? await digest(token) : null;
  const row = await env.DB.prepare(`
    SELECT account.userCount,
      u.id, u.name, u.email, u.role, u.avatar_key AS avatarKey, u.professional_role AS professionalRole,
      u.can_chat AS canChat, u.can_leads AS canLeads, u.can_clients AS canClients, u.can_publications AS canPublications, u.can_settings AS canSettings,
      u.can_agenda AS canAgenda, u.can_tasks AS canTasks, u.can_processes AS canProcesses, u.can_legal AS canLegal, u.can_accessory AS canAccessory, u.can_drive AS canDrive, u.can_contracts AS canContracts, u.can_controladoria AS canControladoria, u.can_agents AS canAgents, u.can_publications_all AS canPublicationsAll, u.api_hub_modules AS apiHubModules, u.is_owner AS isOwner
    FROM (SELECT COUNT(*) AS userCount FROM users) account
    LEFT JOIN sessions s ON s.token_hash = ?1 AND s.expires_at > ?2
    LEFT JOIN users u ON u.id = s.user_id AND u.active = 1 AND u.email_verified = 1
  `).bind(tokenHash, new Date().toISOString()).first<{
    userCount: number;
    id: string | null;
    name: string | null;
    email: string | null;
    role: SessionUser["role"] | null;
    avatarKey: string | null;
    professionalRole: string | null;
    canChat: number | null;
    canLeads: number | null;
    canClients: number | null;
    canPublications: number | null;
    canSettings: number | null;
    canAgenda: number | null;
    canTasks: number | null;
    canProcesses: number | null;
    canLegal: number | null;
    canAccessory: number | null;
    canDrive: number | null;
    isOwner: number | null;
  }>();
  const current = row?.id ? sessionUser({
    id: row.id,
    name: row.name!,
    email: row.email!,
    role: row.role!,
    avatarKey: row.avatarKey,
    professionalRole: row.professionalRole,
    canChat: row.canChat ?? 0,
    canLeads: row.canLeads ?? 0,
    canClients: row.canClients ?? 0,
    canPublications: row.canPublications ?? 0,
    canSettings: row.canSettings ?? 0,
    canAgenda: row.canAgenda ?? 0,
    canTasks: row.canTasks ?? 0,
    canProcesses: row.canProcesses ?? 0,
    canLegal: row.canLegal ?? 0,
    canAccessory: row.canAccessory ?? 0,
    canDrive: row.canDrive ?? 0,
    isOwner: row.isOwner ?? 0,
  }) : null;
  const [maintenance, googleClientId, googleClientSecret, googleRefreshToken, googleServiceEmail, googlePrivateKey, googleFolderId] = await Promise.all([
    getMaintenanceState(env),
    getApiHubSecret(env, "GOOGLE_OAUTH_CLIENT_ID"),
    getApiHubSecret(env, "GOOGLE_OAUTH_CLIENT_SECRET"),
    getApiHubSecret(env, "GOOGLE_OAUTH_REFRESH_TOKEN"),
    getApiHubSecret(env, "GOOGLE_SERVICE_ACCOUNT_EMAIL"),
    getApiHubSecret(env, "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY"),
    getApiHubSecret(env, "GOOGLE_DRIVE_FOLDER_ID"),
  ]);
  return {
    setupRequired: Number(row?.userCount ?? 0) === 0,
    maintenance: { active: maintenance.active },
    user: current && (!maintenance.active || current.role === "admin") ? current : null,
    features: { googleDrive: Boolean(
      googleClientId && googleClientSecret && googleRefreshToken
        || googleServiceEmail && googlePrivateKey && googleFolderId,
    ) },
  };
}

export async function bootstrap(request: Request, env: AppEnv): Promise<{ user: SessionUser; cookie: string }> {
  const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM users").first<{ total: number }>();
  const bootstrapToken = await getApiHubSecret(env, "BOOTSTRAP_ADMIN_TOKEN");
  if (Number(count?.total ?? 0) > 0) throw new HttpError("A configuração inicial já foi concluída.", 409);
  if (!bootstrapToken) throw new HttpError("BOOTSTRAP_ADMIN_TOKEN não configurado no Worker.", 503);
  const input = await readJson<{ name?: unknown; email?: unknown; password?: unknown; bootstrapToken?: unknown }>(request);
  const supplied = cleanText(input.bootstrapToken, 256, true)!;
  if (!(await safeEqual(supplied, bootstrapToken))) throw new HttpError("Código de inicialização inválido.", 403);
  const name = cleanText(input.name, 120, true)!;
  const email = cleanText(input.email, 180, true)!.toLowerCase();
  const password = await passwordRecord(input.password);
  const user: SessionUser = { id: crypto.randomUUID(), name, email, role: "admin", avatarUrl: null, professionalRole: "Administrador", isOwner: true, permissions: { chat: true, leads: true, clients: true, publications: true, settings: true, agenda: true, tasks: true, processes: true, legal: true, accessory: true, drive: true, contracts: true, controladoria: true, agents: true } };
  await env.DB.prepare(`INSERT INTO users
    (id, name, email, password_hash, password_salt, password_iterations, role, can_chat, can_leads, can_clients, can_publications, can_settings, can_agenda, can_tasks, can_processes, can_legal, can_accessory, can_drive, can_contracts, can_controladoria, can_agents, email_verified, is_owner)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'admin', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1)`)
    .bind(user.id, user.name, user.email, password.hash, password.salt, password.iterations).run();
  const session = await createSession(user.id, env);
  return { user, cookie: session.cookie };
}

export async function login(request: Request, env: AppEnv): Promise<{ user: SessionUser; cookie: string }> {
  const input = await readJson<{ email?: unknown; password?: unknown }>(request);
  const email = cleanText(input.email, 180, true)!.toLowerCase();
  const password = cleanText(input.password, 256, true)!;
  // Anti força bruta: 5 erros por e-mail e 40 por IP em 15 minutos bloqueiam novas tentativas até a janela vencer.
  const emailKey = `login:${email}`;
  const ipKey = `login-ip:${clientIp(request)}`;
  await assertNotLimited(env, emailKey, LOGIN_FAILURES_PER_EMAIL, LOGIN_WINDOW_MS);
  await assertNotLimited(env, ipKey, LOGIN_FAILURES_PER_IP, LOGIN_WINDOW_MS);
  const rejectLogin = async (): Promise<never> => {
    await recordFailure(env, emailKey, LOGIN_WINDOW_MS);
    await recordFailure(env, ipKey, LOGIN_WINDOW_MS);
    throw new HttpError("E-mail ou senha inválidos.", 401);
  };
  const row = await env.DB.prepare(`SELECT id, name, email, role, avatar_key AS avatarKey, professional_role AS professionalRole, password_hash, password_salt, password_iterations,
    can_chat AS canChat, can_leads AS canLeads, can_clients AS canClients, can_publications AS canPublications, can_settings AS canSettings,
    can_agenda AS canAgenda, can_tasks AS canTasks, can_processes AS canProcesses, can_legal AS canLegal, can_accessory AS canAccessory, can_drive AS canDrive, can_contracts AS canContracts, can_controladoria AS canControladoria, can_agents AS canAgents, can_publications_all AS canPublicationsAll, api_hub_modules AS apiHubModules, is_owner AS isOwner
    FROM users WHERE email = ?1 AND active = 1 AND email_verified = 1`)
    .bind(email).first<UserRow & { password_hash: string; password_salt: string; password_iterations: number }>();
  if (!row) {
    // Gasta o mesmo tempo de uma conferência real, para o tempo de resposta não revelar se o e-mail existe.
    await passwordHash(password, new Uint8Array(16), ITERATIONS);
    return rejectLogin();
  }
  const computed = await passwordHash(password, base64ToBytes(row.password_salt), row.password_iterations);
  if (!(await safeEqual(computed, row.password_hash))) return rejectLogin();
  await clearHits(env, emailKey);
  const user = sessionUser(row);
  if (await isMaintenanceActive(env) && user.role !== "admin") {
    throw new HttpError("O sistema está em manutenção. Apenas o administrador mestre pode acessar.", 503);
  }
  const session = await createSession(user.id, env);
  return { user, cookie: session.cookie };
}

export async function logout(request: Request, env: AppEnv): Promise<string> {
  const token = cookieValue(request, SESSION_COOKIE);
  if (token) {
    const tokenHash = await digest(token);
    const session = await env.DB.prepare("SELECT id FROM sessions WHERE token_hash = ?1").bind(tokenHash).first<{ id: string }>();
    const now = new Date().toISOString();
    if (session) {
      await env.DB.batch([
        env.DB.prepare("UPDATE user_page_visits SET ended_at = ?1, last_seen_at = ?1 WHERE session_id = ?2 AND ended_at IS NULL").bind(now, session.id),
        env.DB.prepare("UPDATE user_login_sessions SET ended_at = ?1, last_seen_at = ?1 WHERE id = ?2").bind(now, session.id),
        env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(tokenHash),
      ]);
    }
  }
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function changePassword(request: Request, env: AppEnv, user: SessionUser): Promise<void> {
  const input = await readJson<{ currentPassword?: unknown; newPassword?: unknown }>(request);
  const currentPassword = cleanText(input.currentPassword, 256, true)!;
  const row = await env.DB.prepare("SELECT password_hash, password_salt, password_iterations FROM users WHERE id = ?1")
    .bind(user.id).first<{ password_hash: string; password_salt: string; password_iterations: number }>();
  if (!row) throw new HttpError("Usuário não encontrado.", 404);
  const computed = await passwordHash(currentPassword, base64ToBytes(row.password_salt), row.password_iterations);
  if (!(await safeEqual(computed, row.password_hash))) throw new HttpError("Senha atual incorreta.", 401);
  const next = await passwordRecord(input.newPassword);
  const currentToken = cookieValue(request, SESSION_COOKIE);
  const statements = [
    env.DB.prepare("UPDATE users SET password_hash = ?1, password_salt = ?2, password_iterations = ?3, updated_at = ?4 WHERE id = ?5")
      .bind(next.hash, next.salt, next.iterations, new Date().toISOString(), user.id),
  ];
  if (currentToken) {
    statements.push(env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1 AND token_hash <> ?2").bind(user.id, await digest(currentToken)));
  }
  // Conexões do Claude/Codex (MCP) também caem: quem trocou a senha por suspeita não pode ficar com acesso por esse caminho.
  statements.push(env.DB.prepare("UPDATE mcp_grants SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL").bind(new Date().toISOString(), user.id));
  await env.DB.batch(statements);
}

export async function resetPassword(request: Request, env: AppEnv): Promise<void> {
  const input = await readJson<{ token?: unknown; password?: unknown }>(request);
  const token = cleanText(input.token, 256, true)!;
  const row = await env.DB.prepare(`SELECT id, user_id AS userId FROM password_reset_tokens
    WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > ?2`)
    .bind(await digest(token), new Date().toISOString()).first<{ id: string; userId: string }>();
  if (!row) throw new HttpError("Link inválido ou expirado.", 422);
  const password = await passwordRecord(input.password);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET password_hash = ?1, password_salt = ?2, password_iterations = ?3, updated_at = ?4 WHERE id = ?5")
      .bind(password.hash, password.salt, password.iterations, now, row.userId),
    env.DB.prepare("UPDATE password_reset_tokens SET used_at = ?1 WHERE id = ?2").bind(now, row.id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(row.userId),
    env.DB.prepare("UPDATE mcp_grants SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL").bind(now, row.userId),
  ]);
}

export async function activateUser(request: Request, env: AppEnv): Promise<void> {
  const input = await readJson<{ email?: unknown; code?: unknown; password?: unknown }>(request);
  const email = cleanText(input.email, 180, true)!.toLowerCase();
  const code = cleanText(input.code, 6, true)!;
  if (!/^\d{6}$/.test(code)) throw new HttpError("Informe o código de 6 dígitos.", 422);
  const row = await env.DB.prepare(`SELECT c.id, c.user_id AS userId, c.code_hash AS codeHash, c.attempts,
      u.registration_source AS registrationSource
    FROM user_access_codes c JOIN users u ON u.id = c.user_id
    WHERE u.email = ?1 AND u.email_verified = 0 AND c.used_at IS NULL AND c.expires_at > ?2
    ORDER BY c.created_at DESC LIMIT 1`)
    .bind(email, new Date().toISOString()).first<{ id: string; userId: string; codeHash: string; attempts: number; registrationSource: "admin" | "self" }>();
  if (!row || row.attempts >= 5) throw new HttpError("Código inválido ou expirado.", 422);
  if (!(await safeEqual(await digest(code), row.codeHash))) {
    await env.DB.prepare("UPDATE user_access_codes SET attempts = attempts + 1 WHERE id = ?1").bind(row.id).run();
    throw new HttpError("Código inválido ou expirado.", 422);
  }
  const now = new Date().toISOString();
  const userUpdate = row.registrationSource === "admin"
    ? await passwordRecord(input.password)
    : null;
  await env.DB.batch([
    userUpdate
      ? env.DB.prepare(`UPDATE users SET password_hash = ?1, password_salt = ?2, password_iterations = ?3,
          email_verified = 1, active = 1, updated_at = ?4 WHERE id = ?5`)
        .bind(userUpdate.hash, userUpdate.salt, userUpdate.iterations, now, row.userId)
      : env.DB.prepare("UPDATE users SET email_verified = 1, active = 1, updated_at = ?1 WHERE id = ?2").bind(now, row.userId),
    env.DB.prepare("UPDATE user_access_codes SET used_at = ?1 WHERE id = ?2").bind(now, row.id),
  ]);
}

export async function touchPresence(request: Request, env: AppEnv, user: SessionUser): Promise<void> {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return;
  await env.DB.prepare("UPDATE sessions SET last_seen_at = ?1 WHERE user_id = ?2 AND token_hash = ?3")
    .bind(new Date().toISOString(), user.id, await digest(token)).run();
}

const activityPageValues = new Set(["chat", "leads", "lead", "clients", "settings", "activity"]);

export async function recordActivity(request: Request, env: AppEnv, user: SessionUser): Promise<void> {
  const input = await readJson<{ page?: unknown }>(request);
  const page = cleanText(input.page, 32, true);
  if (!page || !activityPageValues.has(page)) throw new HttpError("Página de atividade inválida.", 422);
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return;
  const tokenHash = await digest(token);
  const session = await env.DB.prepare("SELECT id FROM sessions WHERE user_id = ?1 AND token_hash = ?2 AND expires_at > ?3")
    .bind(user.id, tokenHash, new Date().toISOString()).first<{ id: string }>();
  if (!session) return;
  const now = new Date().toISOString();
  const openVisit = await env.DB.prepare("SELECT id, page_key AS pageKey FROM user_page_visits WHERE session_id = ?1 AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1")
    .bind(session.id).first<{ id: string; pageKey: string }>();
  const statements = [
    env.DB.prepare("UPDATE sessions SET last_seen_at = ?1 WHERE id = ?2").bind(now, session.id),
    env.DB.prepare("UPDATE user_login_sessions SET last_seen_at = ?1, last_page = ?2 WHERE id = ?3").bind(now, page, session.id),
  ];
  if (openVisit?.pageKey === page) {
    statements.push(env.DB.prepare("UPDATE user_page_visits SET last_seen_at = ?1 WHERE id = ?2").bind(now, openVisit.id));
  } else {
    if (openVisit) statements.push(env.DB.prepare("UPDATE user_page_visits SET ended_at = ?1, last_seen_at = ?1 WHERE id = ?2").bind(now, openVisit.id));
    statements.push(env.DB.prepare("INSERT INTO user_page_visits (id, session_id, user_id, page_key, started_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)")
      .bind(crypto.randomUUID(), session.id, user.id, page, now));
  }
  await env.DB.batch(statements);
}
