import { safeEqual } from "./auth";
import { HttpError, cleanText, json, readJson } from "./http";
import { audit } from "./repository";
import { DRIVE_ROOM } from "./realtime";
import { getApiHubSecret } from "./api-hub-secrets";
import type { AppEnv, SessionUser } from "./types";

const MAX_DOCUMENTS_SIZE = 16 * 1024 * 1024;
const MAX_MULTIPART_OVERHEAD = 1024 * 1024;
const MAX_FILE_NAME_LENGTH = 240;
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const DRIVE_CHANGES_API = `${DRIVE_API}/changes`;

export interface ContactDocument {
  id: string;
  contactId: string;
  contactName: string | null;
  contactPhone: string;
  driveFileId: string;
  fileName: string;
  mimeType: string;
  fileSize: number | null;
  webUrl: string | null;
  createdAt: string;
  updatedAt: string;
  syncStatus: "pending" | "synced" | "failed" | "local_only";
  syncLastError: string | null;
}

type DriveFile = {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  webViewLink?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
  parents?: string[];
  iconLink?: string;
  appProperties?: Record<string, string>;
};

type DriveChangesPage = {
  changes?: Array<{ fileId?: string; removed?: boolean; file?: DriveFile & { id: string } }>;
  nextPageToken?: string;
  newStartPageToken?: string;
};

export interface DriveBrowserFile {
  id: string;
  name: string;
  mimeType: string;
  fileSize: number | null;
  webUrl: string | null;
  modifiedAt: string | null;
  parents: string[];
  iconUrl: string | null;
  thumbnailUrl: string | null;
  isFolder: boolean;
}

function base64Url(value: Uint8Array | string): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function requireDriveConfiguration(env: AppEnv): Promise<{
  mode: "oauth" | "service-account";
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  email?: string;
  privateKey?: string;
  folderId?: string;
}> {
  const [oauthClientId, oauthClientSecret, oauthRefreshToken, serviceEmail, privateKey, folderId] = await Promise.all([
    getApiHubSecret(env, "GOOGLE_OAUTH_CLIENT_ID"),
    getApiHubSecret(env, "GOOGLE_OAUTH_CLIENT_SECRET"),
    getApiHubSecret(env, "GOOGLE_OAUTH_REFRESH_TOKEN"),
    getApiHubSecret(env, "GOOGLE_SERVICE_ACCOUNT_EMAIL"),
    getApiHubSecret(env, "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY"),
    getApiHubSecret(env, "GOOGLE_DRIVE_FOLDER_ID"),
  ]);
  if (oauthClientId && oauthClientSecret) {
    return { mode: "oauth", clientId: oauthClientId, clientSecret: oauthClientSecret, refreshToken: oauthRefreshToken, folderId };
  }
  if (serviceEmail && privateKey) {
    return { mode: "service-account", email: serviceEmail, privateKey, folderId };
  }
  throw new HttpError("O Google Drive ainda nÃ£o foi configurado pelo administrador.", 503);
}
async function accessToken(env: AppEnv): Promise<string> {
  const configuration = await requireDriveConfiguration(env);
  if (configuration.mode === "oauth") {
    const stored = await env.DB.prepare("SELECT refresh_token AS refreshToken FROM google_oauth_tokens WHERE id = 'default'").first<{ refreshToken: string }>();
    const refreshToken = stored?.refreshToken ?? configuration.refreshToken;
    if (!refreshToken) throw new HttpError("O Google Drive ainda não foi autorizado. Clique em reconectar.", 503);
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: configuration.clientId!,
        client_secret: configuration.clientSecret!,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    const result = await response.json().catch(() => null) as { access_token?: string } | null;
    if (!response.ok || !result?.access_token) throw new HttpError("Não foi possível autenticar no Google Drive.", 502);
    return result.access_token;
  }
  const { email, privateKey } = configuration;
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64Url(JSON.stringify({ iss: email, scope: "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const pem = privateKey!.replace(/\\n/g, "\n").replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  let keyBytes: Uint8Array;
  try {
    keyBytes = Uint8Array.from(atob(pem), (character) => character.charCodeAt(0));
  } catch {
    throw new HttpError("A chave do Google Drive está inválida.", 503);
  }
  const key = await crypto.subtle.importKey("pkcs8", keyBytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const unsigned = `${header}.${payload}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${base64Url(new Uint8Array(signature))}` }),
  });
  const result = await response.json().catch(() => null) as { access_token?: string } | null;
  if (!response.ok || !result?.access_token) throw new HttpError("Não foi possível autenticar no Google Drive.", 502);
  return result.access_token;
}

