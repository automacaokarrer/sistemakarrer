import { parseApiHubModules } from "../shared/api-hub-modules";
import { manausDate } from "./publications";
import { digest, passwordRecord } from "./auth";
import { HttpError, cleanText, json, readJson } from "./http";
import { audit } from "./repository";
import { getApiHubSecret } from "./api-hub-secrets";
import type { AppEnv, Permissions, SessionUser } from "./types";

interface ManagedUserRow {
  id: string;
  name: string;
  email: string;
  role: SessionUser["role"];
  active: number;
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
  isOwner?: number | null;
  canPublicationsAll?: number;
  apiHubModules?: string | null;
  emailVerified: number;
  avatarKey: string | null;
  instagram: string | null;
  professionalRole: string | null;
  online?: number;
  lastSeenAt?: string | null;
  createdAt: string;
}

const userSelect = `SELECT id, name, email, role, active, can_chat AS canChat, can_leads AS canLeads,
  can_clients AS canClients, can_publications AS canPublications, can_settings AS canSettings,
  can_agenda AS canAgenda, can_tasks AS canTasks, can_processes AS canProcesses, can_legal AS canLegal, can_accessory AS canAccessory, can_drive AS canDrive, can_contracts AS canContracts, can_controladoria AS canControladoria, can_agents AS canAgents, can_publications_all AS canPublicationsAll, api_hub_modules AS apiHubModules, is_owner AS isOwner,
  email_verified AS emailVerified, avatar_key AS avatarKey,
  instagram, professional_role AS professionalRole, created_at AS createdAt FROM users`;

function managedUser(row: ManagedUserRow) {
  // Master tem tudo; o Mestre (role admin) mostra exatamente o que está gravado.
  const elevated = Boolean(row.isOwner);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: Boolean(row.active),
    emailVerified: Boolean(row.emailVerified),
    avatarUrl: row.avatarKey ? `/api/settings/users/${row.id}/avatar` : null,
    instagram: row.instagram,
    professionalRole: row.professionalRole,
    online: Boolean(row.online),
    lastSeenAt: row.lastSeenAt ?? null,
    createdAt: row.createdAt,
    isOwner: Boolean(row.isOwner),
    publicationsAll: elevated || Boolean(row.canPublicationsAll),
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

function permissions(value: unknown): Permissions {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    chat: input.chat === true,
    leads: input.leads === true,
    clients: input.clients === true,
    publications: input.publications === true,
    settings: false,
    agenda: input.agenda === true,
    tasks: input.tasks === true,
    processes: input.processes === true,
    legal: input.legal === true,
    accessory: input.accessory === true,
    drive: input.drive === true,
    contracts: input.contracts === true,
    controladoria: input.controladoria === true,
    agents: input.agents === true,
  };
}

function managedRole(value: unknown, fallback: SessionUser["role"]): "manager" | "attendant" {
  if (value === undefined) return fallback === "manager" ? "manager" : "attendant";
  if (value !== "manager" && value !== "attendant") throw new HttpError("Selecione uma função de acesso válida.", 422);
  return value;
}

/** Lista enxuta da equipe (só id e nome) para os seletores de responsável; não expõe e-mails nem permissões. */
export async function listTeamMembers(env: AppEnv): Promise<Response> {
  const result = await env.DB.prepare("SELECT id, name FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE").all<{ id: string; name: string }>();
  return json({ users: result.results ?? [] });
}

export async function listUsers(env: AppEnv): Promise<Response> {
  const onlineSince = new Date(Date.now() - 6 * 60 * 1000).toISOString();
  const result = await env.DB.prepare(`SELECT u.id, u.name, u.email, u.role, u.active, u.can_chat AS canChat,
    u.can_leads AS canLeads, u.can_clients AS canClients, u.can_publications AS canPublications, u.can_settings AS canSettings,
    u.can_agenda AS canAgenda, u.can_tasks AS canTasks, u.can_processes AS canProcesses, u.can_legal AS canLegal, u.can_accessory AS canAccessory, u.can_drive AS canDrive, u.can_contracts AS canContracts, u.can_controladoria AS canControladoria, u.can_agents AS canAgents, u.can_publications_all AS canPublicationsAll, u.api_hub_modules AS apiHubModules, u.is_owner AS isOwner,
    u.email_verified AS emailVerified, u.avatar_key AS avatarKey, u.instagram, u.professional_role AS professionalRole, u.created_at AS createdAt,
    MAX(s.last_seen_at) AS lastSeenAt,
    MAX(CASE WHEN s.last_seen_at > ?1 AND s.expires_at > ?2 THEN 1 ELSE 0 END) AS online
    FROM users u LEFT JOIN sessions s ON s.user_id = u.id
    GROUP BY u.id ORDER BY u.role = 'admin' DESC, u.name COLLATE NOCASE`)
    .bind(onlineSince, new Date().toISOString()).all<ManagedUserRow>();
  return json({ users: result.results.map(managedUser) });
}

