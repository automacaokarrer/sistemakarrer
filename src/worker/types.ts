export interface SecretBindings {
  BOOTSTRAP_ADMIN_TOKEN?: string;
  ZAPI_INSTANCE_ID?: string;
  ZAPI_INSTANCE_TOKEN?: string;
  ZAPI_CLIENT_TOKEN?: string;
  ZAPI_WEBHOOK_TOKEN?: string;
  API_HUB_ENCRYPTION_KEY?: string;
  RESEND_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_LUNA_AGENT_ID?: string;
  OPENAI_TRANSCRIPTION_MODEL?: string;
  LUNA_AUTONOMOUS_ENABLED?: string;
  ACCESSORY_EXTRACT_MODEL?: string;
  EMAIL_FROM?: string;
  APP_BASE_URL?: string;
  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?: string;
  GOOGLE_DRIVE_FOLDER_ID?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_OAUTH_REFRESH_TOKEN?: string;
  WEBSHARE_USER?: string;
  WEBSHARE_PASS?: string;
  KARINY_WHATSAPP_PHONE?: string;
  THIAGO_WHATSAPP_PHONE?: string;
  ADMIN_WHATSAPP_PHONE?: string;
}

export interface AppEnv extends SecretBindings {
  DB: D1Database;
  MEDIA: R2Bucket;
  CHAT_ROOMS: DurableObjectNamespace<import("./chat-room").ChatRoom>;
  ASSETS: Fetcher;
  APP_NAME: string;
  ENVIRONMENT: string;
  ACCESSORY_PUBLIC_ORIGIN?: string;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "manager" | "attendant";
  avatarUrl: string | null;
  professionalRole: string | null;
  /** Administrador principal: único com acesso a Configurações, Atividade da equipe e ao API Hub completo. */
  isOwner: boolean;
  permissions: Permissions;
  /** Vê todas as intimações (cobertura); desligado = só as com tarefa para a pessoa. Administrador sempre vê tudo. */
  publicationsAll?: boolean;
  /** Módulos do API Hub liberados pelo administrador principal. */
  apiHubModules?: string[];
}

export interface LunaActor {
  id: string | null;
}

export interface Permissions {
  chat: boolean;
  leads: boolean;
  clients: boolean;
  publications: boolean;
  settings: boolean;
  agenda: boolean;
  tasks: boolean;
  processes: boolean;
  legal: boolean;
  accessory: boolean;
  drive: boolean;
  contracts: boolean;
  controladoria: boolean;
  agents: boolean;
}

export interface ZApiPayload {
  type?: string;
  instanceId?: string;
  connected?: boolean;
  connectedPhone?: string;
  disconnected?: boolean;
  messageId?: string;
  phone?: string;
  chatLid?: string;
  fromMe?: boolean;
  isGroup?: boolean;
  isNewsletter?: boolean;
  momment?: number;
  senderName?: string;
  chatName?: string;
  participantPhone?: string;
  participantLid?: string;
  isEdit?: boolean;
  referenceMessageId?: string;
  forwarded?: boolean;
  referencedMessage?: { messageId?: string; fromMe?: boolean; phone?: string; participant?: string | null };
  waitingMessage?: boolean;
  notification?: string;
  notificationParameters?: unknown;
  text?: { message?: string; description?: string; title?: string; url?: string; thumbnailUrl?: string };
  image?: { imageUrl?: string; thumbnailUrl?: string; caption?: string; mimeType?: string; downloadError?: unknown };
  audio?: { audioUrl?: string; seconds?: number; mimeType?: string; ptt?: boolean };
  video?: { videoUrl?: string; caption?: string; mimeType?: string; seconds?: number };
  document?: { documentUrl?: string; fileName?: string; mimeType?: string; pageCount?: number; title?: string };
  contact?: { displayName?: string; vCard?: string; phones?: string[] };
  sticker?: { stickerUrl?: string; mimeType?: string };
  location?: { latitude?: number; longitude?: number; address?: string; url?: string };
  reaction?: { value?: string; time?: number; reactionBy?: string; referencedMessage?: { messageId?: string; fromMe?: boolean; phone?: string; participant?: string | null } };
  poll?: { question?: string; pollMaxOptions?: number; options?: Array<{ name?: string }> };
  pollVote?: { pollMessageId?: string; options?: Array<{ name?: string }> };
  event?: { name?: string; description?: string; canceled?: boolean; joinLink?: string; scheduleTime?: number };
  eventResponse?: { response?: string; responseFrom?: string; time?: number };
  buttonsResponseMessage?: { buttonId?: string; message?: string };
  listResponseMessage?: { message?: string; title?: string; selectedRowId?: string };
  externalAdReply?: { title?: string; body?: string; sourceUrl?: string; sourceType?: string; thumbnailUrl?: string };
  [key: string]: unknown;
  status?: string;
  lastSeen?: number | null;
  ids?: string[];
  error?: string;
}