async function driveFetch(env: AppEnv, url: string, init: RequestInit = {}): Promise<Response> {
  let token = await accessToken(env);
  const request = async () => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
  let response = await request();
  if (response.status === 401) {
    token = await accessToken(env);
    response = await request();
  }
  return response;
}

export async function googleFetch(env: AppEnv, url: string, init: RequestInit = {}): Promise<Response> {
  return driveFetch(env, url, init);
}

const GOOGLE_OAUTH_SCOPES = "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly";

function appBaseUrl(env: AppEnv): string {
  if (!env.APP_BASE_URL) throw new HttpError("A URL base do aplicativo não está configurada.", 503);
  return env.APP_BASE_URL;
}

function driveOAuthRedirectUri(env: AppEnv): string {
  return `${appBaseUrl(env)}/api/drive/oauth-callback`;
}

export async function startDriveOAuth(env: AppEnv, user: SessionUser): Promise<Response> {
  const oauthClientId = await getApiHubSecret(env, "GOOGLE_OAUTH_CLIENT_ID");
  if (!oauthClientId) throw new HttpError("O Google Drive ainda não foi configurado pelo administrador.", 503);
  const state = base64Url(crypto.getRandomValues(new Uint8Array(24)));
  const now = new Date();
  await env.DB.prepare("DELETE FROM google_oauth_states WHERE created_at < ?1").bind(new Date(now.getTime() - 10 * 60 * 1000).toISOString()).run();
  await env.DB.prepare("INSERT INTO google_oauth_states (state, created_by, created_at) VALUES (?1, ?2, ?3)").bind(state, user.id, now.toISOString()).run();
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", oauthClientId);
  authUrl.searchParams.set("redirect_uri", driveOAuthRedirectUri(env));
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPES);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("state", state);
  return Response.redirect(authUrl.toString(), 302);
}

export async function completeDriveOAuth(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const errorParam = url.searchParams.get("error");
  const back = (status: "connected" | "error", message?: string) => {
    const target = new URL(appBaseUrl(env));
    target.searchParams.set("view", "drive");
    target.searchParams.set("driveAuth", status);
    if (message) target.searchParams.set("driveAuthMessage", message);
    return Response.redirect(target.toString(), 302);
  };
  if (errorParam) return back("error", "Autorização cancelada no Google.");
  if (!code || !state) return back("error", "Resposta inválida do Google.");
  const stateRow = await env.DB.prepare(`SELECT s.state, s.created_by AS createdBy
    FROM google_oauth_states s JOIN users u ON u.id = s.created_by
    WHERE s.state = ?1 AND u.active = 1 AND u.role = 'admin'`).bind(state).first<{ state: string; createdBy: string }>();
  await env.DB.prepare("DELETE FROM google_oauth_states WHERE state = ?1").bind(state).run();
  if (!stateRow) return back("error", "Link de autorização expirado. Tente novamente.");
  const [oauthClientId, oauthClientSecret] = await Promise.all([getApiHubSecret(env, "GOOGLE_OAUTH_CLIENT_ID"), getApiHubSecret(env, "GOOGLE_OAUTH_CLIENT_SECRET")]);
  if (!oauthClientId || !oauthClientSecret) throw new HttpError("O Google Drive ainda não foi configurado pelo administrador.", 503);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: oauthClientId,
      client_secret: oauthClientSecret,
      redirect_uri: driveOAuthRedirectUri(env),
      grant_type: "authorization_code",
    }),
  });
  const result = await response.json().catch(() => null) as { refresh_token?: string } | null;
  if (!response.ok || !result?.refresh_token) return back("error", "O Google não retornou autorização de acesso contínuo. Tente novamente e aceite todas as permissões.");
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO google_oauth_tokens (id, refresh_token, updated_at, updated_by) VALUES ('default', ?1, ?2, ?3)
    ON CONFLICT(id) DO UPDATE SET refresh_token = excluded.refresh_token, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .bind(result.refresh_token, now, stateRow.createdBy).run();
  await audit(env, { id: stateRow.createdBy } as SessionUser, "drive.oauth.reconnect", "drive", "default", {});
  return back("connected");
}

type DriveWatchRow = {
  channelId: string;
  resourceId: string;
  channelToken: string;
  pageToken: string;
  expiration: string;
};