export async function listChatAttendants(env: AppEnv): Promise<Response> {
  const result = await env.DB.prepare(`SELECT id, name FROM users
    WHERE active = 1 AND email_verified = 1 AND (role = 'admin' OR can_chat = 1)
    ORDER BY name COLLATE NOCASE`).all<{ id: string; name: string }>();
  return json({ attendants: result.results });
}

interface LeadAttendantRow {
  id: string; name: string; avatarKey: string | null; online: number;
  activeCount: number; waitingCount: number;
  repliedToday: number; messagesToday: number;
  lastLoginAt: string | null; lastSeenAt: string | null; lastExitAt: string | null; lastPage: string | null;
}

/**
 * Equipe da página de Leads: presença agora, produção do dia e acesso ao sistema.
 *
 * A contagem de atendimento vem de `conversation_channels`, não de `conversations`: o card da tela é por canal
 * (um por número do escritório) e só o canal tem a instância. Contar da conversa-pai fazia o selo discordar do card.
 *
 * Sobre "entrou" e "saiu": a equipe fecha a aba em vez de sair, então `ended_at` quase nunca é preenchido
 * (hoje há dezenas de sessões abertas por pessoa). Por isso devolvemos `lastSeenAt` — a última atividade de
 * verdade — e só devolvemos `lastExitAt` quando a saída é POSTERIOR à última atividade, ou seja, quando a
 * pessoa realmente saiu por último em vez de só fechar a janela. Assim a tela não afirma que alguém saiu quando
 * na verdade a sessão só ficou aberta.
 */
export async function listLeadAttendants(env: AppEnv): Promise<Response> {
  const onlineSince = new Date(Date.now() - 6 * 60 * 1000).toISOString();
  const today = manausDate(new Date());
  const result = await env.DB.prepare(`SELECT u.id, u.name, u.avatar_key AS avatarKey,
    EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id AND s.last_seen_at > ?1 AND s.expires_at > ?2) AS online,
    COALESCE(work.activeCount, 0) AS activeCount, COALESCE(work.waitingCount, 0) AS waitingCount,
    COALESCE(today.repliedToday, 0) AS repliedToday, COALESCE(today.messagesToday, 0) AS messagesToday,
    access.lastLoginAt, access.lastSeenAt, access.lastExitAt,
    (SELECT ls.last_page FROM user_login_sessions ls WHERE ls.user_id = u.id AND ls.last_page IS NOT NULL ORDER BY ls.last_seen_at DESC LIMIT 1) AS lastPage
    FROM users u LEFT JOIN (
      SELECT assignee_id,
        SUM(CASE WHEN service_status = 'in_progress' THEN 1 ELSE 0 END) AS activeCount,
        SUM(CASE WHEN service_status = 'waiting_customer' THEN 1 ELSE 0 END) AS waitingCount
      FROM conversation_channels WHERE assignee_id IS NOT NULL AND service_status IN ('in_progress', 'waiting_customer')
      GROUP BY assignee_id
    ) work ON work.assignee_id = u.id
    LEFT JOIN (
      SELECT sender_user_id, COUNT(DISTINCT conversation_id) AS repliedToday, COUNT(*) AS messagesToday
      FROM messages
      WHERE direction = 'outbound' AND sender_user_id IS NOT NULL AND status != 'failed' AND date(created_at, '-4 hours') = ?3
      GROUP BY sender_user_id
    ) today ON today.sender_user_id = u.id
    LEFT JOIN (
      SELECT user_id, MAX(started_at) AS lastLoginAt, MAX(last_seen_at) AS lastSeenAt, MAX(ended_at) AS lastExitAt
      FROM user_login_sessions GROUP BY user_id
    ) access ON access.user_id = u.id
    ORDER BY u.name COLLATE NOCASE`)
    .bind(onlineSince, new Date().toISOString(), today).all<LeadAttendantRow>();
  return json({ attendants: result.results.map((row) => ({
    id: row.id,
    name: row.name,
    avatarUrl: row.avatarKey ? `/api/settings/users/${row.id}/avatar` : null,
    online: Boolean(row.online),
    activeCount: row.activeCount,
    waitingCount: row.waitingCount,
    repliedToday: row.repliedToday,
    messagesToday: row.messagesToday,
    lastLoginAt: row.lastLoginAt,
    lastSeenAt: row.lastSeenAt,
    // Só vale como "saiu" se a saída for depois da última atividade; senão é sessão velha fechada no passado.
    lastExitAt: row.lastExitAt && (!row.lastSeenAt || row.lastExitAt >= row.lastSeenAt) ? row.lastExitAt : null,
    lastPage: row.lastPage,
  })) });
}