async function stopDriveWatch(env: AppEnv, channel: Pick<DriveWatchRow, "channelId" | "resourceId">): Promise<void> {
  await driveFetch(env, `${DRIVE_API}/channels/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: channel.channelId, resourceId: channel.resourceId }),
  }).catch(() => undefined);
}

async function getDriveStartPageToken(env: AppEnv): Promise<string | null> {
  // Esses parâmetros são específicos de files.list. Enviá-los para
  // changes.getStartPageToken faz o Google rejeitar a criação do watcher.
  const params = new URLSearchParams({ spaces: "drive" });
  const response = await driveFetch(env, `${DRIVE_CHANGES_API}/getStartPageToken?${params}`);
  if (!response.ok) return null;
  const result = await response.json().catch(() => null) as { startPageToken?: string } | null;
  return result?.startPageToken ?? null;
}

export async function ensureDriveWatch(env: AppEnv): Promise<void> {
  const renewalThreshold = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const current = await env.DB.prepare(`SELECT channel_id AS channelId, resource_id AS resourceId,
    channel_token AS channelToken, page_token AS pageToken, expiration
    FROM google_drive_watch_channels WHERE expiration > ?1 ORDER BY expiration DESC LIMIT 1`)
    .bind(renewalThreshold).first<DriveWatchRow>();
  if (current) return;

  const previous = await env.DB.prepare("SELECT channel_id AS channelId, resource_id AS resourceId FROM google_drive_watch_channels LIMIT 1")
    .first<Pick<DriveWatchRow, "channelId" | "resourceId">>();
  if (previous) await stopDriveWatch(env, previous);

  const pageToken = await getDriveStartPageToken(env);
  if (!pageToken) return;
  const channelId = crypto.randomUUID();
  const channelToken = crypto.randomUUID();
  const params = new URLSearchParams({ pageToken, spaces: "drive", includeItemsFromAllDrives: "true" });
  const response = await driveFetch(env, `${DRIVE_CHANGES_API}/watch?${params}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: channelId,
      type: "web_hook",
      address: `${env.APP_BASE_URL}/api/webhooks/google-drive`,
      token: channelToken,
    }),
  });
  if (!response.ok) return;
  const result = await response.json().catch(() => null) as { resourceId?: string; expiration?: string } | null;
  if (!result?.resourceId || !result.expiration) return;
  await env.DB.prepare("DELETE FROM google_drive_watch_channels").run();
  await env.DB.prepare(`INSERT INTO google_drive_watch_channels
    (channel_id, resource_id, channel_token, page_token, expiration)
    VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(channelId, result.resourceId, channelToken, pageToken, new Date(Number(result.expiration)).toISOString()).run();
}

async function consumeDriveChanges(env: AppEnv, channel: DriveWatchRow): Promise<number> {
  let pageToken = channel.pageToken;
  let changeCount = 0;
  let newStartPageToken: string | null = null;
  do {
    const params = new URLSearchParams({
      pageToken,
      spaces: "drive",
      includeItemsFromAllDrives: "true",
      includeCorpusRemovals: "true",
      fields: "nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,parents,trashed,modifiedTime))",
    });
    const response = await driveFetch(env, `${DRIVE_CHANGES_API}?${params}`);
    if (!response.ok) return 0;
    const result = await response.json().catch(() => null) as DriveChangesPage | null;
    changeCount += result?.changes?.length ?? 0;
    pageToken = result?.nextPageToken ?? "";
    newStartPageToken = result?.newStartPageToken ?? null;
  } while (pageToken);

  if (newStartPageToken) {
    await env.DB.prepare("UPDATE google_drive_watch_channels SET page_token = ?1 WHERE channel_id = ?2")
      .bind(newStartPageToken, channel.channelId).run();
  }
  return changeCount;
}

export async function handleDriveWebhook(request: Request, env: AppEnv): Promise<Response> {
  const channelId = request.headers.get("x-goog-channel-id");
  const channelToken = request.headers.get("x-goog-channel-token");
  if (!channelId || !channelToken) return new Response(null, { status: 204 });
  const channel = await env.DB.prepare(`SELECT channel_id AS channelId, resource_id AS resourceId,
    channel_token AS channelToken, page_token AS pageToken, expiration
    FROM google_drive_watch_channels WHERE channel_id = ?1`).bind(channelId).first<DriveWatchRow>();
  if (!channel || !(await safeEqual(channel.channelToken, channelToken))) return new Response(null, { status: 401 });
  if (request.headers.get("x-goog-resource-state") === "sync") return new Response(null, { status: 204 });
  try {
    const changeCount = await consumeDriveChanges(env, channel);
    if (changeCount > 0) await env.CHAT_ROOMS.getByName(DRIVE_ROOM).broadcast({ type: "drive.changed", changeCount });
    return new Response(null, { status: 204 });
  } catch (reason) {
    console.error(JSON.stringify({ event: "drive.webhook.failed", reason: reason instanceof Error ? reason.message : "unknown" }));
    return new Response(null, { status: 503 });
  }
}

function driveFailure(message: string, status: number): HttpError {
  return new HttpError(message, status === 404 ? 404 : status === 429 ? 503 : 502);
}

async function assertDriveResponse(response: Response, message: string): Promise<void> {
  if (!response.ok) {
    await response.arrayBuffer().catch(() => undefined);
    throw driveFailure(message, response.status);
  }
}

function safeFileName(value: unknown): string {
  const text = cleanText(value, MAX_FILE_NAME_LENGTH, true)!;
  const safe = text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim();
  if (!safe) throw new HttpError("Nome de arquivo inválido.", 422);
  return safe;
}

function downloadName(value: string): string {
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().slice(0, MAX_FILE_NAME_LENGTH) || "documento";
}

const DRIVE_MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  txt: "text/plain",
};

function mimeTypeFromFileName(fileName: string | null | undefined): string | null {
  const extension = fileName?.split(".").pop()?.trim().toLowerCase();
  return extension ? DRIVE_MIME_BY_EXTENSION[extension] ?? null : null;
}

function resolveDriveMimeType(fileName: string | null | undefined, reportedType: string | null | undefined): string {
  const reported = reportedType?.split(";", 1)[0].trim().toLowerCase() || "";
  const inferred = mimeTypeFromFileName(fileName);
  // File.type pode vir vazio ou como octet-stream ao arrastar do Windows.
  // Nesses casos a extensão é a fonte confiável para preservar PDFs.
  if (inferred && (!reported || reported === "application/octet-stream" || reported === "application/binary" || reported === "application/x-pdf")) return inferred;
  return reported || inferred || "application/octet-stream";
}

async function uploadFile(env: AppEnv, folderId: string | undefined, contactId: string | null, file: File): Promise<DriveFile & { id: string }> {
  const boundary = `karrer-${crypto.randomUUID()}`;
  const encoder = new TextEncoder();
  const metadata: Record<string, unknown> = { name: safeFileName(file.name), appProperties: contactId ? { karrer_contact_id: contactId } : { karrer_source: "crm" } };
  if (folderId) metadata.parents = [folderId];
  const uploadMimeType = resolveDriveMimeType(file.name, file.type);
  const prefix = encoder.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${uploadMimeType}\r\n\r\n`);
  const suffix = encoder.encode(`\r\n--${boundary}--`);
  const contents = new Uint8Array(await file.arrayBuffer());
  const body = new Uint8Array(prefix.length + contents.length + suffix.length);
  body.set(prefix); body.set(contents, prefix.length); body.set(suffix, prefix.length + contents.length);
  const response = await driveFetch(env, `${DRIVE_UPLOAD_API}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,size,webViewLink,modifiedTime`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  await assertDriveResponse(response, `O Google Drive recusou o arquivo ${safeFileName(file.name)}.`);
  const result = await response.json().catch(() => null) as DriveFile | null;
  if (!result?.id) throw new HttpError("O Google Drive não retornou o arquivo enviado.", 502);
  return result as DriveFile & { id: string };
}

/** Pasta raiz configurada para o CRM (GOOGLE_DRIVE_FOLDER_ID); undefined = raiz do Drive. */
export async function driveRootFolderId(env: AppEnv): Promise<string | undefined> {
  return (await requireDriveConfiguration(env)).folderId || undefined;
}

/** Procura uma pasta pelo nome dentro do pai; cria se não existir. Usado pelo arquivamento da Assessoria. */
export async function findOrCreateDriveFolder(env: AppEnv, parentId: string | undefined, name: string): Promise<string> {
  const folderName = safeFileName(name);
  const clauses = [`mimeType = 'application/vnd.google-apps.folder'`, "trashed = false", `name = '${escapeDriveQuery(folderName)}'`];
  if (parentId) clauses.push(`'${escapeDriveQuery(parentId)}' in parents`);
  const params = new URLSearchParams({ q: clauses.join(" and "), pageSize: "1", spaces: "drive", supportsAllDrives: "true", includeItemsFromAllDrives: "true", fields: "files(id)" });
  const found = await driveFetch(env, `${DRIVE_API}/files?${params}`);
  await assertDriveResponse(found, "Não foi possível consultar as pastas do Google Drive.");
  const existing = await found.json().catch(() => null) as { files?: Array<{ id?: string }> } | null;
  if (existing?.files?.[0]?.id) return existing.files[0].id;
  const metadata: Record<string, unknown> = { name: folderName, mimeType: "application/vnd.google-apps.folder" };
  if (parentId) metadata.parents = [parentId];
  const created = await driveFetch(env, `${DRIVE_API}/files?supportsAllDrives=true&fields=id`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(metadata),
  });
  await assertDriveResponse(created, "Não foi possível criar a pasta no Google Drive.");
  const result = await created.json().catch(() => null) as { id?: string } | null;
  if (!result?.id) throw new HttpError("O Google Drive não retornou a pasta criada.", 502);
  return result.id;
}