function normalizedInstagram(value: unknown): string {
  let profile = cleanText(value, 160, true)!;
  profile = profile.replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, "").replace(/^@/, "").split(/[/?#]/)[0];
  if (!/^[A-Za-z0-9._]{1,30}$/.test(profile)) throw new HttpError("Informe um perfil válido do Instagram.", 422);
  return `@${profile}`;
}

const professionalAccess = {
  advogado: { label: "Advogado", chat: true, leads: true, clients: true, publications: true },
  advogada: { label: "Advogada", chat: true, leads: true, clients: true, publications: true },
  estagiario: { label: "Estagiário", chat: true, leads: true, clients: false, publications: false },
  secretaria: { label: "Secretaria", chat: false, leads: true, clients: true, publications: false },
  atendente_chat: { label: "Atendente de chat", chat: true, leads: false, clients: false, publications: false },
} as const;

async function resendConfiguration(env: AppEnv): Promise<{ apiKey: string; from: string }> {
  const [apiKey, from] = await Promise.all([getApiHubSecret(env, "RESEND_API_KEY"), getApiHubSecret(env, "EMAIL_FROM")]);
  if (!apiKey || !from) throw new HttpError("Configure RESEND_API_KEY e EMAIL_FROM antes de enviar e-mails.", 503);
  return { apiKey, from };
}

function professionalRole(value: unknown) {
  const key = String(value ?? "") as keyof typeof professionalAccess;
  const access = professionalAccess[key];
  if (!access) throw new HttpError("Selecione sua função profissional.", 422);
  return access;
}

export async function registerUser(request: Request, env: AppEnv): Promise<Response> {
  await resendConfiguration(env);
  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > 4 * 1024 * 1024) throw new HttpError("O cadastro excede o limite de 4 MB.", 413);
  const form = await request.formData();
  const name = cleanText(form.get("name"), 120, true)!;
  const email = cleanText(form.get("email"), 180, true)!.toLowerCase();
  const instagram = normalizedInstagram(form.get("instagram"));
  const profession = professionalRole(form.get("professionalRole"));
  const avatar = form.get("avatar");
  if (!(avatar instanceof File) || avatar.size === 0) throw new HttpError("Selecione uma foto de perfil.", 422);
  if (avatar.size > 3 * 1024 * 1024) throw new HttpError("A foto deve ter no máximo 3 MB.", 413);
  const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
  const extension = extensions[avatar.type];
  if (!extension) throw new HttpError("Use uma foto JPG, PNG ou WebP.", 422);
  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?1 OR instagram = ?2").bind(email, instagram).first<{ id: string }>();
  if (existing) throw new HttpError("E-mail ou Instagram já cadastrado.", 409);
  const password = await passwordRecord(form.get("password"));
  const id = crypto.randomUUID();
  const avatarKey = `users/${id}/avatar.${extension}`;
  await env.MEDIA.put(avatarKey, avatar.stream(), { httpMetadata: { contentType: avatar.type } });
  try {
    await env.DB.prepare(`INSERT INTO users
      (id, name, email, password_hash, password_salt, password_iterations, role, active, email_verified,
       can_chat, can_leads, can_clients, can_publications, can_settings, avatar_key, instagram, professional_role, registration_source)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'attendant', 0, 0, ?7, ?8, ?9, ?10, 0, ?11, ?12, ?13, 'self')`)
      .bind(id, name, email, password.hash, password.salt, password.iterations, Number(profession.chat), Number(profession.leads), Number(profession.clients), Number(profession.publications), avatarKey, instagram, profession.label).run();
    await sendAccessCode(request, env, id, name, email, false);
  } catch (reason) {
    await Promise.all([
      env.DB.prepare("DELETE FROM users WHERE id = ?1").bind(id).run(),
      env.MEDIA.delete(avatarKey),
    ]);
    throw reason;
  }
  return json({ email }, { status: 201 });
}