export async function uploadBytesToDriveFolder(env: AppEnv, folderId: string | undefined, file: File): Promise<{ id: string; webViewLink: string | null }> {
  const uploaded = await uploadFile(env, folderId, null, file);
  return { id: uploaded.id, webViewLink: uploaded.webViewLink ?? null };
}

/** Move um arquivo para outra pasta (tira das pastas atuais). Usado para guardar o arquivo da Assessoria na pasta do cliente. */
export async function moveDriveFileToFolder(env: AppEnv, fileId: string, folderId: string): Promise<void> {
  if (!validDriveId(fileId) || !validDriveId(folderId)) throw new HttpError("Identificador do Google Drive inválido.", 422);
  const current = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=parents`);
  await assertDriveResponse(current, "Não foi possível consultar o arquivo no Google Drive.");
  const parents = ((await current.json().catch(() => null)) as { parents?: string[] } | null)?.parents ?? [];
  if (parents.length === 1 && parents[0] === folderId) return;
  const params = new URLSearchParams({ supportsAllDrives: "true", fields: "id,parents", addParents: folderId });
  const removable = parents.filter((parent) => parent !== folderId);
  if (removable.length) params.set("removeParents", removable.join(","));
  const moved = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?${params}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  await assertDriveResponse(moved, "Não foi possível mover o arquivo no Google Drive.");
}

export async function createDriveFolder(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ name?: unknown; parentId?: unknown }>(request);
  const name = safeFileName(input.name);
  const parentId = cleanText(input.parentId, 200);
  if (parentId && !validDriveId(parentId)) throw new HttpError("Pasta do Google Drive inválida.", 422);
  const metadata: Record<string, unknown> = { name, mimeType: "application/vnd.google-apps.folder" };
  if (parentId && parentId !== "root") metadata.parents = [parentId];
  const response = await driveFetch(env, `${DRIVE_API}/files?supportsAllDrives=true&fields=id,name,mimeType,size,webViewLink,modifiedTime,parents,iconLink`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(metadata),
  });
  await assertDriveResponse(response, "Não foi possível criar a pasta no Google Drive.");
  const result = await response.json().catch(() => null) as (DriveFile & { id: string }) | null;
  if (!result?.id) throw new HttpError("O Google Drive não retornou a pasta criada.", 502);
  await audit(env, user, "drive.folder.create", "drive_file", result.id, { parentId: parentId ?? "root" });
  return json({ file: driveBrowserFile(result) }, { status: 201 });
}

export function validateContactDocumentFiles(files: Array<Pick<File, "size">>): void {
  const totalSize = files.reduce((total, file) => total + file.size, 0);
  if (files.length > 10) throw new HttpError("Envie no máximo 10 arquivos.", 413);
  if (files.some((file) => file.size > 10 * 1024 * 1024)) throw new HttpError("Cada arquivo deve ter no máximo 10 MB.", 413);
  if (totalSize > MAX_DOCUMENTS_SIZE) throw new HttpError("Os documentos devem totalizar no máximo 16 MB.", 413);
}

const documentSelect = `SELECT d.id, d.contact_id AS contactId, c.name AS contactName, c.phone AS contactPhone,
  d.drive_file_id AS driveFileId, d.file_name AS fileName, d.mime_type AS mimeType, d.file_size AS fileSize,
  d.drive_web_url AS webUrl, d.created_at AS createdAt, d.updated_at AS updatedAt,
  d.sync_status AS syncStatus, d.sync_last_error AS syncLastError
  FROM contact_documents d JOIN contacts c ON c.id = d.contact_id`;

export async function listContactDocuments(env: AppEnv, contactId?: string): Promise<Response> {
  const query = contactId ? `${documentSelect} WHERE d.contact_id = ?1 ORDER BY d.created_at DESC` : `${documentSelect} ORDER BY d.created_at DESC LIMIT 500`;
  const result = contactId
    ? await env.DB.prepare(query).bind(contactId).all<ContactDocument>()
    : await env.DB.prepare(query).all<ContactDocument>();
  return json({ documents: result.results });
}

export async function uploadContactDocuments(request: Request, env: AppEnv, user: SessionUser, contactId: string): Promise<Response> {
  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > MAX_DOCUMENTS_SIZE + MAX_MULTIPART_OVERHEAD) throw new HttpError("Os documentos devem totalizar no máximo 16 MB.", 413);
  const contact = await env.DB.prepare("SELECT id FROM contacts WHERE id = ?1").bind(contactId).first();
  if (!contact) throw new HttpError("Cliente não encontrado.", 404);
  const form = await request.formData();
  const files = form.getAll("documents").filter((item): item is File => item instanceof File && item.size > 0);
  if (!files.length) throw new HttpError("Selecione ao menos um documento.", 422);
  validateContactDocumentFiles(files);
  const { folderId } = await requireDriveConfiguration(env);
  const uploaded: ContactDocument[] = [];
  for (const file of files) {
    const driveFile = await uploadFile(env, folderId, contactId, file);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const fileName = driveFile.name ?? safeFileName(file.name);
    const mimeType = resolveDriveMimeType(fileName, driveFile.mimeType ?? file.type);
    await env.DB.prepare(`INSERT INTO contact_documents
      (id, contact_id, drive_file_id, file_name, mime_type, file_size, drive_web_url, sync_status, sync_last_attempt_at, updated_at, uploaded_by)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'synced', ?8, ?8, ?9)`)
      .bind(id, contactId, driveFile.id, fileName, mimeType, Number(driveFile.size ?? file.size), driveFile.webViewLink ?? null, now, user.id).run();
    uploaded.push({ id, contactId, contactName: null, contactPhone: "", driveFileId: driveFile.id, fileName, mimeType,
      fileSize: Number(driveFile.size ?? file.size), webUrl: driveFile.webViewLink ?? null, createdAt: now, updatedAt: now, syncStatus: "synced", syncLastError: null });
  }
  await audit(env, user, "contact.documents.upload", "contact", contactId, { count: uploaded.length });
  return json({ documents: uploaded }, { status: 201 });
}

function driveBrowserFile(file: DriveFile & { id: string }): DriveBrowserFile {
  const name = file.name ?? "Sem nome";
  return {
    id: file.id,
    name,
    mimeType: resolveDriveMimeType(name, file.mimeType),
    fileSize: file.size ? Number(file.size) : null,
    webUrl: file.webViewLink ?? null,
    modifiedAt: file.modifiedTime ?? null,
    parents: file.parents ?? [],
    iconUrl: file.iconLink ?? null,
    thumbnailUrl: file.thumbnailLink ? `/api/drive/files/${encodeURIComponent(file.id)}/thumbnail` : null,
    isFolder: file.mimeType === "application/vnd.google-apps.folder",
  };
}

function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function validDriveId(value: string): boolean {
  return value === "root" || /^[A-Za-z0-9_-]{10,200}$/.test(value);
}

function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

const DRIVE_SORT_ORDER_BY: Record<string, string> = {
  name_asc: "folder,name_natural",
  name_desc: "folder,name_natural desc",
  modified_desc: "folder,modifiedTime desc",
  modified_asc: "folder,modifiedTime",
};

const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";

export async function listDriveFiles(env: AppEnv, url: URL): Promise<Response> {
  await requireDriveConfiguration(env);
  const search = cleanText(url.searchParams.get("search"), 120) ?? "";
  const parentId = cleanText(url.searchParams.get("parentId"), 200) ?? "root";
  const pageToken = cleanText(url.searchParams.get("pageToken"), 2048) ?? "";
  const allFiles = url.searchParams.get("all") === "1";
  const type = url.searchParams.get("type") === "folder" ? "folder" : url.searchParams.get("type") === "file" ? "file" : "all";
  const sort = DRIVE_SORT_ORDER_BY[url.searchParams.get("sort") ?? ""] ? url.searchParams.get("sort")! : "name_asc";
  if (!validDriveId(parentId)) throw new HttpError("Pasta do Google Drive inválida.", 422);
  const clauses = ["trashed = false"];
  // Com uma busca ativa, procura em todo o Drive (não só na pasta aberta) — o usuário não precisa marcar "Todo o Drive" manualmente.
  if (!allFiles && !search) clauses.push(`'${escapeDriveQuery(parentId)}' in parents`);
  if (search) {
    const term = escapeDriveQuery(search);
    const foldedTerm = escapeDriveQuery(stripAccents(search));
    const terms = foldedTerm === term ? [term] : [term, foldedTerm];
    const searchClause = terms.map((item) => `name contains '${item}' or fullText contains '${item}'`).join(" or ");
    clauses.push(`(${searchClause})`);
  }
  if (type === "folder") clauses.push(`mimeType = '${DRIVE_FOLDER_MIME}'`);
  else if (type === "file") clauses.push(`mimeType != '${DRIVE_FOLDER_MIME}'`);
  const params = new URLSearchParams({
    q: clauses.join(" and "),
    pageSize: "30",
    orderBy: DRIVE_SORT_ORDER_BY[sort],
    spaces: "drive",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
    fields: "nextPageToken,files(id,name,mimeType,size,webViewLink,modifiedTime,parents,iconLink,thumbnailLink,appProperties)",
  });
  if (pageToken) params.set("pageToken", pageToken);
  const response = await driveFetch(env, `${DRIVE_API}/files?${params}`);
  await assertDriveResponse(response, "Não foi possível listar o Google Drive.");
  const result = await response.json().catch(() => null) as { files?: Array<DriveFile & { id: string }>; nextPageToken?: string } | null;
  return json({ files: (result?.files ?? []).map(driveBrowserFile), nextPageToken: result?.nextPageToken ?? null, parentId, allFiles });
}

export async function downloadDriveFile(env: AppEnv, fileId: string, requestedName?: string | null, inline = false): Promise<Response> {
  if (!validDriveId(fileId)) throw new HttpError("Arquivo do Google Drive inválido.", 422);
  const response = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`);
  await assertDriveResponse(response, "Não foi possível baixar o arquivo do Google Drive.");
  const contentType = resolveDriveMimeType(requestedName, response.headers.get("content-type"));
  const disposition = inline ? "inline" : "attachment";
  const headers = new Headers({ "Cache-Control": "private, no-store", "Content-Disposition": requestedName ? `${disposition}; filename="${downloadName(requestedName)}"` : disposition, "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff", "Content-Type": contentType });
  const length = response.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(response.body, { headers });
}