export async function createUser(request: Request, env: AppEnv, actor: SessionUser): Promise<Response> {
  await resendConfiguration(env);
  const input = await readJson<{ name?: unknown; email?: unknown; permissions?: unknown }>(request);
  const name = cleanText(input.name, 120, true)!;
  const email = cleanText(input.email, 180, true)!.toLowerCase();
  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?1").bind(email).first<{ id: string }>();
  if (existing) throw new HttpError("Já existe um usuário com este e-mail.", 409);
  const temporarySecret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const password = await passwordRecord(temporarySecret);
  const access = permissions(input.permissions);
  const createModules = parseApiHubModules((input as { apiHubModules?: unknown }).apiHubModules);
  const createAll = (input as { publicationsAll?: unknown }).publicationsAll === true;
  const anyAccess = access.chat || access.leads || access.clients || access.publications || access.settings || access.agenda || access.tasks || access.processes || access.legal || access.accessory || access.drive || access.contracts || access.controladoria || access.agents;
  if (!anyAccess) throw new HttpError("Selecione pelo menos um acesso.", 422);
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO users
    (id, name, email, password_hash, password_salt, password_iterations, role, can_chat, can_leads, can_clients, can_publications, can_settings,
      can_agenda, can_tasks, can_processes, can_legal, can_accessory, can_drive, can_contracts, can_controladoria, can_agents, can_publications_all, api_hub_modules, email_verified)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'attendant', ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, 0)`)
    .bind(id, name, email, password.hash, password.salt, password.iterations, Number(access.chat), Number(access.leads), Number(access.clients), Number(access.publications), Number(access.settings),
      Number(access.agenda), Number(access.tasks), Number(access.processes), Number(access.legal), Number(access.accessory), Number(access.drive),
      Number(access.contracts), Number(access.controladoria), Number(access.agents), Number(createAll), JSON.stringify(createModules)).run();
  try {
    await sendAccessCode(request, env, id, name, email, true);
  } catch (reason) {
    await env.DB.prepare("DELETE FROM users WHERE id = ?1").bind(id).run();
    throw reason;
  }
  await audit(env, actor, "user.create", "user", id, { permissions: access });
  const row = await env.DB.prepare(`${userSelect} WHERE id = ?1`).bind(id).first<ManagedUserRow>();
  if (!row) throw new HttpError("Não foi possível carregar o usuário criado.", 500);
  return json({ user: managedUser(row) }, { status: 201 });
}

export async function updateUserAccess(request: Request, env: AppEnv, actor: SessionUser, userId: string): Promise<Response> {
  const target = await env.DB.prepare("SELECT role, active, can_chat AS canChat, can_leads AS canLeads, can_clients AS canClients, can_publications AS canPublications, can_agenda AS canAgenda, can_tasks AS canTasks, can_processes AS canProcesses, can_legal AS canLegal, can_accessory AS canAccessory, can_drive AS canDrive, can_contracts AS canContracts, can_controladoria AS canControladoria, can_agents AS canAgents, can_publications_all AS canPublicationsAll, api_hub_modules AS apiHubModules, is_owner AS isOwner FROM users WHERE id = ?1").bind(userId).first<{ role: SessionUser["role"]; active: number; canChat: number; canLeads: number; canClients: number; canPublications: number; canAgenda: number; canTasks: number; canProcesses: number; canLegal: number; canAccessory: number; canDrive: number; canContracts: number; canControladoria: number; canAgents: number; canPublicationsAll: number; apiHubModules: string | null; isOwner: number | null }>();
  if (!target) throw new HttpError("Usuário não encontrado.", 404);
  if (target.isOwner) throw new HttpError("O administrador Master tem acesso total e não pode ser alterado.", 422);
  const input = await readJson<{ active?: unknown; permissions?: unknown; role?: unknown; publicationsAll?: unknown; apiHubModules?: unknown }>(request);
  // O Mestre continua Mestre (role admin); só os acessos dele mudam. Equipe/Subadministrador seguem como antes.
  const role: SessionUser["role"] = target.role === "admin" ? "admin" : managedRole(input.role, target.role);
  const access = permissions(input.permissions);
  const active = input.active === true;
  const anyAccess = access.chat || access.leads || access.clients || access.publications || access.agenda || access.tasks || access.processes || access.legal || access.accessory || access.drive || access.contracts || access.controladoria || access.agents;
  if (active && role === "attendant" && !anyAccess) throw new HttpError("Selecione pelo menos um acesso.", 422);
  const permissionChanged = Boolean(target.canChat) !== access.chat
    || Boolean(target.canLeads) !== access.leads
    || Boolean(target.canClients) !== access.clients
    || Boolean(target.canPublications) !== access.publications
    || Boolean(target.canAgenda) !== access.agenda
    || Boolean(target.canTasks) !== access.tasks
    || Boolean(target.canProcesses) !== access.processes
    || Boolean(target.canLegal) !== access.legal
    || Boolean(target.canAccessory) !== access.accessory
    || Boolean(target.canDrive) !== access.drive
    || Boolean(target.canContracts) !== access.contracts
    || Boolean(target.canControladoria) !== access.controladoria
    || Boolean(target.canAgents) !== access.agents;
  // Campos opcionais: quem não manda (telas antigas) mantém o que está gravado.
  const publicationsAll = input.publicationsAll === undefined ? Boolean(target.canPublicationsAll) : input.publicationsAll === true;
  const apiHubModules = input.apiHubModules === undefined ? parseApiHubModules(target.apiHubModules) : parseApiHubModules(input.apiHubModules);
  const scopeChanged = publicationsAll !== Boolean(target.canPublicationsAll) || JSON.stringify(apiHubModules) !== JSON.stringify(parseApiHubModules(target.apiHubModules));
  const roleChanged = target.role !== role;
  const activeChanged = Boolean(target.active) !== active;
  const shouldClearSessions = !active || permissionChanged || roleChanged || activeChanged;
  await env.DB.batch([
    env.DB.prepare(`UPDATE users SET role = ?1, active = ?2, can_chat = ?3, can_leads = ?4, can_clients = ?5, can_publications = ?6,
      can_agenda = ?7, can_tasks = ?8, can_processes = ?9, can_legal = ?10, can_accessory = ?11, can_drive = ?12,
      can_contracts = ?15, can_controladoria = ?16, can_agents = ?17, can_publications_all = ?18, api_hub_modules = ?19, can_settings = 0, updated_at = ?13 WHERE id = ?14`)
      .bind(role, Number(active), Number(access.chat), Number(access.leads), Number(access.clients), Number(access.publications),
        Number(access.agenda), Number(access.tasks), Number(access.processes), Number(access.legal), Number(access.accessory), Number(access.drive),
        new Date().toISOString(), userId, Number(access.contracts), Number(access.controladoria), Number(access.agents), Number(publicationsAll), JSON.stringify(apiHubModules)),
    ...(shouldClearSessions ? [env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(userId)] : []),
  ]);
  await audit(env, actor, "user.access.update", "user", userId, { active, role, permissions: access, publicationsAll, apiHubModules, scopeChanged });
  return json({ ok: true });
}

export async function deleteUser(env: AppEnv, actor: SessionUser, userId: string): Promise<Response> {
  if (userId === actor.id) throw new HttpError("Você não pode excluir sua própria conta.", 422);
  const target = await env.DB.prepare("SELECT role, avatar_key AS avatarKey FROM users WHERE id = ?1").bind(userId).first<{ role: SessionUser["role"]; avatarKey: string | null }>();
  if (!target) throw new HttpError("Usuário não encontrado.", 404);
  if (target.role === "admin") throw new HttpError("O administrador mestre não pode ser excluído.", 422);
  await audit(env, actor, "user.delete", "user", userId);
  await env.DB.prepare("DELETE FROM users WHERE id = ?1").bind(userId).run();
  if (target.avatarKey) await env.MEDIA.delete(target.avatarKey);
  return json({ ok: true });
}

export async function getUserAvatar(env: AppEnv, userId: string): Promise<Response> {
  const target = await env.DB.prepare("SELECT avatar_key AS avatarKey FROM users WHERE id = ?1").bind(userId).first<{ avatarKey: string | null }>();
  if (!target?.avatarKey) throw new HttpError("Foto não encontrada.", 404);
  const object = await env.MEDIA.get(target.avatarKey);
  if (!object) throw new HttpError("Foto não encontrada.", 404);
  const headers = new Headers({ "Cache-Control": "private, max-age=300", ETag: object.httpEtag, "Content-Disposition": "inline" });
  object.writeHttpMetadata(headers);
  return new Response(object.body, { headers });
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]!);
}

function accessCode(): string {
  const limit = 4_290_000_000;
  let value = limit;
  while (value >= limit) value = crypto.getRandomValues(new Uint32Array(1))[0];
  return String(value % 1_000_000).padStart(6, "0");
}

export async function deliverEmail(env: AppEnv, idempotencyKey: string, to: string, subject: string, html: string): Promise<void> {
  const resend = await resendConfiguration(env);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resend.apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "Karrer-Atendimento/1.0",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ from: resend.from, to: [to], subject, html }),
  });
  if (!response.ok) throw new HttpError("O provedor de e-mail recusou o envio.", 502);
  await response.body?.cancel();
}

async function sendAccessCode(request: Request, env: AppEnv, userId: string, name: string, email: string, requiresPassword: boolean): Promise<void> {
  const code = accessCode();
  const codeId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const origin = (env.APP_BASE_URL || new URL(request.url).origin).replace(/\/$/, "");
  const activationUrl = `${origin}/?activate=${encodeURIComponent(email)}${requiresPassword ? "&invite=1" : ""}`;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM user_access_codes WHERE user_id = ?1 AND used_at IS NULL").bind(userId),
    env.DB.prepare("INSERT INTO user_access_codes (id, user_id, code_hash, expires_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(codeId, userId, await digest(code), expiresAt),
  ]);
  await deliverEmail(env, codeId, email, "Seu código de acesso — Karrer Atendimento",
    `<div style="font-family:Arial,sans-serif;color:#252525"><h2>Karrer &amp; Advogados</h2><p>Olá, ${escapeHtml(name)}.</p><p>${requiresPassword ? "Confirme seu e-mail e crie sua senha" : "Confirme seu e-mail"} usando este código:</p><p style="font-size:30px;font-weight:700;letter-spacing:6px">${code}</p><p><a href="${escapeHtml(activationUrl)}" style="background:#252525;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Confirmar meu acesso</a></p><p>O código expira em 30 minutos.</p></div>`);
}