export async function thumbnailDriveFile(env: AppEnv, fileId: string): Promise<Response> {
  if (!validDriveId(fileId)) throw new HttpError("Arquivo do Google Drive inválido.", 422);
  const metadataResponse = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,thumbnailLink`);
  await assertDriveResponse(metadataResponse, "Não foi possível localizar a miniatura do arquivo.");
  const metadata = await metadataResponse.json().catch(() => null) as (DriveFile & { id: string }) | null;
  if (!metadata?.thumbnailLink) throw new HttpError("Este arquivo não possui miniatura disponível.", 404);
  const thumbnailResponse = await driveFetch(env, metadata.thumbnailLink);
  await assertDriveResponse(thumbnailResponse, "Não foi possível carregar a miniatura do arquivo.");
  const headers = new Headers({
    "Cache-Control": "private, max-age=300",
    "Content-Security-Policy": "default-src 'none'",
    "X-Content-Type-Options": "nosniff",
    "Content-Type": thumbnailResponse.headers.get("content-type") || "image/jpeg",
  });
  const length = thumbnailResponse.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(thumbnailResponse.body, { headers });
}

export async function renameDriveFile(request: Request, env: AppEnv, user: SessionUser, fileId: string): Promise<Response> {
  if (!validDriveId(fileId)) throw new HttpError("Arquivo do Google Drive inválido.", 422);
  const input = await readJson<{ name?: unknown; parentId?: unknown; previousParentId?: unknown }>(request);
  const hasName = input.name !== undefined;
  const hasParent = input.parentId !== undefined;
  if (!hasName && !hasParent) throw new HttpError("Nenhuma alteração foi informada.", 422);
  const name = hasName ? safeFileName(input.name) : undefined;
  const parentId = hasParent ? cleanText(input.parentId, 200) : undefined;
  const previousParentId = hasParent ? cleanText(input.previousParentId, 200) : undefined;
  if (hasParent && !parentId) throw new HttpError("Pasta de destino do Google Drive inválida.", 422);
  if (parentId && !validDriveId(parentId)) throw new HttpError("Pasta de destino do Google Drive inválida.", 422);
  if (previousParentId && !validDriveId(previousParentId)) throw new HttpError("Pasta de origem do Google Drive inválida.", 422);
  const params = new URLSearchParams({ supportsAllDrives: "true", fields: "id,name,mimeType,size,webViewLink,modifiedTime,parents,iconLink" });
  if (parentId) {
    params.set("addParents", parentId);
    if (previousParentId && previousParentId !== parentId) params.set("removeParents", previousParentId);
  }
  const response = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?${params}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(name ? { name } : {}),
  });
  await assertDriveResponse(response, parentId ? "Não foi possível mover o item no Google Drive." : "Não foi possível renomear o arquivo do Google Drive.");
  await audit(env, user, parentId ? "drive.file.move" : "drive.file.rename", "drive_file", fileId, { ...(name ? { name } : {}), ...(parentId ? { parentId, previousParentId } : {}) });
  const result = await response.json().catch(() => null) as (DriveFile & { id: string }) | null;
  return json({ file: result ? driveBrowserFile(result) : { id: fileId, ...(name ? { name } : {}), ...(parentId ? { parents: [parentId] } : {}) } });
}

export async function deleteDriveFile(env: AppEnv, user: SessionUser, fileId: string): Promise<Response> {
  if (!validDriveId(fileId)) throw new HttpError("Arquivo do Google Drive inválido.", 422);
  const response = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`, { method: "DELETE" });
  await assertDriveResponse(response, "Não foi possível excluir o arquivo do Google Drive.");
  await audit(env, user, "drive.file.delete", "drive_file", fileId, {});
  return json({ ok: true, id: fileId });
}

export async function uploadDriveFiles(request: Request, env: AppEnv, user: SessionUser, url: URL): Promise<Response> {
  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > MAX_DOCUMENTS_SIZE + MAX_MULTIPART_OVERHEAD) throw new HttpError("Os arquivos devem totalizar no máximo 16 MB.", 413);
  const parentId = cleanText(url.searchParams.get("parentId"), 200) ?? undefined;
  const contactId = cleanText(url.searchParams.get("contactId"), 160);
  if (parentId && !validDriveId(parentId)) throw new HttpError("Pasta do Google Drive inválida.", 422);
  if (contactId) {
    const contact = await env.DB.prepare("SELECT id FROM contacts WHERE id = ?1").bind(contactId).first();
    if (!contact) throw new HttpError("Cliente não encontrado.", 404);
  }
  const form = await request.formData();
  const files = form.getAll("files").filter((item): item is File => item instanceof File && item.size > 0);
  if (!files.length) throw new HttpError("Selecione ao menos um arquivo.", 422);
  validateContactDocumentFiles(files);
  const uploaded: DriveBrowserFile[] = [];
  for (const file of files) {
    const driveFile = await uploadFile(env, parentId, contactId, file);
    uploaded.push(driveBrowserFile(driveFile));
    if (contactId) {
      const now = new Date().toISOString();
      const fileName = driveFile.name ?? safeFileName(file.name);
      const mimeType = resolveDriveMimeType(fileName, driveFile.mimeType ?? file.type);
      await env.DB.prepare(`INSERT INTO contact_documents
        (id, contact_id, drive_file_id, file_name, mime_type, file_size, drive_web_url, sync_status, sync_last_attempt_at, updated_at, uploaded_by)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'synced', ?8, ?8, ?9)`)
        .bind(crypto.randomUUID(), contactId, driveFile.id, fileName, mimeType, Number(driveFile.size ?? file.size), driveFile.webViewLink ?? null, now, user.id).run();
    }
  }
  await audit(env, user, "drive.files.upload", "drive", parentId ?? "root", { count: uploaded.length, contactId });
  return json({ files: uploaded }, { status: 201 });
}