export async function sendPasswordReset(request: Request, env: AppEnv, actor: SessionUser, userId: string): Promise<Response> {
  await resendConfiguration(env);
  const target = await env.DB.prepare("SELECT name, email FROM users WHERE id = ?1 AND active = 1")
    .bind(userId).first<{ name: string; email: string }>();
  if (!target) throw new HttpError("Usuário ativo não encontrado.", 404);
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const tokenHash = await digest(token);
  const resetId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const origin = (env.APP_BASE_URL || new URL(request.url).origin).replace(/\/$/, "");
  const resetUrl = `${origin}/?reset=${encodeURIComponent(token)}`;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM password_reset_tokens WHERE user_id = ?1 AND used_at IS NULL").bind(userId),
    env.DB.prepare("INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(resetId, userId, tokenHash, expiresAt),
  ]);
  try {
    await deliverEmail(env, resetId, target.email, "Redefinição de senha — Karrer Atendimento",
      `<div style="font-family:Arial,sans-serif;color:#252525"><h2>Karrer &amp; Advogados</h2><p>Olá, ${escapeHtml(target.name)}.</p><p>Use o botão abaixo para criar uma nova senha. O link expira em 30 minutos.</p><p><a href="${escapeHtml(resetUrl)}" style="background:#252525;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Redefinir senha</a></p><p>Se você não solicitou esta alteração, ignore este e-mail.</p></div>`);
  } catch (reason) {
    await env.DB.prepare("DELETE FROM password_reset_tokens WHERE id = ?1").bind(resetId).run();
    throw reason;
  }
  await audit(env, actor, "user.password_reset.send", "user", userId);
  return json({ ok: true });
}

/** Reenvia o convite (código de ativação) a quem ainda não confirmou o e-mail. Só o administrador principal chama (rota com requireOwner). */
export async function resendInvite(request: Request, env: AppEnv, actor: SessionUser, userId: string): Promise<Response> {
  const target = await env.DB.prepare("SELECT name, email, email_verified AS emailVerified FROM users WHERE id = ?1").bind(userId).first<{ name: string; email: string; emailVerified: number }>();
  if (!target) throw new HttpError("Usuário não encontrado.", 404);
  if (target.emailVerified) throw new HttpError("Este usuário já confirmou o e-mail. Use a redefinição de senha.", 422);
  await resendConfiguration(env);
  await sendAccessCode(request, env, userId, target.name, target.email, true);
  await audit(env, actor, "user.invite.resend", "user", userId);
  return json({ ok: true, email: target.email });
}