async function findDocument(env: AppEnv, documentId: string): Promise<ContactDocument> {
  const row = await env.DB.prepare(`${documentSelect} WHERE d.id = ?1`).bind(documentId).first<ContactDocument>();
  if (!row) throw new HttpError("Documento não encontrado.", 404);
  return row;
}

export async function downloadContactDocument(env: AppEnv, documentId: string): Promise<Response> {
  const document = await findDocument(env, documentId);
  const response = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(document.driveFileId)}?alt=media&supportsAllDrives=true`);
  await assertDriveResponse(response, "Não foi possível baixar o documento do Google Drive.");
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Disposition": `attachment; filename="${downloadName(document.fileName)}"`,
    "Content-Security-Policy": "default-src 'none'",
    "X-Content-Type-Options": "nosniff",
  });
  headers.set("Content-Type", resolveDriveMimeType(document.fileName, document.mimeType || response.headers.get("content-type")));
  const length = response.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(response.body, { headers });
}

export async function renameContactDocument(request: Request, env: AppEnv, user: SessionUser, documentId: string): Promise<Response> {
  const document = await findDocument(env, documentId);
  const input = await readJson<{ name?: unknown }>(request);
  const name = safeFileName(input.name);
  const response = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(document.driveFileId)}?supportsAllDrives=true&fields=id,name,mimeType,size,webViewLink,modifiedTime`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  await assertDriveResponse(response, "Não foi possível renomear o documento no Google Drive.");
  const now = new Date().toISOString();
  await env.DB.prepare("UPDATE contact_documents SET file_name = ?1, updated_at = ?2, sync_last_error = NULL, sync_status = 'synced' WHERE id = ?3")
    .bind(name, now, documentId).run();
  await audit(env, user, "contact.document.rename", "contact_document", documentId, { name });
  return json({ ok: true, id: documentId, fileName: name, updatedAt: now });
}

export async function deleteContactDocument(env: AppEnv, user: SessionUser, documentId: string): Promise<Response> {
  const document = await findDocument(env, documentId);
  const response = await driveFetch(env, `${DRIVE_API}/files/${encodeURIComponent(document.driveFileId)}?supportsAllDrives=true`, { method: "DELETE" });
  await assertDriveResponse(response, "Não foi possível excluir o arquivo do Google Drive.");
  await env.DB.prepare("DELETE FROM contact_documents WHERE id = ?1").bind(documentId).run();
  await audit(env, user, "contact.document.delete", "contact_document", documentId, { contactId: document.contactId });
  return json({ ok: true, id: documentId });
}
