import {
  ArrowLeft,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Cable,
  Bot,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  CheckCheck,
  CheckCircle2,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  CircleUserRound,
  Clock3,
  ArrowDownUp,
  CornerUpLeft,
  CornerUpRight,
  Download,
  Eye,
  FileText,
  Folder,
  FolderOpen, FolderUp,
  ClipboardCheck,
  FileSignature,
  Gavel,
  HardDrive,
  Image,
  Video,
  UserPlus,
  LoaderCircle,
  LogOut,
  KeyRound,
  ListTodo,
  List,
  LayoutGrid,
  MapPin,
  MessageCircle,
  MessageSquare,
  Mic,
  Move,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  Printer,
  Search,
  RefreshCw,
  Share2,
  Scale,
  Send,
  Settings,
  ShieldAlert,
  Headset,
  FileUser,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  Users,
  X,
  XCircle,
} from "lucide-react";
import React, { ClipboardEvent, DragEvent, FocusEvent, FormEvent, forwardRef, Fragment, Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { lazyPage, PageBoundary } from "./lazy-page";
import { ZApiHealthCard } from "./ZApiHealthCard";
import { Flame, Landmark, Phone, Snowflake, Thermometer } from "lucide-react";
import "./clients-premium.css";
import { API_HUB_MODULES } from "../shared/api-hub-modules";
import { KeyRound as UmKey, Send as UmSend, ShieldCheck as UmShield, UserPlus as UmUserPlus } from "lucide-react";
import { createPortal } from "react-dom";
import { api, downloadApi, downloadFile, formatResponseDuration, formatTime, initials, NETWORK_ERROR } from "./api";
import { LARGE_UPLOAD_THRESHOLD_BYTES, sendLargeMedia } from "./large-upload";
import { validarCep, validarCpf, validarEmail, validarInstagram, validarNascimento, validarNome, validarRg, validarTelefone } from "./field-validation";
import { dayLabel, withinLoaded } from "./chat-timeline";
import { matchesSearch } from "./search";
import { MAX_TOP_LEVEL_FOLDERS, MAX_TOTAL_FILES, uploadFolderEntries, type DroppedEntry } from "./drive-folder-upload";
import { leadStageColor, leadStageLabel, leadStageOptions, leadStageValue } from "./types";
import { ContractCountStepper } from "./ui/ContractCountStepper";
import { bankOptions } from "./banks";
import { processTypeExtraFields, processTypeOptions } from "./processType";
import { serviceAreaExtraFields, serviceAreaLabel, serviceAreaOptions, type ServiceAreaValue } from "./serviceArea";
import type { ProcessPrefill, ClientType, ActivityDailySummary, ActivityPageKey, ActivitySession, ActivityUserSummary, AssignmentEvent, AuthStatus, CalendarEvent, Classification, Contact, ContactDocument, Conversation, ConversationEntryEvent, ConversationNote, ConversationTimelineEntry, DriveBrowserFile, LeadAttendant, LeadStage, LeadTag, LeadTagHistory, ManagedUser, MaintenanceState, Message, Permissions, ProcessAlert, ServiceStatus, Task, TaskPriority, TaskProcessOption, TaskStatus, User, ZApiChannel, ZApiHealth } from "./types";
import { TeamChat } from "./TeamChat";
import { MessageText } from "./MessageText";
import { WelcomePage } from "./WelcomePage";
import { playNotificationSound, primeNotificationSound } from "./notification-sound";
import { ModalShell } from "./ui";
import { printLight, ThemeToggle } from "./theme";
import { maskBrazilianPhone, maskCpf } from "./masks";
import { gateTaskCompletion, hasChanges, ProvidenceGateHost } from "./providenceGate";
import "./accessory-processes.css";

type View = "welcome" | "chat" | "leads" | "contracts" | "clients" | "processes" | "accessory" | "drive" | "calendar" | "tasks" | "publications" | "controladoria" | "legal" | "agents" | "lead" | "settings" | "activity" | "api-hub";
type PendingAttachment = { id: string; file: File; kind: "image" | "audio" | "document" | "video"; previewUrl: string | null; duration?: number };
type ConversationFilter = "all" | "mine" | "unassigned" | "unread" | "hot" | "archived";
type ConversationSort = "recent" | "waiting";

const classificationLabel: Record<Classification, string> = { hot: "Quente", warm: "Morno", cold: "Frio" };
const clientOriginLabel: Record<NonNullable<Contact["origin"]>, string> = { instagram: "Instagram", traffic: "Tráfego", referral: "Indicação" };
const serviceStatusLabel: Record<ServiceStatus, string> = { new: "Nova", in_progress: "Em atendimento", waiting_customer: "Aguardando cliente", resolved: "Finalizada" };
const resetToken = new URLSearchParams(location.search).get("reset");
const activationEmail = new URLSearchParams(location.search).get("activate");
const activationRequiresPassword = new URLSearchParams(location.search).get("invite") === "1";
// Páginas pesadas fora do atendimento carregam sob demanda: o primeiro carregamento (login/chat) baixa bem menos JavaScript.
const ControladoriaPage = lazyPage(() => import("./ControladoriaPage").then((module) => ({ default: module.ControladoriaPage })));
const PublicationsPage = lazyPage(() => import("./PublicationsPage").then((module) => ({ default: module.PublicationsPage })));
const ProcessesPage = lazyPage(() => import("./ProcessesPage").then((module) => ({ default: module.ProcessesPage })));
const LegalPage = lazyPage(() => import("./LegalPage").then((module) => ({ default: module.LegalPage })));
const AgentsPage = lazyPage(() => import("./AgentsPage").then((module) => ({ default: module.AgentsPage })));
const ContractsPage = lazyPage(() => import("./ContractsPage").then((module) => ({ default: module.ContractsPage })));
const ApiHubPage = lazyPage(() => import("./ApiHubPage").then((module) => ({ default: module.ApiHubPage })));
const AccessoryProcessesPage = lazyPage(() => import("./AccessoryProcessesPage").then((module) => ({ default: module.AccessoryProcessesPage })));

const dashboardViews = new Set<View>(["welcome", "chat", "leads", "contracts", "clients", "processes", "accessory", "drive", "calendar", "tasks", "publications", "controladoria", "legal", "agents", "settings", "activity", "api-hub"]);

function canAccessDashboardView(view: View, user: User): boolean {
  if (view === "welcome") return true;
  if (view === "chat") return user.permissions.chat;
  if (view === "leads") return user.permissions.leads;
  if (view === "contracts") return user.permissions.contracts || Boolean(user.isOwner);
  // Agentes: interruptor próprio; a conta do Claude é compartilhada e o limite mensal vale para todos.
  if (view === "agents") return user.permissions.agents || Boolean(user.isOwner);
  if (view === "clients") return user.permissions.clients;
  if (view === "processes") return user.permissions.processes || Boolean(user.isOwner);
  if (view === "accessory") return user.permissions.accessory || Boolean(user.isOwner);
  if (view === "drive") return user.permissions.drive || Boolean(user.isOwner);
  if (view === "calendar") return user.permissions.agenda || Boolean(user.isOwner);
  if (view === "tasks") return user.permissions.tasks || Boolean(user.isOwner);
  if (view === "publications") return user.permissions.publications || Boolean(user.isOwner);
  if (view === "controladoria") return user.permissions.controladoria || Boolean(user.isOwner);
  if (view === "legal") return user.permissions.legal || Boolean(user.isOwner);
  // API Hub: o principal vê tudo; a equipe do atendimento vê só os números para reconectar. Configurações e Atividade: só o principal.
  // API Hub por módulo: aparece para o principal e para quem tem pelo menos um módulo liberado na central.
  if (view === "api-hub") return Boolean(user.isOwner) || (user.apiHubModules?.length ?? 0) > 0;
  return Boolean(user.isOwner);
}

function initialDashboardView(user: User, fallback: View): View {
  const requested = new URLSearchParams(location.search).get("view") as View | null;
  if (requested === "lead") return user.permissions.leads && new URLSearchParams(location.search).has("conversation") ? "lead" : "leads";
  // "Cadastro de clientes" foi fundido em "Clientes" (view=leads): links antigos caem na página unificada.
  if (requested === "clients" && user.permissions.leads && user.permissions.clients) return "leads";
  if (!requested || !dashboardViews.has(requested) || !canAccessDashboardView(requested, user)) return fallback;
  return requested;
}

function phoneIdentityBr(value: string): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  let bare = digits.startsWith("55") && (digits.length === 12 || digits.length === 13) ? digits.slice(2) : digits;
  if (bare.length === 10) {
    const ddd = parseInt(bare.slice(0, 2), 10);
    if (ddd >= 11 && ddd <= 99 && /[6789]/.test(bare[2])) bare = bare.slice(0, 2) + "9" + bare.slice(2);
  }
  return bare;
}

function formatBrazilianPhone(value: string): string {
  if (/@lid$/i.test(value.trim())) return "Identificador privado do WhatsApp";
  const digits = value.replace(/\D/g, "");
  const national = digits.startsWith("55") && (digits.length === 12 || digits.length === 13) ? digits.slice(2) : digits;
  if (national.length !== 10 && national.length !== 11) return value;
  const areaCode = national.slice(0, 2);
  let local = national.slice(2);
  if (local.length === 8) local = `9${local}`;
  return `(${areaCode}) ${local.slice(0, 5)}-${local.slice(5)}`;
}

function conversationDisplayName(conversation: Pick<Conversation, "name" | "phone">): string {
  const name = conversation.name?.trim();
  if (!name || /@lid$/i.test(name) || name === conversation.phone) return formatBrazilianPhone(conversation.phone);
  // Nome só com emoji/símbolos (ex.: 🙏) não identifica ninguém: acrescenta o telefone.
  if (!/[\p{L}\p{N}]/u.test(name)) return `${name} · ${formatBrazilianPhone(conversation.phone)}`;
  return name;
}

function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    const prime = () => primeNotificationSound();
    window.addEventListener("pointerdown", prime, { passive: true });
    window.addEventListener("keydown", prime);
    return () => {
      window.removeEventListener("pointerdown", prime);
      window.removeEventListener("keydown", prime);
    };
  }, []);

  const loadAuth = useCallback(async () => {
    setAuthError("");
    try {
      setAuth(await api<AuthStatus>("/api/auth/status"));
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "API indisponível");
    }
  }, []);

  useEffect(() => void loadAuth(), [loadAuth]);

  if (resetToken) return <><ThemeToggle className="theme-toggle-auth" /><ResetPasswordScreen token={resetToken} /></>;
  if (activationEmail) return <><ThemeToggle className="theme-toggle-auth" /><ActivateAccountScreen email={activationEmail} requiresPassword={activationRequiresPassword} /></>;

  if (!auth) {
    return (
      <><ThemeToggle className="theme-toggle-auth" /><div className="splash">
          <Brand />
          {authError ? (
            <div className="setup-error"><p>{authError}</p><button onClick={() => void loadAuth()}>Tentar novamente</button></div>
          ) : <LoaderCircle className="spin" />}
        </div></>
    );
  }

  if (!auth.user) {
    if (auth.maintenance?.active === true && location.pathname !== "/admin") {
      return <><ThemeToggle className="theme-toggle-auth" /><MaintenancePage /></>;
    }
    return <><ThemeToggle className="theme-toggle-auth" /><AuthScreen setupRequired={auth.setupRequired} maintenance={auth.maintenance?.active === true} onAuthenticated={loadAuth} /></>;
  }
  return <><Dashboard user={auth.user} googleDrive={auth.features.googleDrive} onLogout={() => setAuth({ setupRequired: false, user: null, maintenance: auth.maintenance ?? { active: false }, features: auth.features })} /><ProvidenceGateHost /></>;
}

function ActivateAccountScreen({ email, requiresPassword }: { email: string; requiresPassword: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    if (requiresPassword && password !== String(data.get("confirmation") ?? "")) { setError("As senhas não coincidem."); return; }
    setBusy(true); setError("");
    try {
      await api("/api/auth/activate", { method: "POST", body: JSON.stringify({ email, code: data.get("code"), ...(requiresPassword ? { password } : {}) }) });
      setDone(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível confirmar o acesso."); }
    finally { setBusy(false); }
  }
  if (done) return <main className="auth-page"><section className="auth-brand"><Brand /><p>Seu acesso foi confirmado com segurança.</p></section><div className="auth-card"><span className="eyebrow">Conta ativada</span><h1>Tudo pronto</h1><p>Seu e-mail foi confirmado. Você já pode entrar no sistema.</p><button className="primary wide" onClick={() => { history.replaceState({}, "", "/"); location.reload(); }}>Ir para o login</button></div></main>;
  return <main className="auth-page"><section className="auth-brand"><Brand /><p>Confirme seu e-mail para ativar o acesso.</p></section><form className="auth-card" onSubmit={submit}><span className="eyebrow">Confirmação de e-mail</span><h1>{requiresPassword ? "Crie seu acesso" : "Digite seu código"}</h1><p className="auth-helper">Enviamos um código para <strong>{email}</strong>.</p><Field label="Código de 6 dígitos" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required />{requiresPassword && <><Field label="Criar senha" name="password" type="password" autoComplete="new-password" minLength={10} required /><Field label="Confirmar senha" name="confirmation" type="password" autoComplete="new-password" minLength={10} required /></>}{error && <p className="form-error">{error}</p>}<button className="primary wide" disabled={busy}>{busy ? "Confirmando..." : requiresPassword ? "Criar senha e confirmar" : "Confirmar e-mail"}</button></form></main>;
}

function ResetPasswordScreen({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    if (password !== String(data.get("confirmation") ?? "")) { setError("As senhas não coincidem."); return; }
    setBusy(true); setError("");
    try {
      await api("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) });
      history.replaceState({}, "", "/");
      location.reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível redefinir a senha."); }
    finally { setBusy(false); }
  }
  return <main className="auth-page"><section className="auth-brand"><Brand /><p>Crie uma nova senha para continuar com segurança.</p></section><form className="auth-card" onSubmit={submit}><span className="eyebrow">Recuperação de acesso</span><h1>Redefinir senha</h1><Field label="Nova senha" name="password" type="password" minLength={10} required /><Field label="Confirmar nova senha" name="confirmation" type="password" minLength={10} required />{error && <p className="form-error">{error}</p>}<button className="primary wide" disabled={busy}>{busy ? "Salvando..." : "Salvar nova senha"}</button></form></main>;
}

function MaintenancePage() {
  return <main className="auth-page maintenance-page">
    <section className="auth-brand">
      <Brand />
      <span className="eyebrow maintenance-eyebrow">Manutenção ativa</span>
      <h1>Sistema temporariamente indisponível</h1>
      <p>Estamos realizando uma manutenção no ambiente. O acesso da equipe será liberado assim que o administrador mestre encerrar este modo.</p>
    </section>
    <section className="maintenance-card">
      <AlertTriangle size={34} />
      <span className="eyebrow">Acesso restrito</span>
      <h2>CRM em manutenção</h2>
      <p>Os serviços estão protegidos no momento. Se você é o administrador mestre, use a entrada administrativa para continuar.</p>
      <a className="primary wide" href="/admin">Acessar como administrador</a>
    </section>
  </main>;
}

function AuthScreen({ setupRequired, maintenance = false, onAuthenticated }: { setupRequired: boolean; maintenance?: boolean; onAuthenticated: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [photoName, setPhotoName] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (!setupRequired && mode === "register") {
        if (data.get("password") !== data.get("confirmation")) throw new Error("As senhas não coincidem.");
        const result = await api<{ email: string }>("/api/auth/register", { method: "POST", body: data });
        location.href = `/?activate=${encodeURIComponent(result.email)}`;
        return;
      }
      await api(setupRequired ? "/api/auth/bootstrap" : "/api/auth/login", { method: "POST", body: JSON.stringify(Object.fromEntries(data.entries())) });
      await onAuthenticated();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível entrar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={`auth-page${maintenance ? " maintenance-page" : ""}`}>
      <section className="auth-brand">
        <Brand />
        {maintenance ? <><span className="eyebrow maintenance-eyebrow">Acesso administrativo</span><h1>Manutenção ativa</h1><p>Somente o administrador mestre pode entrar enquanto o modo de manutenção estiver ativo.</p></> : <p>Atendimento jurídico, relacionamento e documentos em um só lugar.</p>}
      </section>
      <form className={`auth-card ${mode === "register" ? "register-card" : ""}`} onSubmit={submit}>
        {!setupRequired && !maintenance && <div className="auth-tabs"><button type="button" className={mode === "login" ? "active" : ""} onClick={() => { setMode("login"); setError(""); }}>Entrar</button><button type="button" className={mode === "register" ? "active" : ""} onClick={() => { setMode("register"); setError(""); }}>Criar conta</button></div>}
        <span className="eyebrow">{maintenance ? "Acesso seguro" : setupRequired ? "Configuração inicial" : mode === "register" ? "Novo acesso" : "Acesso seguro"}</span>
        <h1>{maintenance ? "Entrar como administrador" : setupRequired ? "Criar administrador" : mode === "register" ? "Cadastre-se" : "Entrar no sistema"}</h1>
        {!maintenance && (setupRequired || mode === "register") && <Field label="Nome completo" name="name" autoComplete="name" required />}
        <Field label="E-mail" name="email" type="email" autoComplete="email" required />
        {!maintenance && mode === "register" && !setupRequired && <Field label="Perfil do Instagram" name="instagram" placeholder="@seuperfil" autoComplete="off" required />}
        {!maintenance && mode === "register" && !setupRequired && <label>Função profissional<select name="professionalRole" required defaultValue=""><option value="" disabled>Selecione sua função</option><option value="advogado">Advogado</option><option value="advogada">Advogada</option><option value="estagiario">Estagiário</option><option value="secretaria">Secretaria</option><option value="atendente_chat">Atendente de chat</option></select></label>}
        <Field label="Senha" name="password" type="password" autoComplete={setupRequired || mode === "register" ? "new-password" : "current-password"} minLength={10} required />
        {!maintenance && mode === "register" && !setupRequired && <><Field label="Confirmar senha" name="confirmation" type="password" minLength={10} required /><label className="photo-field">Foto de perfil *<span><CircleUserRound size={22} />{photoName || "Escolher foto JPG, PNG ou WebP"}</span><input name="avatar" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setPhotoName(event.target.files?.[0]?.name ?? "")} required /></label><small className="register-note">Enviaremos um código de 6 dígitos para confirmar seu e-mail.</small></>}
        {!maintenance && setupRequired && <Field label="Código de inicialização" name="bootstrapToken" type="password" required />}
        {maintenance && <p className="maintenance-auth-note">O link administrativo não substitui seu login. A validação continua sendo feita pelo servidor.</p>}
        {error && <p className="form-error">{error}</p>}
        <button className="primary wide" disabled={busy}>{busy ? "Aguarde..." : maintenance ? "Entrar como administrador" : setupRequired ? "Criar acesso" : mode === "register" ? "Cadastrar e confirmar e-mail" : "Entrar"}</button>
      </form>
    </main>
  );
}

function Dashboard({ user, googleDrive, onLogout }: { user: User; googleDrive: boolean; onLogout: () => void }) {
  const firstView: View = user.permissions.chat ? "chat" : user.permissions.leads ? "leads" : user.permissions.clients ? "clients" : user.role === "admin" ? "settings" : "chat";
  const [view, setView] = useState<View>(() => initialDashboardView(user, firstView));
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const params = new URLSearchParams(location.search);
    return params.get("view") === "lead" ? params.get("conversation") : null;
  });
  const [clientEditId, setClientEditId] = useState<string | null>(null);
  const [processPrefill, setProcessPrefill] = useState<ProcessPrefill | null>(null);
  const [processOpenId, setProcessOpenId] = useState<string | null>(null);
  const [teamChatOpen, setTeamChatOpen] = useState(false);
  const [teamUnread, setTeamUnread] = useState(0);
  const [teamMentions, setTeamMentions] = useState(0);
  const updateTeamCounts = useCallback((unread: number, mentions: number) => { setTeamUnread(unread); setTeamMentions(mentions); }, []);
  const [loading, setLoading] = useState(user.permissions.chat || user.permissions.leads);
  const conversationsLoaded = useRef(false);
  const reloadSequence = useRef(0);
  const reloadInFlight = useRef<Promise<void> | null>(null);

  const reloadConversations = useCallback(() => {
    if (reloadInFlight.current) return reloadInFlight.current;
    const request = (async () => {
      const sequence = ++reloadSequence.current;
      if (!conversationsLoaded.current) setLoading(true);
      try {
        const loaded: Conversation[] = [];
        let before: string | null = null;
        for (let page = 0; page < 100; page += 1) {
          const params = new URLSearchParams({ limit: "100" });
          if (before) params.set("before", before);
          const conversationData = await api<{ conversations: Conversation[]; hasMore?: boolean; nextCursor?: string | null }>(`/api/conversations?${params.toString()}`);
          loaded.push(...conversationData.conversations);
          const nextCursor = conversationData.nextCursor ?? null;
          if (!conversationData.hasMore || !nextCursor || nextCursor === before) break;
          before = nextCursor;
        }
        if (sequence === reloadSequence.current) {
          conversationsLoaded.current = true;
          setConversations(loaded);
          setSelectedId((current) => current && loaded.some((conversation) => conversation.id === current) ? current : null);
        }
      } finally {
        setLoading(false);
      }
    })();
    reloadInFlight.current = request;
    request.then(
      () => { if (reloadInFlight.current === request) reloadInFlight.current = null; },
      () => { if (reloadInFlight.current === request) reloadInFlight.current = null; },
    );
    return request;
  }, []);

  const loadContacts = useCallback(async () => {
    const data = await api<{ contacts: Contact[] }>("/api/contacts");
    setContacts(data.contacts);
  }, []);

  const refreshClients = useCallback(async () => {
    await Promise.all([loadContacts(), ...(user.permissions.chat || user.permissions.leads ? [reloadConversations()] : [])]);
  }, [loadContacts, reloadConversations, user.permissions.chat, user.permissions.leads]);

  useEffect(() => {
    if (!user.permissions.chat && !user.permissions.leads) return;
    const refresh = () => { if (document.visibilityState === "visible") void reloadConversations().catch(() => undefined); };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [reloadConversations, user.permissions.chat, user.permissions.leads]);
  useEffect(() => {
    if (!user.permissions.chat && !user.permissions.leads) return;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let heartbeatTimer: number | null = null;
    let fallbackTimer: number | null = null;
    let refreshTimer: number | null = null;
    const presenceTimers = new Map<string, number>();
    let presenceExpiry: number | null = null;
    let awaitingPong = false;
    let stopped = false;

    const clearHeartbeat = () => {
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
      awaitingPong = false;
    };
    const scheduleRefresh = () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void reloadConversations().catch(() => undefined), 100);
    };
    const connect = () => {
      if (stopped || socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING) return;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${location.host}/api/conversations/ws`);
      socket.onopen = () => {
        if (!conversationsLoaded.current) void reloadConversations().catch(() => undefined);
        clearHeartbeat();
        heartbeatTimer = window.setInterval(() => {
          if (socket?.readyState !== WebSocket.OPEN) return;
          if (awaitingPong) { socket.close(4000, "heartbeat timeout"); return; }
          awaitingPong = true;
          socket.send("ping");
        }, 25_000);
      };
      socket.onmessage = (event) => {
        if (event.data === "pong") { awaitingPong = false; return; }
        try {
          const data = JSON.parse(event.data) as { type?: string; conversationId?: string; status?: string; online?: boolean; lastSeenAt?: string };
          if (data.type === "message.incoming") playNotificationSound(0.18);
          if (data.type === "conversation.updated") scheduleRefresh();
          if (data.type === "conversation.presence" && data.conversationId) {
            const id = data.conversationId;
            const status = data.status === "composing" || data.status === "recording" ? data.status : null;
            setConversations((current) => current.map((item) => item.id !== id ? item : {
              ...item,
              presenceStatus: status,
              online: data.online === undefined ? item.online : data.online,
              lastSeenAt: data.lastSeenAt ?? item.lastSeenAt,
            }));
            const previous = presenceTimers.get(id);
            if (previous) window.clearTimeout(previous);
            if (status) presenceTimers.set(id, window.setTimeout(() => {
              presenceTimers.delete(id);
              setConversations((current) => current.map((item) => item.id === id ? { ...item, presenceStatus: null } : item));
            }, 9_000));
          }
        } catch { /* mensagens de controle são ignoradas */ }
      };
      socket.onclose = () => {
        clearHeartbeat();
        socket = null;
        if (!stopped) reconnectTimer = window.setTimeout(connect, 1_500);
      };
    };

    const reconnectWhenVisible = () => {
      if (document.visibilityState === "visible") connect();
    };
    connect();
    // "Online" sem sinal há mais de 5 min deixa de valer (a Z-API nem sempre avisa a saída).
    presenceExpiry = window.setInterval(() => {
      setConversations((current) => current.some((item) => item.online && (!item.lastSeenAt || Date.now() - new Date(item.lastSeenAt).getTime() >= 5 * 60 * 1000))
        ? current.map((item) => item.online && (!item.lastSeenAt || Date.now() - new Date(item.lastSeenAt).getTime() >= 5 * 60 * 1000) ? { ...item, online: false } : item)
        : current);
    }, 30_000);
    fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === "visible" && socket?.readyState !== WebSocket.OPEN) void reloadConversations().catch(() => undefined);
    }, 30_000);
    document.addEventListener("visibilitychange", reconnectWhenVisible);
    return () => {
      stopped = true;
      if (presenceExpiry !== null) window.clearInterval(presenceExpiry);
      presenceTimers.forEach((timer) => window.clearTimeout(timer));
      document.removeEventListener("visibilitychange", reconnectWhenVisible);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      clearHeartbeat();
      socket?.close(1000, "dashboard closed");
    };
  }, [reloadConversations, user.permissions.chat, user.permissions.leads]);
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState !== "visible") return;
      void Promise.all([
        api("/api/auth/presence", { method: "POST" }),
        api("/api/auth/activity", { method: "POST", body: JSON.stringify({ page: view }) }),
      ]).catch(() => undefined);
    };
    ping();
    const timer = window.setInterval(ping, 60 * 1000);
    document.addEventListener("visibilitychange", ping);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", ping); };
  }, [view]);
  useEffect(() => {
    if (view === "clients" || view === "drive" || view === "calendar" || view === "tasks" || view === "processes" || view === "accessory" || view === "leads") void loadContacts();
  }, [loadContacts, view]);
  const selected = conversations.find((conversation) => conversation.id === selectedId) ?? null;

  useEffect(() => {
    if (view !== "chat" || !selected || selected.unreadCount <= 0) return;
    const conversationId = selected.id;
    setConversations((current) => current.map((item) => item.id === conversationId ? { ...item, unreadCount: 0, waitingSince: null, serviceStatus: item.serviceStatus === "new" ? "in_progress" : item.serviceStatus, assigneeId: item.assigneeId ?? user.id, assigneeName: item.assigneeName ?? user.name } : item));
    void api<{ assigneeId: string; assigneeName: string; serviceStatus: ServiceStatus }>(`/api/conversations/${conversationId}/read`, { method: "POST" })
      .then((result) => setConversations((current) => current.map((item) => item.id === conversationId ? { ...item, unreadCount: 0, waitingSince: null, assigneeId: result.assigneeId, assigneeName: result.assigneeName, serviceStatus: result.serviceStatus } : item)))
      .catch(() => void reloadConversations());
  }, [reloadConversations, selected, user.name, view]);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    onLogout();
  }

  // "Iniciar conversa" num cartão de contato: recarrega a lista, seleciona a conversa nova (vazia) e abre o chat.
  useEffect(() => {
    const openConversation = (event: Event) => {
      const id = (event as CustomEvent<{ conversationId?: string }>).detail?.conversationId;
      if (!id) return;
      void reloadConversations().catch(() => undefined).then(() => { setSelectedId(id); setView("chat"); const url = new URL(window.location.href); url.searchParams.set("view", "chat"); url.searchParams.delete("conversation"); window.history.replaceState({ ...window.history.state, view: "chat" }, "", url); });
    };
    window.addEventListener("karrer:open-conversation", openConversation);
    return () => window.removeEventListener("karrer:open-conversation", openConversation);
  }, [reloadConversations]);

  function navigate(next: View, conversationId?: string | null) {
    setView(next);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("view", next);
    if (next === "lead" && conversationId) nextUrl.searchParams.set("conversation", conversationId);
    else nextUrl.searchParams.delete("conversation");
    window.history.replaceState({ ...window.history.state, view: next }, "", nextUrl);
  }

  return (
    <div className="app-shell">
      <Sidebar view={view} user={user} unread={conversations.filter((item) => !item.lostAt).reduce((sum, item) => sum + item.unreadCount, 0)} teamUnread={teamUnread} teamMentions={teamMentions} teamChatOpen={teamChatOpen} onTeamChat={() => setTeamChatOpen((current) => !current)} onNavigate={navigate} onLogout={logout} />
      <main className="workspace">
        <PageBoundary key={view}>
        <Suspense fallback={<div className="page-loader" role="status" aria-live="polite"><LoaderCircle className="spin" /> Carregando...</div>}>
        {loading ? <div className="page-loader" role="status" aria-live="polite"><LoaderCircle className="spin" /> Carregando atendimento...</div> : null}
        {view === "welcome" && <WelcomePage user={user} onNavigate={navigate} />}
        {view === "chat" && user.permissions.chat && <ChatPage currentUser={user} conversations={conversations} selected={selected} onSelect={setSelectedId} onOpenLead={() => selected ? navigate("lead", selected.id) : navigate("lead")} onRefresh={reloadConversations} />}
        {view === "leads" && user.permissions.leads && <LeadsPage currentUserId={user.id} conversations={conversations} contacts={contacts} onOpen={(id) => { setSelectedId(id); navigate("lead", id); }} onRefresh={reloadConversations} googleDrive={googleDrive} canManageDrive={Boolean(user.permissions.clients)} canEditContacts={Boolean(user.permissions.clients)} refreshClients={refreshClients} editRequestId={clientEditId} onEditRequestHandled={() => setClientEditId(null)} />}
        {view === "lead" && user.permissions.leads && <LeadDetail conversation={selected} onBack={() => navigate("leads")} onChat={() => user.permissions.chat && navigate("chat")} onEdit={() => { if (selected) { setClientEditId(selected.contactId); navigate(user.permissions.leads ? "leads" : "clients"); } }} canEdit={user.permissions.clients} onRefresh={reloadConversations} />}
        {view === "clients" && user.permissions.clients && <ClientsPage contacts={contacts} googleDrive={googleDrive} canManageDrive onRefresh={refreshClients} initialSelectedId={clientEditId} />}
        {view === "processes" && (user.permissions.processes || user.role === "admin") && <ProcessesPage currentUser={user} contacts={contacts} initialProcessId={processOpenId} onInitialProcessOpened={() => setProcessOpenId(null)} newProcessPrefill={processPrefill} onNewProcessPrefillHandled={() => setProcessPrefill(null)} taskEditor={user.permissions.tasks || user.role === "admin" ? (editor) => <ProcessTaskEditor currentUser={user} {...editor} /> : undefined} />}
        {view === "accessory" && (user.permissions.accessory || user.role === "admin") && <AccessoryProcessesPage currentUser={user} contacts={contacts} />}
        {view === "drive" && (user.permissions.drive || user.role === "admin") && <DrivePanel contacts={contacts} googleDrive={googleDrive} onBack={() => navigate(user.permissions.leads ? "leads" : "clients")} />}
        {view === "calendar" && (user.permissions.agenda || user.role === "admin") && <CalendarPage contacts={contacts} conversations={conversations} currentUser={user} />}
        {view === "contracts" && user.permissions.leads && <ContractsPage />}
        {view === "agents" && <AgentsPage />}
        {view === "tasks" && (user.permissions.tasks || user.role === "admin") && <TasksPage contacts={contacts} conversations={conversations} currentUser={user} />}
        {view === "publications" && (user.permissions.publications || user.role === "admin") && <PublicationsPage currentUser={user} />}
        {view === "controladoria" && (user.permissions.publications || user.role === "admin") && <ControladoriaPage renderProcessModal={user.permissions.processes || user.role === "admin" ? (processId, onClose) => <ProcessesPage modalOnly currentUser={user} contacts={contacts} initialProcessId={processId} onInitialProcessOpened={() => undefined} onModalClosed={onClose} taskEditor={user.permissions.tasks || user.role === "admin" ? (editor) => <ProcessTaskEditor currentUser={user} {...editor} /> : undefined} /> : undefined} canRunHistory={user.role === "admin"} onOpenPublications={() => navigate("publications")} onOpenProcess={user.permissions.processes || user.role === "admin" ? (processId) => { setProcessOpenId(processId); navigate("processes"); } : undefined} />}
        {view === "legal" && (user.permissions.legal || user.role === "admin") && <LegalPage onEditClient={user.permissions.clients ? (contactId) => { setClientEditId(contactId); navigate("clients"); } : undefined} currentUserId={user.id} canRegisterProcess={Boolean(user.permissions.processes || user.role === "admin")} onRegisterProcess={(prefill) => { setProcessPrefill(prefill); navigate("processes"); }} onOpenLead={(conversationId) => { setSelectedId(conversationId); navigate("lead", conversationId); }} onOpenProcess={(processId) => { setProcessOpenId(processId); navigate("processes"); }} />}
        {view === "settings" && user.isOwner && <SettingsPage currentUser={user} />}
        {view === "activity" && user.isOwner && <ActivityPage />}
        {view === "api-hub" && canAccessDashboardView("api-hub", user) && <ApiHubPage currentUser={user} />}
        </Suspense>
        </PageBoundary>
      </main>
      <TeamChat user={user} open={teamChatOpen} onClose={() => setTeamChatOpen(false)} onCounts={updateTeamCounts} />
      <TaskAlertPopup user={user} onOpenTasks={() => navigate("tasks")} />
      <LoginAlertPopup user={user} onOpenProcess={(processId) => { setProcessOpenId(processId); navigate("processes"); }} onOpenTasks={() => navigate("tasks")} onOpenPublications={() => navigate("publications")} />
      <ProcessAlertPopup user={user} onOpenProcess={(processId) => { setProcessOpenId(processId); navigate("processes"); }} />
    </div>
  );
}

function taskIsPending(task: Task): boolean {
  return task.status === "todo" || task.status === "in_progress";
}

function taskIsCritical(task: Task): boolean {
  if (!taskIsPending(task)) return false;
  if (task.priority === "urgent") return true;
  if (!task.dueAt) return false;
  const dueAt = new Date(task.dueAt).getTime();
  return Number.isFinite(dueAt) && dueAt - Date.now() <= 72 * 60 * 60 * 1000;
}

function taskDueLabel(task: Task): string {
  if (!task.dueAt) return "Sem prazo definido";
  const dueAt = new Date(task.dueAt);
  if (Number.isNaN(dueAt.getTime())) return "Prazo não informado";
  return `Prazo final: ${dueAt.toLocaleDateString("pt-BR", { timeZone: "America/Manaus", day: "2-digit", month: "2-digit", year: "numeric" })} às ${dueAt.toLocaleTimeString("pt-BR", { timeZone: "America/Manaus", hour: "2-digit", minute: "2-digit" })}`;
}

function taskDueBadge(task: Task): string {
  if (!task.dueAt) return "Sem prazo";
  const difference = new Date(task.dueAt).getTime() - Date.now();
  if (!Number.isFinite(difference)) return "Sem prazo";
  if (difference < 0) {
    const days = Math.max(1, Math.ceil(Math.abs(difference) / 86400000));
    return `${days}d atraso`;
  }
  if (difference < 86400000) return "Vence hoje";
  const days = Math.ceil(difference / 86400000);
  return `Vence em ${days}d`;
}

function TaskAlertPopup({ user, onOpenTasks }: { user: User; onOpenTasks: () => void }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [open, setOpen] = useState(false);
  const deferredFingerprint = useRef("");
  const storageKey = `karrer.task-alert.ack.${user.id}`;
  const teamScope = user.role === "admin"; // administrador acompanha a equipe inteira, sem janela automática
  const alertsHost = useSidebarAlertsHost();
  const load = useCallback(async () => {
    try {
      const result = await api<{ tasks: Task[] }>(teamScope ? "/api/tasks?limit=100" : "/api/tasks?mine=1&limit=50");
      const pending = result.tasks.filter(taskIsPending);
      const critical = pending.filter(taskIsCritical);
      setTasks(pending);
      if (!critical.length) {
        setOpen(false);
        return;
      }
      // A abertura automática é do LoginAlertPopup (uma vez por sessão); aqui só atualiza o contador da barra lateral.
    } catch {
      // O alerta não deve bloquear o uso do sistema quando a consulta falhar.
    }
  }, [storageKey, teamScope]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 60_000);
    const refresh = () => void load();
    window.addEventListener("karrer:tasks-updated", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("karrer:tasks-updated", refresh); };
  }, [load]);

  if (!tasks.length) return null;
  const criticalTasks = tasks.filter(taskIsCritical);
  const overdueCount = criticalTasks.filter((task) => task.dueAt && new Date(task.dueAt).getTime() < Date.now()).length;
  const visibleTasks = [...tasks].sort((left, right) => Number(taskIsCritical(right)) - Number(taskIsCritical(left))).slice(0, 5);
  const fingerprint = criticalTasks.map((task) => `${task.id}:${task.status}:${task.dueAt ?? ""}`).join("|");
  function closeForLater() {
    deferredFingerprint.current = fingerprint;
    setOpen(false);
  }
  function acknowledge() {
    window.localStorage.setItem(storageKey, fingerprint);
    deferredFingerprint.current = fingerprint;
    setOpen(false);
  }
  function openTaskPage() {
    setOpen(false);
    onOpenTasks();
  }

  return <>
    {alertsHost && createPortal(<button type="button" className={`task-alert-launcher${criticalTasks.length ? " task-alert-launcher-critical" : ""}`} onClick={() => setOpen(true)} aria-label={teamScope ? "Abrir tarefas e prazos da equipe" : "Abrir minhas tarefas e prazos"}>
      <Bell size={17} /><em>{teamScope ? "Tarefas da equipe" : "Minhas tarefas"}</em><span>{criticalTasks.length || tasks.length}</span>
    </button>, alertsHost)}
    {open && <div className="task-alert-backdrop" onMouseDown={(event) => event.target === event.currentTarget && closeForLater()}>
      <section className="task-alert-modal" role="dialog" aria-modal="true" aria-label="Minhas tarefas e prazos">
        <header className={criticalTasks.length ? "task-alert-header-critical" : ""}>
          <div className="task-alert-header-icon">{criticalTasks.length ? <AlertTriangle size={21} /> : <Bell size={20} />}</div>
          <div><span>{criticalTasks.length ? "Atenção urgente" : "Minhas tarefas"}</span><h2>{criticalTasks.length ? `${criticalTasks.length} ${criticalTasks.length === 1 ? "tarefa" : "tarefas"} com prazo crítico` : `${tasks.length} tarefas pendentes`}</h2><p>{overdueCount ? `${overdueCount} já ${overdueCount === 1 ? "vencida" : "vencidas"} — ação imediata necessária` : "Confira suas tarefas e prazos."}</p></div>
          <button type="button" className="task-alert-close" onClick={closeForLater} aria-label="Fechar">×</button>
        </header>
        <div className="task-alert-list">
          {visibleTasks.map((task) => <button type="button" className={`task-alert-item task-alert-task-${task.status}${taskIsCritical(task) ? " task-alert-item-critical" : ""}`} key={task.id} onClick={openTaskPage}>
            <span className="task-alert-item-icon">{taskIsCritical(task) ? <AlertTriangle size={15} /> : <ListTodo size={15} />}</span>
            <span className="task-alert-item-copy"><strong>{task.title}</strong><small>{taskDueLabel(task)}</small></span>
            <span className={`task-alert-badge${taskIsCritical(task) ? " task-alert-badge-critical" : ""}`}>{taskDueBadge(task)}</span><ChevronRight size={16} />
          </button>)}
          {tasks.length > visibleTasks.length && <button type="button" className="task-alert-more" onClick={openTaskPage}>Ver todas as {tasks.length} tarefas</button>}
        </div>
        <footer className="task-alert-actions"><button type="button" className="outline" onClick={closeForLater}>Ver depois</button><button type="button" className="primary" onClick={acknowledge}>Entendido — vou resolver</button></footer>
      </section>
    </div>}
  </>;
}

const processAlertUrgencyLabels: Record<"urgente" | "prioritario", string> = { urgente: "Urgente", prioritario: "Prioritário" };

function processAlertDueLabel(alert: ProcessAlert): string {
  if (!alert.dueOn) return "Prazo ainda não identificado";
  const due = new Date(`${alert.dueOn}T12:00:00`);
  if (Number.isNaN(due.getTime())) return "Prazo não informado";
  const diffDays = Math.ceil((due.getTime() - Date.now()) / 86400000);
  if (diffDays < 0) return `Prazo fatal: ${due.toLocaleDateString("pt-BR")} (${Math.abs(diffDays)}d de atraso)`;
  if (diffDays === 0) return `Prazo fatal: hoje (${due.toLocaleDateString("pt-BR")})`;
  return `Prazo fatal: ${due.toLocaleDateString("pt-BR")} (em ${diffDays}d)`;
}

/** Posição dos alertas: dentro da barra lateral (não flutua sobre o chat). Devolve null até o anfitrião existir. */
function useSidebarAlertsHost(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const find = () => setHost(document.getElementById("sidebar-alerts"));
    find();
    const observer = new MutationObserver(find);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return host;
}

/**
 * Pop-up ao entrar no sistema (uma vez por sessão, em qualquer tela): intimações urgentes dos processos do usuário
 * (criminais primeiro) e tarefas críticas dele. O administrador acompanha a equipe pela barra lateral e não recebe o pop-up.
 */
function LoginAlertPopup({ user, onOpenProcess, onOpenTasks, onOpenPublications }: { user: User; onOpenProcess: (processId: string) => void; onOpenTasks: () => void; onOpenPublications: () => void }) {
  const [alerts, setAlerts] = useState<ProcessAlert[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [open, setOpen] = useState(false);
  const sessionKey = `karrer.login-alert.${user.id}`;
  useEffect(() => {
    if (user.role === "admin") return;
    try { if (window.sessionStorage.getItem(sessionKey)) return; } catch { /* sessionStorage indisponível: segue sem trava */ }
    let cancelled = false;
    void (async () => {
      const [processResult, taskResult] = await Promise.all([
        api<{ alerts: ProcessAlert[] }>("/api/processes/alerts").catch(() => ({ alerts: [] as ProcessAlert[] })),
        api<{ tasks: Task[] }>("/api/tasks?mine=1&limit=100").catch(() => ({ tasks: [] as Task[] })),
      ]);
      if (cancelled) return;
      try { window.sessionStorage.setItem(sessionKey, "1"); } catch { /* ignora */ }
      const list = (Array.isArray(processResult.alerts) ? processResult.alerts : []).slice()
        .sort((left, right) => Number(right.isCriminal) - Number(left.isCriminal) || Number(right.urgencyLevel === "prioritario") - Number(left.urgencyLevel === "prioritario"));
      const urgentTasks = (Array.isArray(taskResult.tasks) ? taskResult.tasks : []).filter((task) => taskIsPending(task) && taskIsCritical(task));
      if (!list.length && !urgentTasks.length) return;
      setAlerts(list); setTasks(urgentTasks); setOpen(true);
    })();
    return () => { cancelled = true; };
  }, [sessionKey, user.role]);
  if (!open) return null;
  const criminalCount = alerts.filter((alert) => alert.isCriminal).length;
  const total = alerts.length + tasks.length;
  const visibleAlerts = alerts.slice(0, 6);
  const visibleTasks = tasks.slice(0, 6);
  const close = () => setOpen(false);
  return <div className="task-alert-backdrop login-alert-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}>
    <section className="task-alert-modal login-alert-modal" role="dialog" aria-modal="true" aria-label="Alertas ao entrar no sistema">
      <header className="task-alert-header-critical">
        <div className="task-alert-header-icon"><AlertTriangle size={21} /></div>
        <div><span>Atenção ao entrar</span><h2>{total} {total === 1 ? "item exige" : "itens exigem"} sua atenção</h2>
          <p>{alerts.length ? `${alerts.length} ${alerts.length === 1 ? "intimação" : "intimações"}${criminalCount ? ` (${criminalCount} ${criminalCount === 1 ? "criminal" : "criminais"})` : ""}` : "Nenhuma intimação urgente"}{tasks.length ? ` · ${tasks.length} ${tasks.length === 1 ? "tarefa crítica" : "tarefas críticas"}` : ""}</p></div>
        <button type="button" className="task-alert-close" onClick={close} aria-label="Fechar">×</button>
      </header>
      <div className="task-alert-list">
        {visibleAlerts.length > 0 && <h3 className="login-alert-section">Intimações nos seus processos</h3>}
        {visibleAlerts.map((alert) => <button type="button" className={`task-alert-item${alert.isCriminal || alert.urgencyLevel === "prioritario" ? " task-alert-item-critical" : ""}`} key={alert.publicationId} onClick={() => { close(); onOpenProcess(alert.processId); }}>
          <span className="task-alert-item-icon">{alert.isCriminal ? <ShieldAlert size={15} /> : alert.urgencyLevel === "prioritario" ? <AlertTriangle size={15} /> : <Gavel size={15} />}</span>
          <span className="task-alert-item-copy"><strong>{alert.processTitle}</strong><small>{alert.cnjNumber ?? alert.processInternalCode} — {processAlertDueLabel(alert)}</small></span>
          <span className={`task-alert-badge${alert.isCriminal || alert.urgencyLevel === "prioritario" ? " task-alert-badge-critical" : ""}`}>{alert.isCriminal ? "Criminal" : processAlertUrgencyLabels[alert.urgencyLevel === "prioritario" ? "prioritario" : "urgente"]}</span><ChevronRight size={16} />
        </button>)}
        {alerts.length > visibleAlerts.length && <button type="button" className="task-alert-more" onClick={() => { close(); onOpenPublications(); }}>Ver todas as {alerts.length} intimações</button>}
        {visibleTasks.length > 0 && <h3 className="login-alert-section">Tarefas urgentes</h3>}
        {visibleTasks.map((task) => <button type="button" className={`task-alert-item task-alert-item-critical task-alert-task-${task.status}`} key={task.id} onClick={() => { close(); onOpenTasks(); }}>
          <span className="task-alert-item-icon"><AlertTriangle size={15} /></span>
          <span className="task-alert-item-copy"><strong>{task.title}</strong><small>{task.dueAt ? `Prazo final: ${new Date(task.dueAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : "Sem prazo definido"}</small></span>
          <span className="task-alert-badge task-alert-badge-critical">{taskDueBadge(task)}</span><ChevronRight size={16} />
        </button>)}
        {tasks.length > visibleTasks.length && <button type="button" className="task-alert-more" onClick={() => { close(); onOpenTasks(); }}>Ver todas as {tasks.length} tarefas</button>}
      </div>
      <footer className="task-alert-actions"><button type="button" className="outline" onClick={close}>Ver depois</button><button type="button" className="primary" onClick={close}>Entendido — vou verificar</button></footer>
    </section>
  </div>;
}

function ProcessAlertPopup({ user, onOpenProcess }: { user: User; onOpenProcess: (processId: string) => void }) {
  const [alerts, setAlerts] = useState<ProcessAlert[]>([]);
  const [open, setOpen] = useState(false);
  const deferredFingerprint = useRef("");
  const storageKey = `karrer.process-alert.ack.${user.id}`;
  const teamScope = user.role === "admin";
  const alertsHost = useSidebarAlertsHost();
  const load = useCallback(async () => {
    try {
      const result = await api<{ alerts: ProcessAlert[] }>(teamScope ? "/api/processes/alerts?team=1" : "/api/processes/alerts");
      const list = Array.isArray(result.alerts) ? result.alerts : [];
      setAlerts(list);
      if (!list.length) { setOpen(false); return; }
    } catch {
      setAlerts([]);
      // O alerta não deve bloquear o uso do sistema quando a consulta falhar.
    }
  }, [storageKey, teamScope]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 60_000);
    const refresh = () => void load();
    window.addEventListener("karrer:process-alerts-updated", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("karrer:process-alerts-updated", refresh); };
  }, [load]);

  if (!alerts.length) return null;
  const prioritarioCount = alerts.filter((alert) => alert.urgencyLevel === "prioritario").length;
  const visibleAlerts = [...alerts].sort((left, right) => Number(left.urgencyLevel === "prioritario" ? 0 : 1) - Number(right.urgencyLevel === "prioritario" ? 0 : 1)).slice(0, 5);
  const fingerprint = alerts.map((alert) => `${alert.publicationId}:${alert.urgencyLevel}`).join("|");
  function closeForLater() { deferredFingerprint.current = fingerprint; setOpen(false); }
  function acknowledge() { window.localStorage.setItem(storageKey, fingerprint); deferredFingerprint.current = fingerprint; setOpen(false); }
  function openProcess(alert: ProcessAlert) { setOpen(false); onOpenProcess(alert.processId); }

  return <>
    {alertsHost && createPortal(<button type="button" className={`task-alert-launcher process-alert-launcher${prioritarioCount ? " task-alert-launcher-critical" : ""}`} onClick={() => setOpen(true)} aria-label={teamScope ? "Abrir intimações urgentes da equipe" : "Abrir intimações urgentes dos meus processos"}>
      <Gavel size={17} /><em>{teamScope ? "Intimações da equipe" : "Minhas intimações"}</em><span>{alerts.length}</span>
    </button>, alertsHost)}
    {open && <div className="task-alert-backdrop" onMouseDown={(event) => event.target === event.currentTarget && closeForLater()}>
      <section className="task-alert-modal" role="dialog" aria-modal="true" aria-label="Intimações urgentes dos meus processos">
        <header className={prioritarioCount ? "task-alert-header-critical" : ""}>
          <div className="task-alert-header-icon">{prioritarioCount ? <AlertTriangle size={21} /> : <Gavel size={20} />}</div>
          <div><span>Intimações nos seus processos</span><h2>{alerts.length} {alerts.length === 1 ? "intimação exige atenção" : "intimações exigem atenção"}</h2><p>{prioritarioCount ? `${prioritarioCount} ${prioritarioCount === 1 ? "no nível prioritário" : "no nível prioritário"} — prazo no limite ou sem prazo identificado` : "Prazos se aproximando nos processos sob sua responsabilidade."}</p></div>
          <button type="button" className="task-alert-close" onClick={closeForLater} aria-label="Fechar">×</button>
        </header>
        <div className="task-alert-list">
          {visibleAlerts.map((alert) => <button type="button" className={`task-alert-item${alert.urgencyLevel === "prioritario" ? " task-alert-item-critical" : ""}`} key={alert.publicationId} onClick={() => openProcess(alert)}>
            <span className="task-alert-item-icon">{alert.urgencyLevel === "prioritario" ? <AlertTriangle size={15} /> : <Gavel size={15} />}</span>
            <span className="task-alert-item-copy"><strong>{alert.processTitle}{alert.isCriminal ? " · Criminal" : ""}</strong><small>{alert.cnjNumber ?? alert.processInternalCode} — {processAlertDueLabel(alert)}</small></span>
            <span className={`task-alert-badge${alert.urgencyLevel === "prioritario" ? " task-alert-badge-critical" : ""}`}>{processAlertUrgencyLabels[alert.urgencyLevel === "medio" ? "urgente" : alert.urgencyLevel]}</span><ChevronRight size={16} />
          </button>)}
          {alerts.length > visibleAlerts.length && <button type="button" className="task-alert-more" onClick={() => alerts[0] && openProcess(alerts[0])}>Ver todas as {alerts.length} intimações</button>}
        </div>
        <footer className="task-alert-actions"><button type="button" className="outline" onClick={closeForLater}>Ver depois</button><button type="button" className="primary" onClick={acknowledge}>Entendido — vou verificar</button></footer>
      </section>
    </div>}
  </>;
}

function Sidebar({ view, user, unread, teamUnread, teamMentions, teamChatOpen, onTeamChat, onNavigate, onLogout }: { view: View; user: User; unread: number; teamUnread: number; teamMentions: number; teamChatOpen: boolean; onTeamChat: () => void; onNavigate: (view: View) => void; onLogout: () => Promise<void> }) {
  const allItems: Array<{ id: View; label: string; icon: typeof MessageCircle; allowed: boolean }> = [
    { id: "welcome", label: "Bem-vindo", icon: Sparkles, allowed: true },
    { id: "chat", label: "Chat de atendimento", icon: MessageCircle, allowed: user.permissions.chat },
    { id: "leads", label: "Clientes", icon: Users, allowed: user.permissions.leads },
    { id: "contracts", label: "Contratos", icon: FileSignature, allowed: user.permissions.contracts || Boolean(user.isOwner) },
    { id: "clients", label: "Clientes", icon: Users, allowed: user.permissions.clients && !user.permissions.leads },
    { id: "processes", label: "Processos", icon: BriefcaseBusiness, allowed: user.permissions.processes || Boolean(user.isOwner) },
    { id: "accessory", label: "Processos Assessoria", icon: FileText, allowed: user.permissions.accessory || Boolean(user.isOwner) },
    { id: "drive", label: "Google Drive", icon: HardDrive, allowed: user.permissions.drive || Boolean(user.isOwner) },
    { id: "calendar", label: "Agenda", icon: CalendarDays, allowed: user.permissions.agenda || Boolean(user.isOwner) },
    { id: "tasks", label: "Tarefas", icon: ListTodo, allowed: user.permissions.tasks || Boolean(user.isOwner) },
    { id: "publications", label: "Intimações", icon: Gavel, allowed: user.permissions.publications || Boolean(user.isOwner) },
    { id: "controladoria", label: "Controladoria", icon: ClipboardCheck, allowed: user.permissions.controladoria || Boolean(user.isOwner) },
    { id: "legal", label: "Jurídico", icon: Scale, allowed: user.permissions.legal || Boolean(user.isOwner) },
    { id: "agents", label: "Agentes", icon: Bot, allowed: user.permissions.agents || Boolean(user.isOwner) },
  ];
  const items = allItems.filter((item) => item.allowed);
  return (
    <aside className="sidebar">
      <div className="accent-line" />
      <div className="sidebar-inner">
        <Brand />
        <span className="sidebar-label">Atendimento</span>
        <nav>
          {items.map(({ id, label, icon: Icon }) => (
            <button key={id} aria-label={id === "chat" ? "Chat" : id === "clients" ? "Clientes" : label} data-mobile-label={id === "chat" ? "Chat" : id === "clients" ? "Clientes" : label} className={(view === id || (view === "lead" && id === "leads")) ? "active" : ""} onClick={() => onNavigate(id)}>
              <Icon size={18} /><span>{label}</span>{id === "chat" && unread > 0 && <b>{unread}</b>}
            </button>
          ))}
          <button type="button" className={`team-nav ${teamChatOpen ? "active" : ""}`} aria-label="Chat interno da equipe" aria-expanded={teamChatOpen} data-mobile-label="Equipe" title={teamMentions ? `${teamMentions} menções não lidas` : "Chat interno da equipe"} onClick={onTeamChat}><MessageSquare size={18} /><span>Equipe</span>{teamUnread > 0 && <b className={teamMentions ? "team-nav-mentioned" : ""}>{teamUnread > 99 ? "99+" : teamUnread}</b>}</button>
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-alerts" id="sidebar-alerts" />
          <div className="sidebar-user">
            <Avatar name={user.name} imageUrl={user.avatarUrl} size="sm" />
            <span><strong>{user.name}</strong><small>Online <i /></small></span>
            <button className="logout-button" title="Sair" aria-label="Sair" onClick={() => void onLogout()}><LogOut size={17} /></button>
          </div>
          <ThemeToggle />
          {user.isOwner && <button className={`settings-nav ${view === "activity" ? "active" : ""}`} onClick={() => onNavigate("activity")}><span><Clock3 size={18} /></span><strong>Atividade da equipe</strong></button>}
          {canAccessDashboardView("api-hub", user) && <button className={`settings-nav ${view === "api-hub" ? "active" : ""}`} onClick={() => onNavigate("api-hub")}><span><Cable size={18} /></span><strong>API Hub</strong></button>}
          {user.isOwner && <button className={`settings-nav ${view === "settings" ? "active" : ""}`} onClick={() => onNavigate("settings")}><span><Settings size={18} /></span><strong>Configurações</strong></button>}
        </div>
      </div>
    </aside>
  );
}

function ChatPage({ currentUser, conversations, selected, onSelect, onOpenLead, onRefresh }: { currentUser: User; conversations: Conversation[]; selected: Conversation | null; onSelect: (id: string | null) => void; onOpenLead: () => void; onRefresh: () => Promise<void> }) {
  const messagesCacheRef = useRef<Map<string, Message[]>>(new Map());
  const [filter, setFilter] = useState<ConversationFilter>("all");
  const [sort, setSort] = useState<ConversationSort>("recent");
  const [channelFilter, setChannelFilter] = useState<"all" | "traffic" | "karrer">("all");
  const [search, setSearch] = useState("");
  const [attendants, setAttendants] = useState<Array<{ id: string; name: string }>>([]);
  const [assigning, setAssigning] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [updatingLuna, setUpdatingLuna] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [channels, setChannels] = useState<ZApiChannel[]>([]);
  const [actionError, setActionError] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!currentUser.permissions.chat) return;
    void api<{ attendants: Array<{ id: string; name: string }> }>("/api/chat/attendants").then((data) => setAttendants(data.attendants)).catch(() => setAttendants([]));
    void api<{ channels?: ZApiChannel[] }>("/api/chat/zapi-channels").then((data) => setChannels(Array.isArray(data.channels) ? data.channels : [])).catch(() => setChannels([]));
  }, [currentUser.permissions.chat]);
  async function assign(userId: string) {
    if (!selected || assigning) return;
    setAssigning(true);
    setActionError("");
    try {
      await api(`/api/conversations/${selected.id}/assignee`, { method: "PATCH", body: JSON.stringify({ userId: userId || null }) });
      await onRefresh();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Não foi possível direcionar o atendimento.");
    } finally { setAssigning(false); }
  }
  async function updateStatusFlow(status: ServiceStatus, stage: LeadStage | null, forwardToLegalTeam = false, forwardMessage = "", contractCount?: number) {
    if (!selected || updatingStatus) return;
    const currentStage = leadStageValue(selected.stage);
    if (status === selected.serviceStatus && (stage === null || stage === currentStage) && !forwardToLegalTeam && contractCount === undefined) return;
    setUpdatingStatus(true);
    setActionError("");
    try {
      const saved = await api<{ legalForwardError?: string }>(`/api/conversations/${selected.id}/status`, { method: "PATCH", body: JSON.stringify({ status, ...(stage ? { stage } : {}), ...(contractCount ? { contractCount } : {}), ...(stage === "contract_signed" || stage === "forwarded_legal" ? { legalNote: forwardMessage.trim() || null } : {}) }) });
      // Contrato assinado: o servidor já avisou a Dra. Kariny e criou a tarefa; se isso falhar, o status continua salvo.
      if (saved.legalForwardError) setActionError(`Status salvo, mas o aviso à Dra. Kariny falhou: ${saved.legalForwardError}`);
      await onRefresh();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Não foi possível atualizar o status e a etapa do lead.");
    } finally { setUpdatingStatus(false); }
  }
  async function toggleLuna() {
    if (!selected || updatingLuna) return;
    const enabled = !selected.lunaAutonomousEnabled;
    if (enabled && !window.confirm("Ativar a Luna nesta conversa? O atendimento humano atual será removido e as próximas mensagens do cliente poderão receber resposta automática.")) return;
    setUpdatingLuna(true);
    setActionError("");
    try {
      await api(`/api/conversations/${selected.id}/luna`, { method: "PATCH", body: JSON.stringify({ enabled }) });
      await onRefresh();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Não foi possível alterar o atendimento da Luna.");
    } finally { setUpdatingLuna(false); }
  }
  async function archiveConversation(archived: boolean) {
    if (!selected) return;
    setActionError("");
    try {
      await api(`/api/conversations/${selected.id}/archive`, { method: "PATCH", body: JSON.stringify({ archived }) });
      await onRefresh();
      onSelect(null);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Não foi possível atualizar o arquivamento da conversa.");
    }
  }
  async function transferConversation(instanceRef: string) {
    if (!selected || transferring || instanceRef === selected.instanceRef) return;
    setTransferring(true);
    setActionError("");
    try {
      await api(`/api/conversations/${selected.id}/instance`, { method: "PATCH", body: JSON.stringify({ instanceRef }) });
      await onRefresh();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Não foi possível transferir a conversa.");
    } finally { setTransferring(false); }
  }
  useEffect(() => setActionError(""), [selected?.id]);
  useEffect(() => { if (selected?.lostAt) onSelect(null); }, [selected?.lostAt, selected?.id]);
  const searching = search.trim().length > 0;
  // Busca no banco (CPF, telefone 2, e-mail e texto das mensagens), além do nome/telefone já carregados na lista.
  const [serverMatch, setServerMatch] = useState<{ query: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    const query = search.trim();
    if (query.length < 3) { setServerMatch(null); return undefined; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api<{ conversations?: Array<{ id: string }> }>(`/api/conversations?search=${encodeURIComponent(query)}&limit=100`)
        .then((data) => { if (!cancelled && Array.isArray(data.conversations)) setServerMatch({ query, ids: new Set(data.conversations.map((item) => item.id)) }); })
        .catch(() => undefined);
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [search]);
  const serverIds = serverMatch && serverMatch.query === search.trim() ? serverMatch.ids : null;
  const filtered = conversations.filter((item) => {
    // Lead perdido sai do chat: fica só no cartão do cliente (página Clientes), de onde pode ser reaberto.
    if (item.lostAt) return false;
    if (!matchesSearch(`${item.name} ${item.phone}`, search) && !serverIds?.has(item.id)) return false;
    // Cliente apenas cadastrado (sem nenhuma mensagem) não é conversa: só aparece no chat se for buscado ou estiver aberto.
    if (!item.lastMessageAt && !searching && item.id !== selected?.id) return false;
    if (searching) return true;
    if (channelFilter === "traffic" && item.instanceRef !== "env-default") return false;
    if (channelFilter === "karrer" && item.instanceRef === "env-default") return false;
    const archivedLike = Boolean(item.archived);
    const matchesArchive = filter === "archived" ? archivedLike : !archivedLike;
    const matchesFilter = filter === "archived" || filter === "all"
      || (filter === "mine" && item.assigneeId === currentUser.id)
      || (filter === "unassigned" && !item.assigneeId)
      || (filter === "unread" && item.unreadCount > 0)
      || (filter === "hot" && item.classification === "hot");
    return matchesArchive && matchesFilter;
  }).sort((left, right) => {
    if (sort !== "waiting") return 0;
    if (left.waitingSince && right.waitingSince) return new Date(left.waitingSince).getTime() - new Date(right.waitingSince).getTime();
    if (left.waitingSince) return -1;
    if (right.waitingSince) return 1;
    return 0;
  });
  return (
    <section className="chat-layout">
      <div className="conversation-list">
        <header><h1>Conversas</h1><span>{conversations.filter((item) => !item.archived && !item.lostAt).reduce((sum, item) => sum + item.unreadCount, 0)} não lidas</span></header>
        <SearchBox value={search} onChange={setSearch} placeholder="Nome, telefone, CPF ou texto" />
        <div className="chips">
          <Chip active={filter === "all"} onClick={() => setFilter("all")}>Todas</Chip>
          <Chip active={filter === "mine"} onClick={() => setFilter("mine")}>Minhas</Chip>
          <Chip active={filter === "unassigned"} onClick={() => setFilter("unassigned")}>Não atribuídas</Chip>
          <Chip active={filter === "unread"} onClick={() => setFilter("unread")}>Não lidas</Chip>
          <Chip active={filter === "hot"} onClick={() => setFilter("hot")}>Quentes</Chip>
          <Chip active={filter === "archived"} onClick={() => setFilter("archived")}>Arquivadas</Chip>
        </div>
        <div className="conversation-channel-filter" role="group" aria-label="Filtrar por número">
          <button type="button" className={`channel-chip channel-trafego ${channelFilter === "traffic" ? "active" : ""}`} aria-pressed={channelFilter === "traffic"} onClick={() => setChannelFilter(channelFilter === "traffic" ? "all" : "traffic")}><i />Tráfego</button>
          <button type="button" className={`channel-chip channel-managed ${channelFilter === "karrer" ? "active" : ""}`} aria-pressed={channelFilter === "karrer"} onClick={() => setChannelFilter(channelFilter === "karrer" ? "all" : "karrer")}><i />Karrer</button>
        </div>
        <CompactSelect className="sort-picker" label="Ordenar" value={sort} icon={<ArrowDownUp size={17} />} options={[{ value: "recent", label: "Mais recentes" }, { value: "waiting", label: "Maior espera" }]} onChange={(value) => setSort(value as ConversationSort)} />
        <div className="conversation-scroll">
          {filtered.map((conversation) => <ConversationRow key={conversation.id} conversation={conversation} channelLabel={channels.find((channel) => channel.instanceRef === conversation.instanceRef)?.label ?? (conversation.instanceRef === "env-default" ? "Tráfego" : "Canal Z-API")} active={selected?.id === conversation.id} now={now} onClick={() => onSelect(conversation.id)} />)}
          {filtered.length === 0 && <div className="conversation-empty"><span><MessageCircle size={19} /></span><strong>Nenhuma conversa</strong><p>{search || filter !== "all" ? "Tente alterar os filtros ou a busca." : "As novas conversas do WhatsApp aparecerão aqui."}</p></div>}
        </div>
      </div>
      {selected ? <ConversationPanel key={selected.id} conversation={selected} channels={channels} attendants={attendants} canAssign={currentUser.permissions.chat} canManageLuna={currentUser.role === "admin"} assigning={assigning} updatingStatus={updatingStatus} updatingLuna={updatingLuna} transferring={transferring} actionError={actionError} messagesCache={messagesCacheRef.current} onAssign={assign} onTransfer={transferConversation} onStatusFlow={updateStatusFlow} onToggleLuna={toggleLuna} onBack={() => onSelect(null)} onOpenLead={onOpenLead} onRefresh={onRefresh} onArchive={archiveConversation} /> : <div className="chat-welcome"><div className="welcome-mark"><MessageCircle size={28} /></div><span className="eyebrow">Central de atendimento</span><h2>Suas conversas em um só lugar</h2><p>Selecione um contato ao lado para visualizar o histórico e continuar o atendimento.</p><div className="welcome-features"><span><CheckCheck size={16} /> Histórico organizado</span><span><Users size={16} /> Leads integrados</span><span><ShieldCheck size={16} /> Dados protegidos</span></div><small><i /> Aguardando novas mensagens</small></div>}
    </section>
  );
}

function ConversationPanel({ conversation, channels, attendants, canAssign, canManageLuna, assigning, updatingStatus, updatingLuna, transferring, actionError, messagesCache, onAssign, onTransfer, onStatusFlow, onToggleLuna, onBack, onOpenLead, onRefresh, onArchive }: { conversation: Conversation; channels: ZApiChannel[]; attendants: Array<{ id: string; name: string }>; canAssign: boolean; canManageLuna: boolean; assigning: boolean; updatingStatus: boolean; updatingLuna: boolean; transferring: boolean; actionError: string; messagesCache: Map<string, Message[]>; onAssign: (userId: string) => Promise<void>; onTransfer: (instanceRef: string) => Promise<void>; onStatusFlow: (status: ServiceStatus, stage: LeadStage | null, forwardToLegalTeam?: boolean, forwardMessage?: string, contractCount?: number) => Promise<void>; onToggleLuna: () => Promise<void>; onBack: () => void; onOpenLead: () => void; onRefresh: () => Promise<void>; onArchive: (archived: boolean) => Promise<void> }) {
  const [messages, setMessages] = useState<Message[]>(() => messagesCache.get(conversation.id) ?? []);
  const [assignmentEvents, setAssignmentEvents] = useState<AssignmentEvent[]>([]);
  const [entryEvents, setEntryEvents] = useState<ConversationEntryEvent[]>([]);
  const composerRef = useRef<MessageComposerHandle>(null);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  /** Progresso do envio em pedaços: um arquivo de centenas de MB não pode parecer travado. */
  const [uploadProgress, setUploadProgress] = useState<{ name: string; ratio: number } | null>(null);
  const [recording, setRecording] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [openImage, setOpenImage] = useState<{ url: string; alt: string; downloadUrl?: string } | null>(null);
  const [sendError, setSendError] = useState("");
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  useEffect(() => { setReplyTo(null); }, [conversation.id]);
  const [tagData, setTagData] = useState<{ tags: LeadTag[]; history: LeadTagHistory[]; contracts?: { sent: number | null; signed: number | null } }>({ tags: [], history: [] });
  const [contractPrompt, setContractPrompt] = useState<{ tagId: string; name: string } | null>(null);
  const [contractDraft, setContractDraft] = useState(1);
  const [tagModal, setTagModal] = useState(false);
  const [tagBusy, setTagBusy] = useState<string | null>(null);
  const [tagError, setTagError] = useState("");
  const [statusFlowModal, setStatusFlowModal] = useState(false);
  const [statusDraft, setStatusDraft] = useState<ServiceStatus>(conversation.serviceStatus);
  const [leadStageDraft, setLeadStageDraft] = useState<LeadStage | "">(leadStageValue(conversation.stage) ?? "");
  const [forwardMessageDraft, setForwardMessageDraft] = useState("");
  const [statusFlowError, setStatusFlowError] = useState("");
  const [statusFlowSaving, setStatusFlowSaving] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const loadingOlderRef = useRef(false);
  // Conversa abre sempre no fim (mensagens mais recentes); só sai de lá quando a pessoa rola para cima.
  const stickToBottomRef = useRef(true);
  const scrollSettledRef = useRef(false);
  const pinToBottom = useCallback(() => { const pane = messagesRef.current; if (pane) pane.scrollTop = pane.scrollHeight; }, []);
  useLayoutEffect(() => { stickToBottomRef.current = true; scrollSettledRef.current = false; }, [conversation.id]);
  useLayoutEffect(() => {
    if (!stickToBottomRef.current || messages.length === 0) return;
    pinToBottom();
    // Ignora só o evento de rolagem gerado pelo próprio posicionamento no fim (dois quadros).
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => { scrollSettledRef.current = true; }); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [messages, conversation.id, pinToBottom]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [lossModal, setLossModal] = useState(false);
  const [lossBusy, setLossBusy] = useState(false);
  const [lossError, setLossError] = useState("");
  async function confirmLoss(reasonCode: string, reasonText: string) {
    if (lossBusy) return;
    setLossBusy(true); setLossError("");
    try {
      await api("/api/conversations/" + conversation.id + "/lead-loss", { method: "POST", body: JSON.stringify({ reasonCode, reasonText }) });
      setLossModal(false);
      await onRefresh();
      onBack();
    } catch (reason) { setLossError(reason instanceof Error ? reason.message : "Não foi possível registrar a perda."); }
    finally { setLossBusy(false); }
  }
  async function reopenLoss() {
    if (lossBusy) return;
    setLossBusy(true); setLossError("");
    try {
      await api("/api/conversations/" + conversation.id + "/lead-loss", { method: "DELETE" });
      setLossModal(false);
      await onRefresh();
    } catch (reason) { setLossError(reason instanceof Error ? reason.message : "Não foi possível reabrir o lead."); }
    finally { setLossBusy(false); }
  }
  const [sharedModal, setSharedModal] = useState<"location" | "contact" | null>(null);
  const [sharedBusy, setSharedBusy] = useState(false);
  const [sharedError, setSharedError] = useState("");
  const pendingAttachmentsRef = useRef<PendingAttachment[]>([]);
  const textDedupeKeyRef = useRef<{ key: string; body: string } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recordingStartedAtRef = useRef(0);
  const entryAttemptedRef = useRef<Set<string>>(new Set());

  const loadMessages = useCallback(async () => {
    const cached = messagesCache.get(conversation.id);
    if (cached && cached.length > 0) {
      setMessages(cached);
      setLoading(false);
    } else {
      setMessages([]);
      setLoading(true);
    }
    setNextCursor(null);
    setHasMore(false);
    setSendError("");
    try {
      const data = await api<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(`/api/conversations/${conversation.id}/messages?limit=40&history=all`);
      setMessages(data.messages);
      messagesCache.set(conversation.id, data.messages);
      setHasMore(data.hasMore);
      setNextCursor(data.nextCursor);
      if (!cached || cached.length === 0) requestAnimationFrame(() => endRef.current?.scrollIntoView());
    } catch (reason) {
      setSendError(reason instanceof Error ? reason.message : "Não foi possível carregar as mensagens desta conversa.");
    } finally {
      setLoading(false);
    }
  }, [conversation.id, messagesCache]);

  const loadAssignmentEvents = useCallback(async () => {
    try {
      const data = await api<{ events: AssignmentEvent[] }>(`/api/conversations/${conversation.id}/assignment-events`);
      setAssignmentEvents(Array.isArray(data.events) ? data.events : []);
    } catch { setAssignmentEvents([]); }
  }, [conversation.id]);

  const loadEntryEvents = useCallback(async () => {
    try {
      const data = await api<{ events: ConversationEntryEvent[] }>(`/api/conversations/${conversation.id}/entry-events`);
      setEntryEvents(Array.isArray(data.events) ? data.events : []);
    } catch { setEntryEvents([]); }
  }, [conversation.id]);

  const loadOlderMessages = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const pane = messagesRef.current;
    const previousHeight = pane?.scrollHeight ?? 0;
    const previousTop = pane?.scrollTop ?? 0;
    try {
      const data = await api<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(`/api/conversations/${conversation.id}/messages?limit=40&history=all&before=${encodeURIComponent(nextCursor)}`);
      setMessages((current) => {
        const known = new Set(current.map((message) => message.id));
        return [...data.messages.filter((message) => !known.has(message.id)), ...current];
      });
      setHasMore(data.hasMore);
      setNextCursor(data.nextCursor);
      requestAnimationFrame(() => {
        if (pane) pane.scrollTop = previousTop + (pane.scrollHeight - previousHeight);
      });
    } catch (reason) {
      setSendError(reason instanceof Error ? reason.message : "Não foi possível carregar mensagens anteriores.");
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [conversation.id, hasMore, nextCursor]);

  const syncRecentMessages = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const data = await api<{ messages: Message[] }>(`/api/conversations/${conversation.id}/messages?limit=40&history=all`);
    setMessages((current) => {
      const byId = new Map(current.map((message) => [message.id, message]));
      for (const message of data.messages) byId.set(message.id, message);
      return [...byId.values()].sort((left, right) =>
        left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
    });
  }, [conversation.id]);

  const loadTags = useCallback(async () => {
    const data = await api<{ tags: LeadTag[]; history: LeadTagHistory[]; contracts?: { sent: number | null; signed: number | null } }>(`/api/conversations/${conversation.id}/tags`);
    setTagData(data);
  }, [conversation.id]);

  useEffect(() => void loadMessages(), [loadMessages]);
  useEffect(() => void loadAssignmentEvents(), [loadAssignmentEvents]);
  useEffect(() => void loadEntryEvents(), [loadEntryEvents]);
  useEffect(() => {
    if (entryAttemptedRef.current.has(conversation.id)) return;
    entryAttemptedRef.current.add(conversation.id);
    void api<{ event?: ConversationEntryEvent }>(`/api/conversations/${conversation.id}/entry-events`, { method: "POST" })
      .then((data) => {
        if (!data.event) return;
        setEntryEvents((current) => current.some((item) => item.id === data.event!.id) ? current : [...current, data.event!]);
      })
      .catch(() => undefined);
  }, [conversation.id]);
  useEffect(() => { setTagModal(false); setTagError(""); void loadTags().catch(() => setTagData({ tags: [], history: [] })); }, [loadTags, conversation.stage]);
  useEffect(() => {
    setStatusFlowModal(false);
    setStatusFlowError("");
    setStatusDraft(conversation.serviceStatus);
    setLeadStageDraft(leadStageValue(conversation.stage) ?? "");
    
  }, [conversation.id, conversation.serviceStatus, conversation.stage]);
  useEffect(() => {
    const refresh = () => void syncRecentMessages().catch(() => undefined);
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [syncRecentMessages]);
  useEffect(() => () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.stop();
    }
    recorderStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, [conversation.id]);
  useEffect(() => {
    if (!openImage) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpenImage(null); };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [openImage]);
  useEffect(() => setOpenImage(null), [conversation.id]);
  useEffect(() => {
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let heartbeatTimer: number | null = null;
    let fallbackTimer: number | null = null;
    let awaitingPong = false;
    let stopped = false;

    const clearHeartbeat = () => {
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
      awaitingPong = false;
    };
    const connect = () => {
      if (stopped || socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING) return;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${location.host}/api/conversations/${conversation.id}/ws`);
      socket.onopen = () => {
        void syncRecentMessages().catch(() => undefined);
        void loadEntryEvents().catch(() => undefined);
        clearHeartbeat();
        heartbeatTimer = window.setInterval(() => {
          if (socket?.readyState !== WebSocket.OPEN) return;
          if (awaitingPong) { socket.close(4000, "heartbeat timeout"); return; }
          awaitingPong = true;
          socket.send("ping");
        }, 25_000);
      };
      socket.onmessage = (event) => {
        if (event.data === "pong") { awaitingPong = false; return; }
        try {
          const data = JSON.parse(event.data) as { type: string; message?: Message; messageId?: string; status?: Message["status"]; event?: AssignmentEvent | ConversationEntryEvent };
          if (data.type === "message.new" && data.message) {
            const pane = messagesRef.current;
            const shouldFollow = !pane || pane.scrollHeight - pane.scrollTop - pane.clientHeight < 120;
            setMessages((current) => current.some((item) => item.id === data.message?.id) ? current : [...current, data.message!]);
            if (shouldFollow) requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth" }));
          }
          if (data.type === "message.status" && data.messageId && data.status) {
            setMessages((current) => current.map((message) => message.id === data.messageId ? { ...message, status: data.status! } : message));
          }
          if (data.type === "message.updated" && data.message?.conversationId === conversation.id) {
            setMessages((current) => current.map((message) => message.id === data.message!.id ? data.message! : message));
          }
          if (data.type === "conversation.tags") void loadTags().catch(() => undefined);
          if (data.type === "conversation.assignment" && data.event) {
            const assignment = data.event as AssignmentEvent;
            setAssignmentEvents((current) => current.some((item) => item.id === assignment.id) ? current : [...current, assignment]);
          }
          if (data.type === "conversation.entry" && data.event) {
            const entry = data.event as ConversationEntryEvent;
            setEntryEvents((current) => current.some((item) => item.id === entry.id) ? current : [...current, entry]);
          }
        } catch { /* mensagens de controle são ignoradas */ }
      };
      socket.onclose = () => {
        clearHeartbeat();
        socket = null;
        if (!stopped) reconnectTimer = window.setTimeout(connect, 1_500);
      };
    };

    connect();
    fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === "visible" && socket?.readyState !== WebSocket.OPEN) void syncRecentMessages().catch(() => undefined);
    }, 30_000);
    return () => {
      stopped = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
      clearHeartbeat();
      socket?.close(1000, "conversation changed");
    };
  }, [conversation.id, loadEntryEvents, loadTags, syncRecentMessages]);

  async function toggleTag(tag: LeadTag, options: { active?: boolean; contractCount?: number } = {}) {
    if (tagBusy) return;
    setTagBusy(tag.id);
    setTagError("");
    try {
      const data = await api<{ tags: LeadTag[]; history: LeadTagHistory[]; contracts?: { sent: number | null; signed: number | null } }>(`/api/conversations/${conversation.id}/tags`, {
        method: "PATCH", body: JSON.stringify({ tagId: tag.id, active: options.active ?? !tag.selected, ...(options.contractCount ? { contractCount: options.contractCount } : {}) }),
      });
      setTagData(data);
      if ((data as { legalForwardError?: string }).legalForwardError) setTagError(`Etiqueta salva, mas o aviso à Dra. Kariny falhou: ${(data as { legalForwardError?: string }).legalForwardError}`);
      await onRefresh();
    } catch (reason) {
      setTagError(reason instanceof Error ? reason.message : "Não foi possível atualizar a etiqueta.");
    } finally { setTagBusy(null); }
  }

  async function saveStatusFlow() {
    if (statusFlowSaving) return;
    setStatusFlowSaving(true);
    setStatusFlowError("");
    try {
      const contractKind = contractKindOfStage(leadStageDraft);
      const currentCount = contractKind ? tagData.contracts?.[contractKind] ?? null : null;
      const stageChanged = leadStageDraft !== (leadStageValue(conversation.stage) ?? "");
      await onStatusFlow(statusDraft, leadStageDraft || null, leadStageDraft === "contract_signed", forwardMessageDraft, contractKind && (stageChanged || currentCount !== contractDraft) ? contractDraft : undefined);
      setStatusFlowModal(false);
    } catch (reason) {
      setStatusFlowError(reason instanceof Error ? reason.message : "Não foi possível atualizar o status e a etapa do lead.");
    } finally { setStatusFlowSaving(false); }
  }

  async function sendSharedItem(type: "location" | "contact", payload: Record<string, unknown>) {
    if (sharedBusy) return;
    setSharedBusy(true); setSharedError("");
    try {
      const result = await api<{ message: Message }>("/api/conversations/" + conversation.id + "/" + type, { method: "POST", body: JSON.stringify({ ...payload, dedupeKey: crypto.randomUUID() }) });
      setMessages((current) => {
        const next = current.some((item) => item.id === result.message.id) ? current : [...current, result.message];
        messagesCache.set(conversation.id, next);
        return next;
      });
      setSharedModal(null);
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth" }));
      void onRefresh().catch(() => undefined);
    } catch (reason) {
      setSharedError(reason instanceof Error ? reason.message : "Não foi possível enviar.");
    } finally { setSharedBusy(false); }
  }

  function sendMessage(body: string) {
    const trimmed = body.trim();
    if (!trimmed) return;
    setSendError("");
    const sendBody = trimmed;
    const dedupeKey = crypto.randomUUID();
    const tempId = "temp-" + dedupeKey;
    const nowIso = new Date().toISOString();
    const replyTarget = replyTo && !replyTo.id.startsWith("temp-") ? replyTo : null;
    const optimistic: Message = { id: tempId, conversationId: conversation.id, direction: "outbound", type: "text", body: sendBody, fileName: null, mediaKey: null, duration: null, status: "sending", createdAt: nowIso,
      payload: replyTarget ? { quoted: { messageId: replyTarget.id, found: true, fromMe: replyTarget.direction === "outbound", text: replyTarget.body || (replyTarget.type !== "text" ? "Arquivo" : null) } } : null };
    setReplyTo(null);
    setMessages((current) => {
      const next = [...current, optimistic];
      messagesCache.set(conversation.id, next);
      return next;
    });
    requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth" }));
    void (async () => {
      try {
        const result = await api<{ message: Message }>(`/api/conversations/${conversation.id}/messages`, { method: "POST", body: JSON.stringify({ body: sendBody, dedupeKey, ...(replyTarget ? { replyToMessageId: replyTarget.id } : {}) }) });
        setMessages((current) => {
          const hasReal = current.some((item) => item.id === result.message.id);
          const next = hasReal ? current.filter((item) => item.id !== tempId) : current.map((item) => item.id === tempId ? result.message : item);
          messagesCache.set(conversation.id, next);
          return next;
        });
        void onRefresh().catch(() => undefined);
      } catch (reason) {
        setMessages((current) => {
          const next = current.map((item) => item.id === tempId ? { ...item, status: "failed" as const } : item);
          messagesCache.set(conversation.id, next);
          return next;
        });
        setSendError(reason instanceof Error ? reason.message : "Não foi possível enviar a mensagem.");
      }
    })();
  }

  async function sendAttachments() {
    if (uploadingMedia || !pendingAttachments.length) return;
    setUploadingMedia(true);
    setSendError("");
    const attachments = [...pendingAttachments];
    const caption = (composerRef.current?.getText() ?? "").trim();
    let captionSent = false;
    let sent = 0;
    try {
      for (const attachment of attachments) {
        const withCaption = Boolean(caption) && !captionSent && attachment.kind !== "audio";
        // Arquivo grande não cabe numa requisição só: sobe em pedaços, com progresso na tela.
        const result = attachment.file.size > LARGE_UPLOAD_THRESHOLD_BYTES
          ? await sendLargeMedia<{ message: Message }>({
            conversationId: conversation.id,
            file: attachment.file,
            kind: attachment.kind,
            caption: withCaption ? caption : null,
            duration: attachment.duration ?? null,
            dedupeKey: attachment.id,
            onProgress: (ratio) => setUploadProgress({ name: attachment.file.name, ratio }),
          })
          : await (async () => {
            const form = new FormData();
            form.set("file", attachment.file);
            form.set("kind", attachment.kind);
            form.set("dedupeKey", attachment.id);
            if (withCaption) form.set("caption", caption);
            if (attachment.duration) form.set("duration", String(attachment.duration));
            return api<{ message: Message }>(`/api/conversations/${conversation.id}/media`, { method: "POST", body: form });
          })();
        setUploadProgress(null);
        setMessages((current) => current.some((item) => item.id === result.message.id)
          ? current.map((item) => item.id === result.message.id ? result.message : item)
          : [...current, result.message]);
        if (caption && !captionSent && attachment.kind !== "audio") captionSent = true;
        sent += 1;
        if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
        setPendingAttachments((current) => current.filter((item) => item.id !== attachment.id));
      }
      if (captionSent) composerRef.current?.clearText();
      await onRefresh();
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth" }));
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : "Não foi possível enviar o arquivo.";
      setSendError(sent ? `${sent} de ${attachments.length} arquivos enviados. ${detail}` : detail);
    } finally { setUploadingMedia(false); setUploadProgress(null); }
  }

  function stageAttachments(files: File[], kind: "image" | "audio" | "document" | "video", duration?: number) {
    if (!files.length) return;
    const remaining = Math.max(0, 10 - pendingAttachments.length);
    const accepted = files.slice(0, remaining);
    if (!accepted.length) {
      setSendError("Envie no máximo 10 arquivos por vez.");
      return;
    }
    // Imagem, áudio e vídeo seguem o teto do WhatsApp para mídia. Documento segue o teto do
    // aplicativo (2 GB): acima de 80 MB o arquivo sobe em pedaços, sem o antigo corte em 95 MB.
    const MEDIA_LIMITS = { image: 16, audio: 16, document: 2048, video: 64 } as const;
    const limitMb = MEDIA_LIMITS[kind];
    const limitBytes = limitMb * 1024 * 1024;
    const oversized = accepted.filter((file) => file.size > limitBytes);
    const valid = accepted.filter((file) => file.size <= limitBytes);
    if (oversized.length) {
      const names = oversized.map((file) => `${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB)`).join(", ");
      const target = kind === "document" ? "documentos" : kind === "video" ? "vídeos" : kind === "image" ? "imagens" : "áudios";
      const ceiling = limitMb >= 1024 ? `${limitMb / 1024} GB` : `${limitMb} MB`;
      setSendError(`Arquivo(s) acima do limite de ${ceiling} para ${target}: ${names}. Para arquivos maiores, use o Google Drive e envie o link no chat.`);
      if (!valid.length) return;
    }
    const staged = valid.map((file) => ({
      id: crypto.randomUUID(), file, kind, duration,
      previewUrl: kind === "image" || kind === "audio" || kind === "video" ? URL.createObjectURL(file) : null,
    }));
    setPendingAttachments((current) => [...current, ...staged]);
    if (!oversized.length) setSendError(files.length > remaining ? "Os primeiros 10 arquivos foram adicionados. Envie-os antes de selecionar outros." : "");
  }

  function removePendingAttachment(id: string) {
    setPendingAttachments((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((item) => item.id !== id);
    });
  }

  function clearPendingAttachments() {
    setPendingAttachments((current) => {
      current.forEach((item) => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); });
      return [];
    });
    setSendError("");
  }

  function pasteImage(event: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(event.clipboardData.items).filter((entry) => entry.kind === "file" && entry.type.startsWith("image/"));
    if (!items.length) return;
    event.preventDefault();
    const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    const pastedFiles = items.flatMap((item, index) => {
      const pasted = item.getAsFile();
      if (!pasted || !extensions[pasted.type]) return [];
      return [new File([pasted], pasted.name || `print-${Date.now()}-${index + 1}.${extensions[pasted.type]}`, { type: pasted.type, lastModified: Date.now() })];
    });
    if (!pastedFiles.length) {
      setSendError("O print colado precisa estar em JPG, PNG ou WebP.");
      return;
    }
    stageAttachments(pastedFiles, "image");
  }

  async function toggleRecording() {
    if (recording) { recorderRef.current?.stop(); return; }
    setSendError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        const duration = Math.max(1, Math.round((Date.now() - recordingStartedAtRef.current) / 1_000));
        const mime = recorder.mimeType || "audio/webm";
        recorderStreamRef.current?.getTracks().forEach((track) => track.stop());
        recorderStreamRef.current = null; recorderRef.current = null; setRecording(false);
        const blob = new Blob(chunks, { type: mime });
        if (blob.size) stageAttachments([new File([blob], `audio-${Date.now()}.${mime.includes("mp4") ? "m4a" : "webm"}`, { type: mime })], "audio", duration);
      };
      recorderRef.current = recorder; recorderStreamRef.current = stream; recordingStartedAtRef.current = Date.now();
      recorder.start(); setRecording(true);
    } catch { setSendError("Permita o acesso ao microfone para gravar o áudio."); }
  }

  useEffect(() => { pendingAttachmentsRef.current = pendingAttachments; }, [pendingAttachments]);
  useEffect(() => () => {
    pendingAttachmentsRef.current.forEach((item) => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); });
  }, []);
  useEffect(() => {
    textDedupeKeyRef.current = null;
    setPendingAttachments((current) => {
      current.forEach((item) => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); });
      return [];
    });
  }, [conversation.id]);
  const displayName = conversationDisplayName(conversation);
  const timeline = useMemo(() => {
    const items: Array<{ key: string; createdAt: string; message?: Message; assignment?: AssignmentEvent; entry?: ConversationEntryEvent }> = [
      ...messages.map((message) => ({ key: "message:" + message.id, createdAt: message.createdAt, message })),
      ...withinLoaded(assignmentEvents, messages[0]?.createdAt, hasMore).map((assignment) => ({ key: "assignment:" + assignment.id, createdAt: assignment.createdAt, assignment })),
      ...withinLoaded(entryEvents, messages[0]?.createdAt, hasMore).map((entry) => ({ key: "entry:" + entry.id, createdAt: entry.createdAt, entry })),
    ];
    return items.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }, [messages, assignmentEvents, entryEvents, hasMore]);
  // Se o que veio não enche a tela não há o que rolar: busca o trecho anterior sozinho.
  useEffect(() => {
    const pane = messagesRef.current;
    if (!loading && hasMore && pane && pane.clientHeight > 0 && pane.scrollHeight <= pane.clientHeight) void loadOlderMessages();
  }, [timeline, loading, hasMore, loadOlderMessages]);

  return (
    <div className={`conversation-panel ${tagModal || statusFlowModal ? "modal-open" : ""}`}>
      <header className="chat-header">
        <button className="mobile-back" aria-label="Voltar às conversas" onClick={onBack}><ArrowLeft size={20} /></button>
        <Avatar name={displayName} imageUrl={conversation.avatarUrl} online={conversation.online} onClick={() => setOpenImage({ url: conversation.avatarUrl, alt: `Foto de ${displayName}`, downloadUrl: undefined })} />
        <div className="chat-contact"><div className="chat-contact-title"><h2>{displayName}</h2><button type="button" className="tag-button" aria-label="Gerenciar etiquetas" title="Gerenciar etiquetas" onClick={() => setTagModal(true)}><Tag size={15} /></button></div><p>{!conversation.isGroup && displayName !== formatBrazilianPhone(conversation.phone) && <span className="chat-phone">{formatBrazilianPhone(conversation.phone)}</span>}<PresenceText conversation={conversation} /> <ClassificationBadge value={conversation.classification} /><button type="button" className={`lead-loss-pill${conversation.lostAt ? " lost" : ""}`} onClick={() => { setLossError(""); setLossModal(true); }} title={conversation.lostAt ? "Lead perdido — ver motivo ou reabrir" : "Marcar este lead como perdido"}>{conversation.lostAt ? "Lead perdido ✕" : "Lead perdido"}</button></p>{tagData.tags.some((tag) => tag.selected) && <div className="chat-tag-strip" aria-label="Etiquetas ativas">{tagData.tags.filter((tag) => tag.selected).slice(0, 3).map((tag) => <span className="chat-tag" style={{ backgroundColor: tag.color }} key={tag.id}>{tag.name}</span>)}{tagData.tags.filter((tag) => tag.selected).length > 3 && <span className="chat-tag-more">+{tagData.tags.filter((tag) => tag.selected).length - 3}</span>}</div>}</div>
        <div className={`chat-routing-controls ${canManageLuna ? "with-luna" : "solo"}`}>
          <div className={`compact-select service-status-picker status-flow-trigger ${conversation.serviceStatus} ${statusFlowModal ? "open" : ""}`}>
            <button type="button" className="compact-select-trigger" title="Status do atendimento e etapa do lead" aria-label="Status do atendimento" aria-haspopup="dialog" aria-expanded={statusFlowModal} disabled={updatingStatus} onClick={() => { setStatusDraft(conversation.serviceStatus); setLeadStageDraft(leadStageValue(conversation.stage) ?? ""); setContractDraft(tagData.contracts?.[contractKindOfStage(conversation.stage) ?? "signed"] ?? 1); setStatusFlowError(""); setStatusFlowModal(true); }}>
              <span className="compact-select-icon"><Headset size={20} /></span><span className="compact-select-copy"><small>Status</small><strong>{updatingStatus ? "Salvando..." : leadStageValue(conversation.stage) ? leadStageLabel(conversation.stage) : serviceStatusLabel[conversation.serviceStatus]}</strong><em>{leadStageValue(conversation.stage) ? `Atendimento: ${serviceStatusLabel[conversation.serviceStatus]}` : "Etapa do lead: não definida"}</em></span>
              <ChevronDown className="compact-select-chevron" size={15} />
            </button>
          </div>
          {canAssign && <CompactSelect className="assignee-picker" label="Direcionar atendimento" value={conversation.assigneeId ?? ""} disabled={assigning} icon={<Users size={20} />} options={[{ value: "", label: "Não atribuído" }, ...attendants.map((attendant) => ({ value: attendant.id, label: attendant.name }))]} onChange={(value) => void onAssign(value)} />}
          {channels.length > 0 && <CompactSelect className="channel-picker" label="Canal" value={conversation.instanceRef} disabled={transferring} icon={<Share2 size={20} />} options={channels.map((channel) => ({ value: channel.instanceRef, label: channel.label }))} onChange={(value) => void onTransfer(value)} />}
          {canManageLuna && <button type="button" className={`luna-control ${conversation.lunaAutonomousEnabled ? "active" : ""}`} aria-pressed={conversation.lunaAutonomousEnabled} aria-label={conversation.lunaAutonomousEnabled ? "Desativar atendimento da Luna" : "Ativar atendimento da Luna"} disabled={updatingLuna || (!conversation.lunaAutonomousEnabled && conversation.serviceStatus === "resolved")} onClick={() => void onToggleLuna()}><span className="compact-select-icon"><Bot size={20} /></span><span className="luna-label">{updatingLuna ? "Aguarde" : conversation.lunaAutonomousEnabled ? "Luna ativa" : "Ativar Luna"}</span></button>}
        </div>
        <button className="primary" onClick={onOpenLead}><FileUser size={19} />Ver ficha do lead</button>
        <button type="button" className="outline chat-archive-button" onClick={() => void onArchive(!conversation.archived)} title={conversation.archived ? "Retirar dos arquivados" : "Arquivar conversa"}><span>{conversation.archived ? <ArchiveRestore size={19} /> : <Archive size={19} />}</span>{conversation.archived ? "Desarquivar" : "Arquivar"}</button>
        {actionError && <div className="chat-action-error" role="alert">{actionError}</div>}
      </header>
      <div ref={messagesRef} className="messages" onLoadCapture={() => { if (stickToBottomRef.current) pinToBottom(); }} onScroll={(event) => { const pane = event.currentTarget; stickToBottomRef.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80; if (pane.scrollTop < 120 && scrollSettledRef.current) void loadOlderMessages(); }}>
        {loading && <div className="loading-messages"><LoaderCircle className="spin" size={15} /> Carregando mensagens...</div>}
        {loadingOlder && <div className="loading-messages"><LoaderCircle className="spin" size={15} /> Carregando mensagens anteriores...</div>}
        {timeline.map((item, index) => <Fragment key={item.key}>
          {(index === 0 || dayLabel(timeline[index - 1].createdAt) !== dayLabel(item.createdAt)) && <div className="date-pill">{dayLabel(item.createdAt)}</div>}
          {item.message
            ? (item.message.kind === "lead_lost" || item.message.kind === "lead_reopened") ? <LeadStatusNotice message={item.message} /> : <MessageBubble message={item.message} channelTag={item.message.otherChannelRef ? channels.find((channel) => channel.instanceRef === item.message!.otherChannelRef)?.label ?? "outro número" : undefined} isGroup={Boolean(conversation.isGroup)} onImageOpen={setOpenImage} onReply={item.message.otherChannelRef ? undefined : setReplyTo} onUpdated={(updated) => { setMessages((current) => current.map((entry) => entry.id === updated.id ? { ...updated, otherChannelRef: entry.otherChannelRef } : entry)); void onRefresh().catch(() => undefined); }} />
            : item.assignment
              ? <AssignmentNotice event={item.assignment} />
              : <ConversationEntryNotice event={item.entry!} />}
        </Fragment>)}
        {sendError && <div className="message-error" role="alert">{sendError}</div>}
        {uploadProgress && <div className="upload-progress" role="status" aria-live="polite">
          <strong>Enviando {uploadProgress.name}</strong>
          <span className="upload-progress-track"><i style={{ width: `${Math.round(uploadProgress.ratio * 100)}%` }} /></span>
          <small>{Math.round(uploadProgress.ratio * 100)}% · arquivo grande, não feche esta aba</small>
        </div>}
        {!loading && messages.length === 0 && <Empty text="Este cliente foi cadastrado no CRM e ainda não trocou mensagens no WhatsApp. Escreva abaixo para iniciar a conversa." dark />}
        <div ref={endRef} />
      </div>
      {replyTo && <div className="reply-preview" role="region" aria-label="Respondendo a uma mensagem"><CornerUpLeft size={14} /><span><strong>Respondendo a {replyTo.direction === "outbound" ? "Karrer" : "Cliente"}</strong><em>{replyTo.body || (replyTo.type === "image" ? "📷 Imagem" : replyTo.type === "audio" ? "🎤 Áudio" : replyTo.type === "video" ? "🎥 Vídeo" : "📄 Arquivo")}</em></span><button type="button" aria-label="Cancelar resposta" onClick={() => setReplyTo(null)}><X size={14} /></button></div>}
      <div className="composer-recipient" aria-label="Destinatário do envio"><span className="composer-recipient-label">Enviar para</span><span className="composer-recipient-chip"><i aria-hidden="true">{conversation.isGroup ? <Users size={15} /> : <CircleUserRound size={15} />}</i><strong>{displayName}</strong></span><span className="composer-recipient-channel"><MessageCircle size={17} aria-hidden="true" />{conversation.isGroup ? "Grupo do WhatsApp" : formatBrazilianPhone(conversation.phone)}</span></div>
      {pendingAttachments.length > 0 && <div className="attachment-preview" role="region" aria-label="Prévia dos arquivos">
        <div className="attachment-preview-list">
          {pendingAttachments.map((attachment) => <div className={`attachment-preview-item ${attachment.kind}`} key={attachment.id}>
            <div className="attachment-preview-content">
              {attachment.kind === "image" && attachment.previewUrl && <img src={attachment.previewUrl} alt={`Prévia de ${attachment.file.name}`} />}
              {attachment.kind === "audio" && attachment.previewUrl && <AudioPreview src={attachment.previewUrl} recordedDuration={attachment.duration} />}
              {attachment.kind === "document" && <><span className="attachment-file-icon"><FileText size={25} /></span><span className="attachment-copy"><strong>{attachment.file.name}</strong><small>{(attachment.file.size / 1024 / 1024).toFixed(1).replace(".", ",")} MB</small></span></>}
              {attachment.kind === "video" && attachment.previewUrl && <video className="attachment-video" src={attachment.previewUrl} muted preload="metadata" controls />}
              {attachment.kind === "video" && <span className="attachment-copy"><strong>{attachment.file.name}</strong><small>Vídeo · {(attachment.file.size / 1024 / 1024).toFixed(1).replace(".", ",")} MB</small></span>}
              {attachment.kind === "image" && <span className="attachment-copy"><strong>{attachment.file.name}</strong><small>Imagem selecionada</small></span>}
            </div>
            <button type="button" className="attachment-remove" aria-label={`Remover ${attachment.file.name}`} disabled={uploadingMedia} onClick={() => removePendingAttachment(attachment.id)}><X size={15} /></button>
          </div>)}
        </div>
        <div className="attachment-preview-actions">
          <span>{pendingAttachments.length} {pendingAttachments.length === 1 ? "arquivo selecionado" : "arquivos selecionados"}</span>
          <button type="button" className="outline" disabled={uploadingMedia} onClick={clearPendingAttachments}><X size={16} /> Cancelar</button>
          <button type="button" className="primary" disabled={uploadingMedia} onClick={() => void sendAttachments()}>{uploadingMedia ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />} {uploadingMedia ? "Enviando..." : pendingAttachments.length === 1 && pendingAttachments[0].kind === "audio" ? "Enviar áudio" : `Enviar ${pendingAttachments.length} ${pendingAttachments.length === 1 ? "arquivo" : "arquivos"}`}</button>
        </div>
      </div>}
      <MessageComposer ref={composerRef} conversationId={conversation.id} recording={recording} uploadingMedia={uploadingMedia} onSend={sendMessage} onPasteImage={pasteImage} onOpenDocumentPicker={() => documentInputRef.current?.click()} onOpenImagePicker={() => imageInputRef.current?.click()} onToggleRecording={() => void toggleRecording()} onStageDocuments={(files) => stageAttachments(files, "document")} onStageImages={(files) => stageAttachments(files, "image")} onStageVideos={(files) => stageAttachments(files, "video")} onOpenVideoPicker={() => videoInputRef.current?.click()} onOpenLocation={() => { setSharedError(""); setSharedModal("location"); }} onOpenContact={() => { setSharedError(""); setSharedModal("contact"); }} documentInputRef={documentInputRef} imageInputRef={imageInputRef} videoInputRef={videoInputRef} />
      {lossModal && <LeadLossModal conversation={conversation} busy={lossBusy} error={lossError} onClose={() => setLossModal(false)} onConfirm={(code, text) => void confirmLoss(code, text)} onReopen={() => void reopenLoss()} />}
      {sharedModal === "location" && <SharedLocationModal busy={sharedBusy} error={sharedError} onClose={() => setSharedModal(null)} onSend={(data) => void sendSharedItem("location", data)} />}
      {sharedModal === "contact" && <SharedContactModal busy={sharedBusy} error={sharedError} onClose={() => setSharedModal(null)} onSend={(data) => void sendSharedItem("contact", data)} />}
      {openImage && <div className="image-lightbox" role="dialog" aria-modal="true" aria-label="Imagem em tamanho completo" onMouseDown={(event) => event.target === event.currentTarget && setOpenImage(null)}>
        {openImage.downloadUrl && <a className="image-lightbox-download" href={openImage.downloadUrl} download><Download size={18} /> Baixar imagem</a>}
        <button type="button" className="image-lightbox-close" aria-label="Fechar imagem" onClick={() => setOpenImage(null)}><X size={22} /></button>
        <img src={openImage.url} alt={openImage.alt} />
      </div>}
      {contractPrompt && <Modal title={contractPrompt.name} subtitle="Informe quantos contratos este cliente tem. O número entra no relatório de Contratos." onClose={() => setContractPrompt(null)}><div className="contract-count-modal"><ContractCountStepper value={contractDraft} onChange={setContractDraft} disabled={Boolean(tagBusy)} /><div className="modal-actions"><button type="button" className="outline" onClick={() => setContractPrompt(null)}>Cancelar</button><button type="button" className="primary" disabled={Boolean(tagBusy)} onClick={() => { const prompt = contractPrompt; const tag = tagData.tags.find((item) => item.id === prompt.tagId); setContractPrompt(null); if (tag) void toggleTag(tag, { active: true, contractCount: contractDraft }); }}>{tagBusy ? "Salvando…" : "Confirmar"}</button></div></div></Modal>}
      {tagModal && <Modal title="Etiquetas do lead" subtitle="Organize o atendimento. Toda alteração fica registrada no histórico." onClose={() => setTagModal(false)}><div className="tag-manager"><div className="tag-manager-grid">{tagData.tags.map((tag) => <button type="button" className="tag-choice" aria-pressed={tag.selected} style={{ "--stage-color": tag.color } as React.CSSProperties} disabled={Boolean(tagBusy)} onClick={() => { if (tag.id === "lost") { if (!conversation.lostAt) { setTagModal(false); setLossError(""); setLossModal(true); } return; } if (contractKindOfStage(tag.id)) { setContractDraft(tagData.contracts?.[contractKindOfStage(tag.id) ?? "signed"] ?? 1); setContractPrompt({ tagId: tag.id, name: tag.name }); return; } void toggleTag(tag); }} key={tag.id}><i style={{ backgroundColor: tag.color }} />{tag.name}{tag.selected && <Check size={13} />}</button>)}</div>{tagError && <p className="tag-manager-error" role="alert">{tagError}</p>}<h3>Histórico de alterações</h3><div className="tag-history">{tagData.history.map((entry) => <div className="tag-history-item" key={entry.id}><i style={{ backgroundColor: entry.color }} /><span><strong>{entry.name}</strong><small>{entry.action === "added" ? "Adicionada" : "Removida"} por {entry.actorName}</small></span><time>{new Date(entry.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</time></div>)}{!tagData.history.length && <p className="tag-history-empty">Nenhuma alteração registrada.</p>}</div></div></Modal>}
      {statusFlowModal && <Modal className="status-flow-modal" title="Status do atendimento" subtitle="Atualize o andamento da conversa e a etapa do lead no mesmo lugar. As alterações serão refletidas no Chat e na ficha do lead." onClose={() => { if (!statusFlowSaving) setStatusFlowModal(false); }}><div className="status-flow-manager"><section className="status-flow-group"><header><div><span>Status da conversa</span><small>Indica em que ponto está o atendimento no Chat.</small></div><strong>{serviceStatusLabel[statusDraft]}</strong></header><div className="status-flow-options" role="radiogroup" aria-label="Status da conversa">{Object.entries(serviceStatusLabel).map(([value, label]) => <button type="button" key={value} className={statusDraft === value ? "selected" : ""} aria-pressed={statusDraft === value} onClick={() => { setStatusDraft(value as ServiceStatus); setStatusFlowError(""); }} disabled={statusFlowSaving}><span>{label}</span>{statusDraft === value && <Check size={16} />}</button>)}</div></section><section className="status-flow-group"><header><div><span>Etapa do lead</span><small>Essa etapa será atualizada no cadastro e exibida junto do status.</small></div><strong>{leadStageLabel(leadStageDraft)}</strong></header><div className="status-flow-options" role="radiogroup" aria-label="Etapa do lead"><button type="button" className={!leadStageDraft ? "selected" : ""} aria-pressed={!leadStageDraft} onClick={() => { setLeadStageDraft("");  setStatusFlowError(""); }} disabled={statusFlowSaving}><span>Não classificado</span>{!leadStageDraft && <Check size={16} />}</button><button type="button" className={`status-flow-lost ${conversation.lostAt ? "selected" : ""}`} aria-pressed={Boolean(conversation.lostAt)} onClick={() => { if (conversation.lostAt) return; setStatusFlowModal(false); setLossError(""); setLossModal(true); }} disabled={statusFlowSaving}><span>Lead perdido</span>{conversation.lostAt && <Check size={16} />}</button>{leadStageOptions.map((option) => <button type="button" key={option.value} className={leadStageDraft === option.value ? "selected" : ""} aria-pressed={leadStageDraft === option.value} onClick={() => { setLeadStageDraft(option.value); setStatusFlowError(""); if (contractKindOfStage(option.value)) setContractDraft(tagData.contracts?.[contractKindOfStage(option.value) ?? "signed"] ?? 1); }} disabled={statusFlowSaving}><span>{option.label}</span>{leadStageDraft === option.value && <Check size={16} />}</button>)}</div></section>{Boolean(contractKindOfStage(leadStageDraft)) && <section className="status-flow-group"><header><div><span>Quantos contratos?</span><small>{leadStageDraft === "contract_signed" ? "Quantos contratos este cliente assinou. Entra no relatório de Contratos." : "Quantos contratos foram enviados a este cliente. Entra no relatório de Contratos."}</small></div><strong>{contractDraft}</strong></header><ContractCountStepper value={contractDraft} onChange={setContractDraft} disabled={statusFlowSaving} /></section>}{(leadStageDraft === "contract_signed" || leadStageDraft === "forwarded_legal") && <section className="status-flow-group"><header><div><span>Próximo passo</span><small>Avisa a Dra. Kariny pelo WhatsApp institucional e cria a tarefa.</small></div><strong>Automático</strong></header><p className="status-flow-auto-note">Ao salvar como <b>{leadStageLabel(leadStageDraft)}</b>, a Dra. Kariny recebe a mensagem e a tarefa "Dar entrada no processo" é criada. Ela só é enviada uma vez por contrato.</p><label className="status-flow-forward-message">Mensagem para a equipe jurídica (opcional)<textarea value={forwardMessageDraft} onChange={(event) => setForwardMessageDraft(event.target.value)} placeholder="Ex.: Cliente pediu urgência, documentos já estão no Drive." rows={3} disabled={statusFlowSaving} /></label></section>}{statusFlowError && <p className="tag-manager-error" role="alert">{statusFlowError}</p>}<div className="modal-actions"><button type="button" className="outline" onClick={() => setStatusFlowModal(false)} disabled={statusFlowSaving}>Cancelar</button><button type="button" className="primary" onClick={() => void saveStatusFlow()} disabled={statusFlowSaving}>{statusFlowSaving ? "Salvando..." : "Salvar status"}</button></div></div></Modal>}
    </div>
  );
}

type MessageComposerHandle = { getText: () => string; clearText: () => void };

const MessageComposer = forwardRef<MessageComposerHandle, { conversationId: string; recording: boolean; uploadingMedia: boolean; onSend: (body: string) => void; onPasteImage: (event: ClipboardEvent<HTMLTextAreaElement>) => void; onOpenDocumentPicker: () => void; onOpenImagePicker: () => void; onToggleRecording: () => void; onStageDocuments: (files: File[]) => void; onStageImages: (files: File[]) => void; onStageVideos: (files: File[]) => void; onOpenVideoPicker: () => void; onOpenLocation: () => void; onOpenContact: () => void; documentInputRef: React.RefObject<HTMLInputElement | null>; imageInputRef: React.RefObject<HTMLInputElement | null>; videoInputRef: React.RefObject<HTMLInputElement | null> }>(function MessageComposer({ conversationId, recording, uploadingMedia, onSend, onPasteImage, onOpenDocumentPicker, onOpenImagePicker, onToggleRecording, onStageDocuments, onStageImages, onStageVideos, onOpenVideoPicker, onOpenLocation, onOpenContact, documentInputRef, imageInputRef, videoInputRef }, ref) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [hasText, setHasText] = useState(false);
  useImperativeHandle(ref, () => ({
    getText: () => textareaRef.current?.value ?? "",
    clearText: () => { const node = textareaRef.current; if (!node) return; node.value = ""; node.style.height = "auto"; setHasText(false); },
  }), []);
  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.value = "";
    node.style.height = "auto";
    setHasText(false);
  }, [conversationId]);
  function autoResize(node: HTMLTextAreaElement) {
    node.style.height = "auto";
    node.style.height = Math.min(node.scrollHeight, 220) + "px";
  }
  function submit() {
    const node = textareaRef.current;
    if (!node) return;
    const body = node.value.trim();
    if (!body) return;
    node.value = "";
    node.style.height = "auto";
    setHasText(false);
    onSend(body);
  }
  return <form className="composer" onSubmit={(event) => { event.preventDefault(); submit(); }}>
    {/* Processo baixado do PJe/Projudi costuma vir .zip, e peça assinada vem .p7s: sem isso o arquivo nem aparecia para escolher. */}
    <input ref={documentInputRef} className="composer-file-input" type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z,.ppt,.pptx,.odt,.ods,.rtf,.xml,.p7s" onChange={(event) => { onStageDocuments(Array.from(event.target.files ?? [])); event.currentTarget.value = ""; }} />
    <input ref={imageInputRef} className="composer-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(event) => { onStageImages(Array.from(event.target.files ?? [])); event.currentTarget.value = ""; }} />
    <button type="button" title="Anexar documento" aria-label="Anexar documento" disabled={uploadingMedia} onClick={onOpenDocumentPicker}><Paperclip size={20} /></button>
    <input ref={videoInputRef} className="composer-file-input" type="file" multiple accept="video/mp4,video/quicktime,video/3gpp" onChange={(event) => { onStageVideos(Array.from(event.target.files ?? [])); event.currentTarget.value = ""; }} />
    <button type="button" title="Enviar imagem" aria-label="Enviar imagem" disabled={uploadingMedia} onClick={onOpenImagePicker}><Image size={19} /></button>
    <button type="button" title="Enviar vídeo" aria-label="Enviar vídeo" disabled={uploadingMedia} onClick={onOpenVideoPicker}><Video size={20} /></button>
    <button type="button" title="Enviar localização" aria-label="Enviar localização" disabled={uploadingMedia} onClick={onOpenLocation}><MapPin size={19} /></button>
    <button type="button" title="Enviar contato" aria-label="Enviar contato" disabled={uploadingMedia} onClick={onOpenContact}><UserPlus size={19} /></button>
    <span className="composer-divider" aria-hidden="true" />
    <div className="composer-message-field">
      <textarea ref={textareaRef} aria-label="Mensagem" aria-describedby="composer-shortcut" defaultValue="" onInput={(event) => { const node = event.currentTarget; const hasValue = node.value.trim().length > 0; if (hasValue !== hasText) setHasText(hasValue); autoResize(node); }} onPaste={onPasteImage} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }} placeholder="Escreva uma mensagem" rows={1} />
      <small id="composer-shortcut">Enter envia · Shift + Enter quebra linha · Ctrl + V cola print</small>
    </div>
    <button type={hasText && !recording ? "submit" : "button"} className={`send-button ${recording ? "recording" : ""}`} onClick={hasText && !recording ? undefined : (event) => { event.preventDefault(); onToggleRecording(); }} aria-label={recording ? "Parar gravação" : hasText ? "Enviar" : "Gravar áudio"}>{recording ? <Mic size={19} /> : hasText ? <Send size={19} /> : <Mic size={19} />}</button>
  </form>;
});

const LEAD_LOSS_REASONS: Array<[string, string]> = [
  ["no_reply", "Não respondeu mais"],
  ["no_eligible_case", "Não tem caso elegível"],
  ["prescribed", "Fora do prazo (prescrição)"],
  ["chose_competitor", "Escolheu outro escritório"],
  ["gave_up", "Desistiu do processo"],
  ["not_worth", "Valor não compensa"],
  ["duplicate_spam", "Duplicado / spam"],
];

function LeadLossModal({ conversation, busy, error, onClose, onConfirm, onReopen }: { conversation: Conversation; busy: boolean; error: string; onClose: () => void; onConfirm: (reasonCode: string, reasonText: string) => void; onReopen: () => void }) {
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const name = conversationDisplayName(conversation).replace(/ · \(\d{2}\).*$/, "");
  const lost = Boolean(conversation.lostAt);
  const lostLabel = LEAD_LOSS_REASONS.find(([value]) => value === conversation.lostReasonCode)?.[1];
  return <Modal title="Lead perdido" subtitle={lost ? "Este lead está marcado como perdido." : "Registra o motivo da perda e tira o lead do funil ativo."} tone="danger" className="lead-loss-modal" onClose={onClose}>
    <div className="lead-loss">
      <div className="lead-loss-card"><span className="lead-loss-avatar">{initials(name)}</span><div><strong>{name}</strong><small>{lost ? "Marcado como " : "Será marcado como "}<b>Perdido</b></small></div></div>
      <p className="lead-loss-note"><ShieldCheck size={16} /> Este evento (LeadPerdido) fica registrado e, quando a integração com a Meta Ads for ativada, será enviado para o algoritmo aprender a não exibir anúncios para perfis semelhantes.</p>
      {lost ? <div className="lead-loss-current"><span>Motivo registrado</span><strong>{lostLabel ?? "—"}</strong><p>{conversation.lostReasonText}</p></div> : <>
        <label className="lead-loss-label">Motivo da perda <em>*</em></label>
        <div className="lead-loss-chips" role="radiogroup" aria-label="Motivo da perda">{LEAD_LOSS_REASONS.map(([value, label]) => <button type="button" role="radio" aria-checked={code === value} className={code === value ? "selected" : ""} key={value} onClick={() => setCode(value)}>{label}</button>)}</div>
        <textarea className="lead-loss-text" value={text} onChange={(event) => setText(event.target.value)} maxLength={500} rows={3} placeholder="Descreva o motivo (obrigatório)..." aria-label="Descrição do motivo" />
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="outline" onClick={onClose}>Cancelar</button>
        {lost ? <button type="button" className="primary" disabled={busy} onClick={onReopen}>{busy ? "Reabrindo…" : "Reabrir lead"}</button>
          : <button type="button" className="lead-loss-confirm" disabled={busy || !code || !text.trim()} onClick={() => onConfirm(code, text.trim())}><XCircle size={15} /> {busy ? "Registrando…" : "Confirmar Perdido"}</button>}
      </div>
    </div>
  </Modal>;
}

function SharedLocationModal({ busy, error, onClose, onSend }: { busy: boolean; error: string; onClose: () => void; onSend: (data: Record<string, unknown>) => void }) {
  const [geoError, setGeoError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  function useMyLocation() {
    setGeoError("");
    if (!navigator.geolocation) { setGeoError("Este navegador não permite obter a localização."); return; }
    navigator.geolocation.getCurrentPosition((position) => {
      const target = form.current;
      if (!target) return;
      (target.elements.namedItem("latitude") as HTMLInputElement).value = position.coords.latitude.toFixed(6);
      (target.elements.namedItem("longitude") as HTMLInputElement).value = position.coords.longitude.toFixed(6);
    }, () => setGeoError("Não foi possível obter a localização. Digite as coordenadas."), { timeout: 10_000 });
  }
  return <Modal title="Enviar localização" subtitle="O cliente recebe o endereço e um link do mapa." onClose={onClose}>
    <form ref={form} className="shared-form" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); onSend({ title: data.get("title"), address: data.get("address"), latitude: data.get("latitude"), longitude: data.get("longitude") }); }}>
      <label>Nome do local<input name="title" maxLength={100} placeholder="Escritório Karrer" /></label>
      <label>Endereço<input name="address" maxLength={300} placeholder="Rua, número, bairro, cidade" /></label>
      <div className="shared-form-row"><label>Latitude<input name="latitude" inputMode="decimal" required placeholder="-3.119027" /></label><label>Longitude<input name="longitude" inputMode="decimal" required placeholder="-60.021731" /></label></div>
      <button type="button" className="outline" onClick={useMyLocation}><MapPin size={15} /> Usar minha localização</button>
      {(geoError || error) && <p className="form-error" role="alert">{geoError || error}</p>}
      <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button type="submit" className="primary" disabled={busy}>{busy ? "Enviando…" : "Enviar localização"}</button></div>
    </form>
  </Modal>;
}

function SharedContactModal({ busy, error, onClose, onSend }: { busy: boolean; error: string; onClose: () => void; onSend: (data: Record<string, unknown>) => void }) {
  return <Modal title="Enviar contato" subtitle="O cliente recebe o cartão de contato para salvar na agenda." onClose={onClose}>
    <form className="shared-form" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); onSend({ name: data.get("name"), phone: data.get("phone") }); }}>
      <label>Nome<input name="name" maxLength={120} required placeholder="Dra. Ana Karrer" /></label>
      <label>Telefone com DDD<input name="phone" inputMode="tel" required placeholder="(92) 99999-9999" /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button type="submit" className="primary" disabled={busy}>{busy ? "Enviando…" : "Enviar contato"}</button></div>
    </form>
  </Modal>;
}

function MediaActionLinks({ mediaUrl, downloadUrl, fileName, onPreview }: { mediaUrl: string; downloadUrl: string; fileName: string; onPreview?: () => void }) {
  return <div className="media-action-links">{onPreview ? <button type="button" className="outline" onClick={onPreview}><Eye size={14} /> Visualizar</button> : <a className="outline" href={mediaUrl} target="_blank" rel="noopener noreferrer"><Eye size={14} /> Abrir</a>}<a className="outline" href={downloadUrl} download={fileName}><Download size={14} /> Baixar</a></div>;
}

function AssignmentNotice({ event }: { event: AssignmentEvent }) {
  const time = new Date(event.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  const text = event.fromUserName
    ? `${event.toUserName} assumiu o atendimento de ${event.fromUserName}`
    : `Atendimento iniciado por ${event.toUserName}`;
  return <div className="assignment-notice"><UserCheck size={12} /><span>{text} · {time}</span></div>;
}

function LeadStatusNotice({ message }: { message: Message }) {
  const payload = (message.payload ?? {}) as { reasonLabel?: string; reasonText?: string; byName?: string };
  const time = new Date(message.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  if (message.kind === "lead_reopened") return <div className="assignment-notice lead-status-notice reopened"><span>↩️ Lead reaberto por {payload.byName ?? "—"} · {time}</span></div>;
  return <div className="lead-status-notice lost" role="note">
    <strong>🚫 Lead perdido — atendimento encerrado</strong>
    <span>Motivo: {payload.reasonLabel ?? "não informado"}</span>
    {payload.reasonText && <p>{payload.reasonText}</p>}
    <small>Registrado por {payload.byName ?? "—"} · {time}</small>
  </div>;
}

function ConversationEntryNotice({ event }: { event: ConversationEntryEvent }) {
  const time = new Date(event.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  return <div className="assignment-notice"><UserCheck size={12} /><span>Atendimento acessado por {event.userName} · {time}</span></div>;
}

function MessageBubble({ message, onImageOpen, onUpdated, onReply, isGroup = false, channelTag }: { channelTag?: string; isGroup?: boolean; message: Message; onImageOpen: (image: { url: string; alt: string; downloadUrl: string }) => void; onUpdated: (message: Message) => void; onReply?: (message: Message) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<"edit" | "delete" | "done" | null>(null);
  const [actionError, setActionError] = useState("");
  const canMarkTask = isGroup && !message.kind && !message.deletedAt && !message.id.startsWith("temp-") && message.status !== "sending" && message.status !== "failed";
  const canReply = Boolean(onReply) && !message.kind && !message.id.startsWith("temp-") && message.status !== "sending" && message.status !== "failed";
  const mediaBaseUrl = message.mediaKey ? `/api/files/${encodeURIComponent(message.mediaKey)}` : null;
  const imageAlt = message.body ?? "Imagem enviada";
  const mediaFileName = message.fileName?.trim() || `${message.type}-${message.id}`;
  const mediaDownloadUrl = mediaBaseUrl ? `${mediaBaseUrl}?download=1&filename=${encodeURIComponent(mediaFileName)}` : null;
  // Documento aberto no navegador leva o nome original do cliente (título da aba do PDF).
  const mediaUrl = mediaBaseUrl && message.type === "document" && message.fileName?.trim() ? `${mediaBaseUrl}?filename=${encodeURIComponent(mediaFileName)}` : mediaBaseUrl;
  // Arquivo acima do teto do WhatsApp foi entregue como cartão com link: a equipe precisa saber disso na bolha.
  const shareInfo = useMemo(() => {
    const share = (message.payload as { share?: { url?: unknown; expiresAt?: unknown } } | null | undefined)?.share;
    if (!share || typeof share.url !== "string" || typeof share.expiresAt !== "string") return null;
    const expires = new Date(share.expiresAt);
    return { url: share.url, until: Number.isNaN(expires.getTime()) ? "—" : expires.toLocaleDateString("pt-BR") };
  }, [message.payload]);

  useEffect(() => {
    if (message.deletedAt) { setEditing(false); setConfirmDelete(false); }
  }, [message.deletedAt]);

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!message.canEdit || message.recipientMismatch || !body || busy) return;
    if (body === message.body) { setEditing(false); return; }
    setBusy("edit");
    setActionError("");
    try {
      const result = await api<{ message: Message }>(`/api/conversations/${message.conversationId}/messages/${message.id}`, { method: "PATCH", body: JSON.stringify({ body, expectedEditedAt: message.editedAt ?? null }) });
      onUpdated(result.message);
      setEditing(false);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Não foi possível editar a mensagem.");
    } finally { setBusy(null); }
  }

  // Só no CRM: marca/desmarca a mensagem de grupo como tarefa concluída (nada é enviado ao WhatsApp).
  async function toggleTaskDone() {
    if (busy) return;
    setBusy("done");
    setActionError("");
    try {
      const result = await api<{ message: Message }>(`/api/conversations/${message.conversationId}/messages/${encodeURIComponent(message.id)}/task-done`, { method: "POST", body: JSON.stringify({ done: !message.taskDoneAt }) });
      onUpdated(result.message);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Não foi possível atualizar a tarefa.");
    } finally { setBusy(null); }
  }

  async function deleteMessage() {
    if (!message.canDelete || message.recipientMismatch || busy) return;
    setBusy("delete");
    setActionError("");
    try {
      const result = await api<{ message: Message }>(`/api/conversations/${message.conversationId}/messages/${message.id}`, { method: "DELETE" });
      onUpdated(result.message);
      setConfirmDelete(false);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Não foi possível apagar a mensagem.");
    } finally { setBusy(null); }
  }

  return (
    <div className={`message-row ${message.direction}`}>
      <div className={`bubble ${message.type}${message.kind === "sticker" ? " sticker" : ""}${message.kind ? ` kind-${message.kind}` : ""}${message.taskDoneAt ? " task-done" : ""}${channelTag ? " other-channel" : ""}`}>
        {channelTag && <div className="message-channel-tag">Pelo número {channelTag}</div>}
        {message.direction === "inbound" && message.senderParticipant && <div className="message-participant">{message.senderParticipant}</div>}
        {message.deletedAt ? <p className="message-deleted">Mensagem apagada</p> : <>
          {message.payload?.forwarded === true && <div className="message-forwarded"><CornerUpRight size={11} /> Encaminhada</div>}
          {quotedOf(message) && <QuotedMessage quoted={quotedOf(message)!} />}
          {message.type === "image" && (mediaUrl ? <button type="button" className="message-image-link" aria-label="Abrir imagem em tamanho completo" title="Abrir imagem" onClick={() => onImageOpen({ url: mediaUrl, alt: imageAlt, downloadUrl: mediaDownloadUrl! })}><img className="message-image" src={mediaUrl} alt={imageAlt} /></button> : <div className="media-placeholder"><Image /></div>)}
          {message.type === "audio" && (mediaUrl ? <audio className="message-audio" controls preload="metadata" src={mediaUrl} /> : <div className="audio-player"><Mic size={18} /><span /><small>{message.duration ? `${message.duration}s` : "Áudio"}</small></div>)}
          {message.type === "video" && (mediaUrl ? <video className="message-video" controls playsInline preload="metadata" src={`${mediaUrl}#t=0.1`} /> : <div className="media-placeholder"><FileText /></div>)}
          {message.type === "document" && <div className="document-message"><FileText /><span><strong>{message.fileName ?? message.body ?? "Documento"}</strong><small>{shareInfo ? `Enviado como link para download · válido até ${shareInfo.until}` : "Arquivo recebido"}</small></span></div>}
          {mediaUrl && mediaDownloadUrl && <MediaActionLinks mediaUrl={mediaUrl} downloadUrl={mediaDownloadUrl} fileName={mediaFileName} onPreview={message.type === "image" ? () => onImageOpen({ url: mediaUrl, alt: imageAlt, downloadUrl: mediaDownloadUrl }) : undefined} />}
          {editing ? <form className="message-edit-form" onSubmit={(event) => void saveEdit(event)}>
            <textarea aria-label="Editar mensagem" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={10_000} rows={3} disabled={Boolean(busy)} autoFocus />
            <div><button type="button" onClick={() => { setEditing(false); setActionError(""); }} disabled={Boolean(busy)}>Cancelar</button><button type="submit" disabled={Boolean(busy) || !draft.trim()}>{busy === "edit" ? "Salvando..." : "Salvar edição"}</button></div>
          </form> : message.body && message.type === "text" && (message.kind === "location" ? <LocationCard message={message} /> : message.kind === "contact" ? <ContactCard message={message} /> : <MessageText body={message.body} />)}
        </>}
        {!message.deletedAt && message.reactions && message.reactions.length > 0 && <div className="message-reactions" aria-label="Reações">
          {[...message.reactions.reduce((groups, reaction) => groups.set(reaction.emoji, (groups.get(reaction.emoji) ?? 0) + 1), new Map<string, number>())].map(([emoji, count]) => <span key={emoji} title={`${count} ${count === 1 ? "reação" : "reações"}`}>{emoji}{count > 1 && <b>{count}</b>}</span>)}
        </div>}
        {message.recipientMismatch && <p className="message-recipient-warning" role="alert">Destinatário informado pela Z-API diverge desta conversa. Verifique no WhatsApp.</p>}
        {message.taskDoneAt && !message.deletedAt && <div className="message-task-done-badge" title="Marcada como tarefa concluída no CRM"><CheckCircle2 size={12} /> Concluída{message.taskDoneByName ? ` por ${message.taskDoneByName}` : ""} · {new Date(message.taskDoneAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</div>}
        <footer>{message.payload?.origin === "phone" && <span className="message-origin-phone" title="Enviada pelo WhatsApp do celular, fora do CRM">📱 Enviada pelo celular</span>}{Boolean(message.payload?.revokedAt) && <span className="message-revoked" title="O conteúdo continua salvo no CRM">🗑️ Apagada no WhatsApp</span>}{message.direction === "outbound" && message.senderName && <span className="message-sender"><Avatar name={message.senderName} imageUrl={message.senderAvatarUrl} size="xs" />— {message.senderName}</span>}{message.editedAt && !message.deletedAt && <span className="message-edited">Editada · </span>}{formatTime(message.createdAt)} {message.direction === "outbound" && !message.deletedAt && <span className={`message-status ${message.status}`}>· {message.status === "read" ? "Lido" : message.status === "delivered" ? "Entregue" : message.status === "failed" ? "Não enviado" : message.status === "sending" ? "Enviando" : "Enviado"} <CheckCheck size={12} /></span>}</footer>
        {!message.deletedAt && !message.recipientMismatch && !editing && (message.canEdit || message.canDelete || canReply || canMarkTask) && <div className="message-action-bar">
          {canMarkTask && <button type="button" className={message.taskDoneAt ? "task-reopen" : "task-complete"} disabled={busy === "done"} onClick={() => void toggleTaskDone()}>{message.taskDoneAt ? <><RotateCcw size={12} /> Reabrir tarefa</> : <><CheckCircle2 size={12} /> Tarefa concluída</>}</button>}
          {canReply && <button type="button" onClick={() => onReply!(message)}><CornerUpLeft size={12} /> Responder</button>}
          {message.canEdit && <button type="button" onClick={() => { setDraft(message.body ?? ""); setActionError(""); setEditing(true); }}><Pencil size={12} /> Editar</button>}
          {message.canDelete && <button type="button" onClick={() => { setActionError(""); setConfirmDelete(true); }}><Trash2 size={12} /> Apagar</button>}
        </div>}
        {actionError && !confirmDelete && <p className="message-action-error" role="alert">{actionError}</p>}
      </div>
      {confirmDelete && <Modal title="Apagar mensagem" subtitle="Solicitar exclusão para todos no WhatsApp? A remoção no aparelho do destinatário pode não ser concluída." tone="danger" onClose={() => { if (!busy) { setConfirmDelete(false); setActionError(""); } }}>
        {actionError && <p className="message-action-error" role="alert">{actionError}</p>}
        <div className="modal-actions"><button type="button" className="outline" disabled={Boolean(busy)} onClick={() => { setConfirmDelete(false); setActionError(""); }}>Cancelar</button><button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void deleteMessage()}>{busy === "delete" ? "Apagando..." : "Apagar para todos"}</button></div>
      </Modal>}
    </div>
  );
}

const MAP_ZOOM = 16;
const MAP_W = 300;
const MAP_H = 150;

/** Mosaico de tiles do OSM (via proxy do CRM) centrado na coordenada, como a prévia do WhatsApp. */
function LocationMap({ lat, lng }: { lat: number; lng: number }) {
  const scale = 2 ** MAP_ZOOM * 256;
  const px = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const py = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  const left = px - MAP_W / 2;
  const top = py - MAP_H / 2;
  const tiles: Array<{ x: number; y: number; dx: number; dy: number }> = [];
  for (let x = Math.floor(left / 256); x <= Math.floor((left + MAP_W) / 256); x += 1) {
    for (let y = Math.floor(top / 256); y <= Math.floor((top + MAP_H) / 256); y += 1) {
      tiles.push({ x, y, dx: x * 256 - left, dy: y * 256 - top });
    }
  }
  return <div className="location-map" style={{ height: MAP_H }} aria-hidden="true">
    {tiles.map((tile) => <img key={`${tile.x}-${tile.y}`} className="location-tile" alt="" loading="lazy" draggable={false}
      src={`/api/map/tile/${MAP_ZOOM}/${tile.x}/${tile.y}`} style={{ left: tile.dx, top: tile.dy }} />)}
    <span className="location-pin"><MapPin size={34} fill="currentColor" /></span>
  </div>;
}

type QuotedPayload = { messageId: string; found: boolean; fromMe?: boolean; type?: string; text?: string | null };
function quotedOf(message: Message): QuotedPayload | null {
  const value = message.payload?.quoted as QuotedPayload | undefined;
  return value && typeof value.messageId === "string" ? value : null;
}

function QuotedMessage({ quoted }: { quoted: QuotedPayload }) {
  const who = quoted.found ? (quoted.fromMe ? "Karrer" : "Cliente") : "Mensagem anterior";
  return <div className={`message-quote${quoted.fromMe ? " from-us" : ""}`} title="Mensagem que está sendo respondida"><CornerUpLeft size={11} /><span><strong>{who}</strong><em>{quoted.found ? (quoted.text || "Mensagem sem texto") : "Respondeu a uma mensagem que não está neste histórico"}</em></span></div>;
}

function LocationCard({ message }: { message: Message }) {
  const payload = (message.payload ?? {}) as { latitude?: number; longitude?: number; address?: string; name?: string };
  const lat = Number(payload.latitude);
  const lng = Number(payload.longitude);
  const hasPoint = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 85 && Math.abs(lng) <= 180;
  const lines = (message.body ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const title = payload.name ?? (lines[0]?.startsWith("📍") ? lines[0].replace(/^📍\s*/, "") : "Localização");
  const address = payload.address ?? lines.find((line) => !line.startsWith("📍") && !/^https?:/.test(line)) ?? "";
  const url = hasPoint ? `https://www.google.com/maps?q=${lat},${lng}` : lines.find((line) => /^https?:/.test(line));
  return <div className="rich-card location-card">
    {hasPoint ? <LocationMap lat={lat} lng={lng} /> : <div className="location-map" aria-hidden="true"><span className="location-pin"><MapPin size={34} fill="currentColor" /></span></div>}
    <div className="rich-card-body"><strong>{title}</strong>{address && <span>{address}</span>}</div>
    {url && <a className="rich-card-action" href={url} target="_blank" rel="noopener noreferrer"><MapPin size={14} /> Abrir no mapa</a>}
  </div>;
}

function ContactCard({ message }: { message: Message }) {
  const payload = (message.payload ?? {}) as { name?: string; phones?: string[] };
  const lines = (message.body ?? "").split(/\r?\n/).map((line) => line.trim());
  const name = payload.name ?? lines.find((line) => line.startsWith("Nome:"))?.replace(/^Nome:\s*/, "") ?? "Contato";
  const phones = payload.phones?.length ? payload.phones : lines.filter((line) => line.startsWith("Telefone:")).map((line) => line.replace(/^Telefone:\s*/, ""));
  const phone = phones[0] ?? "";
  const digits = phone.replace(/\D/g, "");
  const [busy, setBusy] = useState<"start" | "save" | null>(null);
  const [saved, setSaved] = useState<"created" | "existing" | null>(null);
  const [error, setError] = useState("");
  async function run(mode: "start" | "save") {
    if (busy || !digits) return;
    setBusy(mode); setError("");
    try {
      const result = await api<{ conversationId: string; created: boolean }>("/api/contacts/quick", { method: "POST", body: JSON.stringify({ name, phone: digits, sourceConversationId: message.conversationId }) });
      setSaved(result.created ? "created" : "existing");
      if (mode === "start") window.dispatchEvent(new CustomEvent("karrer:open-conversation", { detail: { conversationId: result.conversationId } }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível concluir.");
    } finally { setBusy(null); }
  }
  return <div className="rich-card contact-card">
    <div className="contact-card-head"><span className="contact-card-avatar">{initials(name)}</span><div className="rich-card-body"><strong>{name}</strong>{phones.map((item) => <span key={item}>{item}</span>)}</div></div>
    <div className="contact-card-actions">
      <button type="button" className="rich-card-action" disabled={!digits || Boolean(busy)} onClick={() => void run("start")}>{busy === "start" ? "Abrindo…" : "Iniciar conversa"}</button>
      <button type="button" className="rich-card-action" disabled={!digits || Boolean(busy)} onClick={() => void run("save")}>{busy === "save" ? "Salvando…" : saved === "created" ? "Salvo no CRM" : saved === "existing" ? "Já está no CRM" : "Salvar"}</button>
    </div>
    {error && <p className="rich-card-error" role="alert">{error}</p>}
  </div>;
}

function LeadsPage({ currentUserId, conversations, contacts, onOpen, onRefresh, googleDrive, canManageDrive, canEditContacts, refreshClients, editRequestId = null, onEditRequestHandled }: { currentUserId: string; conversations: Conversation[]; contacts: Contact[]; onOpen: (id: string) => void; onRefresh: () => Promise<void>; googleDrive: boolean; canManageDrive: boolean; canEditContacts: boolean; refreshClients: () => Promise<void>; editRequestId?: string | null; onEditRequestHandled?: () => void }) {
  const [editorState, setEditorState] = useState<{ contactId: string | null; prefill?: { name?: string; phone?: string; email?: string; conversationId?: string; clientType?: ClientType } } | undefined>(undefined);
  const [typeChoiceOpen, setTypeChoiceOpen] = useState(false);
  const [section, setSection] = useState<"list" | "documents" | "drive">("list");
  const editorOpen = editorState !== undefined;
  const editorContactId = editorState?.contactId ?? null;
  const openEditor = (contactId: string | null, prefill?: { name?: string; phone?: string; email?: string; conversationId?: string; clientType?: ClientType }) => {
    if (!contactId && prefill?.phone) {
      const target = phoneIdentityBr(prefill.phone);
      const match = contacts.find((contact) => phoneIdentityBr(contact.phone ?? "") === target && target.length >= 10);
      if (match) { setEditorState({ contactId: match.id, prefill: undefined }); return; }
    }
    setEditorState({ contactId, prefill });
  };
  const closeEditor = () => setEditorState(undefined);
  // Pedido vindo da ficha do lead ("Editar cadastro"): abre o editor embutido nesta página.
  useEffect(() => {
    if (!editRequestId || !canEditContacts) return;
    setEditorState({ contactId: editRequestId, prefill: undefined });
    onEditRequestHandled?.();
  }, [editRequestId, canEditContacts]);
  const leadsPerPage = 20;
  const [filter, setFilter] = useState<"all" | Classification>("all");
  // Filtros ligados aos números e gráficos: cadastro, etapa, dia de entrada e canal.
  const [registrationFocus, setRegistrationFocus] = useState<"all" | "complete" | "pending" | "bank">("all");
  const [stageFilter, setStageFilter] = useState<string | null>(null);
  const [dayFilter, setDayFilter] = useState<string | null>(null);
  const [channelFilter, setChannelFilter] = useState<"all" | "trafego" | "karrer">("all");
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState<"7" | "30" | "90" | "all">("all");
  const [attendant, setAttendant] = useState("all");
  const [entryTime, setEntryTime] = useState<"all" | "morning" | "afternoon" | "evening">("all");
  const [page, setPage] = useState(1);
  const [entryTimeModal, setEntryTimeModal] = useState(false);
  const [team, setTeam] = useState<LeadAttendant[]>([]);
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const refresh = () => {
      if (document.visibilityState !== "visible" || inFlight) return;
      inFlight = true;
      void api<{ attendants: LeadAttendant[] }>("/api/leads/attendants")
        .then((data) => { if (active) setTeam(data.attendants); })
        .catch(() => undefined)
        .finally(() => { inFlight = false; });
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  const attendantNames = new Map<string, string>();
  for (const person of team) attendantNames.set(person.id, person.name);
  for (const item of conversations) {
    if (item.assigneeId && item.assigneeName) attendantNames.set(item.assigneeId, item.assigneeName);
    if (item.firstResponderId && item.firstResponderName) attendantNames.set(item.firstResponderId, item.firstResponderName);
  }
  const attendants = [...attendantNames].sort((left, right) => left[1].localeCompare(right[1], "pt-BR"));
  const cutoff = period === "all" ? null : Date.now() - Number(period) * 24 * 60 * 60 * 1000;
  const entryTimeLabel = { all: "Todos os horários", morning: "Manhã · 06h às 12h", afternoon: "Tarde · 12h às 18h", evening: "Noite · 18h às 06h" }[entryTime];
  const periodConversations = conversations.filter((item) => {
    const createdAt = new Date(item.createdAt);
    const hour = createdAt.getHours();
    const matchesTime = entryTime === "all" || (entryTime === "morning" && hour >= 6 && hour < 12) || (entryTime === "afternoon" && hour >= 12 && hour < 18) || (entryTime === "evening" && (hour >= 18 || hour < 6));
    return (!cutoff || createdAt.getTime() >= cutoff) && matchesTime;
  });
  // Clientes antigos da Karrer ficam na lista, mas fora das métricas do funil de leads.
  const isFunnel = (item: Conversation) => item.clientType !== "existing";
  const periodLeads = periodConversations.filter((item) => attendant === "all" || (attendant === "unassigned" ? !item.assigneeId : item.assigneeId === attendant));
  const answered = periodConversations.filter(isFunnel).filter((item) => typeof item.firstResponseMinutes === "number" && Number.isFinite(item.firstResponseMinutes) && item.firstResponseMinutes >= 0
    && (attendant === "all" || (attendant === "unassigned" ? !item.assigneeId : item.firstResponderId === attendant)));
  const averageResponse = answered.length ? answered.reduce((total, item) => total + item.firstResponseMinutes!, 0) / answered.length : null;
  const teamById = new Map(team.map((person) => [person.id, person]));
  const responseByAttendant = attendants.map(([id, name]) => {
    const replies = periodConversations.filter(isFunnel).filter((item) => item.firstResponderId === id && typeof item.firstResponseMinutes === "number" && Number.isFinite(item.firstResponseMinutes) && item.firstResponseMinutes >= 0);
    const average = replies.length ? replies.reduce((total, item) => total + item.firstResponseMinutes!, 0) / replies.length : null;
    const person = teamById.get(id);
    // Em atendimento AGORA: não entra no filtro de período, porque "agora" é agora.
    const nowServing = conversations.filter((item) => item.assigneeId === id && (item.serviceStatus === "in_progress" || item.serviceStatus === "waiting_customer"));
    const byStage = new Map<string, number>();
    for (const item of nowServing) byStage.set(item.stage, (byStage.get(item.stage) ?? 0) + 1);
    const trafego = nowServing.filter((item) => item.instanceRef === "env-default").length;
    return {
      id, name, avatarUrl: person?.avatarUrl ?? null,
      online: id === currentUserId || Boolean(person?.online),
      activeCount: person?.activeCount ?? 0, waitingCount: person?.waitingCount ?? 0,
      average, count: replies.length,
      repliedToday: person?.repliedToday ?? 0, messagesToday: person?.messagesToday ?? 0,
      lastLoginAt: person?.lastLoginAt ?? null, lastSeenAt: person?.lastSeenAt ?? null,
      lastExitAt: person?.lastExitAt ?? null, lastPage: person?.lastPage ?? null,
      serving: nowServing.length,
      servingTrafego: trafego, servingKarrer: nowServing.length - trafego,
      servingStages: [...byStage.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4),
    };
  });
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const channelOf = (item: Conversation): "trafego" | "karrer" => item.instanceRef === "env-default" ? "trafego" : "karrer";
  const matchesRegistration = (contact: Contact | undefined) => registrationFocus === "all"
    || (registrationFocus === "complete" ? Boolean(contact?.profileComplete) : registrationFocus === "pending" ? !contact?.profileComplete : Boolean(contact?.bank));
  const leads = periodLeads.filter((item) => {
    const contact = item.contactId ? contactsById.get(item.contactId) : undefined;
    return (filter === "all" || item.classification === filter)
      && matchesRegistration(contact)
      && (!stageFilter || item.stage === stageFilter)
      && (channelFilter === "all" || channelOf(item) === channelFilter)
      && matchesSearch(`${item.name} ${item.phone} ${item.stage} ${item.assigneeName ?? ""} ${contact?.phone2 ?? ""} ${contact?.cpf ?? ""}`, search);
  });
  // Uma linha por pessoa: a mesma pessoa pode ter uma conversa por número (Tráfego/Karrer). Mostra a mais recente e junta os canais.
  const groupByPerson = (list: Conversation[]) => {
    const groups = new Map<string, { lead: Conversation; channels: Conversation[]; firstAt: string }>();
    for (const item of list) {
      const key = item.contactId ?? `conversation-${item.id}`;
      const group = groups.get(key);
      if (!group) { groups.set(key, { lead: item, channels: [item], firstAt: item.createdAt }); continue; }
      group.channels.push(item);
      if (item.createdAt < group.firstAt) group.firstAt = item.createdAt;
      if ((item.lastMessageAt ?? item.createdAt) > (group.lead.lastMessageAt ?? group.lead.createdAt)) group.lead = item;
    }
    return [...groups.values()];
  };
  const leadGroups = groupByPerson(leads).filter((group) => !dayFilter || group.firstAt.slice(0, 10) === dayFilter);
  const funnelPeople = groupByPerson(periodLeads.filter(isFunnel));
  // Lista unificada: conversas (leads tradicionais) + contatos cadastrados sem conversa.
  // Contatos sem conversa não têm classificação/horário/período/responsável para filtrar, então
  // aparecem sempre que o filtro de classificação está em "all" — para os demais filtros, eles
  // continuam visíveis independente (não faz sentido ocultá-los por horário de entrada ou período
  // de conversa, já que eles nunca tiveram). A busca (search) sempre é aplicada.
  const conversationContactIds = new Set(conversations.map((item) => item.contactId));
  const conversationFiltersOff = filter === "all" && !stageFilter && !dayFilter && channelFilter === "all";
  const allOrphans = contacts.filter((contact) => !conversationContactIds.has(contact.id) && !contact.isGroup);
  const orphanContacts = conversationFiltersOff ? allOrphans.filter((contact) => matchesRegistration(contact)
    && matchesSearch(`${contact.name ?? ""} ${contact.phone} ${contact.phone2 ?? ""} ${contact.cpf ?? ""}`, search)) : [];
  type PersonRow = { kind: "lead"; lead: Conversation; channels: Conversation[] } | { kind: "contact"; contact: Contact };
  const peopleRows: PersonRow[] = [
    ...leadGroups.map((group) => ({ kind: "lead" as const, lead: group.lead, channels: group.channels })),
    ...orphanContacts.map((contact) => ({ kind: "contact" as const, contact })),
  ];
  const totalPages = Math.max(1, Math.ceil(peopleRows.length / leadsPerPage));
  const currentPage = Math.min(page, totalPages);
  const firstLeadIndex = (currentPage - 1) * leadsPerPage;
  const visibleLeads = peopleRows.slice(firstLeadIndex, firstLeadIndex + leadsPerPage);
  useEffect(() => setPage(1), [filter, search, period, attendant, entryTime, registrationFocus, stageFilter, dayFilter, channelFilter]);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const metrics = {
    total: funnelPeople.length,
    hot: funnelPeople.filter((group) => group.lead.classification === "hot").length,
    warm: funnelPeople.filter((group) => group.lead.classification === "warm").length,
    cold: funnelPeople.filter((group) => group.lead.classification === "cold").length,
  };
  // Cadastros no mesmo recorte de período e atendente da lista (sem filtro de período, entram também os cadastros sem conversa).
  const scopedContactIds = new Set(periodLeads.map((item) => item.contactId).filter((id): id is string => Boolean(id)));
  const registeredContacts = [
    ...contacts.filter((contact) => !contact.isGroup && scopedContactIds.has(contact.id)),
    ...(period === "all" && attendant === "all" ? allOrphans : []),
  ];
  const registration = {
    complete: registeredContacts.filter((contact) => contact.profileComplete).length,
    pending: registeredContacts.filter((contact) => !contact.profileComplete).length,
    bank: registeredContacts.filter((contact) => contact.bank).length,
  };
  const graphDays = period === "7" ? 7 : period === "90" ? 14 : 10;
  const trendData = Array.from({ length: graphDays }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (graphDays - 1 - index));
    const key = date.toISOString().slice(0, 10);
    return { key, label: date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }), total: funnelPeople.filter((group) => group.firstAt.slice(0, 10) === key).length };
  });
  const trendMax = Math.max(...trendData.map((item) => item.total), 1);
  const stageCounts = [...funnelPeople.reduce((map, group) => map.set(group.lead.stage, (map.get(group.lead.stage) ?? 0) + 1), new Map<string, number>())]
    .sort((left, right) => right[1] - left[1]);
  const stageMax = Math.max(...stageCounts.map(([, total]) => total), 1);
  const channelCounts = { trafego: funnelPeople.filter((group) => group.channels.some((item) => channelOf(item) === "trafego")).length, karrer: funnelPeople.filter((group) => group.channels.some((item) => channelOf(item) === "karrer")).length };
  const channelTotal = Math.max(channelCounts.trafego + channelCounts.karrer, 1);
  const activeFilters: Array<{ key: string; label: string; clear: () => void }> = [
    ...(filter !== "all" ? [{ key: "class", label: `${classificationLabel[filter]}s`, clear: () => setFilter("all") }] : []),
    ...(registrationFocus !== "all" ? [{ key: "reg", label: { complete: "Cadastros completos", pending: "Cadastros pendentes", bank: "Com banco informado" }[registrationFocus], clear: () => setRegistrationFocus("all") }] : []),
    ...(stageFilter ? [{ key: "stage", label: `Etapa: ${funnelStageLabel(stageFilter)}`, clear: () => setStageFilter(null) }] : []),
    ...(dayFilter ? [{ key: "day", label: `Entrada em ${dayFilter.split("-").reverse().slice(0, 2).join("/")}`, clear: () => setDayFilter(null) }] : []),
    ...(channelFilter !== "all" ? [{ key: "channel", label: channelFilter === "trafego" ? "Origem: Tráfego" : "Origem: Karrer", clear: () => setChannelFilter("all") }] : []),
  ];
  function clearAllFilters() { setFilter("all"); setRegistrationFocus("all"); setStageFilter(null); setDayFilter(null); setChannelFilter("all"); setSearch(""); }

  function exportReport() {
    const cell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ["Nome", "Telefone", "Classificação", "Etapa", "Último contato", "Responsável"],
      ...leadGroups.map((group) => group.lead).map((lead) => [lead.name, formatBrazilianPhone(lead.phone), classificationLabel[lead.classification], leadStageLabel(lead.stage), lead.lastMessageAt ? new Date(lead.lastMessageAt).toLocaleString("pt-BR") : "", lead.assigneeName ?? "Não atribuído"]),
    ];
    const blob = new Blob(["\ufeff", rows.map((row) => row.map(cell).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `leads-karrer-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function updateClassification(id: string, classification: Classification) {
    await api(`/api/leads/${id}/classification`, { method: "PATCH", body: JSON.stringify({ classification }) });
    await onRefresh();
  }

  if (section === "documents") return <DocumentsPanel contacts={contacts} googleDrive={googleDrive} onBack={() => setSection("list")} />;
  if (section === "drive" && canManageDrive) return <DrivePanel contacts={contacts} googleDrive={googleDrive} onBack={() => setSection("list")} />;

  return (
    <section className="page leads-page">
      <header className="leads-hero">
        <div><h1>Clientes</h1><p>Leads e cadastros · atualizado agora <span>{metrics.total} contatos</span></p></div>
        <div className="leads-actions">
          <label><span>Período</span><select aria-label="Período dos leads" value={period} onChange={(event) => setPeriod(event.target.value as typeof period)}><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option><option value="all">Todo o período</option></select><ChevronDown size={14} /></label>
          <label><span>Atendente</span><select aria-label="Atendente responsável" value={attendant} onChange={(event) => setAttendant(event.target.value)}><option value="all">Todos os atendentes</option><option value="unassigned">Não atribuído</option>{attendants.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select><ChevronDown size={14} /></label>
          {canEditContacts && <button className="outline leads-extra-action" onClick={() => setSection("documents")}><FileText size={15} /><span>Documentos</span></button>}
          {canManageDrive && <button className="outline leads-extra-action" onClick={() => setSection("drive")}><FolderOpen size={15} /><span>Drive completo</span></button>}
          <button className="leads-export" onClick={exportReport} disabled={!leadGroups.length} title={leadGroups.length ? `Exportar ${leadGroups.length} lead(s) filtrado(s)` : "Não há leads para exportar"}><Download size={15} /><span>Exportar relatório</span></button>
          {canEditContacts && <button className="primary leads-new-contact" onClick={() => setTypeChoiceOpen(true)} title="Cadastrar um novo cliente diretamente"><Plus size={15} /><span>Novo cliente</span></button>}
        </div>
      </header>
      <div className="leads-kpis cp-kpis" role="group" aria-label="Filtrar pelos números">
        <LeadKpi label="Total de leads" value={metrics.total} detail="Visão consolidada" icon={<Users size={17} />} tone="total" active={filter === "all" && registrationFocus === "all"} onClick={() => { setFilter("all"); setRegistrationFocus("all"); }} />
        <LeadKpi label="Quentes" value={metrics.hot} detail="Prioridade imediata" icon={<Flame size={17} />} tone="hot" active={filter === "hot"} onClick={() => setFilter(filter === "hot" ? "all" : "hot")} share={metrics.total ? metrics.hot / metrics.total : 0} />
        <LeadKpi label="Mornos" value={metrics.warm} detail="Em acompanhamento" icon={<Thermometer size={17} />} tone="warm" active={filter === "warm"} onClick={() => setFilter(filter === "warm" ? "all" : "warm")} share={metrics.total ? metrics.warm / metrics.total : 0} />
        <LeadKpi label="Frios" value={metrics.cold} detail="Reativação futura" icon={<Snowflake size={17} />} tone="cold" active={filter === "cold"} onClick={() => setFilter(filter === "cold" ? "all" : "cold")} share={metrics.total ? metrics.cold / metrics.total : 0} />
      </div>
      {canEditContacts && <div className="leads-kpis leads-kpis-registration cp-kpis" role="group" aria-label="Filtrar pelos cadastros">
        <LeadKpi label="Cadastros completos" value={registration.complete} detail="Dados conferidos" icon={<CheckCircle2 size={17} />} tone="ok" active={registrationFocus === "complete"} onClick={() => setRegistrationFocus(registrationFocus === "complete" ? "all" : "complete")} share={registration.complete + registration.pending ? registration.complete / (registration.complete + registration.pending) : 0} />
        <LeadKpi label="Cadastros pendentes" value={registration.pending} detail="Aguardam informações" icon={<Clock3 size={17} />} tone="pending" active={registrationFocus === "pending"} onClick={() => setRegistrationFocus(registrationFocus === "pending" ? "all" : "pending")} share={registration.complete + registration.pending ? registration.pending / (registration.complete + registration.pending) : 0} />
        <LeadKpi label="Com banco informado" value={registration.bank} detail="Prontos para triagem" icon={<Landmark size={17} />} tone="bank" active={registrationFocus === "bank"} onClick={() => setRegistrationFocus(registrationFocus === "bank" ? "all" : "bank")} />
      </div>}
      <div className="leads-insights cp-insights">
        <article className="lead-trend cp-panel"><header><div><span>Novos por dia</span><small>Clique num dia para ver só quem entrou nele</small></div><button className="trend-filter" aria-haspopup="dialog" onClick={() => setEntryTimeModal(true)}>{entryTime === "all" ? "Filtrar por hora de entrada" : entryTimeLabel}<ChevronDown size={13} /></button></header><div className="lead-bars">{trendData.map((item) => <button type="button" key={item.key} className={dayFilter === item.key ? "active" : ""} aria-pressed={dayFilter === item.key} title={`${item.label}: ${item.total} lead(s)`} aria-label={`Filtrar leads que entraram em ${item.label}: ${item.total}`} onClick={() => setDayFilter(dayFilter === item.key ? null : item.key)}><span>{item.total || ""}</span><i style={{ height: `${item.total ? Math.max(12, item.total / trendMax * 100) : 2}%` }} /><small>{item.label}</small></button>)}</div></article>
        <article className="lead-distribution cp-panel"><div className="lead-donut" style={{ background: `conic-gradient(#d64545 0 ${metrics.total ? metrics.hot / metrics.total * 100 : 0}%, #e7ac2d 0 ${metrics.total ? (metrics.hot + metrics.warm) / metrics.total * 100 : 0}%, #5b8fd6 0 100%)` }}><span>{metrics.total}</span></div><div className="lead-legend">{(["hot", "warm", "cold"] as Classification[]).map((value) => <button type="button" key={value} className={filter === value ? "active" : ""} aria-pressed={filter === value} onClick={() => setFilter(filter === value ? "all" : value)}><i className={value} />{classificationLabel[value]} <strong>{metrics[value === "hot" ? "hot" : value === "warm" ? "warm" : "cold"]}</strong></button>)}</div><div className="response-time"><span title="Cada lead é medido da primeira mensagem recebida até a primeira resposta enviada pelo CRM. A média por atendente considera quem enviou essa resposta, mesmo após uma transferência.">{attendant !== "all" && attendant !== "unassigned" ? `Primeira resposta por lead de ${attendantNames.get(attendant) ?? "atendente"}` : "Tempo médio da primeira resposta por lead"}</span><strong>{formatResponseDuration(averageResponse)}</strong><small>{answered.length ? `${answered.length} ${answered.length === 1 ? "lead respondido" : "leads respondidos"}` : "Nenhuma resposta no período"}</small></div></article>
      </div>
      <div className="cp-insights-2">
        <article className="cp-panel cp-funnel" aria-label="Funil por etapa"><header><div><span>Funil por etapa</span><small>Onde cada lead está agora · clique para filtrar</small></div></header>
          {stageCounts.length ? <ul>{stageCounts.map(([stage, total]) => <li key={stage}><button type="button" className={stageFilter === stage ? "active" : ""} aria-pressed={stageFilter === stage} onClick={() => setStageFilter(stageFilter === stage ? null : stage)}><span className="cp-funnel-label">{funnelStageLabel(stage)}</span><span className="cp-funnel-bar"><i style={{ width: `${Math.max(4, total / stageMax * 100)}%` }} /></span><b>{total}</b></button></li>)}</ul> : <p className="cp-empty">Sem leads no período.</p>}
        </article>
        <article className="cp-panel cp-channels" aria-label="Origem dos leads"><header><div><span>Origem</span><small>Por qual número o lead chegou · clique para filtrar</small></div></header>
          {(["trafego", "karrer"] as const).map((key) => <button type="button" key={key} className={`cp-channel ${key}${channelFilter === key ? " active" : ""}`} aria-pressed={channelFilter === key} onClick={() => setChannelFilter(channelFilter === key ? "all" : key)}><span>{key === "trafego" ? "Tráfego" : "Karrer"}</span><b>{channelCounts[key]}</b><small>{Math.round(channelCounts[key] / channelTotal * 100)}%</small><i style={{ width: `${channelCounts[key] / channelTotal * 100}%` }} /></button>)}
        </article>
      </div>
      <section className="attendant-response" aria-label="Tempo médio por atendente">
        <header><div><h2>Equipe e atendimento</h2><p>Quem está online, o que cada um fez hoje e em que etapa estão os leads em aberto · a primeira resposta é contada só no expediente (9h às 17h, seg a sex) e a média é {period === "all" ? "de todo o período" : `dos últimos ${period} dias`}</p></div><small>{responseByAttendant.filter((person) => person.online).length} online · {responseByAttendant.filter((person) => person.online && person.activeCount > 0).length} atendendo agora</small></header>
        <div className="attendant-response-list">{responseByAttendant.map((person) => <div className={`attendant-response-person ${attendant === person.id ? "selected" : ""}`} key={person.id}>
          <div className="arp-head">
            <Avatar name={person.name} imageUrl={person.avatarUrl} online={person.online} size="sm" />
            <span className="arp-identity">
              <strong title={person.name}>{person.name}</strong>
              <small className="attendant-response-states">
                <em className={person.online ? "online" : "offline"}><i />{person.online ? "Online agora" : "Offline"}</em>
                {person.waitingCount > 0 && <em className="idle">{person.waitingCount} aguardando</em>}
              </small>
              <small className="arp-access" title={accessTitle(person)}>{accessLabel(person)}</small>
            </span>
          </div>
          <div className="arp-numbers">
            <span><small>Hoje</small><b>{person.repliedToday}</b><i>{person.repliedToday === 1 ? "lead" : "leads"}{person.messagesToday ? ` · ${person.messagesToday} msg` : ""}</i></span>
            <span><small>Em aberto</small><b>{person.serving}</b><i>{person.serving ? [person.servingTrafego ? `${person.servingTrafego} tráfego` : "", person.servingKarrer ? `${person.servingKarrer} Karrer` : ""].filter(Boolean).join(" · ") : "nenhum"}</i></span>
            <span><small>1ª resposta</small><b className="arp-time" title="Tempo médio até a primeira resposta, contado só no expediente (9h às 17h, segunda a sexta)">{formatResponseDuration(person.average)}</b><i>{person.count ? `${person.count} ${person.count === 1 ? "lead" : "leads"}` : "sem resposta"}</i></span>
          </div>
          {person.servingStages.length > 0 && <div className="arp-stages" aria-label="Etapas dos leads em atendimento">{person.servingStages.map(([stage, total]) => <em key={stage}>{leadStageLabel(stage)} <b>{total}</b></em>)}</div>}
        </div>)}</div>
        {!responseByAttendant.length && <p className="attendant-response-empty">Nenhum usuário cadastrado.</p>}
      </section>
      <div className="leads-table">
        <div className="table-toolbar"><div className="chips"><Chip active={filter === "all"} onClick={() => setFilter("all")}>Todos <em className="cp-chip-count">{metrics.total}</em></Chip>{(["hot", "warm", "cold"] as Classification[]).map((value) => <Chip key={value} active={filter === value} onClick={() => setFilter(value)}>{classificationLabel[value]}s <em className="cp-chip-count">{metrics[value === "hot" ? "hot" : value === "warm" ? "warm" : "cold"]}</em></Chip>)}</div><SearchBox value={search} onChange={setSearch} placeholder="Buscar lead" /></div>
        {activeFilters.length > 0 && <div className="cp-active-filters" role="status"><span>Filtrando por</span>{activeFilters.map((item) => <button type="button" key={item.key} onClick={item.clear} aria-label={`Remover filtro ${item.label}`}>{item.label} <X size={12} /></button>)}<b>{peopleRows.length} {peopleRows.length === 1 ? "resultado" : "resultados"}</b><button type="button" className="cp-clear" onClick={clearAllFilters}>Limpar filtros</button></div>}
        <div className="lead-cards-grid">
          {visibleLeads.map((row) => {
            if (row.kind === "lead") {
              const lead = row.lead;
              const channelNames = [...new Set(row.channels.map((item) => item.instanceRef === "env-default" ? "Tráfego" : "Karrer"))].join(" + ");
              const displayName = conversationDisplayName(lead);
              return <article className={`lead-card lead-card-${lead.classification}${lead.lostAt ? " lead-card-lost" : ""}`} key={`lead-${lead.id}`} onDoubleClick={() => onOpen(lead.id)}>
                <header className="lead-card-header">
                  <Avatar name={displayName} imageUrl={lead.avatarUrl} online={lead.online} size="md" />
                  <div className="lead-card-identity">
                    <strong title={displayName}>{displayName}</strong>
                    <small className="cp-phone"><Phone size={11} />{formatBrazilianPhone(lead.phone)}</small>
                  </div>
                  {lead.clientType && <span className={`lead-card-chip client-type ${lead.clientType}`}>{lead.clientType === "existing" ? "Cliente Karrer" : "Cliente novo"}</span>}
                  <span className={`lead-card-chip classification ${lead.classification}`}>{classificationLabel[lead.classification]}</span>
                </header>
                <dl className="lead-card-meta">
                  <div><dt>Etapa</dt><dd><LeadStageBadge stage={lead.stage} lost={Boolean(lead.lostAt)} /></dd></div>{lead.lostAt && <div className="lead-card-lost-info"><dt>Motivo da perda</dt><dd>{leadLossLabel(lead.lostReasonCode)}{lead.lostReasonText ? ` — ${lead.lostReasonText}` : ""}{lead.unreadCount > 0 && <b className="lead-card-lost-unread"> · {lead.unreadCount} {lead.unreadCount === 1 ? "mensagem nova" : "mensagens novas"} do cliente</b>}</dd></div>}
                  <div><dt>Último contato</dt><dd title={lead.lastMessageAt ? new Date(lead.lastMessageAt).toLocaleString("pt-BR") : undefined}>{relativeContact(lead.lastMessageAt) ?? formatTime(lead.lastMessageAt)}</dd></div>
                  <div><dt>Responsável</dt><dd>{lead.assigneeName ?? <span className="lead-card-unassigned">Não atribuído</span>}</dd></div>
                  <div><dt>Canal</dt><dd>{channelNames}</dd></div>
                </dl>
                <footer className="lead-card-footer">
                  <label className="lead-card-classification-picker" onClick={(event) => event.stopPropagation()}>
                    <span>Classificar</span>
                    <select aria-label={`Classificação de ${displayName}`} className={`classification-select ${lead.classification}`} value={lead.classification} onChange={(event) => void updateClassification(lead.id, event.target.value as Classification)}>
                      <option value="hot">Quente</option>
                      <option value="warm">Morno</option>
                      <option value="cold">Frio</option>
                    </select>
                  </label>
                  <div className="lead-card-actions">
                    {canEditContacts && <button type="button" className="outline lead-card-action" title="Editar cadastro completo do cliente" onClick={() => openEditor(lead.contactId, lead.contactId ? undefined : { name: displayName, phone: lead.phone, conversationId: lead.id })}><Pencil size={13} /> Editar</button>}
                    {lead.lostAt && canEditContacts && <button type="button" className="outline lead-card-action lead-card-reopen" aria-label={`Reabrir lead de ${displayName}`} title="Reabrir este lead: ele volta para o chat" onClick={() => void reopenLostLead(lead.id, onRefresh)}><RefreshCw size={13} /> Reabrir lead</button>}
                    <button type="button" className="primary lead-card-action" aria-label={`Abrir ficha de ${displayName}`} onClick={() => onOpen(lead.id)}>Abrir ficha <ChevronRight size={14} /></button>
                  </div>
                </footer>
              </article>;
            }
            const contact = row.contact;
            const displayName = contact.name?.trim() || formatBrazilianPhone(contact.phone);
            return <article className="lead-card lead-card-contact" key={`contact-${contact.id}`}>
              <header className="lead-card-header">
                <Avatar name={displayName} size="md" />
                <div className="lead-card-identity">
                  <strong title={displayName}>{displayName}</strong>
                  <small>{formatBrazilianPhone(contact.phone)}</small>
                </div>
                <span className="lead-card-chip no-chat">Sem conversa</span>
              </header>
              <dl className="lead-card-meta">
                <div><dt>Cadastro</dt><dd>{contact.profileComplete ? "Completo" : "Em aberto"}</dd></div>
                {contact.cpf && <div><dt>CPF</dt><dd>{contact.cpf}</dd></div>}
                {contact.origin && <div><dt>Origem</dt><dd>{clientOriginLabel[contact.origin]}</dd></div>}
                {contact.email && <div><dt>E-mail</dt><dd className="truncate" title={contact.email}>{contact.email}</dd></div>}
                {contact.instagram && <div><dt>Instagram</dt><dd className="truncate" title={contact.instagram}><a href={`https://instagram.com/${contact.instagram.replace(/^@/, "")}`} target="_blank" rel="noopener noreferrer">{contact.instagram}</a></dd></div>}
              </dl>
              <footer className="lead-card-footer">
                <span className="lead-card-hint">Nunca enviou mensagem pelo WhatsApp</span>
                <div className="lead-card-actions">
                  {canEditContacts && <button type="button" className="primary lead-card-action" title="Editar cadastro completo" onClick={() => openEditor(contact.id)}><Pencil size={13} /> Editar cadastro</button>}
                </div>
              </footer>
            </article>;
          })}
        </div>
        {peopleRows.length === 0 && <Empty text={search || filter !== "all" || attendant !== "all" || entryTime !== "all" ? "Nenhum lead corresponde aos filtros." : "Nenhum lead neste período."} />}
        {peopleRows.length > 0 && <nav className="leads-pagination" aria-label="Paginação de leads">
          <span>Mostrando {firstLeadIndex + 1}–{Math.min(firstLeadIndex + leadsPerPage, peopleRows.length)} de {peopleRows.length} pessoas</span>
          <div>
            <button type="button" aria-label="Página anterior" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Anterior</button>
            <strong>Página {currentPage} de {totalPages}</strong>
            <button type="button" aria-label="Próxima página" disabled={currentPage === totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>Próxima</button>
          </div>
        </nav>}
      </div>
      {typeChoiceOpen && <ClientTypeChoiceModal onClose={() => setTypeChoiceOpen(false)} onChoose={(clientType) => { setTypeChoiceOpen(false); setEditorState({ contactId: null, prefill: { clientType } }); }} />}
      {editorOpen && <div className="lead-client-editor-backdrop" role="dialog" aria-modal="true" aria-label={editorContactId ? "Editar cadastro do cliente" : "Cadastrar novo cliente"} onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }}>
        <div className="lead-client-editor-modal">
          <header className="lead-client-editor-header">
            <div><span className="eyebrow">Cadastro de cliente</span><strong>{editorContactId ? "Editar dados do cliente" : editorState?.prefill?.name ? `Converter lead em cliente: ${editorState.prefill.name}` : "Novo cliente"}</strong></div>
            <button type="button" className="lead-client-editor-close" aria-label="Fechar" onClick={() => { closeEditor(); void refreshClients().catch(() => undefined); void onRefresh().catch(() => undefined); }}>×</button>
          </header>
          <div className="lead-client-editor-body">
            <ClientsPage contacts={contacts} googleDrive={googleDrive} canManageDrive={canManageDrive} onRefresh={refreshClients} initialSelectedId={editorContactId} embedded prefill={editorState?.prefill} onSaved={async () => { await refreshClients(); await onRefresh(); closeEditor(); }} />
          </div>
        </div>
      </div>}
      {entryTimeModal && <Modal title="Hora de entrada" subtitle="Filtre os leads pelo horário em que chegaram ao atendimento." onClose={() => setEntryTimeModal(false)}><div className="attendant-picker">{([
        ["all", "Todos os horários", "Exibir leads recebidos durante todo o dia"],
        ["morning", "Manhã", "Das 06h às 12h"],
        ["afternoon", "Tarde", "Das 12h às 18h"],
        ["evening", "Noite", "Das 18h às 06h"],
      ] as const).map(([value, label, detail]) => <button key={value} className={entryTime === value ? "selected" : ""} onClick={() => { setEntryTime(value); setEntryTimeModal(false); }}><CircleUserRound size={18} /><span><strong>{label}</strong><small>{detail}</small></span>{entryTime === value && <CheckCheck size={17} />}</button>)}</div></Modal>}
    </section>
  );
}

function LeadDetail({ conversation, onBack, onChat, onEdit, canEdit, onRefresh }: { conversation: Conversation | null; onBack: () => void; onChat: () => void; onEdit: () => void; canEdit: boolean; onRefresh: () => Promise<void> }) {
  const [tab, setTab] = useState<"history" | "media" | "notes" | "timeline">("history");
  const [startModal, setStartModal] = useState(false);
  const [startChannels, setStartChannels] = useState<ZApiChannel[]>([]);
  const [startRef, setStartRef] = useState("");
  const [startBusy, setStartBusy] = useState(false);
  const [startError, setStartError] = useState("");
  async function openStartModal() {
    if (!conversation) return;
    setStartError(""); setStartRef(conversation.instanceRef); setStartModal(true);
    try { const data = await api<{ channels?: ZApiChannel[] }>("/api/chat/zapi-channels"); setStartChannels(Array.isArray(data.channels) ? data.channels : []); } catch { setStartChannels([]); }
  }
  async function confirmStart() {
    if (!conversation || startBusy) return;
    setStartBusy(true); setStartError("");
    try {
      if (startRef && startRef !== conversation.instanceRef) await api(`/api/conversations/${conversation.id}/instance`, { method: "PATCH", body: JSON.stringify({ instanceRef: startRef }) });
      await onRefresh();
      setStartModal(false);
      onChat();
    } catch (reason) { setStartError(reason instanceof Error ? reason.message : "Não foi possível iniciar a conversa."); }
    finally { setStartBusy(false); }
  }
  const [messages, setMessages] = useState<Message[]>([]);
  const [notes, setNotes] = useState<ConversationNote[]>([]);
  const [timeline, setTimeline] = useState<ConversationTimelineEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<{ url: string; name: string; mime: string } | null>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const conversationId = conversation?.id ?? null;

  const mergeMessages = useCallback((current: Message[], incoming: Message[]) => {
    const merged = new Map(current.map((message) => [message.id, message]));
    incoming.forEach((message) => merged.set(message.id, message));
    return [...merged.values()].sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime());
  }, []);

  const loadLatestMessages = useCallback(async () => {
    if (!conversationId) return;
    const data = await api<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(`/api/conversations/${conversationId}/messages?limit=40`);
    setMessages((current) => mergeMessages(current, data.messages));
    setHasMore((current) => current || data.hasMore);
    if (!nextCursor) setNextCursor(data.nextCursor);
  }, [conversationId, mergeMessages, nextCursor]);

  const loadOlderMessages = useCallback(async () => {
    if (!conversationId || !nextCursor || loadingMore) return;
    const panel = historyRef.current;
    const oldHeight = panel?.scrollHeight ?? 0;
    const oldTop = panel?.scrollTop ?? 0;
    setLoadingMore(true);
    try {
      const data = await api<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(`/api/conversations/${conversationId}/messages?limit=40&before=${encodeURIComponent(nextCursor)}`);
      setMessages((current) => mergeMessages(current, data.messages));
      setHasMore(data.hasMore);
      setNextCursor(data.nextCursor);
      requestAnimationFrame(() => { if (panel) panel.scrollTop = oldTop + panel.scrollHeight - oldHeight; });
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : "Não foi possível carregar mensagens anteriores."); }
    finally { setLoadingMore(false); }
  }, [conversationId, loadingMore, mergeMessages, nextCursor]);

  useEffect(() => {
    let active = true;
    setMessages([]); setNotes([]); setTimeline([]); setNextCursor(null); setHasMore(false); setNotice("");
    if (!conversationId) return () => { active = false; };
    setLoading(true);
    Promise.all([
      api<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(`/api/conversations/${conversationId}/messages?limit=40`),
      api<{ notes: ConversationNote[] }>(`/api/conversations/${conversationId}/notes`),
      api<{ timeline: ConversationTimelineEntry[] }>(`/api/conversations/${conversationId}/timeline`),
    ]).then(([messageData, noteData, timelineData]) => {
      if (!active) return;
      setMessages(messageData.messages); setHasMore(messageData.hasMore); setNextCursor(messageData.nextCursor);
      setNotes(noteData.notes); setTimeline(timelineData.timeline);
    }).catch((reason) => { if (active) setNotice(reason instanceof Error ? reason.message : "Não foi possível carregar a ficha do lead."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId) return;
    const refresh = () => { if (document.visibilityState === "visible") void loadLatestMessages().catch(() => undefined); };
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [conversationId, loadLatestMessages]);

  if (!conversation) return <Empty text="Selecione um lead." large />;
  const current = conversation;
  const displayName = conversationDisplayName(conversation);
  async function classify(value: Classification) { await api(`/api/leads/${current.id}/classification`, { method: "PATCH", body: JSON.stringify({ classification: value }) }); await onRefresh(); }
  async function saveNote() {
    const body = note.trim(); if (!body) return;
    try {
      await api(`/api/conversations/${current.id}/notes`, { method: "POST", body: JSON.stringify({ body }) });
      const data = await api<{ notes: ConversationNote[] }>(`/api/conversations/${current.id}/notes`);
      setNotes(data.notes); setNote(""); setTab("notes"); setNotice("Nota salva.");
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : "Não foi possível salvar a nota."); }
  }
  const mediaMessages = messages.filter((message) => message.type !== "text");
  function messageMediaUrl(message: Message): string | null { return message.mediaKey ? `/api/files/${encodeURIComponent(message.mediaKey)}` : null; }
  function openMessagePreview(message: Message) {
    const url = messageMediaUrl(message);
    if (!url) { setNotice("Esta mensagem não possui um arquivo disponível para visualização."); return; }
    const fileName = message.fileName?.trim() || `${message.type}-${message.id}`;
    // O navegador só abre PDF e texto; Word, Excel, ZIP etc. não têm pré-visualização, então baixamos em vez de mostrar uma tela em branco.
    if (message.type === "document" && !/\.(pdf|txt|csv)$/i.test(fileName)) {
      downloadFile(`${url}?download=1&filename=${encodeURIComponent(fileName)}`, fileName);
      setNotice("Este tipo de arquivo não abre no navegador — o download foi iniciado.");
      return;
    }
    setPreview({ url: message.type === "document" && message.fileName?.trim() ? `${url}?filename=${encodeURIComponent(fileName)}` : url, name: message.fileName ?? (message.type === "image" ? "Imagem" : message.type === "audio" ? "Áudio" : message.type === "video" ? "Vídeo" : "Documento"), mime: message.type === "image" ? "image/*" : message.type === "audio" ? "audio/*" : message.type === "video" ? "video/*" : "application/pdf" });
  }
  const timelineLabel: Record<string, string> = { "conversation.assign": "Atendimento atribuído", "conversation.status.update": "Status do atendimento atualizado", "conversation.flow.update": "Status e etapa atualizados", "lead.stage.update": "Etapa do lead atualizada", "lead.classification.update": "Classificação atualizada", "note.create": "Nota interna adicionada", "message.send": "Mensagem enviada", "message.edit": "Mensagem editada", "message.delete_for_everyone": "Mensagem apagada" };
  return (
    <section className="page detail-page">
      <header className="lead-hero"><button onClick={onBack}><ArrowLeft size={17} /> Leads</button><Avatar name={displayName} /><div><h1>{displayName}</h1><p>{formatBrazilianPhone(conversation.phone)} · <em>{conversation.online ? "Online" : "Offline"}</em> · Origem: WhatsApp</p></div>{conversation.lostAt ? <><span className="lead-hero-lost"><XCircle size={14} /> Lead perdido</span>{canEdit && <button className="primary" onClick={() => void reopenLostLead(conversation.id, onRefresh)}>Reabrir lead</button>}</> : conversation.lastMessageAt ? <button className="primary" onClick={onChat}>Abrir chat</button> : <button className="primary" onClick={() => void openStartModal()}>Iniciar conversa</button>}{canEdit ? <button className="outline" onClick={onEdit}>Editar cadastro</button> : <button className="outline" disabled title="Você não tem permissão para editar o cadastro">Editar cadastro</button>}</header>
      <div className="detail-grid"><div className="card history-card"><div className="tabs" role="tablist" aria-label="Detalhes do lead">
        {([ ["history", "Histórico da conversa"], ["media", "Mídias e documentos"], ["notes", "Anotações"], ["timeline", "Linha do tempo"] ] as const).map(([value, label]) => <button key={value} role="tab" aria-selected={tab === value} className={tab === value ? "active" : ""} onClick={() => setTab(value)}>{label}</button>)}
      </div>
        <div ref={historyRef} className={`history-list detail-tab-${tab}`} onScroll={(event) => { if (event.currentTarget.scrollTop < 90 && hasMore && !loadingMore) void loadOlderMessages(); }}>
          {tab === "history" && <>{hasMore && <button className="history-load-more" onClick={() => void loadOlderMessages()} disabled={loadingMore}>{loadingMore ? "Carregando mensagens anteriores..." : "Carregar mensagens anteriores"}</button>}{loading && !messages.length ? <div className="detail-loading"><LoaderCircle className="spin" size={18} /> Carregando histórico...</div> : messages.map((message) => <div className="history-message" key={message.id}><time>{new Date(message.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</time><p><strong>{message.direction === "inbound" ? displayName.split(" ")[0] : "Karrer"}</strong> — {message.deletedAt ? "Mensagem apagada" : message.type === "text" ? message.body : `${message.type === "audio" ? "Áudio" : message.type === "image" ? "Imagem" : message.type === "video" ? "Vídeo" : "Documento"}${message.fileName ? ` · ${message.fileName}` : message.body ? ` · ${message.body}` : ""}`}{message.editedAt && !message.deletedAt ? " (editada)" : ""}</p></div>)}{!loading && !messages.length && <Empty text="Nenhuma mensagem registrada nesta conversa." />}</>}
          {tab === "media" && <>{mediaMessages.map((message) => { const mediaUrl = messageMediaUrl(message); const label = message.type === "audio" ? "Áudio" : message.type === "image" ? "Imagem" : message.type === "video" ? "Vídeo" : "Documento"; const fileName = message.fileName?.trim() || `${message.type}-${message.id}`; const downloadUrl = mediaUrl ? `${mediaUrl}?download=1&filename=${encodeURIComponent(fileName)}` : null; return <article className="detail-media-item" key={message.id}><time>{formatTime(message.createdAt)}</time><div className="detail-media-preview">{message.type === "image" && mediaUrl ? <img src={mediaUrl} alt={message.fileName ?? "Imagem da conversa"} /> : message.type === "audio" && mediaUrl ? <audio controls preload="metadata" src={mediaUrl} /> : message.type === "video" && mediaUrl ? <video controls preload="metadata" src={mediaUrl} /> : <span className="detail-media-icon"><FileText size={20} /></span>}</div><span><strong>{message.direction === "inbound" ? displayName.split(" ")[0] : "Karrer"}</strong><small>{label}{message.fileName ? ` · ${message.fileName}` : ""}{message.body ? ` · ${message.body}` : ""}</small></span>{mediaUrl && downloadUrl && <MediaActionLinks mediaUrl={mediaUrl} downloadUrl={downloadUrl} fileName={fileName} onPreview={() => openMessagePreview(message)} />}</article>; })}{!mediaMessages.length && <Empty text="Nenhuma mídia ou documento nesta conversa." />}</>}
          {tab === "notes" && <>{notes.map((item) => <article className="detail-note" key={item.id}><p>{item.body}</p><footer>{item.authorName} · {formatTime(item.createdAt)}</footer></article>)}{!notes.length && <Empty text="Nenhuma anotação interna registrada." />}</>}
          {tab === "timeline" && <>{timeline.map((item) => <article className="detail-timeline-item" key={item.id}><i /><div><strong>{timelineLabel[item.action] ?? item.action}</strong><small>{item.actorName} · {formatTime(item.createdAt)}</small></div></article>)}{!timeline.length && <Empty text="Nenhum evento registrado nesta conversa." />}</>}
        </div>{notice && <div className="detail-notice" role="status">{notice}</div>}<footer>Dados reais do atendimento · atualiza automaticamente a cada 15 segundos.</footer></div>
        <aside className="detail-aside"><div className="classification-card"><span className="eyebrow">Classificação</span><div className="segmented">{(["hot", "warm", "cold"] as Classification[]).map((value) => <button key={value} className={conversation.classification === value ? value : ""} onClick={() => void classify(value)}>{classificationLabel[value]}</button>)}</div><p><span>Pontuação</span><strong>{conversation.score} / 100</strong></p><progress max="100" value={conversation.score} /><ul><li>Respondeu em menos de 5 min</li><li>Enviou documentação</li><li>Interações recentes</li><li className="pending">Contrato de honorários pendente</li></ul></div><div className="card data-card"><span className="eyebrow">Dados do cliente</span><dl><dt>Telefone</dt><dd>{formatBrazilianPhone(conversation.phone)}</dd><dt>Banco</dt><dd>{conversation.bank ?? "Não informado"}</dd><dt>Etapa</dt><dd><strong>{conversation.stage}</strong></dd><dt>Responsável</dt><dd>{conversation.assigneeName ?? "Não atribuído"}</dd></dl></div><div className="card notes-card"><span className="eyebrow">Anotações internas</span><textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Adicionar nota..." /><button className="primary" onClick={() => void saveNote()}>Salvar nota</button></div></aside></div>
      {startModal && <Modal title="Iniciar conversa" subtitle="Escolha por qual número do WhatsApp esta conversa será aberta." onClose={() => setStartModal(false)}><div className="start-chat-modal">
        <div className="start-chat-options" role="radiogroup" aria-label="Número do WhatsApp">{startChannels.map((channel) => <button type="button" role="radio" aria-checked={startRef === channel.instanceRef} className={startRef === channel.instanceRef ? "selected" : ""} key={channel.instanceRef} onClick={() => setStartRef(channel.instanceRef)}><strong>{channel.label}</strong><span>{channel.name}</span></button>)}{startChannels.length === 0 && <p>Carregando números…</p>}</div>
        {startError && <p className="form-error" role="alert">{startError}</p>}
        <div className="modal-actions"><button type="button" className="outline" onClick={() => setStartModal(false)}>Cancelar</button><button type="button" className="primary" disabled={startBusy || !startRef} onClick={() => void confirmStart()}>{startBusy ? "Abrindo…" : "Iniciar conversa"}</button></div>
      </div></Modal>}
      {preview && <Modal title={`Pré-visualização · ${preview.name}`} subtitle="Arquivo protegido do histórico desta conversa." onClose={() => setPreview(null)}><div className="detail-preview-modal">{preview.mime.startsWith("image/") ? <img src={preview.url} alt={preview.name} /> : preview.mime.startsWith("audio/") ? <audio controls autoPlay src={preview.url} /> : <iframe title={`Pré-visualização de ${preview.name}`} src={preview.url} />}</div></Modal>}
    </section>
  );
}

function localDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function calendarFieldValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function CalendarListPage({ contacts, conversations }: { contacts: Contact[]; conversations: Conversation[] }) {
  const initialStart = new Date(); initialStart.setDate(1); initialStart.setHours(0, 0, 0, 0);
  const [month, setMonth] = useState(initialStart);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState("");
  const [selectedConversationId, setSelectedConversationId] = useState("");
  const range = useMemo(() => {
    const from = new Date(month.getFullYear(), month.getMonth(), 1);
    const to = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [month]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ events: CalendarEvent[] }>(`/api/calendar/events?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`);
      setEvents(result.events.map(calendarEventPresentation));
    } finally { setLoading(false); }
  }, [range]);
  useEffect(() => { void load().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar a agenda.", tone: "error" })); }, [load]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice(null);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api("/api/calendar/events", { method: "POST", body: JSON.stringify({ title: form.get("title"), description: form.get("description"), location: form.get("location"), startsAt: new Date(String(form.get("startsAt"))).toISOString(), endsAt: new Date(String(form.get("endsAt"))).toISOString(), contactId: selectedContactId || null, conversationId: selectedConversationId || null }) });
      formElement.reset(); setSelectedContactId(""); setSelectedConversationId(""); setShowForm(false); await load();
      setNotice({ message: "Compromisso salvo na agenda da Karrer.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível salvar o compromisso.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function remove(item: CalendarEvent) {
    if (!window.confirm(`Excluir “${item.title}” da agenda?`)) return;
    try { await api(`/api/calendar/events/${encodeURIComponent(item.id)}`, { method: "DELETE" }); await load(); setNotice({ message: "Compromisso excluído.", tone: "success" }); }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível excluir o compromisso.", tone: "error" }); }
  }
  const monthLabel = month.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return <section className="page planning-page"><header className="planning-hero"><div><span className="eyebrow">Agenda institucional</span><h1>Agenda da Karrer</h1><p>Compromissos sincronizados com a agenda principal do Google.</p></div><div className="planning-actions"><button className="outline" onClick={() => setMonth(initialStart)}>Hoje</button><button className="primary" onClick={() => setShowForm((value) => !value)}><Plus size={15} /> Novo compromisso</button></div></header>{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}<div className="planning-toolbar"><button className="icon-button" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))} aria-label="Mês anterior">‹</button><strong>{monthLabel}</strong><button className="icon-button" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))} aria-label="Próximo mês">›</button><button className="outline" onClick={() => void load()}>Atualizar</button></div>{showForm && <form className="card planning-form" onSubmit={create}><div className="planning-form-heading"><CalendarDays size={20} /><div><strong>Novo compromisso</strong><small>Será salvo diretamente no Google Calendar institucional.</small></div></div><div className="planning-form-grid"><label>Título<input name="title" required placeholder="Ex.: Reunião com cliente" /></label><label>Local ou link<input name="location" placeholder="Escritório, Meet ou endereço" /></label><label>Início<input name="startsAt" type="datetime-local" defaultValue={calendarFieldValue(new Date(Date.now() + 3600000))} required /></label><label>Fim<input name="endsAt" type="datetime-local" defaultValue={calendarFieldValue(new Date(Date.now() + 7200000))} required /></label><label>Cliente<select value={selectedContactId} onChange={(event) => setSelectedContactId(event.target.value)}><option value="">Sem vínculo</option>{contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name ?? contact.phone}</option>)}</select></label><label>Conversa/Lead<select value={selectedConversationId} onChange={(event) => setSelectedConversationId(event.target.value)}><option value="">Sem vínculo</option>{conversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.name}</option>)}</select></label><label className="planning-form-wide">Descrição<textarea name="description" placeholder="Pauta, documentos ou observações" /></label></div><div className="form-actions"><button type="button" className="outline" onClick={() => setShowForm(false)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? "Salvando..." : "Salvar compromisso"}</button></div></form>}<div className="card planning-list">{loading ? <div className="empty"><LoaderCircle className="spin" size={18} /> Carregando agenda...</div> : events.length === 0 ? <Empty text="Nenhum compromisso neste período." /> : events.map((item) => <article className="planning-event" key={item.id}><div className="planning-event-date"><strong>{new Date(item.startsAt).toLocaleDateString("pt-BR", { day: "2-digit" })}</strong><span>{new Date(item.startsAt).toLocaleDateString("pt-BR", { weekday: "short" })}</span></div><div className="planning-event-copy"><strong>{item.title}</strong><span>{localDateTime(item.startsAt)} · {localDateTime(item.endsAt)}</span>{item.location && <small>{item.location}</small>}{item.contactId && <em>Cliente vinculado</em>}</div><div className="planning-event-actions">{item.htmlLink && <button className="icon-button" title="Abrir no Google Calendar" onClick={() => window.open(item.htmlLink!, "_blank", "noopener,noreferrer")}><CalendarDays size={15} /></button>}<button className="icon-button danger" title="Excluir" onClick={() => void remove(item)}><Trash2 size={15} /></button></div></article>)}</div></section>;
}

void CalendarListPage;

function calendarDateKey(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function CalendarPageLegacy({ contacts, conversations }: { contacts: Contact[]; conversations: Conversation[] }) {
  const initialStart = new Date();
  initialStart.setDate(1);
  initialStart.setHours(0, 0, 0, 0);
  const [month, setMonth] = useState(initialStart);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState("");
  const [selectedConversationId, setSelectedConversationId] = useState("");
  const [draftStartAt, setDraftStartAt] = useState(() => calendarFieldValue(new Date(Date.now() + 3600000)));
  const [draftEndAt, setDraftEndAt] = useState(() => calendarFieldValue(new Date(Date.now() + 7200000)));
  const gridDays = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first);
    start.setDate(first.getDate() - first.getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const day = new Date(start);
      day.setDate(start.getDate() + index);
      return day;
    });
  }, [month]);
  const range = useMemo(() => {
    const from = new Date(gridDays[0]);
    const to = new Date(gridDays[gridDays.length - 1]);
    to.setDate(to.getDate() + 1);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [gridDays]);
  const eventsByDay = useMemo(() => {
    const grouped = new Map<string, CalendarEvent[]>();
    events.forEach((item) => {
      const key = calendarDateKey(new Date(item.startsAt));
      grouped.set(key, [...(grouped.get(key) ?? []), item]);
    });
    grouped.forEach((items) => items.sort((left, right) => left.startsAt.localeCompare(right.startsAt)));
    return grouped;
  }, [events]);
  const monthLabel = month.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const todayKey = calendarDateKey(new Date());
  const weekdays = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ events: CalendarEvent[] }>(`/api/calendar/events?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`);
      setEvents(result.events.map(calendarEventPresentation));
    } finally { setLoading(false); }
  }, [range]);
  useEffect(() => { void load().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar a agenda.", tone: "error" })); }, [load]);
  function openNewForDay(day: Date) {
    const start = new Date(day);
    start.setHours(9, 0, 0, 0);
    const end = new Date(start);
    end.setHours(10, 0, 0, 0);
    setDraftStartAt(calendarFieldValue(start));
    setDraftEndAt(calendarFieldValue(end));
    setShowForm(true);
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice(null);
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/calendar/events", { method: "POST", body: JSON.stringify({ title: form.get("title"), description: form.get("description"), location: form.get("location"), startsAt: new Date(String(form.get("startsAt"))).toISOString(), endsAt: new Date(String(form.get("endsAt"))).toISOString(), contactId: selectedContactId || null, conversationId: selectedConversationId || null }) });
      setShowForm(false); setSelectedContactId(""); setSelectedConversationId(""); await load();
      setNotice({ message: "Compromisso salvo na agenda da Karrer.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível salvar o compromisso.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function remove(item: CalendarEvent) {
    if (!window.confirm(`Excluir “${item.title}” da agenda?`)) return;
    try { await api(`/api/calendar/events/${encodeURIComponent(item.id)}`, { method: "DELETE" }); await load(); setNotice({ message: "Compromisso excluído.", tone: "success" }); }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível excluir o compromisso.", tone: "error" }); }
  }
    return <section className="page planning-page calendar-page"><header className="planning-hero"><div><span className="eyebrow">Agenda institucional</span><h1>Agenda da Karrer</h1><p>Visualização mensal sincronizada com a agenda principal do Google.</p></div><div className="planning-actions"><button className="outline" onClick={() => setMonth(initialStart)}>Hoje</button><button className="primary" onClick={() => openNewForDay(new Date())}><Plus size={15} /> Novo compromisso</button></div></header>{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}<div className="planning-toolbar calendar-month-toolbar"><button className="icon-button" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))} aria-label="Mês anterior">‹</button><strong>{monthLabel}</strong><button className="icon-button" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))} aria-label="Próximo mês">›</button><button className="outline" onClick={() => void load()}><RefreshCw size={13} /> Atualizar</button><span className="calendar-event-count">{events.length} {events.length === 1 ? "compromisso" : "compromissos"}</span></div>{showForm && <form className="card planning-form" onSubmit={create}><div className="planning-form-heading"><CalendarDays size={20} /><div><strong>Novo compromisso</strong><small>Será salvo diretamente no Google Calendar institucional.</small></div></div><div className="planning-form-grid"><label>Título<input name="title" required placeholder="Ex.: Reunião com cliente" /></label><label>Local ou link<input name="location" placeholder="Escritório, Meet ou endereço" /></label><label>Início<input name="startsAt" type="datetime-local" value={draftStartAt} onChange={(event) => setDraftStartAt(event.target.value)} required /></label><label>Fim<input name="endsAt" type="datetime-local" value={draftEndAt} onChange={(event) => setDraftEndAt(event.target.value)} required /></label><label>Cliente<select value={selectedContactId} onChange={(event) => setSelectedContactId(event.target.value)}><option value="">Sem vínculo</option>{contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name ?? contact.phone}</option>)}</select></label><label>Conversa/Lead<select value={selectedConversationId} onChange={(event) => setSelectedConversationId(event.target.value)}><option value="">Sem vínculo</option>{conversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.name}</option>)}</select></label><label className="planning-form-wide">Descrição<textarea name="description" placeholder="Pauta, documentos ou observações" /></label></div><div className="form-actions"><button type="button" className="outline" onClick={() => setShowForm(false)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? "Salvando..." : "Salvar compromisso"}</button></div></form>}<div className="card calendar-shell"><div className="calendar-grid-scroll"><div className="calendar-weekdays">{weekdays.map((weekday) => <span key={weekday}>{weekday}</span>)}</div><div className="calendar-grid">{loading ? <div className="calendar-loading"><LoaderCircle className="spin" size={20} /> Carregando agenda...</div> : gridDays.map((day) => { const key = calendarDateKey(day); const dayEvents = eventsByDay.get(key) ?? []; const isCurrentMonth = day.getMonth() === month.getMonth(); const isToday = key === todayKey; return <article className={`calendar-day${isCurrentMonth ? "" : " calendar-day-muted"}${isToday ? " calendar-day-today" : ""}`} key={key}><button type="button" className={`calendar-day-number${isToday ? " is-today" : ""}`} onClick={() => openNewForDay(day)} aria-label={`Criar compromisso em ${day.toLocaleDateString("pt-BR")}`}>{day.getDate()}</button><div className="calendar-day-events">{dayEvents.slice(0, 4).map((item) => <div className="calendar-event-row" key={item.id}><button type="button" className="calendar-event-open" onClick={() => setSelectedEvent(item)} title={item.title}><span>{item.allDay ? "Dia inteiro" : new Date(item.startsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span><strong>{item.title}</strong></button><button type="button" className="calendar-event-remove" onClick={() => void remove(item)} aria-label={`Excluir ${item.title}`}>×</button></div>)}{dayEvents.length > 4 && <span className="calendar-more">+{dayEvents.length - 4} mais</span>}</div></article>; })}</div></div></div>{selectedEvent && <CalendarEventModal event={selectedEvent} onClose={() => setSelectedEvent(null)} onDelete={() => void remove(selectedEvent)} />}</section>;
}

void CalendarPageLegacy;

const calendarDeadlineLabels: Record<string, string> = {
  availability: "Disponibilização",
  publication: "Publicação",
  start: "Início da contagem",
  ideal: "Meta ideal",
  critical: "Prazo fatal",
  legal: "Prazo legal",
};

function calendarDeadlineLabel(kind: string | null | undefined): string {
  return (kind && calendarDeadlineLabels[kind]) || "Prazo sugerido";
}
function calendarEventPresentation(event: CalendarEvent): CalendarEvent {
  const fatalPrefix = "PRAZO FATAL PARA ENTREGA · ";
  const missingPrefix = "PRAZO NÃO INFORMADO — AÇÃO IMEDIATA · ";
  const isPendingSuggestion = event.source === "suggestion" && event.suggestionStatus === "pending";
  if (isPendingSuggestion && event.deadlineKind === "critical" && !event.title.startsWith(fatalPrefix)) {
    return { ...event, title: fatalPrefix + event.title };
  }
  const missingDeadline = isPendingSuggestion && event.deadlineKind === "publication" && !event.idealDeadlineOn && !event.criticalDeadlineOn && !event.legalDeadlineOn;
  if (missingDeadline && !event.title.startsWith(missingPrefix)) {
    const warning = "A publicação não trouxe um prazo identificável. O advogado deve conferir o teor oficial e agir rapidamente; a agenda não inventou uma data fatal.";
    return { ...event, title: missingPrefix + event.title, description: [warning, event.description].filter(Boolean).join("\n") };
  }
  return event;
}

const calendarAdministrativeDeadlineKinds = new Set(["availability", "publication", "start"]);
const calendarOperationalDeadlineKinds = new Set(["critical", "legal", "ideal"]);

function calendarEventShouldShowInGrid(event: CalendarEvent, publicationsWithDeadline: ReadonlySet<string>): boolean {
  if (event.source !== "suggestion" || event.suggestionStatus !== "pending") return true;
  if (event.deadlineKind === "publication") return Boolean(event.publicationId) && !publicationsWithDeadline.has(event.publicationId as string);
  return !calendarAdministrativeDeadlineKinds.has(event.deadlineKind ?? "");
}

// A grade representa cada intimacao pela data fatal operacional.
// A meta ideal continua no detalhe, mas nunca substitui o prazo fatal.
const calendarDeadlinePriority: Record<string, number> = { critical: 0, legal: 1, ideal: 2 };

function calendarEventPriority(event: CalendarEvent): number {
  if (event.deadlineKind && calendarDeadlinePriority[event.deadlineKind] !== undefined) return calendarDeadlinePriority[event.deadlineKind];
  if (event.publicationId && !event.isTask) return 3;
  if (event.isTask) return 4;
  return 50;
}

/** Cartão concluído: todas as tarefas finalizadas e, na intimação, a situação já com baixa. */
function calendarCompletion(event: CalendarEvent): { done: boolean; partial: string | null } {
  const tasks = event.relatedTaskSummaries ?? [];
  const finished = tasks.filter((task) => task.status === "done").length;
  const allFinished = finished === tasks.length;
  const done = event.isTask
    ? (tasks.length ? allFinished : event.taskStatus === "done")
    : Boolean(event.publicationId) && event.status === "completed" && allFinished;
  return { done, partial: !done && finished > 0 && !allFinished ? `${finished} de ${tasks.length} concluídas` : null };
}

function calendarGridEvents(events: CalendarEvent[]): CalendarEvent[] {
  const grouped = new Map<string, CalendarEvent>();
  const publicationsWithDeadline = new Set(events.filter((event) => event.publicationId && calendarOperationalDeadlineKinds.has(event.deadlineKind ?? "")).map((event) => event.publicationId as string));
  for (const event of events.filter((item) => calendarEventShouldShowInGrid(item, publicationsWithDeadline))) {
    const key = event.publicationId ? `publication:${event.publicationId}` : `event:${event.id}`;
    const current = grouped.get(key);
    if (!current) {
      grouped.set(key, event.isTask ? {
        ...event,
        relatedTaskCount: 1,
        relatedTaskSummaries: [{ id: event.taskId ?? event.id, title: event.title, dueAt: event.startsAt, status: event.taskStatus ?? "todo", assigneeName: event.responsibleName ?? null }],
      } : event);
      continue;
    }
    const currentTasks = current.relatedTaskSummaries ?? (current.isTask ? [{ id: current.taskId ?? current.id, title: current.title, dueAt: current.startsAt, status: current.taskStatus ?? "todo", assigneeName: current.responsibleName ?? null }] : []);
    const eventTasks = event.isTask ? [{ id: event.taskId ?? event.id, title: event.title, dueAt: event.startsAt, status: event.taskStatus ?? "todo", assigneeName: event.responsibleName ?? null }] : [];
    const relatedTaskSummaries = [...currentTasks, ...eventTasks].filter((task, index, list) => list.findIndex((item) => item.id === task.id) === index);
    const currentPriority = calendarEventPriority(current);
    const eventPriority = calendarEventPriority(event);
    // Entre duas tarefas, a pendente representa o cartão (não esconder o que falta atrás da concluída).
    const openFirst = current.isTask && event.isTask && (current.taskStatus === "done") !== (event.taskStatus === "done");
    const representative = openFirst
      ? (event.taskStatus === "done" ? current : event)
      : eventPriority < currentPriority || (eventPriority === currentPriority && event.startsAt < current.startsAt) ? event : current;
    grouped.set(key, { ...representative, relatedTaskCount: relatedTaskSummaries.length || undefined, relatedTaskSummaries: relatedTaskSummaries.length ? relatedTaskSummaries : undefined });
  }
  return [...grouped.values()];
}

/** O servidor entrega no máximo 200 tarefas por página: a agenda percorre todas as páginas do período. */
async function loadCalendarTasks(from: string, to: string): Promise<Task[]> {
  const byId = new Map<string, Task>();
  let pages = 1;
  for (let page = 1; page <= pages; page += 1) {
    const result = await api<{ tasks: Task[]; pagination?: { pages?: number } }>(`/api/tasks?dueFrom=${encodeURIComponent(from)}&dueTo=${encodeURIComponent(to)}&limit=200&page=${page}`);
    if (!Array.isArray(result.tasks)) break;
    result.tasks.forEach((task) => byId.set(task.id, task));
    pages = result.pagination?.pages ?? 1;
  }
  return [...byId.values()];
}

function CalendarPage({ contacts, conversations, currentUser }: { contacts: Contact[]; conversations: Conversation[]; currentUser: User }) {
  const initialStart = new Date();
  initialStart.setDate(1);
  initialStart.setHours(0, 0, 0, 0);
  const [month, setMonth] = useState(initialStart);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [expandedDay, setExpandedDay] = useState<{ day: Date; events: CalendarEvent[] } | null>(null);
  const [attendants, setAttendants] = useState<Array<{ id: string; name: string }>>([]);
  const [showForm, setShowForm] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState("");
  const [selectedConversationId, setSelectedConversationId] = useState("");
  const [selectedAssigneeId, setSelectedAssigneeId] = useState(currentUser.id);
  const [draftStartAt, setDraftStartAt] = useState(() => calendarFieldValue(new Date(Date.now() + 3600000)));
  const [draftEndAt, setDraftEndAt] = useState(() => calendarFieldValue(new Date(Date.now() + 7200000)));
  const [userFilter, setUserFilter] = useState("");
  const [tasksForMonth, setTasksForMonth] = useState<Task[]>([]);
  const [taskProcesses, setTaskProcesses] = useState<TaskProcessOption[]>([]);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [taskBusy, setTaskBusy] = useState(false);
  const taskEvents = useMemo<CalendarEvent[]>(() => tasksForMonth.filter((task) => task.dueAt).map((task) => ({
    id: `task:${task.id}`, googleEventId: "", calendarId: "", processId: task.processId, contactId: task.contactId,
    conversationId: task.conversationId, title: task.title, description: task.description, location: null,
    startsAt: task.dueAt as string, endsAt: task.dueAt as string, allDay: false, htmlLink: null,
    eventType: task.publicationId ? "Intimação" : "Compromisso", publicationId: task.publicationId, cnjNumber: task.publicationCnj,
    source: "google", responsibleId: task.assigneeId, responsibleName: task.assigneeName,
    isTask: true, taskId: task.id, taskStatus: task.status, taskPriority: task.priority,
    createdAt: task.createdAt, updatedAt: task.updatedAt,
  })), [tasksForMonth]);
  const combinedEvents = useMemo(() => [...events, ...taskEvents], [events, taskEvents]);
  const filteredEvents = useMemo(() => userFilter ? combinedEvents.filter((item) => item.responsibleId === userFilter || item.assignedUserId === userFilter) : combinedEvents, [combinedEvents, userFilter]);
  const gridDays = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first);
    start.setDate(first.getDate() - first.getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const day = new Date(start);
      day.setDate(start.getDate() + index);
      return day;
    });
  }, [month]);
  const range = useMemo(() => {
    const from = new Date(gridDays[0]);
    const to = new Date(gridDays[gridDays.length - 1]);
    to.setDate(to.getDate() + 1);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [gridDays]);
  const eventsByDay = useMemo(() => {
    const grouped = new Map<string, CalendarEvent[]>();
    calendarGridEvents(filteredEvents).forEach((item) => {
      const key = calendarDateKey(new Date(item.startsAt));
      grouped.set(key, [...(grouped.get(key) ?? []), item]);
    });
    grouped.forEach((items) => items.sort((left, right) => left.startsAt.localeCompare(right.startsAt)));
    return grouped;
  }, [filteredEvents]);
  const visibleGridEvents = useMemo(() => calendarGridEvents(filteredEvents), [filteredEvents]);
  const visibleTaskCount = useMemo(() => visibleGridEvents.reduce((total, item) => total + (item.relatedTaskCount ?? (item.isTask ? 1 : 0)), 0), [visibleGridEvents]);
  const visibleIntimacaoCount = visibleGridEvents.length - visibleTaskCount;
  const visibleSuggestionCount = useMemo(() => visibleGridEvents.filter((item) => item.source === "suggestion").length, [visibleGridEvents]);
  const monthLabel = month.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const todayKey = calendarDateKey(new Date());
  const weekdays = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sab"];
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [result, monthTasks] = await Promise.all([
        api<{ events: CalendarEvent[] }>(`/api/calendar/events?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`),
        loadCalendarTasks(range.from, range.to),
      ]);
      setEvents(result.events.map(calendarEventPresentation));
      setTasksForMonth(monthTasks.filter((task) => task.status !== "cancelled"));
    } finally { setLoading(false); }
  }, [range]);
  useEffect(() => { void load().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Nao foi possivel carregar a agenda.", tone: "error" })); }, [load]);
  useEffect(() => {
    void api<{ attendants: Array<{ id: string; name: string }> }>("/api/chat/attendants")
      .catch(() => api<{ attendants: Array<{ id: string; name: string }> }>("/api/leads/attendants"))
      .then((result) => setAttendants(result.attendants))
      .catch(() => setAttendants([]));
    void api<{ processes: TaskProcessOption[] }>("/api/tasks/process-options?limit=50")
      .then((result) => setTaskProcesses(Array.isArray(result.processes) ? result.processes : []))
      .catch(() => setTaskProcesses([]));
  }, []);
  function openNewForDay(day: Date) {
    const start = new Date(day);
    start.setHours(9, 0, 0, 0);
    const end = new Date(start);
    end.setHours(10, 0, 0, 0);
    setDraftStartAt(calendarFieldValue(start));
    setDraftEndAt(calendarFieldValue(end));
    setShowForm(true);
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice(null);
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/calendar/events", { method: "POST", body: JSON.stringify({ title: form.get("title"), description: form.get("description"), location: form.get("location"), startsAt: new Date(String(form.get("startsAt"))).toISOString(), endsAt: new Date(String(form.get("endsAt"))).toISOString(), contactId: selectedContactId || null, conversationId: selectedConversationId || null, assigneeId: selectedAssigneeId || null }) });
      setShowForm(false); setSelectedContactId(""); setSelectedConversationId(""); setSelectedAssigneeId(currentUser.id); await load();
      setNotice({ message: "Compromisso salvo na agenda da Karrer.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Nao foi possivel salvar o compromisso.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function remove(item: CalendarEvent) {
    if (!window.confirm(`Excluir \u201c${item.title}\u201d da agenda?`)) return;
    try { await api(`/api/calendar/events/${encodeURIComponent(item.id)}`, { method: "DELETE" }); await load(); setSelectedEvent(null); setNotice({ message: "Compromisso excluido.", tone: "success" }); }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Nao foi possivel excluir o compromisso.", tone: "error" }); }
  }
  async function confirmSuggestion(item: CalendarEvent) {
    if (!item.suggestionId) return;
    setBusy(true); setNotice(null);
    try {
      await api(`/api/calendar/suggestions/${encodeURIComponent(item.suggestionId)}/confirm`, { method: "POST" });
      await load(); setSelectedEvent(null); setNotice({ message: "Prazo confirmado e lancado na agenda institucional.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Nao foi possivel confirmar o prazo.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function rejectSuggestion(item: CalendarEvent) {
    if (!item.suggestionId || !window.confirm("Recusar esta sugestao de prazo?")) return;
    setBusy(true); setNotice(null);
    try {
      await api(`/api/calendar/suggestions/${encodeURIComponent(item.suggestionId)}/reject`, { method: "POST" });
      await load(); setSelectedEvent(null); setNotice({ message: "Sugestao recusada.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Nao foi possivel recusar a sugestao.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function updateSuggestion(item: CalendarEvent, changes: { title: string; description: string; startsOn: string }) {
    if (!item.suggestionId) return;
    const result = await api<{ suggestion: { title: string; description: string | null; startsOn: string; endsOn: string } }>(`/api/calendar/suggestions/${encodeURIComponent(item.suggestionId)}`, { method: "PATCH", body: JSON.stringify(changes) });
    await load();
    setSelectedEvent((current) => current && current.id === item.id ? { ...current, title: result.suggestion.title, description: result.suggestion.description, startsAt: `${result.suggestion.startsOn}T12:00:00.000Z`, endsAt: `${result.suggestion.endsOn}T12:00:00.000Z` } : current);
    setNotice({ message: "Sugestao de prazo atualizada.", tone: "success" });
  }
  async function updateAssignee(item: CalendarEvent, assigneeId: string) {
    await api(`/api/calendar/events/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ assigneeId: assigneeId || null }) });
    const attendant = attendants.find((person) => person.id === assigneeId);
    await load();
    setSelectedEvent((current) => current && current.id === item.id ? { ...current, responsibleId: assigneeId || null, responsibleName: attendant?.name ?? null } : current);
    setNotice({ message: "Responsavel do compromisso atualizado.", tone: "success" });
  }
  async function saveTask(task: Task, requested: Record<string, string | null>) {
    const changes = await gateTaskCompletion(task, requested);
    if (!changes) return;
    setTaskBusy(true);
    try {
      if (hasChanges(changes)) await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify(changes) });
      setEditingTask(null);
      await load();
      setNotice({ message: "Tarefa atualizada.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Nao foi possivel atualizar a tarefa.", tone: "error" }); }
    finally { setTaskBusy(false); }
  }
  async function removeTask(task: Task) {
    if (!window.confirm(`Excluir a tarefa "${task.title}"?`)) return;
    setTaskBusy(true);
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "DELETE" });
      setEditingTask(null);
      await load();
      setNotice({ message: "Tarefa excluida.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Nao foi possivel excluir a tarefa.", tone: "error" }); }
    finally { setTaskBusy(false); }
  }
  return <section className="page planning-page calendar-page">
    <header className="planning-hero"><div><span className="eyebrow">Agenda institucional</span><h1>Agenda da Karrer</h1><p>Datas oficiais e prazos sugeridos aguardam confirmacao do advogado.</p></div><div className="planning-actions"><button className="outline" onClick={() => setMonth(initialStart)}>Hoje</button><button className="outline" onClick={() => setReportModalOpen(true)}><Printer size={15} /> Gerar relatório</button><button className="primary" onClick={() => openNewForDay(new Date())}><Plus size={15} /> Novo compromisso</button></div></header>
    {notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}
    <div className="planning-toolbar calendar-month-toolbar"><button className="icon-button" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))} aria-label="Mes anterior">&#8249;</button><strong>{monthLabel}</strong><button className="icon-button" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))} aria-label="Proximo mes">&#8250;</button><button className="outline" onClick={() => void load()}><RefreshCw size={13} /> Atualizar</button><label className="calendar-user-filter"><UserCheck size={13} /><select value={userFilter} onChange={(event) => setUserFilter(event.target.value)} aria-label="Filtrar por usuário"><option value="">Todos os usuários</option>{attendants.map((attendant) => <option key={attendant.id} value={attendant.id}>{attendant.name}</option>)}</select></label><span className="calendar-event-count">{visibleIntimacaoCount} {visibleIntimacaoCount === 1 ? "intimação" : "intimações"}{visibleTaskCount > 0 ? ` · ${visibleTaskCount} ${visibleTaskCount === 1 ? "tarefa" : "tarefas"}` : ""}</span></div>
    <div className="calendar-agenda-note"><CalendarDays size={15} /><div><strong>Agenda organizada por intimação</strong><small>Cada cartão é marcado pelo prazo fatal. A meta ideal fica como referência no detalhe, junto da disponibilização, publicação e início da contagem.</small></div></div>
    <div className="calendar-summary-strip" aria-label="Resumo da agenda"><div className="calendar-summary-card calendar-summary-card-period"><span>Período exibido</span><strong>{monthLabel}</strong><small>Visão mensal</small></div><div className="calendar-summary-card calendar-summary-card-publications"><span>Intimações</span><strong>{visibleIntimacaoCount}</strong><small>Cartões agrupados</small></div><div className="calendar-summary-card calendar-summary-card-tasks"><span>Tarefas com prazo</span><strong>{visibleTaskCount}</strong><small>Vinculadas à agenda</small></div><div className="calendar-summary-card calendar-summary-card-pending"><span>Aguardando confirmação</span><strong>{visibleSuggestionCount}</strong><small>Prazos sugeridos pelo DJEN</small></div></div>
    {showForm && <form className="card planning-form" onSubmit={create}><div className="planning-form-heading"><CalendarDays size={20} /><div><strong>Novo compromisso</strong><small>Salvo diretamente no Google Calendar institucional.</small></div></div><div className="planning-form-grid"><label>Titulo<input name="title" required placeholder="Ex.: Reuniao com cliente" /></label><label>Local ou link<input name="location" placeholder="Escritorio, Meet ou endereco" /></label><label>Inicio<input name="startsAt" type="datetime-local" value={draftStartAt} onChange={(event) => setDraftStartAt(event.target.value)} required /></label><label>Fim<input name="endsAt" type="datetime-local" value={draftEndAt} onChange={(event) => setDraftEndAt(event.target.value)} required /></label><label>Cliente<select value={selectedContactId} onChange={(event) => setSelectedContactId(event.target.value)}><option value="">Sem vinculo</option>{contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name ?? contact.phone}</option>)}</select></label><label>Conversa/Lead<select value={selectedConversationId} onChange={(event) => setSelectedConversationId(event.target.value)}><option value="">Sem vinculo</option>{conversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.name}</option>)}</select></label><label>Responsavel<select value={selectedAssigneeId} onChange={(event) => setSelectedAssigneeId(event.target.value)}>{attendants.map((attendant) => <option key={attendant.id} value={attendant.id}>{attendant.name}</option>)}</select></label><label className="planning-form-wide">Descricao<textarea name="description" placeholder="Pauta, documentos ou observacoes" /></label></div><div className="form-actions"><button type="button" className="outline" onClick={() => setShowForm(false)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? "Salvando..." : "Salvar compromisso"}</button></div></form>}
    <div className="card calendar-shell"><div className="calendar-grid-scroll"><div className="calendar-weekdays">{weekdays.map((weekday) => <span key={weekday}>{weekday}</span>)}</div><div className="calendar-grid">{loading ? <div className="calendar-loading"><LoaderCircle className="spin" size={20} /> Carregando agenda...</div> : gridDays.map((day) => { const key = calendarDateKey(day); const dayEvents = eventsByDay.get(key) ?? []; const isCurrentMonth = day.getMonth() === month.getMonth(); const isToday = key === todayKey; return <article className={`calendar-day${isCurrentMonth ? "" : " calendar-day-muted"}${isToday ? " calendar-day-today" : ""}`} key={key}><button type="button" className={`calendar-day-number${isToday ? " is-today" : ""}`} onClick={() => openNewForDay(day)} aria-label={`Criar compromisso em ${day.toLocaleDateString("pt-BR")}`}>{day.getDate()}</button><div className="calendar-day-events">{dayEvents.slice(0, 4).map((item) => { const { done, partial } = calendarCompletion(item); const doneClass = done ? " calendar-event-done" : ""; const doneTag = done ? <b className="calendar-event-done-tag"><Check size={9} /> Concluída</b> : partial ? <b className="calendar-event-partial-tag">{partial}</b> : null; if (item.isTask) return <div className={`calendar-event-row calendar-event-task priority-${item.taskPriority ?? "normal"}${doneClass}`} key={item.id}><button type="button" className="calendar-event-open" title={item.title} onClick={() => { const task = tasksForMonth.find((entry) => entry.id === item.taskId); if (task) setEditingTask(task); }}><span><ListTodo size={10} /> Tarefa{item.responsibleName ? ` · ${item.responsibleName}` : ""}{doneTag}</span><strong>{item.title}</strong></button></div>; const suggestion = item.source === "suggestion"; const rowClass = item.isCriminal ? "calendar-event-row calendar-event-criminal" : `calendar-event-row${suggestion ? ` calendar-event-suggestion calendar-event-${item.deadlineKind ?? "source"}` : ""}`; const criminalMeta = item.isCriminal ? [item.courtBody ?? item.tribunal, item.cnjNumber].filter(Boolean).join(" · ") : ""; return <div className={`${rowClass}${doneClass}`} key={item.id}><button type="button" className="calendar-event-open" onClick={() => setSelectedEvent(item)} title={item.title}><span>{suggestion ? `Sugerido · ${calendarDeadlineLabel(item.deadlineKind)}` : item.allDay ? "Dia inteiro" : new Date(item.startsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}{!item.isTask && item.relatedTaskSummaries?.[0] && <small className="calendar-event-related-task"><ListTodo size={10} /><span>{item.relatedTaskSummaries[0].title}</span><b>{item.relatedTaskCount === 1 ? "1 tarefa" : `${item.relatedTaskCount} tarefas`}</b></small>}{item.isCriminal && <b className="calendar-event-criminal-tag"><AlertTriangle size={9} /> Criminal</b>}{doneTag}</span><strong>{item.title}</strong>{criminalMeta && <small className="calendar-event-criminal-meta">{criminalMeta}</small>}</button>{suggestion ? <button type="button" className="calendar-event-confirm" onClick={() => void confirmSuggestion(item)} aria-label={`Confirmar ${item.title}`} title="Confirmar na agenda" disabled={busy}><Check size={12} /></button> : <button type="button" className="calendar-event-remove" onClick={() => void remove(item)} aria-label={`Excluir ${item.title}`}>×</button>}</div>; })}{dayEvents.length > 4 && <button type="button" className="calendar-more" onClick={() => setExpandedDay({ day, events: dayEvents })}>+{dayEvents.length - 4} mais</button>}</div></article>; })}</div></div></div>
    {selectedEvent && <CalendarEventModal event={selectedEvent} attendants={attendants} onClose={() => setSelectedEvent(null)} onDelete={() => void remove(selectedEvent)} onConfirm={() => void confirmSuggestion(selectedEvent)} onReject={() => void rejectSuggestion(selectedEvent)} onUpdate={(changes) => updateSuggestion(selectedEvent, changes)} onUpdateAssignee={(assigneeId) => updateAssignee(selectedEvent, assigneeId)} />}
    {expandedDay && <CalendarDayEventsModal day={expandedDay.day} events={expandedDay.events} onClose={() => setExpandedDay(null)} onSelect={(event) => { setExpandedDay(null); setSelectedEvent(event); }} onSelectTask={(taskId) => { const task = tasksForMonth.find((entry) => entry.id === taskId); if (task) { setExpandedDay(null); setEditingTask(task); } }} />}
    {editingTask && <TaskEditModal task={editingTask} attendants={attendants} processes={taskProcesses} busy={taskBusy} onClose={() => setEditingTask(null)} onSave={(changes) => void saveTask(editingTask, changes)} onDelete={() => void removeTask(editingTask)} />}
    {reportModalOpen && <CalendarReportModal attendants={attendants} onClose={() => setReportModalOpen(false)} />}
  </section>;
}

function CalendarEventModalLegacy({ event, onClose, onDelete }: { event: CalendarEvent; onClose: () => void; onDelete: () => void }) {
  const isPublication = event.eventType === "Intimação" || Boolean(event.publicationId);
  const status = event.status === "completed" ? "Concluída" : event.status === "action_started" ? "Providência iniciada" : "Pendente";
  return <div className="calendar-event-modal-backdrop" onMouseDown={(mouseEvent) => mouseEvent.target === mouseEvent.currentTarget && onClose()}><section className="calendar-event-modal" role="dialog" aria-modal="true" aria-label={`Detalhes de ${event.title}`}><header><div className="calendar-event-modal-icon"><CalendarDays size={19} /></div><div><h2>{event.title}</h2><p>{formatCalendarEventDate(event)}</p></div><button className="calendar-event-modal-close" onClick={onClose} aria-label="Fechar"><X size={19} /></button></header><div className="calendar-event-modal-actions"><span className="calendar-event-status">{status}</span>{event.htmlLink && <button className="outline" onClick={() => window.open(event.htmlLink!, "_blank", "noopener,noreferrer")}>Abrir no Google</button>}<button className="danger-button" onClick={onDelete}><Trash2 size={14} /> Excluir</button></div><div className="calendar-event-modal-body"><div className="calendar-event-info-grid"><div><span>Tipo</span><strong>{isPublication ? "Intimação" : "Compromisso"}</strong></div><div><span>Status</span><strong>{status}</strong></div><div><span>Data</span><strong>{new Date(event.startsAt).toLocaleDateString("pt-BR")}</strong></div><div><span>Horário</span><strong>{event.allDay ? "Dia inteiro" : `${new Date(event.startsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}–${new Date(event.endsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}</strong><small>Manaus (AMT)</small></div></div>{event.description && <section className="calendar-event-detail-block"><span>Relato / descrição</span><p>{event.description}</p></section>}{isPublication && <section className="calendar-event-detail-block calendar-event-publication-block"><span>Processo vinculado</span><p>{event.cnjNumber ?? event.processTitle ?? "Processo não identificado"}</p>{event.tribunal && <small>{event.tribunal}{event.courtBody ? ` · ${event.courtBody}` : ""}</small>}</section>}{(event.lawyerNames || event.assignedUserName) && <section className="calendar-event-detail-block"><span>Responsáveis</span><p>{event.lawyerNames ?? event.assignedUserName}</p>{event.assignedUserName && event.lawyerNames && <small>Responsável interno: {event.assignedUserName}</small>}</section>}<section className="calendar-event-detail-block"><span>Registro</span><small>Criado em: {new Date(event.createdAt).toLocaleString("pt-BR")}</small><small>Atualizado em: {new Date(event.updatedAt).toLocaleString("pt-BR")}</small></section></div></section></div>;
}

void CalendarEventModalLegacy;

function CalendarDayEventsModal({ day, events, onClose, onSelect, onSelectTask }: {
  day: Date;
  events: CalendarEvent[];
  onClose: () => void;
  onSelect: (event: CalendarEvent) => void;
  onSelectTask: (taskId: string) => void;
}) {
  return <div className="calendar-event-modal-backdrop" onMouseDown={(mouseEvent) => mouseEvent.target === mouseEvent.currentTarget && onClose()}>
    <section className="calendar-event-modal calendar-day-events-modal" role="dialog" aria-modal="true" aria-label={`Eventos de ${day.toLocaleDateString("pt-BR")}`}>
      <header><div className="calendar-event-modal-icon"><CalendarDays size={19} /></div><div><span className="calendar-event-modal-kicker">Agenda</span><h2>Eventos do dia</h2><p>{day.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })}</p></div><button className="calendar-event-modal-close" onClick={onClose} aria-label="Fechar"><X size={19} /></button></header>
      <div className="calendar-day-events-list">
        {events.map((event) => {
          const { done, partial } = calendarCompletion(event);
          const doneClass = done ? " calendar-event-done" : "";
          const doneTag = done ? <b className="calendar-event-done-tag"><Check size={9} /> Concluída</b> : partial ? <b className="calendar-event-partial-tag">{partial}</b> : null;
          if (event.isTask) return <button type="button" className={`calendar-day-event-detail calendar-event-task priority-${event.taskPriority ?? "normal"}${doneClass}`} key={event.id} onClick={() => event.taskId && onSelectTask(event.taskId)}>
            <span><ListTodo size={10} /> Tarefa{event.responsibleName ? ` · ${event.responsibleName}` : ""}{doneTag}</span>
            <strong>{event.title}</strong>
            <small>{taskStatusLabels[event.taskStatus ?? "todo"]}</small>
          </button>;
          const suggestion = event.source === "suggestion";
          const criminalMeta = event.isCriminal ? [event.courtBody ?? event.tribunal, event.cnjNumber].filter(Boolean).join(" · ") : "";
          return <button type="button" className={`calendar-day-event-detail${event.isCriminal ? " calendar-event-criminal" : ""}${doneClass}`} key={event.id} onClick={() => onSelect(event)}>
            <span>{suggestion ? `Sugerido · ${calendarDeadlineLabel(event.deadlineKind)}` : event.allDay ? "Dia inteiro" : new Date(event.startsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}{event.isCriminal && <b className="calendar-event-criminal-tag"><AlertTriangle size={9} /> Criminal</b>}{doneTag}</span>
            <strong>{event.title}</strong>
            {!event.isTask && event.relatedTaskSummaries?.[0] && <small className="calendar-event-related-task"><ListTodo size={10} /> {event.relatedTaskSummaries[0].title}{event.relatedTaskCount && event.relatedTaskCount > 1 ? ` · +${event.relatedTaskCount - 1} tarefas` : ""}</small>}
            <small>{criminalMeta || (event.publicationId ? "Intimação vinculada" : "Compromisso")}</small>
          </button>;
        })}
      </div>
    </section>
  </div>;
}

void CalendarDayEventsModal;

function LinkAutocompleteField<T>({ name, items, getId, getLabel, getSubLabel, matchText, placeholder, defaultValue, defaultLabel, disabled }: {
  name: string;
  items: T[];
  getId: (item: T) => string;
  getLabel: (item: T) => string;
  getSubLabel?: (item: T) => string | null;
  matchText: (item: T) => string;
  placeholder: string;
  defaultValue?: string | null;
  defaultLabel?: string | null;
  disabled?: boolean;
}) {
  const initial = items.find((item) => getId(item) === defaultValue);
  const [selectedId, setSelectedId] = useState(defaultValue ?? "");
  const [query, setQuery] = useState(initial ? getLabel(initial) : defaultValue && defaultLabel ? defaultLabel : "");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const trimmed = query.trim();
  const suggestions = (trimmed ? items.filter((item) => matchesSearch(matchText(item), trimmed)) : items).slice(0, 8);
  function select(item: T) {
    setSelectedId(getId(item));
    setQuery(getLabel(item));
    setOpen(false);
  }
  function clear() {
    setSelectedId("");
    setQuery("");
    setOpen(false);
  }
  return <div ref={rootRef} className="process-autocomplete">
    <input value={query} disabled={disabled} autoComplete="off" placeholder={placeholder}
      onChange={(event) => { setQuery(event.target.value); setSelectedId(""); setOpen(true); }} onFocus={() => setOpen(true)} />
    {selectedId && !disabled && <button type="button" className="process-autocomplete-clear" aria-label="Remover vínculo" onClick={clear}><X size={13} /></button>}
    <input type="hidden" name={name} value={selectedId} />
    {open && !disabled && suggestions.length > 0 && <div className="client-autocomplete-menu" role="listbox">
      {suggestions.map((item) => <button type="button" key={getId(item)} role="option" onClick={() => select(item)}>
        <strong>{getLabel(item)}</strong>{getSubLabel?.(item) && <small>{getSubLabel(item)}</small>}
      </button>)}
    </div>}
  </div>;
}

function ProcessAutocompleteField({ name, processes, defaultValue, defaultLabel, disabled }: { name: string; processes: TaskProcessOption[]; defaultValue?: string | null; defaultLabel?: string | null; disabled?: boolean }) {
  const initial = processes.find((process) => process.id === defaultValue);
  const [selectedId, setSelectedId] = useState(defaultValue ?? "");
  const [query, setQuery] = useState(initial ? initial.internalCode : defaultValue && defaultLabel ? defaultLabel : "");
  const [cnj, setCnj] = useState(initial?.cnjNumber ?? "");
  const [remoteProcesses, setRemoteProcesses] = useState<TaskProcessOption[]>([]);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const trimmed = query.trim();
  useEffect(() => {
    if (disabled || !open || trimmed.length < 2) { setRemoteProcesses([]); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      void api<{ processes: TaskProcessOption[] }>(`/api/tasks/process-options?q=${encodeURIComponent(trimmed)}&limit=50`)
        .then((result) => { if (active) setRemoteProcesses(Array.isArray(result.processes) ? result.processes : []); })
        .catch(() => { if (active) setRemoteProcesses([]); });
    }, 220);
    return () => { active = false; window.clearTimeout(timer); };
  }, [disabled, open, trimmed]);
  const availableProcesses = [...processes, ...remoteProcesses].filter((process, index, list) => list.findIndex((item) => item.id === process.id) === index);
  const suggestions = (trimmed ? availableProcesses.filter((process) => matchesSearch(`${process.internalCode} ${process.cnjNumber ?? ""} ${process.title}`, trimmed)) : processes).slice(0, 8);
  function select(process: TaskProcessOption) {
    setSelectedId(process.id);
    setQuery(process.internalCode);
    setCnj(process.cnjNumber ?? "");
    setOpen(false);
  }
  function clear() {
    setSelectedId("");
    setQuery("");
    setCnj("");
    setOpen(false);
  }
  return <>
    <label>Processo<div ref={rootRef} className="process-autocomplete">
      <input value={query} disabled={disabled} autoComplete="off" placeholder="Código interno, número ou título"
        onChange={(event) => { setQuery(event.target.value); setSelectedId(""); setCnj(""); setOpen(true); }} onFocus={() => setOpen(true)} />
      {selectedId && !disabled && <button type="button" className="process-autocomplete-clear" aria-label="Remover vínculo com processo" onClick={clear}><X size={13} /></button>}
      <input type="hidden" name={name} value={selectedId} />
      {open && !disabled && suggestions.length > 0 && <div className="client-autocomplete-menu" role="listbox">
        {suggestions.map((process) => <button type="button" key={process.id} role="option" onClick={() => select(process)}>
          <strong>{process.internalCode} · {process.cnjNumber ?? "CNJ não informado"}</strong><small>{process.title}</small>
        </button>)}
      </div>}
    </div></label>
    <label>Número do processo<input value={cnj} readOnly placeholder={selectedId ? "CNJ não informado" : "Selecione um processo ao lado"} /></label>
  </>;
}

function TaskProcessFilter({ processes, value, onChange }: { processes: TaskProcessOption[]; value: string; onChange: (value: string) => void }) {
  const [query, setQuery] = useState("");
  const [remoteProcesses, setRemoteProcesses] = useState<TaskProcessOption[]>([]);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!value) { setQuery(""); return; }
    const selected = [...processes, ...remoteProcesses].find((process) => process.id === value);
    if (selected) setQuery(selected.internalCode);
  }, [processes, remoteProcesses, value]);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const trimmed = query.trim();
  useEffect(() => {
    if (!open || trimmed.length < 2) { setRemoteProcesses([]); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      void api<{ processes: TaskProcessOption[] }>(`/api/tasks/process-options?q=${encodeURIComponent(trimmed)}&limit=50`)
        .then((result) => { if (active) setRemoteProcesses(Array.isArray(result.processes) ? result.processes : []); })
        .catch(() => { if (active) setRemoteProcesses([]); });
    }, 220);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, trimmed]);
  const availableProcesses = [...processes, ...remoteProcesses].filter((process, index, list) => list.findIndex((item) => item.id === process.id) === index);
  const suggestions = (trimmed ? availableProcesses.filter((process) => matchesSearch(`${process.internalCode} ${process.cnjNumber ?? ""} ${process.title}`, trimmed)) : processes).slice(0, 8);
  function select(process: TaskProcessOption) {
    setQuery(process.internalCode);
    onChange(process.id);
    setOpen(false);
  }
  function clear() {
    setQuery("");
    onChange("");
    setOpen(false);
  }
  return <div className="task-process-filter"><BriefcaseBusiness size={13} /><div ref={rootRef} className="process-autocomplete">
    <input value={query} autoComplete="off" placeholder="Todos os processos" onChange={(event) => { setQuery(event.target.value); onChange(""); setOpen(true); }} onFocus={() => setOpen(true)} aria-label="Filtrar por processo" />
    {value && <button type="button" className="process-autocomplete-clear" aria-label="Limpar filtro de processo" onClick={clear}><X size={13} /></button>}
    {open && suggestions.length > 0 && <div className="client-autocomplete-menu" role="listbox">
      {suggestions.map((process) => <button type="button" key={process.id} role="option" onClick={() => select(process)}>
        <strong>{process.internalCode} · {process.cnjNumber ?? "CNJ não informado"}</strong><small>{process.title}</small>
      </button>)}
    </div>}
  </div></div>;
}

// Edita uma tarefa direto de dentro da tela de Processos (sem ir para a página Tarefas).
function ProcessTaskEditor({ currentUser, taskId, processId, onClose, onChanged }: { currentUser: User; taskId: string; processId: string; onClose: () => void; onChanged: () => void }) {
  const [task, setTask] = useState<Task | null>(null);
  const [attendants, setAttendants] = useState<Array<{ id: string; name: string }>>([]);
  const [processes, setProcesses] = useState<TaskProcessOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void Promise.all([
      api<{ tasks: Task[] }>(`/api/tasks?${new URLSearchParams({ processId, limit: "100" }).toString()}`),
      api<{ attendants: Array<{ id: string; name: string }> }>(currentUser.permissions.chat ? "/api/chat/attendants" : "/api/leads/attendants").catch(() => ({ attendants: [] })),
      api<{ processes: TaskProcessOption[] }>("/api/tasks/process-options?limit=50").catch(() => ({ processes: [] })),
    ]).then(([tasks, people, options]) => {
      if (!active) return;
      const found = (Array.isArray(tasks.tasks) ? tasks.tasks : []).find((entry) => entry.id === taskId);
      if (!found) { setError("Não encontrei essa tarefa — ela pode ter sido excluída."); return; }
      setTask(found); setAttendants(Array.isArray(people.attendants) ? people.attendants : []); setProcesses(Array.isArray(options.processes) ? options.processes : []);
    }).catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Não foi possível abrir a tarefa."); });
    return () => { active = false; };
  }, [taskId, processId, currentUser.permissions.chat]);
  async function save(requested: Record<string, string | null>) {
    if (!task) return;
    const changes = await gateTaskCompletion(task, requested);
    if (!changes) return;
    setBusy(true); setError("");
    try {
      if (hasChanges(changes)) await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify(changes) });
      window.dispatchEvent(new Event("karrer:tasks-updated"));
      onChanged(); onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível atualizar a tarefa."); setBusy(false); }
  }
  async function remove() {
    if (!task || !window.confirm(`Excluir a tarefa “${task.title}”?`)) return;
    setBusy(true); setError("");
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "DELETE" });
      window.dispatchEvent(new Event("karrer:tasks-updated"));
      onChanged(); onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível excluir a tarefa."); setBusy(false); }
  }
  if (!task) return error ? <Modal title="Tarefa" subtitle="Não foi possível abrir." onClose={onClose}><p role="alert">{error}</p><div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Fechar</button></div></Modal> : <div className="calendar-event-modal-backdrop" role="status"><LoaderCircle className="spin" size={26} /></div>;
  return <>
    <TaskEditModal task={task} attendants={attendants} processes={processes} busy={busy} onClose={onClose} onSave={(changes) => void save(changes)} onDelete={() => void remove()} />
    {error && <div className="message-error" role="alert" style={{ position: "fixed", zIndex: 130, bottom: 24, left: "50%", transform: "translateX(-50%)" }}>{error}</div>}
  </>;
}

function TaskEditModal({ task, attendants, processes, busy, onClose, onSave, onDelete }: {
  task: Task;
  attendants: Array<{ id: string; name: string }>;
  processes: TaskProcessOption[];
  busy: boolean;
  onClose: () => void;
  onSave: (changes: Record<string, string | null>) => void;
  onDelete: () => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const dueAtRaw = String(form.get("dueAt") ?? "");
    onSave({
      title: String(form.get("title") ?? "").trim(),
      description: String(form.get("description") ?? "").trim() || null,
      status: String(form.get("status") ?? task.status),
      priority: String(form.get("priority") ?? task.priority),
      assigneeId: String(form.get("assigneeId") ?? "") || null,
      processId: String(form.get("processId") ?? "") || null,
      dueAt: dueAtRaw ? new Date(dueAtRaw).toISOString() : null,
      linkUrl: String(form.get("linkUrl") ?? "").trim() || null,
    });
  }
  return <div className="calendar-event-modal-backdrop" onMouseDown={(mouseEvent) => mouseEvent.target === mouseEvent.currentTarget && !busy && onClose()}>
    <section className="calendar-event-modal task-edit-modal" role="dialog" aria-modal="true" aria-label={`Editar tarefa ${task.title}`}>
      <header><div className="calendar-event-modal-icon"><ListTodo size={19} /></div><div><span className="calendar-event-modal-kicker">Tarefa</span><h2>Editar tarefa</h2><p>{task.contactName ? `${task.contactName} · ${task.contactPhone ?? ""}` : "Sem cliente vinculado"}</p></div><button className="calendar-event-modal-close" onClick={onClose} aria-label="Fechar" disabled={busy}><X size={19} /></button></header>
      <form className="planning-form-grid task-edit-form" onSubmit={submit}>
        <label>Título<input name="title" defaultValue={task.title} required disabled={busy} /></label>
        <label className="planning-form-wide">Descrição<textarea name="description" defaultValue={task.description ?? ""} disabled={busy} /></label>
        <label>Responsável<select name="assigneeId" defaultValue={task.assigneeId ?? ""} disabled={busy}><option value="">Sem responsável</option>{attendants.map((attendant) => <option key={attendant.id} value={attendant.id}>{attendant.name}</option>)}</select></label>
        <label>Status<select name="status" defaultValue={task.status} disabled={busy}>{Object.entries(taskStatusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <label>Prioridade<select name="priority" defaultValue={task.priority} disabled={busy}>{Object.entries(taskPriorityLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <label>Prazo<input name="dueAt" type="datetime-local" defaultValue={task.dueAt ? calendarFieldValue(new Date(task.dueAt)) : ""} disabled={busy} /></label>
        <ProcessAutocompleteField name="processId" processes={processes} defaultValue={task.processId} defaultLabel={task.processInternalCode ?? task.processTitle} disabled={busy} />
        <label className="planning-form-wide">Link (pasta, documento etc.) — opcional<input name="linkUrl" type="url" defaultValue={task.linkUrl ?? ""} placeholder="https://drive.google.com/..." disabled={busy} /></label>
        <div className="task-edit-actions">
          <button type="button" className="danger-button" onClick={onDelete} disabled={busy}><Trash2 size={14} /> Excluir</button>
          <div><button type="button" className="outline" onClick={onClose} disabled={busy}>Cancelar</button><button type="submit" className="primary" disabled={busy}>{busy ? "Salvando..." : "Salvar"}</button></div>
        </div>
      </form>
    </section>
  </div>;
}

interface CalendarReportEvent {
  id: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  eventType: "Intimação" | "Compromisso";
  cnjNumber: string | null;
  tribunal: string | null;
  courtBody: string | null;
  status: string | null;
  processTitle: string | null;
  isCriminal: boolean;
  responsibleName: string | null;
  excerpt: string | null;
}

interface CalendarReport {
  from: string;
  to: string;
  total: number;
  byType: Array<{ type: string; total: number }>;
  byResponsible: Array<{ name: string; total: number }>;
  events: CalendarReportEvent[];
}

const emptyCalendarReportFilters = { eventType: "", responsibleId: "" };

function CalendarReportModal({ attendants, onClose }: { attendants: Array<{ id: string; name: string }>; onClose: () => void }) {
  const [from, setFrom] = useState(() => { const date = new Date(); date.setDate(date.getDate() - 29); return date.toISOString().slice(0, 10); });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [filters, setFilters] = useState(emptyCalendarReportFilters);
  const [criminalOnly, setCriminalOnly] = useState(false);
  const [report, setReport] = useState<CalendarReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const { eventType, responsibleId } = filters;
  function setFilter<K extends keyof typeof emptyCalendarReportFilters>(key: K, value: string) { setFilters((current) => ({ ...current, [key]: value })); }

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ from, to });
      if (eventType) params.set("eventType", eventType);
      if (responsibleId) params.set("responsibleId", responsibleId);
      if (criminalOnly) params.set("criminal", "1");
      const result = await api<CalendarReport>("/api/calendar/report?" + params.toString());
      setReport(result);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar o relatório."); }
    finally { setLoading(false); }
  }, [from, to, eventType, responsibleId, criminalOnly]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!printing) return;
    const previousTitle = document.title;
    document.title = `Relatorio de agenda ${from} a ${to}`;
    const finish = () => { setPrinting(false); document.title = previousTitle; };
    window.addEventListener("afterprint", finish);
    const frame = requestAnimationFrame(() => printLight());
    return () => { cancelAnimationFrame(frame); window.removeEventListener("afterprint", finish); document.title = previousTitle; };
  }, [printing, from, to]);

  const responsibleName = responsibleId ? attendants.find((person) => person.id === responsibleId)?.name ?? null : null;
  const hasFilters = Boolean(eventType || responsibleId || criminalOnly);

  return <>
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-card modal-card-with-header action-modal report-modal calendar-report-modal" role="dialog" aria-modal="true" aria-label="Gerar relatório da agenda">
        <header className="modal-card-header action-modal-heading">
          <div className="modal-mark"><Printer size={20} /></div>
          <div><span className="eyebrow">Agenda institucional</span><h2>Gerar relatório em PDF</h2><p>Escolha o período e os filtros. O relatório lista cada compromisso com o responsável e, quando vier de uma intimação, um trecho da publicação.</p></div>
          <button className="modal-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>
        <div className="action-modal-body">
          <div className="modal-form publication-report-modal-form">
            <section className="modal-form-section modal-form-section-primary">
              <header><div><span>Período</span><small>Compromissos e intimações lançados na agenda neste intervalo.</small></div><CalendarDays size={18} /></header>
              <div className="form-grid thirds">
                <label><span>Data inicial</span><input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label>
                <label><span>Data final</span><input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} /></label>
                <label><span>Tipo</span><select value={eventType} onChange={(event) => setFilter("eventType", event.target.value)}><option value="">Todos</option><option value="Compromisso">Compromissos</option><option value="Intimação">Intimações</option></select></label>
              </div>
            </section>
            <section className="modal-form-section">
              <header><div><span>Filtros</span><small>Refine por responsável antes de gerar o PDF.</small></div><Search size={18} /></header>
              <div className="form-grid halves">
                <label><span>Responsável</span><select value={responsibleId} onChange={(event) => setFilter("responsibleId", event.target.value)}><option value="">Todos</option>{attendants.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
                <div className="report-toggle-field"><span>Urgência</span><button type="button" className={`report-toggle-pill${criminalOnly ? " active" : ""}`} onClick={() => setCriminalOnly((value) => !value)} aria-pressed={criminalOnly}><AlertTriangle size={13} /> Somente criminais</button></div>
              </div>
              {hasFilters && <button type="button" className="report-clear-filters" onClick={() => { setFilters(emptyCalendarReportFilters); setCriminalOnly(false); }}><X size={12} /> Limpar filtros</button>}
            </section>
            {error && <p className="message-action-error" role="alert">{error}</p>}
            {!loading && report && <div className="publication-report-preview-box">
              <p className="publication-report-preview"><CalendarDays size={14} /> {report.total} {report.total === 1 ? "item encontrado" : "itens encontrados"} no período selecionado.</p>
              <div className="publication-report-preview-kpis">
                {report.byType.map((item) => <span key={item.type} className={item.type === "Intimação" ? "missed" : "on-time"}>{item.total} {item.type === "Intimação" ? "intimações" : "compromissos"}</span>)}
              </div>
            </div>}
            <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button type="button" className="primary" disabled={loading || !report} onClick={() => setPrinting(true)}><Printer size={15} /> Gerar PDF</button></div>
          </div>
        </div>
      </section>
    </div>
    {printing && report && createPortal(
      <CalendarReportPrintView report={report} from={from} to={to} eventTypeLabel={eventType || "Todos"} responsibleName={responsibleName} />,
      document.body,
    )}
  </>;
}

function CalendarReportPrintView({ report, from, to, eventTypeLabel, responsibleName }: { report: CalendarReport; from: string; to: string; eventTypeLabel: string; responsibleName: string | null }) {
  return <div className="calendar-report-print">
    <header>
      <strong>Karrer — Agenda institucional</strong>
      <h1>Relatório de agenda</h1>
      <p>Período: {new Date(`${from}T12:00:00`).toLocaleDateString("pt-BR")} a {new Date(`${to}T12:00:00`).toLocaleDateString("pt-BR")}</p>
      <p>Filtros — Tipo: {eventTypeLabel} · Responsável: {responsibleName ?? "Todos"}</p>
      <p>Gerado em {new Date().toLocaleString("pt-BR")}</p>
    </header>
    <section className="calendar-report-print-kpis">
      <div><strong>{report.total}</strong><span>Itens no período</span></div>
      {report.byType.map((item) => <div key={item.type}><strong>{item.total}</strong><span>{item.type === "Intimação" ? "Intimações" : "Compromissos"}</span></div>)}
    </section>
    <section className="calendar-report-print-table">
      <h2>Por responsável</h2>
      {report.byResponsible.length === 0 ? <p>Sem dados no período.</p> : <table><tbody>{report.byResponsible.map((item) => <tr key={item.name}><td>{item.name}</td><td>{item.total}</td></tr>)}</tbody></table>}
    </section>
    <section className="calendar-report-print-list">
      <h2>Itens da agenda</h2>
      {report.events.length === 0 ? <p>Nenhum item no período selecionado.</p> : report.events.map((event) => <article key={event.id}>
        <header><strong>{event.title}</strong><span className={event.eventType === "Intimação" ? "tag-intimacao" : "tag-compromisso"}>{event.eventType}</span>{event.isCriminal && <span className="tag-criminal">Criminal</span>}</header>
        <p className="calendar-report-print-meta">{event.allDay ? "Dia inteiro" : `${new Date(event.startsAt).toLocaleString("pt-BR")} – ${new Date(event.endsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`} · Responsável: {event.responsibleName ?? "Não definido"}</p>
        {(event.cnjNumber || event.tribunal || event.processTitle) && <p className="calendar-report-print-meta">{[event.cnjNumber, event.tribunal, event.processTitle].filter(Boolean).join(" · ")}</p>}
        {event.description && <p>{event.description}</p>}
        {event.excerpt && <p className="calendar-report-print-excerpt">Trecho da publicação: “{event.excerpt}”</p>}
      </article>)}
    </section>
  </div>;
}

function CalendarEventModalOld({ event, onClose, onDelete, onConfirm, onReject }: { event: CalendarEvent; onClose: () => void; onDelete: () => void; onConfirm?: () => void; onReject?: () => void }) {
  const isSuggestion = event.source === "suggestion";
  const isPublication = Boolean(event.publicationId) || event.eventType === "Intimação";
  const status = isSuggestion ? "Aguardando confirmacao" : event.status === "completed" ? "Concluida" : event.status === "action_started" ? "Providencia iniciada" : "Pendente";
  return <div className="calendar-event-modal-backdrop" onMouseDown={(mouseEvent) => mouseEvent.target === mouseEvent.currentTarget && onClose()}>
    <section className="calendar-event-modal" role="dialog" aria-modal="true" aria-label={`Detalhes de ${event.title}`}>
      <header><div className="calendar-event-modal-icon"><CalendarDays size={19} /></div><div><h2>{event.title}</h2><p>{formatCalendarEventDate(event)}</p></div><button className="calendar-event-modal-close" onClick={onClose} aria-label="Fechar"><X size={19} /></button></header>
      <div className="calendar-event-modal-actions">
        <span className={`calendar-event-status${isSuggestion ? " calendar-event-status-suggestion" : ""}`}>{status}</span>
        {isSuggestion ? <><button className="primary" onClick={onConfirm}><Check size={14} /> Confirmar na agenda</button><button className="outline" onClick={onReject}>Recusar sugestao</button></> : <>{event.htmlLink && <button className="outline" onClick={() => window.open(event.htmlLink!, "_blank", "noopener,noreferrer")}>Abrir no Google</button>}<button className="danger-button" onClick={onDelete}><Trash2 size={14} /> Excluir</button></>}
      </div>
      <div className="calendar-event-modal-body"><div className="calendar-event-info-grid">
        <div><span>Tipo</span><strong>{isSuggestion ? calendarDeadlineLabel(event.deadlineKind) : isPublication ? "Intimação" : "Compromisso"}</strong></div>
        <div><span>Status</span><strong>{status}</strong></div>
        <div><span>Data</span><strong>{new Date(event.startsAt).toLocaleDateString("pt-BR")}</strong></div>
        <div><span>Horario</span><strong>{event.allDay ? "Dia inteiro" : `${new Date(event.startsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}-${new Date(event.endsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}</strong><small>Manaus (AMT)</small></div>
      </div>{isSuggestion && <section className="calendar-event-detail-block calendar-event-suggestion-note"><span>Conferencia juridica</span><p>Este prazo foi extraido da intimacao e aguarda a confirmacao do advogado. A confirmacao cria o evento definitivo na agenda institucional.</p></section>}{event.description && <section className="calendar-event-detail-block"><span>Relato / descricao</span><p>{event.description}</p></section>}{isPublication && <section className="calendar-event-detail-block calendar-event-publication-block"><span>Processo vinculado</span><p>{event.cnjNumber ?? event.processTitle ?? "Processo nao identificado"}</p>{event.tribunal && <small>{event.tribunal}{event.courtBody ? ` · ${event.courtBody}` : ""}</small>}</section>}{(event.lawyerNames || event.assignedUserName) && <section className="calendar-event-detail-block"><span>Responsaveis</span><p>{event.lawyerNames ?? event.assignedUserName}</p>{event.assignedUserName && event.lawyerNames && <small>Responsavel interno: {event.assignedUserName}</small>}</section>}<section className="calendar-event-detail-block"><span>Registro</span><small>{isSuggestion ? "Gerado a partir da Central de Intimacoes." : `Criado em: ${new Date(event.createdAt).toLocaleString("pt-BR")}`}</small><small>Atualizado em: {new Date(event.updatedAt).toLocaleString("pt-BR")}</small></section></div>
    </section>
  </div>;
}

void CalendarEventModalOld;

type CalendarSuggestionChanges = { title: string; description: string; startsOn: string };
type CalendarSummary = { subject?: string; whatHappened?: string; determination?: string; suggestedAction?: string; risk?: string };

type CalendarProcessParty = {
  id: string | null;
  name: string;
  role: string | null;
  document: string | null;
  email: string | null;
  phone: string | null;
};

const calendarPartyLabels: Record<string, string> = {
  client: "Cliente",
  active: "Polo ativo",
  passive: "Polo passivo",
  third_party: "Terceiro",
  representative: "Representante",
  other: "Outra parte",
};

function calendarPartyString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (value && typeof value === "object") {
      const nested = value as Record<string, unknown>;
      const nestedName = nested.name ?? nested.nome ?? nested.nomeCompleto;
      if (typeof nestedName === "string" && nestedName.trim()) return nestedName.trim();
    }
  }
  return null;
}

function calendarPartyRole(value: string | null): string | null {
  if (!value) return null;
  const normalized = value.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (normalized.includes("cliente")) return "client";
  if (normalized.includes("ativo") || normalized.includes("autor") || normalized.includes("requerente")) return "active";
  if (normalized.includes("passivo") || normalized.includes("reu") || normalized.includes("requerido")) return "passive";
  if (normalized.includes("terceiro")) return "third_party";
  if (normalized.includes("represent")) return "representative";
  return value;
}

function calendarProcessParties(event: CalendarEvent): CalendarProcessParty[] {
  if (!event.processPartiesJson) return [];
  try {
    const parsed = JSON.parse(event.processPartiesJson) as unknown;
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? Object.values(parsed as Record<string, unknown>).find((value) => Array.isArray(value)) ?? [parsed]
        : [];
    return items.flatMap((item) => {
      if (typeof item === "string" && item.trim()) return [{ id: null, name: item.trim(), role: null, document: null, email: null, phone: null }];
      if (!item || typeof item !== "object") return [];
      const record = item as Record<string, unknown>;
      const name = calendarPartyString(record, ["name", "nome", "nomeParte", "partyName", "parte", "pessoa"]);
      if (!name) return [];
      return [{
        id: typeof record.id === "string" ? record.id : null,
        name,
        role: calendarPartyRole(calendarPartyString(record, ["role", "tipo", "type", "polo", "papel"])),
        document: calendarPartyString(record, ["document", "documento", "cpf", "cnpj", "cpfCnpj"]),
        email: calendarPartyString(record, ["email", "eMail"]),
        phone: calendarPartyString(record, ["phone", "telefone", "celular"]),
      }];
    });
  } catch {
    return [];
  }
}

function calendarSummary(event: CalendarEvent): CalendarSummary {
  if (!event.summaryJson) return {};
  try {
    const parsed = JSON.parse(event.summaryJson) as CalendarSummary;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function calendarDateInput(value: string): string {
  return value.slice(0, 10);
}

function formatCalendarPublicationDate(value: string | null | undefined): string {
  if (!value) return "Não informada";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "Não informada" : date.toLocaleDateString("pt-BR");
}

function CalendarEventModal({ event, attendants, onClose, onDelete, onConfirm, onReject, onUpdate, onUpdateAssignee }: {
  event: CalendarEvent;
  attendants?: Array<{ id: string; name: string }>;
  onClose: () => void;
  onDelete: () => void;
  onConfirm?: () => void;
  onReject?: () => void;
  onUpdate?: (changes: CalendarSuggestionChanges) => Promise<void>;
  onUpdateAssignee?: (assigneeId: string) => Promise<void>;
}) {
  attendants = attendants ?? [];
  const isSuggestion = event.source === "suggestion";
  const isPublication = Boolean(event.publicationId) || event.eventType === "Intimação";
  const missingDeadline = isPublication && !event.idealDeadlineOn && !event.criticalDeadlineOn && !event.legalDeadlineOn;
  const summary = calendarSummary(event);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingAssignee, setEditingAssignee] = useState(false);
  const [assigneeDraft, setAssigneeDraft] = useState(event.responsibleId ?? "");
  const [savingAssignee, setSavingAssignee] = useState(false);
  const [assigneeNotice, setAssigneeNotice] = useState<string | null>(null);
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskBusy, setTaskBusy] = useState(false);
  const [taskNotice, setTaskNotice] = useState<string | null>(null);
  const taskSubmissionKey = useRef<string | null>(null);
  const [editTitle, setEditTitle] = useState(event.title);
  const [editDescription, setEditDescription] = useState(event.description ?? "");
  const [editDate, setEditDate] = useState(calendarDateInput(event.startsAt));
  const defaultTaskTitle = `Analisar ${event.classification ?? event.communicationType ?? "intimação"}${event.cnjNumber ? ` · ${event.cnjNumber}` : ""}`;
  const defaultTaskDescription = summary.suggestedAction ?? event.suggestedAction ?? "Conferir a intimação, validar o prazo e registrar a providência necessária.";
  const status = isSuggestion ? "Aguardando confirmação" : event.status === "completed" ? "Concluída" : event.status === "action_started" ? "Providência iniciada" : "Pendente";
  const subject = summary.subject ?? event.classification ?? event.communicationType ?? "Intimação";
  const tribunalLabel = [event.tribunal, event.courtBody].filter(Boolean).join(" · ") || "Não informado";
  const responsibleLabel = event.lawyerNames ?? event.assignedUserName ?? "Não definido";
  const processParties = isPublication ? calendarProcessParties(event) : [];
  const nextActionTitle = missingDeadline ? "Conferir o teor oficial imediatamente" : isSuggestion ? "Confirmar o prazo fatal" : "Acompanhar a providência";
  const nextActionDescription = missingDeadline
    ? "A publicação não trouxe prazo identificável. Confira a fonte oficial, confirme a obrigação e registre a data correta antes de agir."
    : summary.suggestedAction ?? event.suggestedAction ?? "Validar o prazo e registrar a providência necessária.";

  async function saveChanges(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (!onUpdate || !event.suggestionId) return;
    setSaving(true);
    try {
      await onUpdate({ title: editTitle.trim(), description: editDescription.trim(), startsOn: editDate });
      setEditing(false);
    } catch (reason) {
      setTaskNotice(reason instanceof Error ? reason.message : "Não foi possível salvar as alterações.");
    } finally {
      setSaving(false);
    }
  }

  async function saveAssignee() {
    if (!onUpdateAssignee) return;
    setSavingAssignee(true);
    setAssigneeNotice(null);
    try {
      await onUpdateAssignee(assigneeDraft);
      setEditingAssignee(false);
    } catch (reason) {
      setAssigneeNotice(reason instanceof Error ? reason.message : "Não foi possível salvar o responsável.");
    } finally {
      setSavingAssignee(false);
    }
  }

  async function createTask(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    setTaskBusy(true);
    setTaskNotice(null);
    const form = new FormData(formEvent.currentTarget);
    const dueOn = String(form.get("dueOn") ?? "").trim();
    const dueAt = dueOn ? new Date(`${dueOn}T09:00:00-04:00`).toISOString() : null;
    const idempotencyKey = taskSubmissionKey.current ?? crypto.randomUUID();
    taskSubmissionKey.current = idempotencyKey;
    const confirmDeadline = Boolean(event.publicationId && event.deadlineId && dueOn && ["critical", "legal", "ideal"].includes(event.deadlineKind ?? ""));
    const payload = {
      title: form.get("title"),
      description: form.get("description"),
      priority: form.get("priority"),
      assigneeId: form.get("assigneeId") || null,
      dueAt,
      idempotencyKey,
      deadlineId: confirmDeadline ? event.deadlineId : null,
      deadlineDueOn: confirmDeadline ? dueOn : null,
      confirmDeadline,
    };
    try {
      const endpoint = event.publicationId ? `/api/publications/${encodeURIComponent(event.publicationId)}/tasks` : "/api/tasks";
      await api(endpoint, { method: "POST", body: JSON.stringify(event.publicationId ? payload : { ...payload, processId: event.processId ?? null }) });
      taskSubmissionKey.current = null;
      setTaskNotice("Tarefa criada e vinculada à página de tarefas.");
      setTaskOpen(false);
      window.dispatchEvent(new Event("karrer:tasks-updated"));
    } catch (reason) {
      setTaskNotice(reason instanceof Error ? reason.message : "Não foi possível criar a tarefa.");
    } finally {
      setTaskBusy(false);
    }
  }

  return <div className="calendar-event-modal-backdrop" onMouseDown={(mouseEvent) => mouseEvent.target === mouseEvent.currentTarget && onClose()}>
    <section className="calendar-event-modal calendar-event-modal-rich" role="dialog" aria-modal="true" aria-label={`Detalhes de ${event.title}`}>
      <header>
        <div className="calendar-event-modal-icon"><CalendarDays size={19} /></div>
        <div><span className="calendar-event-modal-kicker">{isSuggestion ? calendarDeadlineLabel(event.deadlineKind) : isPublication ? "Intimação" : "Compromisso"}</span><h2>{event.title}</h2><p>{formatCalendarEventDate(event)}</p></div>
        <button className="calendar-event-modal-close" onClick={onClose} aria-label="Fechar"><X size={19} /></button>
      </header>
      <div className="calendar-event-modal-actions">
        <span className={`calendar-event-status${isSuggestion ? " calendar-event-status-suggestion" : ""}`}>{status}</span>
        {event.isCriminal && <span className="calendar-event-criminal-badge"><AlertTriangle size={12} /> Criminal</span>}
        {isSuggestion ? <><button className="primary" onClick={onConfirm}><Check size={14} /> Confirmar prazo fatal</button><button className="outline" onClick={onReject}>Recusar sugestão</button>{onUpdate && <button className="outline" onClick={() => setEditing((value) => !value)}><Pencil size={14} /> {editing ? "Fechar edição" : "Editar"}</button>}</> : <>{event.htmlLink && <button className="outline" onClick={() => window.open(event.htmlLink!, "_blank", "noopener,noreferrer")}>Abrir no Google</button>}<button className="danger-button" onClick={onDelete}><Trash2 size={14} /> Excluir</button></>}
      </div>
      <div className="calendar-event-modal-body">
         {isPublication && <section className="calendar-publication-dates" aria-label="Datas da publicação"><div className="calendar-event-section-heading"><CalendarDays size={15} /><div><strong>Datas da publicação</strong><small>Prazos calculados com base na publicação oficial do DJEN.</small></div></div><div className="calendar-publication-date-list"><div><span>Data da publicação</span><strong>{formatCalendarPublicationDate(event.publishedOn)}</strong></div><div><span>Prazo ideal</span><strong>{formatCalendarPublicationDate(event.idealDeadlineOn)}</strong></div><div><span>Prazo fatal</span><strong>{formatCalendarPublicationDate(event.criticalDeadlineOn)}</strong></div></div></section>}
        {isPublication && <p className="calendar-deadline-spacing-note">A meta ideal é calculada pelo menos 5 dias úteis antes do prazo fatal.</p>}
        {missingDeadline && <section className="calendar-event-detail-block calendar-event-missing-deadline" role="alert"><span>Prazo não informado</span><p>A publicação não trouxe um prazo identificável. O advogado deve conferir o teor oficial e agir rapidamente; não há data fatal segura para marcar.</p></section>}
        {isPublication && <section className={`calendar-event-action-card${missingDeadline ? " is-missing" : ""}`}><div className="calendar-event-action-icon">{missingDeadline ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}</div><div><span>Próxima ação recomendada</span><strong>{nextActionTitle}</strong><p>{nextActionDescription}</p></div></section>}
        {taskNotice && <div className="calendar-event-inline-notice" role="status">{taskNotice}</div>}
        {editing && <form className="calendar-event-edit" onSubmit={(formEvent) => void saveChanges(formEvent)}>
          <div className="calendar-event-section-heading"><Pencil size={15} /><strong>Editar sugestão de prazo</strong></div>
          <label>Título do evento<input value={editTitle} onChange={(inputEvent) => setEditTitle(inputEvent.target.value)} required maxLength={240} /></label>
          <label>Data sugerida<input type="date" value={editDate} onChange={(inputEvent) => setEditDate(inputEvent.target.value)} required /></label>
          <label>Observação<textarea value={editDescription} onChange={(inputEvent) => setEditDescription(inputEvent.target.value)} rows={4} maxLength={4000} /></label>
          <div className="calendar-event-form-actions"><button type="button" className="outline" onClick={() => setEditing(false)}>Cancelar</button><button className="primary" disabled={saving}>{saving ? "Salvando..." : "Salvar alterações"}</button></div>
        </form>}
        <div className="calendar-event-info-grid">
          <div><span>O que é</span><strong>{event.classification ?? event.communicationType ?? (isSuggestion ? calendarDeadlineLabel(event.deadlineKind) : "Compromisso")}</strong><small>{event.communicationType ?? "Ato processual"}</small></div>
          <div><span>Status</span><strong>{status}</strong><small>{event.suggestionStatus === "pending" ? "Aguardando conferência jurídica" : "Registro da agenda"}</small></div>
          <div><span>Data do evento</span><strong>{new Date(event.startsAt).toLocaleDateString("pt-BR")}</strong><small>{event.allDay ? "Dia inteiro" : `${new Date(event.startsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · Manaus (AMT)`}</small></div>
          <div><span>Datas da intimação</span><strong>Disponibilização: {event.availableOn ? new Date(`${event.availableOn}T12:00:00`).toLocaleDateString("pt-BR") : "não informada"}</strong><small>Publicação: {event.publishedOn ? new Date(`${event.publishedOn}T12:00:00`).toLocaleDateString("pt-BR") : "não informada"}</small><small>Início da contagem: {formatCalendarPublicationDate(event.startDeadlineOn)}</small></div>
        </div>
        {!isSuggestion && <section className="calendar-event-detail-block calendar-event-assignee-block">
          <span>Responsável pelo compromisso</span>
          {editingAssignee ? <div className="calendar-event-assignee-edit">
            <select value={assigneeDraft} onChange={(inputEvent) => setAssigneeDraft(inputEvent.target.value)}>
              <option value="">Sem responsável</option>
              {attendants.map((attendant) => <option key={attendant.id} value={attendant.id}>{attendant.name}</option>)}
            </select>
            <div className="calendar-event-form-actions">
              <button type="button" className="outline" onClick={() => { setEditingAssignee(false); setAssigneeDraft(event.responsibleId ?? ""); }}>Cancelar</button>
              <button type="button" className="primary" disabled={savingAssignee} onClick={() => void saveAssignee()}>{savingAssignee ? "Salvando..." : "Salvar"}</button>
            </div>
          </div> : <div className="calendar-event-assignee-display">
            <strong>{event.responsibleName ?? "Não definido"}</strong>
            {onUpdateAssignee && <button type="button" className="outline" onClick={() => setEditingAssignee(true)}><Pencil size={14} /> Trocar</button>}
          </div>}
          {assigneeNotice && <p className="calendar-event-inline-notice" role="alert">{assigneeNotice}</p>}
        </section>}
        {isPublication && <section className="calendar-event-context-card"><div className="calendar-event-context-heading"><div><span>Contexto da intimação</span><strong>Informações essenciais para conferência</strong></div><span className="calendar-event-context-source">DJEN / CNJ</span></div><div className="calendar-event-context-grid"><div><span>Processo</span><strong>{event.cnjNumber ?? event.processTitle ?? "Não identificado"}</strong></div><div><span>Tribunal / órgão</span><strong>{tribunalLabel}</strong></div><div><span>Comunicação</span><strong>{event.communicationType ?? "Não informada"}</strong></div><div><span>Responsável</span><strong>{responsibleLabel}</strong></div></div></section>}
        {isPublication && <section className="calendar-event-parties-card"><div className="calendar-event-parties-heading"><div><span>Partes envolvidas</span><strong>Participantes vinculados ao processo ou à publicação</strong></div><span className="calendar-event-parties-count">{processParties.length} {processParties.length === 1 ? "parte" : "partes"}</span></div>{processParties.length ? <div className="calendar-event-party-list">{processParties.map((party, index) => <div className="calendar-event-party-row" key={party.id ?? `${party.role ?? "parte"}-${party.name}-${index}`}><div className="calendar-event-party-avatar" aria-hidden="true">{party.name.charAt(0).toUpperCase()}</div><div><strong>{party.name}</strong><span>{party.role ? calendarPartyLabels[party.role] ?? party.role : "Parte do processo"}</span></div>{(party.document || party.email || party.phone) && <small>{[party.document, party.email, party.phone].filter(Boolean).join(" · ")}</small>}</div>)}</div> : <p className="calendar-event-parties-empty">A publicação não trouxe partes identificáveis e ainda não há partes cadastradas no processo vinculado. Confira o processo e cadastre os participantes para exibi-los aqui.</p>}</section>}
        {event.relatedTaskCount ? <section className="calendar-event-detail-block calendar-event-task-summary"><span>Tarefas vinculadas a esta intimação</span><p>{event.relatedTaskCount} {event.relatedTaskCount === 1 ? "tarefa foi" : "tarefas foram"} agrupada{event.relatedTaskCount === 1 ? "" : "s"} neste mesmo cartão, sem apagar nem substituir os registros.</p>{event.relatedTaskSummaries?.map((task) => <small key={task.id}>{task.title}{task.dueAt ? ` · ${new Date(task.dueAt).toLocaleDateString("pt-BR")}` : ""}{task.assigneeName ? ` · ${task.assigneeName}` : ""}</small>)}</section> : null}
        {isSuggestion && <section className="calendar-event-detail-block calendar-event-suggestion-note"><span>Conferência jurídica</span><p>A data marcada neste cartão é o prazo fatal operacional. A meta ideal é apenas uma referência anterior. Confirme o prazo para criar o evento definitivo na agenda institucional.</p></section>}
        {isPublication && <section className="calendar-event-detail-block calendar-event-publication-block"><span>Sobre a intimação</span><strong className="calendar-event-subject">{subject}</strong>{summary.whatHappened && <><small>O que aconteceu</small><p>{summary.whatHappened}</p></>}{summary.determination && <><small>O que foi determinado</small><p>{summary.determination}</p></>}{(summary.suggestedAction ?? event.suggestedAction) && <><small>Providência sugerida</small><p>{summary.suggestedAction ?? event.suggestedAction}</p></>}</section>}
        {isPublication && summary.risk && <section className="calendar-event-detail-block calendar-event-risk-block"><span>Risco / ponto de atenção</span><p>{summary.risk}</p></section>}
        {event.description && <section className="calendar-event-detail-block"><span>Observação do prazo</span><p>{event.description}</p></section>}
        {isPublication && <section className="calendar-event-detail-block calendar-event-process-block"><span>Processo vinculado</span><p>{event.cnjNumber ?? event.processTitle ?? "Processo não identificado"}</p>{event.processTitle && event.cnjNumber && <small>{event.processTitle}</small>}{event.tribunal && <small>{event.tribunal}{event.courtBody ? ` · ${event.courtBody}` : ""}</small>}</section>}
        {(event.lawyerNames || event.assignedUserName) && <section className="calendar-event-detail-block"><span>Responsáveis</span><p>{event.lawyerNames ?? event.assignedUserName}</p>{event.assignedUserName && event.lawyerNames && <small>Responsável interno: {event.assignedUserName}</small>}</section>}
        {isPublication && <section className="calendar-event-source-block"><div><FileText size={15} /><strong>Publicação original</strong></div>{event.officialUrl && <a href={event.officialUrl} target="_blank" rel="noreferrer">Abrir fonte oficial</a>}{event.originalText && <details><summary>Ver teor integral</summary><pre>{event.originalText}</pre></details>}</section>}
        {isPublication && <section className="calendar-event-task-block"><div className="calendar-event-section-heading"><ListTodo size={15} /><div><strong>Criar tarefa</strong><small>A tarefa será vinculada a esta intimação e aparecerá em Tarefas.</small></div></div>{!taskOpen ? <button className="outline calendar-event-task-trigger" onClick={() => setTaskOpen(true)}><Plus size={14} /> Nova tarefa relacionada</button> : <form className="calendar-event-task-form" onSubmit={(formEvent) => void createTask(formEvent)}><label>Título<input name="title" defaultValue={defaultTaskTitle} required /></label><label>Responsável<select name="assigneeId" defaultValue={event.assignedUserId ?? ""}><option value="">Sem responsável</option>{attendants.map((attendant) => <option key={attendant.id} value={attendant.id}>{attendant.name}</option>)}</select></label><label>Prioridade<select name="priority" defaultValue="normal"><option value="low">Baixa</option><option value="normal">Normal</option><option value="high">Alta</option><option value="urgent">Urgente</option></select></label><label>Prazo da tarefa<input name="dueOn" type="date" defaultValue={calendarDateInput(event.startsAt)} /></label><label className="calendar-event-form-wide">Descrição<textarea name="description" defaultValue={defaultTaskDescription} rows={3} /></label><div className="calendar-event-form-actions"><button type="button" className="outline" onClick={() => setTaskOpen(false)}>Cancelar</button><button className="primary" disabled={taskBusy}>{taskBusy ? "Criando..." : "Criar tarefa"}</button></div></form>}</section>}
        <section className="calendar-event-detail-block"><span>Registro</span><small>{isSuggestion ? "Gerado a partir da Central de Intimações." : `Criado em: ${new Date(event.createdAt).toLocaleString("pt-BR")}`}</small><small>Atualizado em: {new Date(event.updatedAt).toLocaleString("pt-BR")}</small></section>
      </div>
    </section>
  </div>;
}

function formatCalendarEventDate(event: CalendarEvent): string {
  const date = new Date(event.startsAt).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
  if (event.allDay) return date;
  return `${date} · ${new Date(event.startsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

const taskStatusLabels: Record<TaskStatus, string> = { todo: "A fazer", in_progress: "Em andamento", done: "Concluída", cancelled: "Cancelada" };
const taskPriorityLabels: Record<TaskPriority, string> = { low: "Baixa", normal: "Normal", high: "Alta", urgent: "Urgente" };
const taskStatuses: TaskStatus[] = ["todo", "in_progress", "done", "cancelled"];
const taskStatusIcons: Record<TaskStatus, typeof ListTodo> = { todo: ListTodo, in_progress: RefreshCw, done: CheckCircle2, cancelled: XCircle };
function isTaskOverdue(task: Task): boolean {
  return Boolean(task.dueAt) && new Date(task.dueAt!).getTime() < Date.now() && task.status !== "done" && task.status !== "cancelled";
}
type TaskPagination = { page: number; limit: number; total: number; pages: number };
type TaskColumn = { tasks: Task[]; pagination: TaskPagination };
const emptyTaskColumns = (): Record<TaskStatus, TaskColumn> => Object.fromEntries(taskStatuses.map((status) => [status, { tasks: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 } }])) as unknown as Record<TaskStatus, TaskColumn>;

function TasksPageLegacy({ contacts, conversations, currentUser }: { contacts: Contact[]; conversations: Conversation[]; currentUser: User }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [attendants, setAttendants] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [taskResult, attendantResult] = await Promise.all([
        api<{ tasks: Task[] }>("/api/tasks"),
        api<{ attendants: Array<{ id: string; name: string }> }>(currentUser.permissions.chat ? "/api/chat/attendants" : "/api/leads/attendants"),
      ]);
      setTasks(taskResult.tasks); setAttendants(attendantResult.attendants);
    } finally { setLoading(false); }
  }, [currentUser.permissions.chat]);
  useEffect(() => { void load().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar as tarefas.", tone: "error" })); }, [load]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice(null);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try { await api("/api/tasks", { method: "POST", body: JSON.stringify(Object.fromEntries(form.entries())) }); formElement.reset(); await load(); setNotice({ message: "Demanda encaminhada para a equipe.", tone: "success" }); }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível criar a tarefa.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function updateStatus(task: Task, status: TaskStatus) { try { await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ status }) }); await load(); } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível atualizar a tarefa.", tone: "error" }); } }
  async function remove(task: Task) { if (!window.confirm(`Excluir a tarefa “${task.title}”?`)) return; try { await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "DELETE" }); await load(); } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível excluir a tarefa.", tone: "error" }); } }
  return <section className="page planning-page"><header className="planning-hero"><div><span className="eyebrow">Operação da equipe</span><h1>Tarefas e demandas</h1><p>Encaminhe pendências diretamente para um responsável, lead ou conversa.</p></div><div className="planning-actions"><button className="outline" onClick={() => void load()}>Atualizar</button></div></header>{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}<form className="card task-form" onSubmit={create}><div className="planning-form-heading"><ListTodo size={20} /><div><strong>Nova demanda</strong><small>Use o vínculo para manter a tarefa no contexto do atendimento.</small></div></div><div className="planning-form-grid"><label>Título<input name="title" required placeholder="Ex.: Conferir contrato e retornar ao cliente" /></label><label>Responsável<select name="assigneeId" defaultValue={currentUser.id}><option value="">Sem responsável</option>{attendants.map((attendant) => <option key={attendant.id} value={attendant.id}>{attendant.name}</option>)}</select></label><label>Prioridade<select name="priority" defaultValue="normal">{Object.entries(taskPriorityLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label>Prazo<input name="dueAt" type="datetime-local" /></label><label>Cliente<select name="contactId"><option value="">Sem vínculo</option>{contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name ?? contact.phone}</option>)}</select></label><label>Conversa/Lead<select name="conversationId"><option value="">Sem vínculo</option>{conversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.name}</option>)}</select></label><label className="planning-form-wide">Descrição<textarea name="description" placeholder="Detalhes da demanda" /></label></div><div className="form-actions"><button className="primary" disabled={busy}>{busy ? "Encaminhando..." : "Criar tarefa"}</button></div></form><div className="task-board">{loading ? <div className="card empty"><LoaderCircle className="spin" size={18} /> Carregando tarefas...</div> : tasks.length === 0 ? <div className="card"><Empty text="Nenhuma tarefa cadastrada." /></div> : (Object.keys(taskStatusLabels) as TaskStatus[]).map((status) => <section className="task-column" key={status}><header><h2>{taskStatusLabels[status]}</h2><span>{tasks.filter((task) => task.status === status).length}</span></header>{tasks.filter((task) => task.status === status).map((task) => <article className={`card task-card priority-${task.priority}`} key={task.id}><div className="task-card-top"><span>{taskPriorityLabels[task.priority]}</span><button title="Excluir tarefa" onClick={() => void remove(task)}><Trash2 size={14} /></button></div><strong>{task.title}</strong>{task.description && <p>{task.description}</p>}<small>{task.contactName ? `${task.contactName} · ${task.contactPhone ?? "Telefone indisponível"}` : task.contactPhone ?? (task.conversationId ? "Conversa vinculada" : "Sem vínculo")}</small><footer><span>{task.assigneeName ?? "Sem responsável"}</span>{task.dueAt && <time>{localDateTime(task.dueAt)}</time>}</footer><div className="task-card-actions">{status !== "todo" && <button onClick={() => void updateStatus(task, "todo")}>A fazer</button>}{status !== "in_progress" && <button onClick={() => void updateStatus(task, "in_progress")}>Em andamento</button>}{status !== "done" && <button onClick={() => void updateStatus(task, "done")}><CheckCircle2 size={13} /> Concluir</button>}</div></article>)}</section>)}</div></section>;
}

void TasksPageLegacy;

function TasksPage({ contacts, conversations, currentUser }: { contacts: Contact[]; conversations: Conversation[]; currentUser: User }) {
  const [columns, setColumns] = useState<Record<TaskStatus, TaskColumn>>(emptyTaskColumns);
  const [attendants, setAttendants] = useState<Array<{ id: string; name: string }>>([]);
  const [processes, setProcesses] = useState<TaskProcessOption[]>([]);
  const [columnPages, setColumnPages] = useState<Record<TaskStatus, number>>({ todo: 1, in_progress: 1, done: 1, cancelled: 1 });
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [taskSearch, setTaskSearch] = useState("");
  const [appliedTaskSearch, setAppliedTaskSearch] = useState("");
  const [processFilter, setProcessFilter] = useState("");
  const [dateField, setDateField] = useState<"due" | "created" | "completed">("due");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [taskEditBusy, setTaskEditBusy] = useState(false);
  const [formResetKey, setFormResetKey] = useState(0);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const taskSubmissionKey = useRef<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [taskResults, attendantResult, processResult] = await Promise.all([
        Promise.all(taskStatuses.map(async (status) => {
          const params = new URLSearchParams({ status, page: String(columnPages[status]), limit: "50" });
          if (assigneeFilter) params.set("assigneeId", assigneeFilter);
          if (appliedTaskSearch) params.set("q", appliedTaskSearch);
          if (processFilter) params.set("processId", processFilter);
          if (dateFrom || dateTo) { params.set("dateField", dateField); if (dateFrom) params.set("dateFrom", dateFrom); if (dateTo) params.set("dateTo", dateTo); }
          const result = await api<{ tasks: Task[]; pagination: TaskPagination }>(`/api/tasks?${params.toString()}`);
          return [status, result] as const;
        })),
        api<{ attendants: Array<{ id: string; name: string }> }>(currentUser.permissions.chat ? "/api/chat/attendants" : "/api/leads/attendants"),
        api<{ processes: TaskProcessOption[] }>("/api/tasks/process-options?limit=50").catch(() => ({ processes: [] })),
      ]);
      const nextColumns = emptyTaskColumns();
      for (const [status, result] of taskResults) nextColumns[status] = result;
      setColumns(nextColumns);
      setAttendants(attendantResult.attendants);
      setProcesses(Array.isArray(processResult.processes) ? processResult.processes : []);
    } finally { setLoading(false); }
  }, [columnPages, assigneeFilter, appliedTaskSearch, processFilter, dateField, dateFrom, dateTo, currentUser.permissions.chat]);
  useEffect(() => { void load().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar as tarefas.", tone: "error" })); }, [load]);
  async function saveTaskEdit(requested: Record<string, string | null>) {
    if (!editingTask) return;
    const changes = await gateTaskCompletion(editingTask, requested);
    if (!changes) return;
    setTaskEditBusy(true);
    try {
      if (hasChanges(changes)) await api(`/api/tasks/${encodeURIComponent(editingTask.id)}`, { method: "PATCH", body: JSON.stringify(changes) });
      setEditingTask(null);
      window.dispatchEvent(new Event("karrer:tasks-updated"));
      await load();
      setNotice({ message: "Tarefa atualizada.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível atualizar a tarefa.", tone: "error" }); }
    finally { setTaskEditBusy(false); }
  }
  async function removeEditingTask() {
    if (!editingTask) return;
    setEditingTask(null);
    await remove(editingTask);
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice(null);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const idempotencyKey = taskSubmissionKey.current ?? crypto.randomUUID();
    taskSubmissionKey.current = idempotencyKey;
    try { await api("/api/tasks", { method: "POST", body: JSON.stringify({ ...Object.fromEntries(form.entries()), idempotencyKey }) }); taskSubmissionKey.current = null; window.dispatchEvent(new Event("karrer:tasks-updated")); formElement.reset(); setFormResetKey((value) => value + 1); if (columnPages.todo === 1) await load(); else setColumnPages((current) => ({ ...current, todo: 1 })); setNotice({ message: "Demanda encaminhada para a equipe.", tone: "success" }); }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível criar a tarefa.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function updateStatus(task: Task, status: TaskStatus) {
    try {
      const changes = await gateTaskCompletion(task, { status });
      if (!changes) return;
      if (hasChanges(changes)) await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify(changes) });
      const sourcePage = columnPages[task.status];
      const sourceColumn = columns[task.status];
      const nextPages = { ...columnPages, [task.status]: sourcePage > 1 && sourceColumn.tasks.length === 1 ? sourcePage - 1 : sourcePage, [status]: 1 };
      const changedPage = taskStatuses.some((item) => nextPages[item] !== columnPages[item]);
      setColumnPages(nextPages);
      if (!changedPage) await load();
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível atualizar a tarefa.", tone: "error" }); }
  }
  async function remove(task: Task) {
    if (!window.confirm(`Excluir a tarefa “${task.title}”?`)) return;
    try {
      await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "DELETE" });
      const sourcePage = columnPages[task.status];
      const sourceColumn = columns[task.status];
      const nextPage = sourcePage > 1 && sourceColumn.tasks.length === 1 ? sourcePage - 1 : sourcePage;
      if (nextPage !== sourcePage) setColumnPages((current) => ({ ...current, [task.status]: nextPage })); else await load();
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível excluir a tarefa.", tone: "error" }); }
  }
  const taskProgress = (status: TaskStatus) => status === "todo" ? 15 : status === "in_progress" ? 55 : 100;
  function resetTaskPages() {
    setColumnPages({ todo: 1, in_progress: 1, done: 1, cancelled: 1 });
  }
  function submitTaskSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedTaskSearch(taskSearch.trim());
    resetTaskPages();
  }
  function changeAssigneeFilter(value: string) {
    setAssigneeFilter(value);
    resetTaskPages();
  }
  function changeProcessFilter(value: string) {
    setProcessFilter(value);
    resetTaskPages();
  }
  function clearTaskFilters() {
    setTaskSearch("");
    setAppliedTaskSearch("");
    setAssigneeFilter("");
    setProcessFilter("");
    setDateFrom("");
    setDateTo("");
    resetTaskPages();
  }
  function changeDateRange(from: string, to: string) {
    setDateFrom(from);
    setDateTo(to);
    resetTaskPages();
  }
  function quickDateRange(kind: "today" | "week" | "month") {
    // Dias no fuso de Manaus (UTC-4).
    const today = new Date(Date.now() - 4 * 3_600_000);
    const iso = (date: Date) => date.toISOString().slice(0, 10);
    if (kind === "today") return changeDateRange(iso(today), iso(today));
    if (kind === "week") {
      const monday = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * 86_400_000);
      return changeDateRange(iso(monday), iso(new Date(monday.getTime() + 6 * 86_400_000)));
    }
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    changeDateRange(iso(first), iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0))));
  }
  return <section className="page planning-page"><header className="planning-hero task-hero"><div className="task-hero-main"><span className="task-hero-icon"><ListTodo size={26} /></span><div><span className="eyebrow">Operação da equipe</span><h1>Tarefas e demandas</h1><p>Encaminhe pendências diretamente para um responsável, lead ou conversa.</p><div className="task-hero-stats" aria-label="Resumo das tarefas"><span className="task-stat todo"><i /><b>{columns.todo.pagination.total}</b> A fazer</span><span className="task-stat doing"><i /><b>{columns.in_progress.pagination.total}</b> Em andamento</span><span className="task-stat done"><i /><b>{columns.done.pagination.total}</b> Concluídas</span><span className="task-stat cancelled"><i /><b>{columns.cancelled.pagination.total}</b> Canceladas</span></div></div></div><div className="planning-actions"><label className="calendar-user-filter"><UserCheck size={13} /><select value={assigneeFilter} onChange={(event) => changeAssigneeFilter(event.target.value)} aria-label="Filtrar por usuário"><option value="">Todos os usuários</option>{attendants.map((attendant) => <option key={attendant.id} value={attendant.id}>{attendant.name}</option>)}</select></label><button className="outline" onClick={() => void load()}>Atualizar</button></div></header>{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}<div className="task-filters"><form className="task-search" onSubmit={submitTaskSearch}><Search size={15} /><input value={taskSearch} onChange={(event) => setTaskSearch(event.target.value)} placeholder="Buscar tarefa, descrição, código, CNJ ou título do processo" /><button type="submit" className="outline">Buscar</button></form><TaskProcessFilter processes={processes} value={processFilter} onChange={changeProcessFilter} />{(taskSearch || appliedTaskSearch || assigneeFilter || processFilter || dateFrom || dateTo) && <button type="button" className="outline task-filter-clear" onClick={clearTaskFilters}>Limpar filtros</button>}</div><form className="card task-form" onSubmit={create}><div className="planning-form-heading"><ListTodo size={20} /><div><strong>Nova demanda</strong><small>Use o vínculo para manter a tarefa no contexto do atendimento.</small></div></div><FormSection icon={<ListTodo size={18} />} title="Detalhes da tarefa"><div className="planning-form-grid"><label className="planning-form-wide">Título<input name="title" required placeholder="Ex.: Conferir contrato e retornar ao cliente" /></label><label>Responsável<select name="assigneeId" defaultValue={currentUser.id}><option value="">Sem responsável</option>{attendants.map((attendant) => <option key={attendant.id} value={attendant.id}>{attendant.name}</option>)}</select></label><label>Prioridade<select name="priority" defaultValue="normal">{Object.entries(taskPriorityLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label>Prazo<input name="dueAt" type="datetime-local" /></label></div></FormSection><FormSection icon={<Users size={18} />} title="Vínculos" subtitle="Opcional — mantém a tarefa no contexto do cliente, conversa ou processo."><div className="planning-form-grid"><label>Cliente<LinkAutocompleteField key={formResetKey} name="contactId" items={contacts} getId={(contact) => contact.id} getLabel={(contact) => contact.name ?? contact.phone} getSubLabel={(contact) => contact.name ? contact.phone : null} matchText={(contact) => `${contact.name ?? ""} ${contact.phone}`} placeholder="Nome ou telefone do cliente" /></label><label>Conversa/Lead<LinkAutocompleteField key={formResetKey} name="conversationId" items={conversations} getId={(conversation) => conversation.id} getLabel={(conversation) => conversation.name} getSubLabel={(conversation) => conversation.phone} matchText={(conversation) => `${conversation.name} ${conversation.phone}`} placeholder="Nome ou telefone da conversa" /></label><ProcessAutocompleteField key={formResetKey} name="processId" processes={processes} /></div></FormSection><FormSection icon={<FileText size={18} />} title="Observações"><div className="planning-form-grid"><label className="planning-form-wide">Link (pasta, documento etc.) — opcional<input name="linkUrl" type="url" placeholder="https://drive.google.com/..." /></label><label className="planning-form-wide">Descrição<textarea name="description" placeholder="Detalhes da demanda" /></label></div></FormSection><div className="form-actions"><button className="primary" disabled={busy}>{busy ? "Encaminhando..." : "Criar tarefa"}</button></div></form><section className="card task-date-card" aria-label="Filtro de tarefas por data"><div className="task-date-card-head"><span className="task-date-card-icon"><CalendarDays size={18} /></span><div><strong>Filtrar tarefas por data</strong><small>As colunas abaixo mostram só as tarefas do período escolhido.</small></div>{(dateFrom || dateTo) && <span className="task-date-active">Filtro ativo</span>}</div><div className="task-date-filter" role="group" aria-label="Filtrar por data"><select value={dateField} onChange={(event) => { setDateField(event.target.value as "due" | "created" | "completed"); resetTaskPages(); }} aria-label="Data a filtrar"><option value="due">Prazo</option><option value="created">Criação</option><option value="completed">Conclusão</option></select><label>De<input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => changeDateRange(event.target.value, dateTo)} /></label><label>Até<input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => changeDateRange(dateFrom, event.target.value)} /></label><button type="button" className="outline" onClick={() => quickDateRange("today")}>Hoje</button><button type="button" className="outline" onClick={() => quickDateRange("week")}>Esta semana</button><button type="button" className="outline" onClick={() => quickDateRange("month")}>Este mês</button>{(dateFrom || dateTo) && <button type="button" className="outline task-date-clear" onClick={() => changeDateRange("", "")}>Limpar datas</button>}</div></section><div className="task-board">{loading ? <div className="card empty"><LoaderCircle className="spin" size={18} /> Carregando tarefas...</div> : taskStatuses.map((status) => { const column = columns[status]; const columnTasks = column.tasks; const StatusIcon = taskStatusIcons[status]; return <section className={`task-column task-column-${status}`} key={status}><header><h2><StatusIcon size={14} /> {taskStatusLabels[status]}</h2><span>{column.pagination.total}</span></header>{columnTasks.length === 0 ? <Empty text="Nenhuma tarefa nesta etapa." /> : columnTasks.map((task) => { const overdue = isTaskOverdue(task); return <article className={`card task-card task-status-${status} priority-${task.priority}${overdue ? " overdue" : ""}${task.isCriminal ? " criminal" : ""}${task.status === "done" ? " status-done" : ""}${task.creationSource === "controladoria" ? " task-from-controladoria" : ""}`} key={task.id} onClick={() => setEditingTask(task)}><div className="task-card-top"><span className="task-priority-pill">{taskPriorityLabels[task.priority]}</span><button title="Excluir tarefa" onClick={(event) => { event.stopPropagation(); void remove(task); }}><Trash2 size={14} /></button></div><strong>{task.title}</strong><div className="task-progress" aria-label={`Progresso: ${taskProgress(task.status)}%`}><span style={{ width: `${taskProgress(task.status)}%` }} /></div>{task.description && <p>{task.description}</p>}<div className="task-card-badges">{task.creationSource === "controladoria" && <span className="task-controladoria-badge"><Scale size={11} /> Controladoria · revisar</span>}{task.publicationId && <span className={`task-publication-badge${task.isCriminal ? " criminal" : ""}`}>{task.isCriminal ? <AlertTriangle size={11} /> : <Gavel size={11} />} {task.isCriminal ? "Criminal" : "Intimação"}{task.publicationCnj ? ` · ${task.publicationCnj}` : ""}</span>}{task.processId && <span className="task-process-badge"><BriefcaseBusiness size={11} /> {task.processInternalCode ?? task.processTitle ?? "Processo vinculado"}</span>}{task.linkUrl && <a className="task-link-badge" href={task.linkUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()} title={task.linkUrl}><Folder size={11} /> Abrir link</a>}</div><small>{task.contactName ? `${task.contactName} · ${task.contactPhone ?? "Telefone indisponível"}` : task.contactPhone ?? (task.conversationId ? "Conversa vinculada" : "Sem vínculo")}</small><footer><span className="task-card-assignee"><UserCheck size={11} /> {task.assigneeName ?? "Sem responsável"}</span>{task.createdByName && task.createdByName !== task.assigneeName && <span className="task-card-creator">Criada por {task.createdByName}</span>}{task.dueAt && <time className={overdue ? "overdue" : ""}><Clock3 size={11} /> {overdue ? "Atrasada · " : ""}{localDateTime(task.dueAt)}</time>}</footer><div className="task-card-actions">{status !== "todo" && <button onClick={(event) => { event.stopPropagation(); void updateStatus(task, "todo"); }}>A fazer</button>}{status !== "in_progress" && <button onClick={(event) => { event.stopPropagation(); void updateStatus(task, "in_progress"); }}>Em andamento</button>}{status !== "done" && <button onClick={(event) => { event.stopPropagation(); void updateStatus(task, "done"); }}><CheckCircle2 size={13} /> Concluir</button>}</div></article>; })}{column.pagination.pages > 1 && <nav className="task-pagination" aria-label={`Paginação de ${taskStatusLabels[status]}`}><span>Página {column.pagination.page} de {column.pagination.pages}</span><div><button type="button" className="outline" disabled={column.pagination.page <= 1} onClick={() => setColumnPages((current) => ({ ...current, [status]: current[status] - 1 }))}>Anterior</button><button type="button" className="outline" disabled={column.pagination.page >= column.pagination.pages} onClick={() => setColumnPages((current) => ({ ...current, [status]: current[status] + 1 }))}>Próxima</button></div></nav>}</section>; })}</div>{editingTask && <TaskEditModal task={editingTask} attendants={attendants} processes={processes} busy={taskEditBusy} onClose={() => setEditingTask(null)} onSave={(changes) => void saveTaskEdit(changes)} onDelete={() => void removeEditingTask()} />}</section>;
}

function formatDocumentSize(size: number | null): string {
  if (!size || size < 1) return "Tamanho indisponível";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1).replace(".", ",")} KB`;
  return `${(size / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

const DRIVE_SYNC_STORAGE_KEY = "karrer-drive-sync-event";
const DRIVE_MOVE_MIME = "application/x-karrer-drive-item";

type DriveMovePayload = { fileId: string; name: string; previousParentId: string };

function readDriveMovePayload(dataTransfer: DataTransfer): DriveMovePayload | null {
  const raw = dataTransfer.getData(DRIVE_MOVE_MIME);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<DriveMovePayload>;
    if (typeof value.fileId !== "string" || typeof value.name !== "string") return null;
    return { fileId: value.fileId, name: value.name, previousParentId: typeof value.previousParentId === "string" ? value.previousParentId : "root" };
  } catch { return null; }
}

function publishDriveChange() {
  try { window.localStorage.setItem(DRIVE_SYNC_STORAGE_KEY, String(Date.now())); } catch { /* armazenamento local pode estar bloqueado */ }
}

function countTopLevelFolders(dataTransfer: DataTransfer): number {
  const entries = [...dataTransfer.items]
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));
  if (entries.length > 0) {
    const folders = entries.filter((entry) => entry.isDirectory).length;
    // O mesmo dropzone tambem aceita documentos avulsos para a pasta atual.
    return folders || (entries.some((entry) => entry.isFile) ? 1 : 0);
  }

  // Firefox and alguns fluxos de arraste do Windows não expõem
  // webkitGetAsEntry. Quando há caminho relativo, preservamos as pastas de
  // topo; sem ele, tratamos a seleção como uma pasta implícita para ainda
  // permitir o envio dos arquivos para a localização atual do Drive.
  const topLevelPaths = new Set(
    [...dataTransfer.files]
      .map((file) => file.webkitRelativePath.replace(/\\/g, "/").split("/").filter(Boolean)[0])
      .filter(Boolean),
  );
  return topLevelPaths.size > 0 ? topLevelPaths.size : dataTransfer.files.length > 0 ? 1 : 0;
}

function readDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function walkDriveEntry(entry: FileSystemEntry, path: string): Promise<DroppedEntry[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    return [{ relativePath: path ? `${path}/${entry.name}` : entry.name, file }];
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children: FileSystemEntry[] = [];
    for (;;) {
      const batch = await readDirectoryEntries(reader);
      if (batch.length === 0) break;
      children.push(...batch);
    }
    const nextPath = path ? `${path}/${entry.name}` : entry.name;
    const nested = await Promise.all(children.map((child) => walkDriveEntry(child, nextPath)));
    return [{ relativePath: nextPath }, ...nested.flat()];
  }
  return [];
}

async function readDroppedEntries(dataTransfer: DataTransfer): Promise<DroppedEntry[]> {
  const topLevelEntries = [...dataTransfer.items].map((item) => item.webkitGetAsEntry?.()).filter((entry): entry is FileSystemEntry => Boolean(entry));
  if (topLevelEntries.length > 0) {
    const lists = await Promise.all(topLevelEntries.map((entry) => walkDriveEntry(entry, "")));
    return lists.flat();
  }

  // Fallback para navegadores/drag-and-drop providers que só entregam os
  // arquivos. O webkitRelativePath mantém a estrutura quando disponível.
  return [...dataTransfer.files].map((file) => ({
    relativePath: file.webkitRelativePath.replace(/\\/g, "/") || file.name,
    file,
  }));
}

function DrivePanel({ contacts, googleDrive, onBack }: { contacts: Contact[]; googleDrive: boolean; onBack: () => void }) {
  const [files, setFiles] = useState<DriveBrowserFile[]>([]);
  const [parentId, setParentId] = useState("root");
  const [folderTrail, setFolderTrail] = useState<Array<{ id: string; name: string }>>([{ id: "root", name: "Meu Drive" }]);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [allFiles, setAllFiles] = useState(false);
  const [sort, setSort] = useState("name_asc");
  const [typeFilter, setTypeFilter] = useState<"all" | "folder" | "file">("all");
  const [contactId, setContactId] = useState("");
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageTokenHistory, setPageTokenHistory] = useState<Array<string | null>>([null]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [preview, setPreview] = useState<DrivePreview | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState("");
  const [folderUploadBusy, setFolderUploadBusy] = useState(false);
  const [folderUploadProgress, setFolderUploadProgress] = useState("");
  const [folderDragActive, setFolderDragActive] = useState(false);
  const loadRequestRef = useRef(0);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const driveAuth = params.get("driveAuth");
    if (!driveAuth) return;
    setNotice(driveAuth === "connected"
      ? { message: "Google Drive reconectado com sucesso.", tone: "success" }
      : { message: params.get("driveAuthMessage") || "Não foi possível reconectar o Google Drive.", tone: "error" });
    params.delete("driveAuth");
    params.delete("driveAuthMessage");
    const query = params.toString();
    window.history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}`);
  }, []);
  const load = useCallback(async (token: string | null) => {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ parentId, sort, ...(typeFilter !== "all" ? { type: typeFilter } : {}), ...(appliedSearch ? { search: appliedSearch } : {}), ...(allFiles ? { all: "1" } : {}) });
      if (token) params.set("pageToken", token);
      const result = await api<{ files: DriveBrowserFile[]; nextPageToken: string | null }>(`/api/drive/files?${params}`);
      // Uma atualização em tempo real pode chegar enquanto outra ainda está
      // em andamento. Só a resposta mais recente pode substituir a lista.
      if (requestId !== loadRequestRef.current) return;
      setFiles(result.files);
      setNextPageToken(result.nextPageToken);
      // A lista voltou a carregar: o aviso de falha de conexão deixa de valer.
      setNotice((current) => current?.message === NETWORK_ERROR ? null : current);
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [allFiles, appliedSearch, parentId, sort, typeFilter]);
  const reloadCurrentPage = useCallback(() => load(pageTokenHistory[pageIndex] ?? null), [load, pageTokenHistory, pageIndex]);
  useEffect(() => {
    setPageIndex(0);
    setPageTokenHistory([null]);
    void load(null).catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar o Drive.", tone: "error" }));
  }, [load]);
  function goNextPage() {
    if (!nextPageToken) return;
    const targetIndex = pageIndex + 1;
    setPageTokenHistory((current) => { const next = [...current]; next[targetIndex] = nextPageToken; return next; });
    setPageIndex(targetIndex);
    void load(nextPageToken).catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar a próxima página.", tone: "error" }));
  }
  function goPreviousPage() {
    if (pageIndex === 0) return;
    const targetIndex = pageIndex - 1;
    setPageIndex(targetIndex);
    void load(pageTokenHistory[targetIndex] ?? null).catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar a página anterior.", tone: "error" }));
  }
  useEffect(() => {
    const onDriveChange = (event: StorageEvent) => {
      if (event.key !== DRIVE_SYNC_STORAGE_KEY || document.visibilityState !== "visible") return;
      void reloadCurrentPage().catch(() => undefined); // atualização automática: tenta de novo no próximo ciclo, sem aviso na tela
    };
    window.addEventListener("storage", onDriveChange);
    return () => window.removeEventListener("storage", onDriveChange);
  }, [reloadCurrentPage]);
  useEffect(() => {
    if (!googleDrive) return;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let heartbeatTimer: number | null = null;
    let awaitingPong = false;
    let stopped = false;
    const clearHeartbeat = () => {
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
      awaitingPong = false;
    };
    const refreshAfterChange = () => {
      if (document.visibilityState !== "visible") return;
      void reloadCurrentPage().catch(() => undefined); // atualização automática: tenta de novo no próximo ciclo, sem aviso na tela
    };
    const connect = () => {
      if (stopped || socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING) return;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${location.host}/api/drive/ws`);
      socket.onopen = () => {
        clearHeartbeat();
        heartbeatTimer = window.setInterval(() => {
          if (socket?.readyState !== WebSocket.OPEN) return;
          if (awaitingPong) { socket.close(4000, "heartbeat timeout"); return; }
          awaitingPong = true;
          socket.send("ping");
        }, 25_000);
      };
      socket.onmessage = (event) => {
        if (event.data === "pong") { awaitingPong = false; return; }
        try {
          const data = JSON.parse(event.data) as { type?: string };
          if (data.type === "drive.changed") refreshAfterChange();
        } catch { /* mensagens de controle sÃ£o ignoradas */ }
      };
      socket.onclose = () => {
        clearHeartbeat();
        socket = null;
        if (!stopped) reconnectTimer = window.setTimeout(connect, 1_500);
      };
    };
    const reconnectWhenVisible = () => { if (document.visibilityState === "visible") connect(); };
    connect();
    document.addEventListener("visibilitychange", reconnectWhenVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", reconnectWhenVisible);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      clearHeartbeat();
      socket?.close(1000, "drive panel closed");
    };
  }, [googleDrive, reloadCurrentPage]);
  useEffect(() => {
    if (!googleDrive) return;
    const refresh = () => {
      if (document.visibilityState !== "visible" || busy || folderUploadBusy) return;
      void reloadCurrentPage().catch(() => undefined); // atualização automática: tenta de novo no próximo ciclo, sem aviso na tela
    };
    const timer = window.setInterval(refresh, 30_000);
    return () => window.clearInterval(timer);
  }, [busy, folderUploadBusy, googleDrive, reloadCurrentPage]);
  function resetDrivePagination() {
    setPageIndex(0);
    setPageTokenHistory([null]);
    setNextPageToken(null);
  }
  function openFolder(file: DriveBrowserFile) {
    if (!file.isFolder) return;
    resetDrivePagination();
    setParentId(file.id);
    setFolderTrail((current) => [...current, { id: file.id, name: file.name }]);
    setAppliedSearch("");
    setSearch("");
  }
  function goBack() {
    resetDrivePagination();
    setParentId("root");
    setFolderTrail([{ id: "root", name: "Meu Drive" }]);
    setAppliedSearch("");
    setSearch("");
  }
  function goToFolder(index: number) {
    const folder = folderTrail[index];
    if (!folder) return;
    resetDrivePagination();
    setParentId(folder.id);
    setFolderTrail((current) => current.slice(0, index + 1));
    setAppliedSearch("");
    setSearch("");
  }
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const input = formElement.elements.namedItem("files");
    const selected = input instanceof HTMLInputElement ? [...(input.files ?? [])] : [];
    if (!selected.length) return;
    setBusy(true); setNotice(null);
    try {
      const form = new FormData(); selected.forEach((file) => form.append("files", file));
      const uploadParams = new URLSearchParams();
      if (parentId !== "root") uploadParams.set("parentId", parentId);
      if (contactId) uploadParams.set("contactId", contactId);
      const params = uploadParams.toString() ? `?${uploadParams}` : "";
      await api(`/api/drive/files${params}`, { method: "POST", body: form });
      formElement.reset(); await reloadCurrentPage(); publishDriveChange(); setNotice({ message: `${selected.length} arquivo(s) enviado(s) ao Google Drive.`, tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível enviar os arquivos.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function createFolder(name: string) {
    setFolderBusy(true); setFolderError("");
    try {
      await api("/api/drive/folders", { method: "POST", body: JSON.stringify({ name, parentId: parentId !== "root" ? parentId : undefined }) });
      await reloadCurrentPage(); publishDriveChange(); setNotice({ message: "Pasta criada no Google Drive.", tone: "success" });
      setCreatingFolder(false);
    } catch (reason) { setFolderError(reason instanceof Error ? reason.message : "Não foi possível criar a pasta."); }
    finally { setFolderBusy(false); }
  }
  async function handleFolderDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setFolderDragActive(false);
    if (!event.dataTransfer || folderUploadBusy) return;
    const targetFolderId = event.currentTarget instanceof HTMLElement ? event.currentTarget.dataset.driveFolderId : undefined;
    const movePayload = readDriveMovePayload(event.dataTransfer);
    if (targetFolderId && movePayload) {
      if (targetFolderId === movePayload.fileId) {
        setNotice({ message: "Uma pasta não pode ser movida para dentro dela mesma.", tone: "error" });
        return;
      }
      setFolderUploadBusy(true); setNotice(null); setFolderUploadProgress(`Movendo “${movePayload.name}”...`);
      try {
        await api(`/api/drive/files/${encodeURIComponent(movePayload.fileId)}`, { method: "PATCH", body: JSON.stringify({ parentId: targetFolderId, previousParentId: movePayload.previousParentId }) });
        setFiles((current) => current.filter((item) => item.id !== movePayload.fileId));
        await reloadCurrentPage();
        publishDriveChange();
        setNotice({ message: `“${movePayload.name}” movida para a pasta de destino.`, tone: "success" });
      } catch (reason) {
        setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível mover a pasta.", tone: "error" });
      } finally { setFolderUploadBusy(false); setFolderUploadProgress(""); }
      return;
    }
    const topLevelFolders = countTopLevelFolders(event.dataTransfer);
    if (topLevelFolders === 0) { setNotice({ message: "Arraste uma ou mais pastas aqui para enviar com as subpastas.", tone: "error" }); return; }
    if (topLevelFolders > MAX_TOP_LEVEL_FOLDERS) { setNotice({ message: `Envie no máximo ${MAX_TOP_LEVEL_FOLDERS} pastas de uma vez.`, tone: "error" }); return; }
    setFolderUploadBusy(true); setNotice(null); setFolderUploadProgress("Lendo as pastas...");
    try {
      const entries = await readDroppedEntries(event.dataTransfer);
      const fileCount = entries.filter((entry) => Boolean(entry.file)).length;
      if (fileCount > MAX_TOTAL_FILES) throw new Error(`Essa seleção tem mais de ${MAX_TOTAL_FILES} arquivos. Envie em partes menores.`);
      if (entries.length === 0) throw new Error("Nenhum arquivo encontrado dentro das pastas arrastadas.");
      const result = await uploadFolderEntries(entries, parentId, contactId, api, setFolderUploadProgress);
      await reloadCurrentPage(); publishDriveChange();
      if (result.errors.length) {
        console.error("Falhas ao enviar pastas para o Google Drive:", result.errors);
        setNotice({ message: `${result.foldersCreated} pasta(s) e ${result.filesUploaded} arquivo(s) enviados, mas ${result.errors.length} item(ns) falharam — veja o console para detalhes.`, tone: "error" });
      } else {
        setNotice({ message: `${result.foldersCreated} pasta(s) e ${result.filesUploaded} arquivo(s) enviados ao Google Drive.`, tone: "success" });
      }
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível enviar as pastas.", tone: "error" }); }
    finally { setFolderUploadBusy(false); setFolderUploadProgress(""); }
  }
  async function download(file: DriveBrowserFile) {
    try {
      downloadFile(`/api/drive/files/${encodeURIComponent(file.id)}/download?filename=${encodeURIComponent(file.name)}`, file.name);
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível baixar o arquivo.", tone: "error" }); }
  }
  async function rename(file: DriveBrowserFile) {
    const name = window.prompt("Novo nome", file.name)?.trim(); if (!name || name === file.name) return;
    try {
      await api(`/api/drive/files/${encodeURIComponent(file.id)}`, { method: "PATCH", body: JSON.stringify({ name }) });
      // Reflete a edição imediatamente, sem trocar a pasta ou recarregar a página.
      setFiles((current) => current.map((item) => item.id === file.id ? { ...item, name } : item));
      await reloadCurrentPage();
      publishDriveChange();
      setNotice({ message: "Arquivo renomeado.", tone: "success" });
    }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível renomear o arquivo.", tone: "error" }); }
  }
  async function remove(file: DriveBrowserFile) {
    if (!window.confirm(`Excluir “${file.name}” do Google Drive?`)) return;
    try {
      await api(`/api/drive/files/${encodeURIComponent(file.id)}`, { method: "DELETE" });
      // Retira o item da tela assim que o Drive confirma a exclusão. A
      // sincronização seguinte reconcilia a página atual sem sair da pasta.
      setFiles((current) => current.filter((item) => item.id !== file.id));
      await reloadCurrentPage();
      publishDriveChange();
      setNotice({ message: "Arquivo excluído do Google Drive.", tone: "success" });
    }
    catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível excluir o arquivo.", tone: "error" }); }
  }
  async function previewDriveFile(file: DriveBrowserFile) {
    const mime = file.mimeType.toLowerCase();
    const looksLikePdf = mime === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    const mode = mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "audio" : mime.startsWith("video/") ? "video" : looksLikePdf ? "pdf" : "unsupported";
    if (mode === "unsupported") {
      try {
        const thumbnailUrl = file.thumbnailUrl ?? `/api/drive/files/${encodeURIComponent(file.id)}/thumbnail`;
        const blob = await downloadApi(thumbnailUrl);
        if (preview?.url) URL.revokeObjectURL(preview.url);
        setPreview({ file, url: URL.createObjectURL(blob), mode: "thumbnail" });
      } catch {
        if (preview?.url) URL.revokeObjectURL(preview.url);
        setPreview({ file, url: null, mode });
      }
      return;
    }
    try {
      const blob = await downloadApi(`/api/drive/files/${encodeURIComponent(file.id)}/download?filename=${encodeURIComponent(file.name)}&inline=1`);
      if (preview?.url) URL.revokeObjectURL(preview.url);
      setPreview({ file, url: URL.createObjectURL(blob), mode });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível visualizar o arquivo.", tone: "error" }); }
  }
  function closeDrivePreview() { if (preview?.url) URL.revokeObjectURL(preview.url); setPreview(null); }
  function refreshDrive() { setNotice(null); void reloadCurrentPage().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível atualizar o Drive.", tone: "error" })); }
  if (googleDrive) return <DriveBrowserGrid files={files} contacts={contacts} contactId={contactId} onContactChange={setContactId} parentId={parentId} folderTrail={folderTrail} search={search} allFiles={allFiles} sort={sort} typeFilter={typeFilter} pageIndex={pageIndex} hasNextPage={Boolean(nextPageToken)} loading={loading} busy={busy} notice={notice} preview={preview} creatingFolder={creatingFolder} folderBusy={folderBusy} folderError={folderError} folderUploadBusy={folderUploadBusy} folderUploadProgress={folderUploadProgress} folderDragActive={folderDragActive} onBack={onBack} onUpload={upload} onOpenCreateFolder={() => { setFolderError(""); setCreatingFolder(true); }} onCancelCreateFolder={() => { setCreatingFolder(false); setFolderError(""); }} onSubmitCreateFolder={(name) => void createFolder(name)} onFolderDragOver={() => setFolderDragActive(true)} onFolderDragLeave={() => setFolderDragActive(false)} onFolderDrop={(event) => void handleFolderDrop(event)} onSearch={setSearch} onSearchSubmit={(event) => { event.preventDefault(); setAppliedSearch(search.trim()); }} onToggleAll={setAllFiles} onSortChange={setSort} onTypeFilterChange={setTypeFilter} onRefresh={refreshDrive} onGoBack={goBack} onGoToFolder={goToFolder} onOpenFolder={openFolder} onNextPage={goNextPage} onPreviousPage={goPreviousPage} onDownload={(file) => void download(file)} onPreview={(file) => void previewDriveFile(file)} onRename={(file) => void rename(file)} onRemove={(file) => void remove(file)} onClosePreview={closeDrivePreview} />;
  if (!googleDrive) return <section className="page documents-page"><div className="page-heading"><div><span className="eyebrow">Armazenamento</span><h1>Drive completo</h1><p>O Google Drive ainda aguarda configuração.</p></div><button className="outline" onClick={onBack}>Voltar</button></div><div className="card documents-disabled"><FileText size={28} /><h2>Drive aguardando configuração</h2><p>Conecte a conta institucional para acessar os arquivos.</p></div></section>;
  return <section className="page documents-page drive-browser-page"><header className="documents-hero drive-browser-hero"><div><span className="eyebrow">Google Drive institucional</span><h1>Drive completo</h1><p>{allFiles ? "Pesquisa em todos os arquivos acessíveis pela conta Karrer." : parentId === "root" ? "Arquivos na raiz do Drive." : "Arquivos da pasta selecionada."}</p></div><div className="documents-hero-actions"><button className="outline" onClick={onBack}>Voltar</button><form className="documents-upload" onSubmit={upload}><label className="primary"><Paperclip size={15} />{busy ? "Enviando..." : "Enviar arquivos"}<input name="files" type="file" multiple disabled={busy} /></label><button className="primary" disabled={busy}>Salvar</button></form></div></header><div className="drive-location"><div className="drive-breadcrumb">{folderTrail.map((folder, index) => <span className="drive-breadcrumb-segment" key={folder.id}>{index > 0 && <span>/</span>}<button type="button" className={index === folderTrail.length - 1 ? "current" : ""} onClick={() => goToFolder(index)}>{index === 0 && <HardDrive size={14} />}{folder.name}</button></span>)}</div>{parentId !== "root" && <button className="outline drive-back" onClick={goBack}><ArrowLeft size={14} /> Voltar à raiz</button>}</div><div className="documents-toolbar drive-browser-toolbar"><form className="search-box" onSubmit={(event) => { event.preventDefault(); setAppliedSearch(search.trim()); setNextPageToken(null); }}><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar no Drive" aria-label="Buscar no Drive" /></form><label className="drive-search-all"><input type="checkbox" checked={allFiles} onChange={(event) => { setAllFiles(event.target.checked); setNextPageToken(null); }} /> Todo o Drive</label></div>{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}<div className="card documents-table drive-files-table"><div className="documents-table-head drive-files-head"><span>Arquivo</span><span>Tipo</span><span>Atualizado</span><span>Ações</span></div>{loading && !files.length ? <div className="empty"><LoaderCircle className="spin" size={18} /> Carregando Drive...</div> : files.map((file) => <div className={`documents-row drive-file-row ${file.isFolder ? "is-folder" : ""}`} key={file.id}><div className="document-name drive-item-name">{file.isFolder ? <Folder className="drive-folder-icon" size={19} /> : <FileText size={18} />}<span>{file.isFolder ? <button type="button" className="drive-folder-link" onClick={() => openFolder(file)}>{file.name}</button> : <strong>{file.name}</strong>}<small>{file.mimeType} · {formatDocumentSize(file.fileSize)}</small></span></div><span>{file.isFolder ? "Pasta" : "Arquivo"}</span><time>{formatTime(file.modifiedAt)}</time><div className="document-actions">{!file.isFolder && <button className="icon-button" title="Baixar" aria-label={`Baixar ${file.name}`} onClick={() => void download(file)}><Download size={15} /></button>}<button className="icon-button" title="Renomear" aria-label={`Renomear ${file.name}`} onClick={() => void rename(file)}><Pencil size={15} /></button><button className="icon-button danger" title="Excluir" aria-label={`Excluir ${file.name}`} onClick={() => void remove(file)}><Trash2 size={15} /></button></div></div>)}{!loading && !files.length && <Empty text={appliedSearch ? "Nenhum arquivo corresponde à busca." : "Nenhum arquivo nesta localização."} />}</div>{nextPageToken && <button className="outline load-more" onClick={() => void load(nextPageToken)}>Carregar mais arquivos</button>}</section>;
}

type DrivePreview = { file: DriveBrowserFile; url: string | null; mode: "image" | "audio" | "video" | "pdf" | "thumbnail" | "unsupported" };

function CreateFolderModal({ busy, error, onClose, onCreate }: { busy: boolean; error: string; onClose: () => void; onCreate: (name: string) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    onCreate(name);
  }
  return <Modal title="Nova pasta" subtitle="Criada dentro da pasta que você está vendo agora." onClose={onClose}>
    <form className="drive-folder-form" onSubmit={submit}>
      <label>Nome da pasta<input name="name" required autoFocus placeholder="Ex.: Processos 2026" disabled={busy} /></label>
      {error && <p className="process-task-form-error">{error}</p>}
      <div className="form-actions"><button type="button" className="outline" onClick={onClose} disabled={busy}>Cancelar</button><button className="primary" disabled={busy}>{busy ? "Criando..." : "Criar pasta"}</button></div>
    </form>
  </Modal>;
}

function MoveDriveFolderModal({ source, onClose, onMoved }: { source: DriveBrowserFile; onClose: () => void; onMoved: () => void }) {
  const [search, setSearch] = useState("");
  const [folders, setFolders] = useState<DriveBrowserFile[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const requestRef = useRef(0);

  const loadFolders = useCallback(async (token: string | null, append: boolean) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ type: "folder", all: "1", sort: "name_asc" });
      if (search.trim()) params.set("search", search.trim());
      if (token) params.set("pageToken", token);
      const result = await api<{ files: DriveBrowserFile[]; nextPageToken: string | null }>(`/api/drive/files?${params}`);
      if (requestId !== requestRef.current) return;
      setFolders((current) => append ? [...current, ...result.files.filter((file) => file.id !== source.id)] : result.files.filter((file) => file.id !== source.id));
      setNextPageToken(result.nextPageToken);
    } catch (reason) {
      if (requestId === requestRef.current) setError(reason instanceof Error ? reason.message : "Não foi possível carregar as pastas.");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [search, source.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadFolders(null, false), search.trim() ? 240 : 0);
    return () => window.clearTimeout(timer);
  }, [loadFolders, search]);

  async function moveInto(target: DriveBrowserFile) {
    if (target.id === source.id) return;
    setMovingId(target.id);
    setError("");
    try {
      await api(`/api/drive/files/${encodeURIComponent(source.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ parentId: target.id, previousParentId: source.parents[0] ?? "root" }),
      });
      onMoved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível mover a pasta.");
    } finally { setMovingId(null); }
  }

  return <Modal title="Mover pasta" subtitle={`Escolha o destino para “${source.name}”.`} onClose={onClose}>
    <div className="drive-move-folder-form">
      <label className="drive-move-folder-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Pesquisar pasta no Drive" aria-label="Pesquisar pasta de destino" autoFocus /></label>
      {error && <p className="process-task-form-error">{error}</p>}
      <div className="drive-move-folder-list" aria-live="polite">
        {loading && !folders.length ? <div className="drive-move-folder-state"><LoaderCircle className="spin" size={18} /> Buscando pastas...</div> : folders.length ? folders.map((folder) => <button type="button" className="drive-move-folder-option" key={folder.id} onClick={() => void moveInto(folder)} disabled={movingId !== null}><span className="drive-move-folder-icon"><Folder size={17} /></span><span><strong>{folder.name}</strong><small>{folder.parents[0] === "root" ? "Meu Drive" : "Pasta do Drive"}</small></span>{movingId === folder.id ? <LoaderCircle className="spin" size={16} /> : <Move size={15} />}</button>) : <div className="drive-move-folder-state">Nenhuma pasta encontrada.</div>}
      </div>
      {nextPageToken && <button type="button" className="outline drive-move-folder-more" onClick={() => void loadFolders(nextPageToken, true)} disabled={loading}>Carregar mais pastas</button>}
      <div className="form-actions"><button type="button" className="outline" onClick={onClose} disabled={movingId !== null}>Cancelar</button></div>
    </div>
  </Modal>;
}

function DriveThumbnail({ file }: { file: DriveBrowserFile }) {
  const [failed, setFailed] = useState(false);
  const mime = file.mimeType.toLowerCase();
  const isPdf = mime === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  const extension = file.name.includes(".") ? file.name.split(".").pop()?.slice(0, 4).toUpperCase() : "ARQ";
  const source = file.thumbnailUrl ?? `/api/drive/files/${encodeURIComponent(file.id)}/thumbnail`;
  useEffect(() => setFailed(false), [file.id, file.thumbnailUrl]);
  if (failed || file.isFolder) return <span className={`drive-file-thumbnail fallback${isPdf ? " pdf" : ""}`} aria-hidden="true"><FileText size={24} /><small>{isPdf ? "PDF" : extension}</small></span>;
  return <span className="drive-file-thumbnail"><img src={source} alt={`Prévia de ${file.name}`} loading="lazy" onError={() => setFailed(true)} /><small>{isPdf ? "PDF" : extension}</small></span>;
}

function DriveDropzone({ active, busy, progress, parentId, onDragOver, onDragLeave, onDrop }: {
  active: boolean;
  busy: boolean;
  progress: string;
  parentId: string;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
}) {
  const target = parentId === "root" ? "Meu Drive" : "a pasta aberta";
  return <div className={`drive-folder-dropzone${active ? " active" : ""}${busy ? " busy" : ""}`} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; onDragOver(); }} onDragLeave={onDragLeave} onDrop={onDrop} aria-live="polite">
    <span className="drive-dropzone-icon"><FolderUp size={22} /></span>
    <div className="drive-dropzone-copy">
      <strong>{busy ? "Sincronizando com o Google Drive" : active ? "Solte para iniciar o envio" : "Solte pastas ou documentos aqui"}</strong>
      <span>{busy ? progress || "Enviando e confirmando os arquivos..." : `Pastas completas, subpastas e documentos avulsos serão enviados para ${target}.`}</span>
    </div>
    {!busy && <small>Até {MAX_TOP_LEVEL_FOLDERS} pastas por vez · limite de {MAX_TOTAL_FILES} arquivos · arraste um cartão sobre outra pasta para mover</small>}
  </div>;
}

function DriveBrowserGrid({
  files, contacts, contactId, onContactChange, parentId, folderTrail, search, allFiles, sort, typeFilter, pageIndex, hasNextPage, loading, busy, notice, preview, creatingFolder, folderBusy, folderError, folderUploadBusy, folderUploadProgress, folderDragActive,
  onBack, onUpload, onOpenCreateFolder, onCancelCreateFolder, onSubmitCreateFolder, onFolderDragOver, onFolderDragLeave, onFolderDrop, onSearch, onSearchSubmit, onToggleAll, onSortChange, onTypeFilterChange, onRefresh, onGoBack, onGoToFolder, onOpenFolder,
  onNextPage, onPreviousPage, onDownload, onPreview, onRename, onRemove, onClosePreview,
}: {
  files: DriveBrowserFile[]; contacts: Contact[]; contactId: string; onContactChange: (value: string) => void; parentId: string; folderTrail: Array<{ id: string; name: string }>; search: string; allFiles: boolean; sort: string; typeFilter: "all" | "folder" | "file"; pageIndex: number; hasNextPage: boolean; loading: boolean; busy: boolean; notice: { message: string; tone: "success" | "error" } | null; preview: DrivePreview | null; creatingFolder: boolean; folderBusy: boolean; folderError: string; folderUploadBusy: boolean; folderUploadProgress: string; folderDragActive: boolean;
  onBack: () => void; onUpload: (event: FormEvent<HTMLFormElement>) => void; onOpenCreateFolder: () => void; onCancelCreateFolder: () => void; onSubmitCreateFolder: (name: string) => void; onFolderDragOver: () => void; onFolderDragLeave: () => void; onFolderDrop: (event: DragEvent<HTMLDivElement>) => void; onSearch: (value: string) => void; onSearchSubmit: (event: FormEvent<HTMLFormElement>) => void; onToggleAll: (value: boolean) => void; onSortChange: (value: string) => void; onTypeFilterChange: (value: "all" | "folder" | "file") => void; onRefresh: () => void; onGoBack: () => void; onGoToFolder: (index: number) => void; onOpenFolder: (file: DriveBrowserFile) => void; onNextPage: () => void; onPreviousPage: () => void; onDownload: (file: DriveBrowserFile) => void; onPreview: (file: DriveBrowserFile) => void; onRename: (file: DriveBrowserFile) => void; onRemove: (file: DriveBrowserFile) => void; onClosePreview: () => void;
}) {
  const folders = files.filter((file) => file.isFolder);
  const documents = files.filter((file) => !file.isFolder);
  const [moveFolder, setMoveFolder] = useState<DriveBrowserFile | null>(null);
  const [browserView, setBrowserView] = useState<"list" | "grid">("grid");
  useEffect(() => {
    const cards = [...document.querySelectorAll<HTMLElement>(".drive-workspace .drive-folder-card")];
    const cleanups = cards.map((card, index) => {
      const file = folders[index];
      if (!file) return () => undefined;
      card.draggable = true;
      card.dataset.driveFolderId = file.id;
      const onDragStart = (event: Event) => {
        const dragEvent = event as unknown as DragEvent;
        if (!dragEvent.dataTransfer) return;
        dragEvent.dataTransfer.effectAllowed = "move";
        const payload: DriveMovePayload = { fileId: file.id, name: file.name, previousParentId: file.parents[0] ?? parentId };
        dragEvent.dataTransfer.setData(DRIVE_MOVE_MIME, JSON.stringify(payload));
        dragEvent.dataTransfer.setData("text/plain", file.name);
        card.classList.add("drive-item-moving");
      };
      const onDragOver = (event: Event) => {
        const dragEvent = event as unknown as DragEvent;
        if (!dragEvent.dataTransfer?.types.includes(DRIVE_MOVE_MIME)) return;
        dragEvent.preventDefault();
        dragEvent.stopPropagation();
        dragEvent.dataTransfer.dropEffect = "move";
        card.classList.add("drive-drop-target");
      };
      const onDragLeave = (event: Event) => {
        const dragEvent = event as unknown as DragEvent;
        const related = dragEvent.relatedTarget;
        if (related instanceof Node && card.contains(related)) return;
        card.classList.remove("drive-drop-target");
      };
      const onDrop = (event: Event) => {
        const dragEvent = event as unknown as DragEvent<HTMLDivElement>;
        if (!readDriveMovePayload(dragEvent.dataTransfer)) return;
        dragEvent.preventDefault();
        dragEvent.stopPropagation();
        card.classList.remove("drive-drop-target");
        onFolderDrop(dragEvent);
      };
      const onDragEnd = () => {
        card.classList.remove("drive-item-moving", "drive-drop-target");
        cards.forEach((item) => item.classList.remove("drive-drop-target"));
      };
      card.addEventListener("dragstart", onDragStart);
      card.addEventListener("dragover", onDragOver);
      card.addEventListener("dragleave", onDragLeave);
      card.addEventListener("drop", onDrop);
      card.addEventListener("dragend", onDragEnd);
      return () => {
        card.removeEventListener("dragstart", onDragStart);
        card.removeEventListener("dragover", onDragOver);
        card.removeEventListener("dragleave", onDragLeave);
        card.removeEventListener("drop", onDrop);
        card.removeEventListener("dragend", onDragEnd);
        card.draggable = false;
        delete card.dataset.driveFolderId;
      };
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [folders, onFolderDrop, parentId]);
  return <section className={`page documents-page drive-workspace${browserView === "grid" ? " drive-grid-view" : ""}`}><header className="drive-management-head"><div><span className="eyebrow">Gestão de documentos</span><h1>Google Drive</h1><p>Acesso compartilhado com o escritório</p></div><div className="drive-management-actions"><span className="drive-connected"><i /> Google Drive conectado</span>{notice?.tone === "error" && <a className="outline drive-reconnect" href="/api/drive/connect"><RefreshCw size={14} /> Reconectar Google Drive</a>}<form className="documents-upload" onSubmit={onUpload}><select className="drive-client-select" value={contactId} onChange={(event) => onContactChange(event.target.value)} aria-label="Vincular documentos ao cliente"><option value="">Sem vínculo com cliente</option>{contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name ?? contact.phone}</option>)}</select><label className="primary"><Paperclip size={15} />{busy ? "Enviando..." : "Novo documento"}<input name="files" type="file" multiple disabled={busy} /></label><button className="primary" disabled={busy}>Salvar</button></form></div></header><div className="drive-summary"><strong>{folders.length}</strong><span>Pastas nesta localização</span><b /> <strong>{documents.length}</strong><span>Arquivos</span></div><div className="drive-workspace-tabs"><button className="active"><HardDrive size={15} /> Google Drive</button><button type="button" onClick={onBack}><FileText size={15} /> Documentos do CRM</button></div><div className="drive-browser-toolbar drive-management-toolbar"><div className="drive-location"><div className="drive-breadcrumb">{folderTrail.map((folder, index) => <span className="drive-breadcrumb-segment" key={folder.id}>{index > 0 && <span>/</span>}<button type="button" className={index === folderTrail.length - 1 ? "current" : ""} onClick={() => onGoToFolder(index)}>{index === 0 && <HardDrive size={14} />}{folder.name}</button></span>)}</div>{parentId !== "root" && <button className="outline drive-back" onClick={onGoBack}><ArrowLeft size={14} /> Voltar</button>}</div><div className="drive-toolbar-actions"><form className="search-box" onSubmit={onSearchSubmit}><Search size={15} /><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Buscar no Drive... (também busca dentro dos arquivos)" aria-label="Buscar no Drive" /></form><div className="drive-type-filter">{(["all", "folder", "file"] as const).map((value) => <button type="button" key={value} className={typeFilter === value ? "active" : ""} onClick={() => onTypeFilterChange(value)}>{value === "all" ? "Todos" : value === "folder" ? "Pastas" : "Arquivos"}</button>)}</div><select className="drive-sort-select" value={sort} onChange={(event) => onSortChange(event.target.value)} aria-label="Ordenar Drive"><option value="name_asc">Nome (A-Z)</option><option value="name_desc">Nome (Z-A)</option><option value="modified_desc">Mais recente</option><option value="modified_asc">Mais antigo</option></select><button type="button" className="outline drive-new-folder" onClick={onOpenCreateFolder}><Folder size={15} /> Nova pasta</button><button type="button" className="icon-button" title="Atualizar" aria-label="Atualizar Drive" onClick={onRefresh}><RefreshCw size={16} /></button><div className="drive-view-toggle" role="group" aria-label="Modo de visualização"><button type="button" className={browserView === "list" ? "active" : ""} onClick={() => setBrowserView("list")} title="Visualização em lista" aria-label="Visualização em lista"><List size={15} /></button><button type="button" className={browserView === "grid" ? "active" : ""} onClick={() => setBrowserView("grid")} title="Visualização em grade" aria-label="Visualização em grade"><LayoutGrid size={15} /></button></div><label className="drive-search-all"><input type="checkbox" checked={allFiles} onChange={(event) => onToggleAll(event.target.checked)} /> Todo o Drive</label></div></div><DriveDropzone active={folderDragActive} busy={folderUploadBusy} progress={folderUploadProgress} parentId={parentId} onDragOver={onFolderDragOver} onDragLeave={onFolderDragLeave} onDrop={onFolderDrop} />{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}{loading && !files.length ? <div className="card drive-loading"><LoaderCircle className="spin" size={18} /> Carregando arquivos...</div> : <>{folders.length > 0 && <section className="drive-folder-section"><header><h2>Pastas recentes</h2><span>{folders.length} pastas</span></header><div className="drive-folder-grid">{folders.map((file) => <article className="drive-folder-card" key={file.id}><button type="button" className="drive-folder-open" onClick={() => onOpenFolder(file)}><span className="drive-folder-card-icon"><Folder size={22} /></span><strong>{file.name}</strong><small>Pasta</small></button><div className="drive-folder-actions"><button type="button" title="Mover pasta" aria-label={`Mover ${file.name}`} onClick={() => setMoveFolder(file)}><Move size={14} /></button><button type="button" title="Renomear pasta" aria-label={`Renomear ${file.name}`} onClick={() => onRename(file)}><Pencil size={14} /></button><button type="button" title="Excluir pasta" aria-label={`Excluir ${file.name}`} onClick={() => onRemove(file)}><Trash2 size={14} /></button></div></article>)}</div></section>}{documents.length > 0 && <section className="drive-document-section"><header><h2>Arquivos</h2><span>{documents.length} arquivos</span></header><div className="card documents-table drive-files-table"><div className="documents-table-head drive-files-head"><span>Arquivo</span><span>Tipo</span><span>Atualizado</span><span>Ações</span></div>{documents.map((file) => <div className="documents-row drive-file-row" key={file.id}><div className="document-name drive-item-name"><DriveThumbnail file={file} /><span><strong>{file.name}</strong><small>{file.mimeType} · {formatDocumentSize(file.fileSize)}</small></span></div><span>Arquivo</span><time>{formatTime(file.modifiedAt)}</time><div className="document-actions"><button className="icon-button" title="Visualizar" aria-label={`Visualizar ${file.name}`} onClick={() => onPreview(file)}><Eye size={15} /></button><button className="icon-button" title="Baixar" aria-label={`Baixar ${file.name}`} onClick={() => onDownload(file)}><Download size={15} /></button><button className="icon-button" title="Renomear" aria-label={`Renomear ${file.name}`} onClick={() => onRename(file)}><Pencil size={15} /></button><button className="icon-button danger" title="Excluir" aria-label={`Excluir ${file.name}`} onClick={() => onRemove(file)}><Trash2 size={15} /></button></div></div>)}</div></section>}{!folders.length && !documents.length && <div className="card documents-table"><Empty text={search ? "Nenhum arquivo corresponde à busca." : "Nenhuma pasta ou arquivo nesta localização."} /></div>}</>}<nav className="drive-pagination" aria-label="Paginação do Drive"><button type="button" className="outline" disabled={pageIndex === 0 || loading} onClick={onPreviousPage}><ChevronLeft size={15} /> Anterior</button><span>Página {pageIndex + 1}</span><button type="button" className="outline" disabled={!hasNextPage || loading} onClick={onNextPage}>Próxima <ChevronRight size={15} /></button></nav>{preview && <Modal title={`Pré-visualização · ${preview.file.name}`} subtitle="Arquivo protegido do Google Drive." onClose={onClosePreview}><div className="drive-preview-modal">{preview.mode === "image" ? <img src={preview.url!} alt={preview.file.name} /> : preview.mode === "audio" ? <audio controls autoPlay src={preview.url!} /> : preview.mode === "video" ? <video controls autoPlay src={preview.url!} /> : preview.mode === "pdf" ? <iframe title={`Pré-visualização de ${preview.file.name}`} src={preview.url!} /> : preview.mode === "thumbnail" ? <div className="drive-preview-thumbnail"><img src={preview.url!} alt={`Prévia de ${preview.file.name}`} /><small>Prévia gerada pelo Google Drive</small></div> : <div className="drive-preview-unsupported"><FileText size={32} /><p>Este tipo de arquivo não pode ser pré-visualizado aqui — abra para editar no Google Drive.</p></div>}</div>{preview.file.webUrl && <a className="outline drive-preview-edit" href={preview.file.webUrl} target="_blank" rel="noopener noreferrer"><Pencil size={14} /> Abrir para editar no Google Drive</a>}</Modal>}{creatingFolder && <CreateFolderModal busy={folderBusy} error={folderError} onClose={onCancelCreateFolder} onCreate={onSubmitCreateFolder} />}{moveFolder && <MoveDriveFolderModal source={moveFolder} onClose={() => setMoveFolder(null)} onMoved={() => { setMoveFolder(null); onRefresh(); publishDriveChange(); }} />}</section>;
}

function DocumentsPanel({ contacts, googleDrive, onBack }: { contacts: Contact[]; googleDrive: boolean; onBack: () => void }) {
  const [documents, setDocuments] = useState<ContactDocument[]>([]);
  const [search, setSearch] = useState("");
  const [selectedContactId, setSelectedContactId] = useState(contacts[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ documents: ContactDocument[] }>("/api/documents");
      setDocuments(result.documents);
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load().catch((reason) => setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar os documentos.", tone: "error" })); }, [load]);
  useEffect(() => { if (!selectedContactId && contacts[0]) setSelectedContactId(contacts[0].id); }, [contacts, selectedContactId]);
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const input = formElement.elements.namedItem("documents");
    const files = input instanceof HTMLInputElement ? [...(input.files ?? [])] : [];
    if (!selectedContactId || !files.length) return;
    setBusy(true); setNotice(null);
    try {
      const form = new FormData();
      files.forEach((file) => form.append("documents", file));
      await api(`/api/contacts/${selectedContactId}/documents`, { method: "POST", body: form });
      publishDriveChange();
      formElement.reset();
      await load();
      setNotice({ message: `${files.length} documento(s) enviado(s) ao Google Drive.`, tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível enviar os documentos.", tone: "error" }); }
    finally { setBusy(false); }
  }
  async function download(document: ContactDocument) {
    try {
      downloadFile(`/api/documents/${encodeURIComponent(document.id)}/download`, document.fileName);
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível baixar o documento.", tone: "error" }); }
  }
  async function rename(document: ContactDocument) {
    const name = window.prompt("Novo nome do documento", document.fileName)?.trim();
    if (!name || name === document.fileName) return;
    try {
      await api(`/api/documents/${encodeURIComponent(document.id)}`, { method: "PATCH", body: JSON.stringify({ name }) });
      await load();
      setNotice({ message: "Documento renomeado no Google Drive.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível renomear o documento.", tone: "error" }); }
  }
  async function remove(document: ContactDocument) {
    if (!window.confirm(`Excluir “${document.fileName}” do Google Drive?`)) return;
    try {
      await api(`/api/documents/${encodeURIComponent(document.id)}`, { method: "DELETE" });
      await load();
      setNotice({ message: "Documento excluído do Google Drive.", tone: "success" });
    } catch (reason) { setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível excluir o documento.", tone: "error" }); }
  }
  const visible = documents.filter((item) => matchesSearch(`${item.fileName} ${item.contactName ?? ""} ${item.contactPhone}`, search));
  if (!googleDrive) return <section className="page documents-page"><div className="page-heading"><div><span className="eyebrow">Armazenamento</span><h1>Documentos</h1><p>O Google Drive institucional ainda aguarda configuração.</p></div><button className="outline" onClick={onBack}>Voltar</button></div><div className="card documents-disabled"><FileText size={28} /><h2>Drive aguardando o administrador</h2><p>Quando os três secrets institucionais estiverem configurados, os documentos poderão ser enviados para a pasta controlada pela Karrer.</p></div></section>;
  return <section className="page documents-page"><header className="documents-hero"><div><span className="eyebrow">Google Drive institucional</span><h1>Documentos</h1><p>Arquivos vinculados aos clientes, com catálogo no CRM.</p></div><div className="documents-hero-actions"><button className="outline" onClick={onBack}>Voltar</button><form className="documents-upload" onSubmit={upload}><select value={selectedContactId} onChange={(event) => setSelectedContactId(event.target.value)} disabled={!contacts.length || busy} aria-label="Cliente do documento"><option value="">Selecione o cliente</option>{contacts.map((contact) => <option value={contact.id} key={contact.id}>{contact.name ?? contact.phone}</option>)}</select><label className="primary"><Paperclip size={15} />{busy ? "Enviando..." : "Enviar documentos"}<input name="documents" type="file" multiple disabled={!selectedContactId || busy} /></label><button className="primary" disabled={!selectedContactId || busy}>Salvar</button></form></div></header><div className="documents-toolbar"><div><strong>{documents.length}</strong> arquivos sincronizados</div><div className="search-box"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar arquivo ou cliente" /></div></div>{notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}<div className="card documents-table"><div className="documents-table-head"><span>Arquivo</span><span>Cliente</span><span>Atualizado</span><span>Ações</span></div>{loading ? <div className="empty"><LoaderCircle className="spin" size={18} /> Carregando documentos...</div> : visible.map((item) => <div className="documents-row" key={item.id}><div className="document-name"><FileText size={18} /><span><strong>{item.fileName}</strong><small>{item.mimeType} · {formatDocumentSize(item.fileSize)}</small></span></div><span>{item.contactName ?? item.contactPhone}</span><time>{formatTime(item.updatedAt || item.createdAt)}</time><div className="document-actions"><button className="icon-button" title="Baixar" aria-label={`Baixar ${item.fileName}`} onClick={() => void download(item)}><Download size={15} /></button><button className="icon-button" title="Renomear" aria-label={`Renomear ${item.fileName}`} onClick={() => void rename(item)}><Pencil size={15} /></button><button className="icon-button danger" title="Excluir" aria-label={`Excluir ${item.fileName}`} onClick={() => void remove(item)}><Trash2 size={15} /></button></div></div>)}{!loading && !visible.length && <Empty text={search ? "Nenhum documento corresponde à busca." : "Nenhum documento enviado ao Drive."} />}</div></section>;
}

function ClientsPage({ contacts, googleDrive, canManageDrive, initialSelectedId = null, onRefresh, embedded = false, onSaved, prefill }: { contacts: Contact[]; googleDrive: boolean; canManageDrive: boolean; initialSelectedId?: string | null; onRefresh: () => Promise<void>; embedded?: boolean; onSaved?: () => void; prefill?: { name?: string; phone?: string; email?: string; conversationId?: string; clientType?: ClientType } }) {
  const [section, setSection] = useState<"clients" | "documents" | "drive">("clients");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const [remoteSelected, setRemoteSelected] = useState<Contact | null>(null);
  const [busy, setBusy] = useState(false);
  const [cepStatus, setCepStatus] = useState("");
  const [clientNotice, setClientNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [documentCount, setDocumentCount] = useState(0);
  const [formResetKey, setFormResetKey] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const lastCepLookup = useRef("");
  const lastStreetLookup = useRef("");
  const streetLookupTimer = useRef<number | null>(null);
  const selected = contacts.find((contact) => contact.id === selectedId) ?? (remoteSelected && remoteSelected.id === selectedId ? remoteSelected : null);
  const visible = contacts.filter((contact) => matchesSearch(`${contact.name} ${contact.phone} ${contact.phone2 ?? ""} ${contact.cpf ?? ""} ${serviceAreaLabel(contact.serviceArea)} ${contact.origin ? clientOriginLabel[contact.origin] : ""} ${contact.referrerName ?? ""}`, search));
  const completeContacts = contacts.filter((contact) => contact.profileComplete).length;
  const pendingContacts = contacts.length - completeContacts;
  const bankContacts = contacts.filter((contact) => Boolean(contact.bank)).length;
  useEffect(() => { if (initialSelectedId) setSelectedId(initialSelectedId); }, [initialSelectedId]);
  useEffect(() => {
    if (!selectedId) { setRemoteSelected(null); return; }
    if (contacts.some((c) => c.id === selectedId)) { setRemoteSelected(null); return; }
    if (remoteSelected && remoteSelected.id === selectedId) return;
    let active = true;
    void api<{ contact: Contact }>(`/api/contacts/${selectedId}`).then((data) => { if (active) setRemoteSelected(data.contact); }).catch(() => undefined);
    return () => { active = false; };
  }, [selectedId, contacts, remoteSelected]);
  function edit(contact: Contact) {
    setSelectedId(contact.id); setClientNotice(null); setCepStatus(""); setDocumentCount(0);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }
  function newClient() { setSelectedId(null); setFormResetKey((value) => value + 1); setClientNotice(null); setCepStatus(""); setDocumentCount(0); }
  async function lookupCep(form: HTMLFormElement, input?: HTMLInputElement) {
    const cep = (input?.value ?? "").replace(/\D/g, "");
    if (cep.length !== 8) { lastCepLookup.current = ""; if (cep) setCepStatus("Informe os 8 números do CEP."); return; }
    if (lastCepLookup.current === cep) return;
    lastCepLookup.current = cep;
    setCepStatus("Buscando endereço pelo CEP...");
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const address = await response.json() as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string };
      if (!response.ok || address.erro) throw new Error("CEP não encontrado.");
      const set = (name: string, value = "") => { const field = form.elements.namedItem(name); if (field instanceof HTMLInputElement) field.value = value; };
      const currentAddress = (form.elements.namedItem("addressLine") as HTMLInputElement | null)?.value ?? "";
      const number = currentAddress.match(/,\s*([0-9]+[a-zA-Z]?)\s*$/)?.[1];
      const line = [address.logradouro, address.bairro].filter(Boolean).join(" · ");
      set("addressLine", number ? `${line}, ${number}` : line);
      set("city", address.localidade); set("state", address.uf);
      if (input) input.value = cep.replace(/(\d{5})(\d{3})/, "$1-$2");
      lastStreetLookup.current = `${address.uf ?? ""}|${address.localidade ?? ""}|${address.logradouro ?? ""}`;
      setCepStatus("Endereço preenchido. Confira o número e complemente se necessário.");
    } catch (reason) { lastCepLookup.current = ""; setCepStatus(reason instanceof Error ? reason.message : "Não foi possível consultar o CEP."); }
  }
  function fillAddress(event: FocusEvent<HTMLInputElement>) {
    if (event.currentTarget.form) void lookupCep(event.currentTarget.form, event.currentTarget);
  }
  function scheduleStreetLookup(event: FormEvent<HTMLInputElement>) {
    if (streetLookupTimer.current !== null) window.clearTimeout(streetLookupTimer.current);
    const form = event.currentTarget.form;
    if (!form) return;
    streetLookupTimer.current = window.setTimeout(() => void lookupStreet(form), 650);
  }
  async function lookupStreet(form: HTMLFormElement) {
    const read = (name: string) => { const field = form.elements.namedItem(name); return field instanceof HTMLInputElement ? field.value.trim() : ""; };
    const rawStreet = read("addressLine");
    const state = read("state").toUpperCase();
    const city = read("city");
    const street = rawStreet.split(" · ")[0].replace(/,\s*[0-9]+[a-zA-Z]?\s*$/, "").trim();
    if (street.length < 4 || state.length !== 2 || city.length < 3) return;
    const key = `${state}|${city}|${street}`;
    if (lastStreetLookup.current === key) return;
    lastStreetLookup.current = key;
    setCepStatus("Buscando endereço pela rua...");
    try {
      const response = await fetch(`https://viacep.com.br/ws/${encodeURIComponent(state)}/${encodeURIComponent(city)}/${encodeURIComponent(street)}/json/`);
      const addresses = await response.json() as Array<{ erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string; cep?: string }>;
      const address = Array.isArray(addresses) ? addresses[0] : null;
      if (!response.ok || !address || address.erro) throw new Error("Rua não encontrada. Confira cidade e UF.");
      const number = rawStreet.match(/,\s*([0-9]+[a-zA-Z]?)\s*$/)?.[1];
      const line = [address.logradouro, address.bairro].filter(Boolean).join(" · ");
      const set = (name: string, value = "") => { const field = form.elements.namedItem(name); if (field instanceof HTMLInputElement) field.value = value; };
      set("addressLine", number ? `${line}, ${number}` : line);
      set("city", address.localidade ?? city); set("state", address.uf ?? state); set("postalCode", (address.cep ?? "").replace(/(\d{5})(\d{3})/, "$1-$2"));
      setCepStatus(addresses.length > 1 ? "Mais de um endereço encontrado; confira o resultado preenchido." : "Endereço encontrado pela rua.");
    } catch (reason) { lastStreetLookup.current = ""; setCepStatus(reason instanceof Error ? reason.message : "Não foi possível consultar a rua."); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setClientNotice(null);
    const form = event.currentTarget;
    const formData = new FormData(form);
    const documents = formData.getAll("documents").filter((item): item is File => item instanceof File && item.size > 0);
    const data: Record<string, unknown> = Object.fromEntries(formData.entries()); delete data.documents;
    const processTypeDetails: Record<string, string> = {};
    for (const key of Object.keys(data)) {
      if (!key.startsWith("ptd_")) continue;
      const value = String(data[key] ?? "").trim();
      if (value) processTypeDetails[key.slice(4)] = value;
      delete data[key];
    }
    if (Object.keys(processTypeDetails).length) data.processTypeDetails = processTypeDetails;
    const serviceAreaDetails: Record<string, string> = {};
    for (const key of Object.keys(data)) {
      if (!key.startsWith("sad_")) continue;
      const value = String(data[key] ?? "").trim();
      if (value) serviceAreaDetails[key.slice(4)] = value;
      delete data[key];
    }
    if (Object.keys(serviceAreaDetails).length) data.serviceAreaDetails = serviceAreaDetails;
    try {
      const contact = await api<{ id: string; linkedProcesses?: number }>(selected ? `/api/contacts/${selected.id}` : "/api/contacts", { method: selected ? "PATCH" : "POST", body: JSON.stringify(data) });
      const warnings: string[] = [];
      try { await onRefresh(); }
      catch { warnings.push("A lista não pôde ser atualizada; recarregue a página para conferir os dados."); }
      if (!selected) { form.reset(); setFormResetKey((value) => value + 1); setDocumentCount(0); setCepStatus(""); }
      if (documents.length) {
        try {
          const upload = new FormData(); documents.forEach((file) => upload.append("documents", file));
          await api(`/api/contacts/${contact.id}/documents`, { method: "POST", body: upload });
          publishDriveChange();
          setDocumentCount(0);
          const fileInput = form.elements.namedItem("documents");
          if (fileInput instanceof HTMLInputElement) fileInput.value = "";
        } catch (reason) {
          warnings.push(`O envio dos documentos falhou: ${reason instanceof Error ? reason.message : "tente novamente."}`);
        }
      }
      const message = selected ? "Dados do cliente atualizados no banco." : "Cliente salvo no banco.";
      const linkNotice = contact.linkedProcesses ? ` ${contact.linkedProcesses} ${contact.linkedProcesses === 1 ? "processo vinculado" : "processos vinculados"} automaticamente.` : "";
      setClientNotice({ message: `${message}${linkNotice}${warnings.length ? ` ${warnings.join(" ")}` : documents.length ? " Documentos enviados." : ""}`, tone: warnings.length ? "error" : "success" });
      if (embedded && onSaved && !warnings.length) onSaved();
    } catch (reason) { setClientNotice({ message: reason instanceof Error ? reason.message : "Não foi possível salvar o cliente.", tone: "error" }); }
    finally { setBusy(false); }
  }
  if (section === "documents") return <DocumentsPanel contacts={contacts} googleDrive={googleDrive} onBack={() => setSection("clients")} />;
  if (section === "drive" && canManageDrive) return <DrivePanel contacts={contacts} googleDrive={googleDrive} onBack={() => setSection("clients")} />;
  return (
    <section className={`page clients-page${embedded ? " clients-page-embedded" : ""}`}>{!embedded && <><header className="clients-hero"><div><h1>Cadastro de clientes</h1><p>WhatsApp vinculado às conversas <span>{contacts.length} contatos</span></p></div><div className="clients-hero-actions"><button className="outline" onClick={() => setSection("documents")}><FileText size={15} /> Documentos</button>{canManageDrive && <button className="outline" onClick={() => setSection("drive")}><FileText size={15} /> Drive completo</button>}<SearchBox value={search} onChange={setSearch} placeholder="Buscar cliente" /></div></header><div className="clients-kpis"><Kpi label="Total de clientes" value={contacts.length} detail="Base consolidada" /><Kpi label="Cadastros completos" value={completeContacts} detail="Dados conferidos" /><Kpi label="Pendentes" value={pendingContacts} detail="Aguardam informações" /><Kpi label="Com banco informado" value={bankContacts} detail="Prontos para triagem" /></div></>}<div className="clients-grid"><form key={`${selected?.id ?? "new"}-${formResetKey}`} ref={formRef} className="card client-form" onSubmit={submit}>
      <div className="form-title"><CircleUserRound size={32} /><div><h2>{selected ? "Editar cliente" : "Novo cliente"}</h2><p>{selected ? `Alterando cadastro de ${selected.name ?? selected.phone}` : "Campos com * são obrigatórios"}</p>{selected?.signedContracts ? <span className="client-contracts-badge">{selected.signedContracts} {selected.signedContracts === 1 ? "contrato assinado" : "contratos assinados"}</span> : null}</div></div>
      <FormSection icon={<Users size={17} />} title="Dados pessoais" subtitle="Identificação e contatos do cliente.">
        <div className="form-grid"><Field label={selected ? "Nome completo" : "Nome completo *"} name="name" validate={validarNome} defaultValue={selected?.name ?? prefill?.name ?? ""} autoComplete="name" required={!selected} /><Field label="WhatsApp *" name="phone" validate={validarTelefone} defaultValue={maskBrazilianPhone(selected?.phone ?? prefill?.phone ?? "")} inputMode="tel" autoComplete="tel" placeholder="(92) 99999-9999" required onInput={(event) => { event.currentTarget.value = maskBrazilianPhone(event.currentTarget.value); }} /><Field label="Celular (alternativo)" name="phone2" validate={validarTelefone} defaultValue={maskBrazilianPhone(selected?.phone2 ?? "")} inputMode="tel" autoComplete="tel" placeholder="(92) 99999-9999" onInput={(event) => { event.currentTarget.value = maskBrazilianPhone(event.currentTarget.value); }} /><Field label={selected ? "CPF" : "CPF *"} name="cpf" validate={validarCpf} defaultValue={maskCpf(selected?.cpf ?? "")} inputMode="numeric" placeholder="000.000.000-00" required={!selected} onInput={(event) => { event.currentTarget.value = maskCpf(event.currentTarget.value); }} /><Field label="RG" name="rg" validate={validarRg} defaultValue={selected?.rg ?? ""} /><Field label="Órgão emissor" name="rgIssuer" defaultValue={selected?.rgIssuer ?? ""} /><Field label="Data de nascimento" name="birthDate" validate={validarNascimento} defaultValue={selected?.birthDate ?? ""} type="date" /><Field label="E-mail" name="email" validate={validarEmail} defaultValue={selected?.email ?? prefill?.email ?? ""} type="email" autoComplete="email" /><Field label="E-mail (alternativo)" name="email2" validate={validarEmail} defaultValue={selected?.email2 ?? ""} type="email" autoComplete="email" /><Field label="Instagram" name="instagram" validate={validarInstagram} defaultValue={selected?.instagram ?? ""} placeholder="@perfil" autoComplete="off" /></div>
        <label className="client-type-field">Tipo de cadastro{selected ? "" : " *"}<select name="clientType" defaultValue={selected?.clientType ?? prefill?.clientType ?? ""} required={!selected}><option value="" disabled={!selected}>{selected ? "Não informado" : "Selecione..."}</option><option value="new">Cliente novo (fechando / veio do tráfego)</option><option value="existing">Cliente antigo da Karrer</option></select></label>
        {!selected && prefill?.name && <p className="client-prefill-note">Dados pré-preenchidos do lead "<strong>{prefill.name}</strong>". Confira antes de salvar. Se este lead já estiver cadastrado (mesmo telefone/CPF), o sistema vai alertar em vez de duplicar.</p>}
      </FormSection>
      <FormSection icon={<Share2 size={17} />} title="Origem do cliente" subtitle="Registre como este contato chegou até a Karrer.">
        <ClientOriginField defaultOrigin={selected?.origin ?? ""} defaultReferrerName={selected?.referrerName ?? ""} />
      </FormSection>
      <FormSection icon={<MapPin size={17} />} title="Endereço" subtitle="Usado para documentos e correspondência.">
        <div className="form-grid address"><Field label="CEP" name="postalCode" validate={validarCep} defaultValue={selected?.postalCode ?? ""} inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" maxLength={9} onInput={(event) => { if (event.currentTarget.value.replace(/\D/g, "").length === 8 && event.currentTarget.form) void lookupCep(event.currentTarget.form, event.currentTarget); }} onBlur={fillAddress} /><Field label="Logradouro, bairro e número" name="addressLine" defaultValue={selected?.addressLine ?? ""} autoComplete="street-address" onChange={scheduleStreetLookup} /><Field label="Cidade" name="city" defaultValue={selected?.city ?? ""} autoComplete="address-level2" onChange={scheduleStreetLookup} /><Field label="UF" name="state" defaultValue={selected?.state ?? ""} autoComplete="address-level1" maxLength={2} onChange={scheduleStreetLookup} /></div>
        {cepStatus && <small className="cep-status" aria-live="polite">{cepStatus}</small>}
        <small className="address-lookup-hint">Para buscar pela rua, informe também a cidade e a UF.</small>
      </FormSection>
      <FormSection icon={<Scale size={17} />} title="Área do atendimento" subtitle="Escolha a área jurídica para abrir os campos adequados ao caso.">
        <ServiceAreaSection defaultArea={selected?.serviceArea ?? "financial"} defaultDetails={selected?.serviceAreaDetails ?? {}} defaultBank={selected?.bank ?? ""} defaultCcb={selected?.ccb ?? ""} defaultClassification={selected?.classification ?? "warm"} defaultLeadStage={leadStageValue(selected?.leadStage) ?? ""} />
      </FormSection>
      <FormSection icon={<Gavel size={17} />} title="Processo jurídico" subtitle="Opcional — ajuda a direcionar o atendimento e os campos específicos do processo.">
        <ProcessTypeSection defaultType={selected?.processType ?? ""} defaultDetails={selected?.processTypeDetails ?? {}} />
      </FormSection>
      {googleDrive ? <label className="dropzone"><Paperclip /> <span>{documentCount ? `${documentCount} documento(s) selecionado(s)` : "Selecionar documentos para salvar no Google Drive"}</span><input name="documents" type="file" multiple onChange={(event) => setDocumentCount(event.target.files?.length ?? 0)} /></label> : <div className="dropzone drive-pending"><Paperclip /> <span>Google Drive aguardando configuração do administrador</span></div>}
      {clientNotice && <div className={`client-notice ${clientNotice.tone}`} role="status">{clientNotice.message}</div>}
      <div className="form-actions">{selected ? <button type="button" className="outline" disabled={busy} onClick={newClient}>Novo cliente</button> : <button type="reset" className="outline" onClick={() => { setFormResetKey((value) => value + 1); setCepStatus(""); setClientNotice(null); setDocumentCount(0); }}>Limpar formulário</button>}<button className="primary" disabled={busy}>{busy ? "Salvando..." : selected ? "Salvar alterações" : "Salvar cliente"}</button></div>
    </form>{!embedded && <aside className="card recent-card"><header><div><span>Base de clientes</span><h2>Clientes</h2></div><strong>{visible.length}</strong></header><p className="recent-hint">Selecione um cliente para editar seus dados.</p><div className="recent-list">{visible.map((contact) => <button type="button" className={`recent-person ${selectedId === contact.id ? "selected" : ""}`} aria-label={`Editar ${contact.name ?? contact.phone}`} aria-pressed={selectedId === contact.id} key={contact.id} onClick={() => edit(contact)}><Avatar name={contact.name} size="xs" /><span><strong>{contact.name ?? contact.phone}</strong><small>{formatBrazilianPhone(contact.phone)}{contact.cpf ? ` · CPF ${maskCpf(contact.cpf)}` : " · CPF não informado"}</small><small>{contact.origin ? clientOriginLabel[contact.origin] : "Origem não informada"} · {contact.origin === "referral" && contact.referrerName ? `Indicado por ${contact.referrerName}` : contact.bank ?? "Sem banco informado"}</small><LeadStageBadge stage={contact.leadStage} /></span><i title={contact.profileComplete ? "Cadastro completo" : "Cadastro pendente"} className={contact.profileComplete ? "complete" : ""} /></button>)}{visible.length === 0 && <Empty text={search ? "Nenhum cliente corresponde à busca." : "Nenhum cliente cadastrado."} />}</div><div className="pending-box"><strong>{pendingContacts} contatos pendentes de cadastro</strong><span>Chegaram pelo WhatsApp sem ficha completa.</span></div></aside>}</div></section>
  );
}

type SettingsModal = { kind: "password" | "delete" | "email" | "profile" | "invite" | "create"; user?: ManagedUser } | null;
type PermissionGroup = "operacao" | "juridico" | "inteligencia" | "administrativo";
const permissionCatalog: Array<{ key: keyof Permissions; label: string; description: string; protected?: boolean; group?: PermissionGroup }> = [
  { key: "chat", label: "Chat de atendimento", description: "Atendimento ao cliente pelo WhatsApp.", group: "operacao" },
  { key: "leads", label: "Clientes e leads", description: "Página Clientes: funil, fichas e encaminhamentos.", group: "operacao" },
  { key: "clients", label: "Cadastro de clientes", description: "Dados e documentos do cliente (sem o funil).", group: "operacao" },
  { key: "contracts", label: "Contratos", description: "Página Contratos: relatório e fichas de contrato.", group: "operacao" },
  { key: "agenda", label: "Agenda", description: "Calendário com prazos, eventos e compromissos.", group: "operacao" },
  { key: "tasks", label: "Tarefas", description: "Tarefas atribuídas e providências.", group: "operacao" },
  { key: "drive", label: "Google Drive", description: "Pastas e documentos sincronizados com o Drive.", group: "operacao" },
  { key: "processes", label: "Processos", description: "Ficha completa de processos judiciais e administrativos.", group: "juridico" },
  { key: "accessory", label: "Processos Assessoria", description: "Entrada de documentos via assessorias parceiras.", group: "juridico" },
  { key: "publications", label: "Intimações", description: "Central de intimações e providências.", group: "juridico" },
  { key: "controladoria", label: "Controladoria", description: "Prazos, caixas, fases e processos parados.", group: "juridico" },
  { key: "legal", label: "Jurídico", description: "Fila jurídica, encaminhamentos e peças.", group: "juridico" },
  { key: "agents", label: "Agentes", description: "Inicial e contestação geradas pelo Claude.", group: "inteligencia" },
  { key: "settings", label: "Configurações", description: "Gestão de equipe e dados administrativos.", protected: true, group: "administrativo" },
];
const permissionGroupLabel: Record<PermissionGroup, string> = {
  operacao: "Operação do dia a dia",
  juridico: "Área jurídica",
  inteligencia: "Inteligência",
  administrativo: "Administrativo",
};
/** Páginas que o administrador principal liga e desliga (Configurações fica fora: é só dele). */
const pagePermissions = permissionCatalog.filter((entry) => !entry.protected);
function personInitials(name: string): string { return name.split(/\s+/).map((part) => part.replace(/[^\p{L}]/gu, "")).filter((part) => part.length > 2).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || (name[0]?.toUpperCase() ?? "?"); }

const activityPageColumns: Array<{ key: ActivityPageKey; label: string }> = [
  { key: "chat", label: "Chat" }, { key: "leads", label: "Leads" }, { key: "lead", label: "Ficha" },
  { key: "clients", label: "Clientes" }, { key: "settings", label: "Config." }, { key: "activity", label: "Atividade" },
];

function formatActivityDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) return `${safe}s`;
  const minutes = Math.floor(safe / 60);
  if (minutes < 60) return `${minutes}min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}min`;
}

function formatActivityDurationExact(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3_600);
  const minutes = Math.floor((safe % 3_600) / 60);
  const remainder = safe % 60;
  if (hours) return `${hours}h ${minutes}min ${remainder}s`;
  if (minutes) return `${minutes}min ${remainder}s`;
  return `${remainder}s`;
}

function formatActivityDate(value: string | null, exact = false): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("pt-BR", { timeZone: "America/Manaus", dateStyle: "short", timeStyle: exact ? "medium" : "short" });
}

function activityLocalDay(value: string): string {
  return new Date(`${value}T12:00:00-04:00`).toLocaleDateString("pt-BR", { timeZone: "America/Manaus", weekday: "long", day: "2-digit", month: "long", year: "numeric" });
}

function ActivityPage() {
  const today = new Date();
  const defaultTo = today.toLocaleDateString("en-CA", { timeZone: "America/Manaus" });
  const defaultFrom = new Date(new Date(`${defaultTo}T00:00:00-04:00`).getTime() - 29 * 24 * 60 * 60 * 1_000).toLocaleDateString("en-CA", { timeZone: "America/Manaus" });
  const [fromDate, setFromDate] = useState(defaultFrom);
  const [toDate, setToDate] = useState(defaultTo);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [sessionPage, setSessionPage] = useState(1);
  const [dailyPage, setDailyPage] = useState(1);
  const [users, setUsers] = useState<ActivityUserSummary[]>([]);
  const [sessions, setSessions] = useState<ActivitySession[]>([]);
  const [daily, setDaily] = useState<ActivityDailySummary[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({ from: fromDate, to: toDate });
      const data = await api<{ users: ActivityUserSummary[]; sessions: ActivitySession[]; daily: ActivityDailySummary[] }>(`/api/settings/activity?${params}`);
      setUsers(data.users); setSessions(data.sessions); setDaily(data.daily);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar a atividade."); }
    finally { setBusy(false); }
  }, [fromDate, toDate]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setSessionPage(1); setDailyPage(1); }, [selectedUserId, fromDate, toDate]);
  const visibleUsers = selectedUserId ? users.filter((user) => user.id === selectedUserId) : users;
  const visibleSessions = selectedUserId ? sessions.filter((session) => session.userId === selectedUserId) : sessions;
  const visibleDaily = selectedUserId ? daily.filter((row) => row.userId === selectedUserId) : daily;
  const dailyPerPage = 15;
  const totalDailyPages = Math.max(1, Math.ceil(visibleDaily.length / dailyPerPage));
  const currentDailyPage = Math.min(dailyPage, totalDailyPages);
  const pagedDaily = visibleDaily.slice((currentDailyPage - 1) * dailyPerPage, currentDailyPage * dailyPerPage);
  const sessionsPerPage = 10;
  const totalSessionPages = Math.max(1, Math.ceil(visibleSessions.length / sessionsPerPage));
  const currentSessionPage = Math.min(sessionPage, totalSessionPages);
  const pagedSessions = visibleSessions.slice((currentSessionPage - 1) * sessionsPerPage, currentSessionPage * sessionsPerPage);
  const totalSeconds = visibleUsers.reduce((sum, user) => sum + user.totalSeconds, 0);
  const activeUsers = visibleUsers.filter((user) => user.online).length;
  const sessionGroups = pagedSessions.reduce<Array<{ key: string; label: string; items: ActivitySession[] }>>((groups, session) => {
    const date = new Date(session.startedAt);
    const key = date.toLocaleDateString("en-CA", { timeZone: "America/Manaus" });
    const current = groups[groups.length - 1];
    if (current?.key === key) current.items.push(session);
    else groups.push({ key, label: activityLocalDay(key), items: [session] });
    return groups;
  }, []);
  const pageSeconds = (user: ActivityUserSummary, page: ActivityPageKey) => user.pageSeconds[page] ?? 0;
  const pageTime = (user: ActivityUserSummary, page: ActivityPageKey) => pageSeconds(user, page) > 0 ? formatActivityDuration(pageSeconds(user, page)) : "—";

  return <section className="page activity-page">
    <div className="page-heading"><div><span className="eyebrow">Administração</span><h1>Atividade da equipe</h1><p>Entradas no sistema, tempo por página e períodos em atendimento.</p></div><div className="activity-filters"><label>Usuário<select value={selectedUserId} onChange={(event) => setSelectedUserId(event.target.value)}><option value="">Todos</option>{users.map((user) => <option value={user.id} key={user.id}>{user.name}</option>)}</select></label><label>De<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label><label>Até<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label><button className="primary" onClick={() => void load()} disabled={busy}>{busy ? "Atualizando..." : "Atualizar"}</button></div></div>
    {error && <div className="notice error">{error}</div>}
    <div className="kpi-grid activity-kpis"><Kpi label="Usuários no período" value={visibleUsers.length} detail="Com registro de acesso" /><Kpi label="Online agora" value={activeUsers} detail="Atividade nos últimos 6 min" /><Kpi label="Entradas" value={visibleSessions.length} detail="Sessões localizadas" /><Kpi label="Tempo de login" value={formatActivityDuration(totalSeconds)} detail="Soma das sessões" /></div>
    <div className="activity-data-note"><Clock3 size={15} /><span><strong>Como ler:</strong> sessões anteriores ao rastreamento exibem entrada e duração de login, mas não têm página registrada. O tempo por página começa a ser medido a partir do primeiro heartbeat.</span></div>
    <div className="card activity-card"><header className="activity-card-head"><div><span className="eyebrow">Resumo por usuário</span><h2>Tempo de login e páginas</h2></div><small>O tempo aberto termina no último heartbeat recebido.</small></header><div className="activity-table activity-summary-head"><span>Usuário</span><span>Última entrada no sistema</span><span>Entradas</span>{activityPageColumns.map((page) => <span key={page.key}>{page.label}</span>)}<span>Total logado no período</span></div>{visibleUsers.map((user) => <div className="activity-table activity-summary-row" key={user.id}><div className="activity-user"><span className={`activity-dot ${user.online ? "online" : ""}`} /><strong>{user.name}</strong></div><span>{formatActivityDate(user.lastLoginAt, true)}</span><span>{user.loginCount}</span>{activityPageColumns.map((page) => <span className={pageTime(user, page.key) === "—" ? "activity-empty-value" : ""} key={page.key}>{pageTime(user, page.key)}</span>)}<strong>{formatActivityDuration(user.totalSeconds)}</strong></div>)}{!busy && !visibleUsers.length && <Empty text="Nenhuma entrada registrada neste período." />}</div>
    <div className="card activity-card"><header className="activity-card-head"><div><span className="eyebrow">Detalhamento diário</span><h2>Cada sessão, por dia</h2></div><small>{visibleDaily.length} registros individuais</small></header><div className="activity-table activity-daily-head"><span>Dia</span><span>Usuário</span><span>Entrada</span><span>Saída / último heartbeat</span><span>Tempo da sessão</span><span>Status</span></div>{pagedDaily.map((row) => <div className="activity-table activity-daily-row" key={`${row.sessionId}-${row.day}`}><span>{activityLocalDay(row.day)}</span><strong>{row.userName}</strong><time>{formatActivityDate(row.startedAt, true)}</time><time>{formatActivityDate(row.endedAt, true)}</time><strong>{formatActivityDurationExact(row.seconds)}</strong><span className={row.active ? "activity-live-value" : ""}>{row.active ? "Online agora" : "Encerrada / heartbeat"}</span></div>)}{!busy && !visibleDaily.length && <Empty text="Nenhum tempo diário registrado neste período." />}<div className="activity-pagination"><button className="outline" disabled={currentDailyPage <= 1} onClick={() => setDailyPage((page) => Math.max(1, page - 1))}>Anterior</button><span>Página {currentDailyPage} de {totalDailyPages} · {visibleDaily.length ? `${(currentDailyPage - 1) * dailyPerPage + 1}–${Math.min(currentDailyPage * dailyPerPage, visibleDaily.length)} de ${visibleDaily.length}` : "0 registros"}</span><button className="outline" disabled={currentDailyPage >= totalDailyPages} onClick={() => setDailyPage((page) => Math.min(totalDailyPages, page + 1))}>Próxima</button></div></div>
    <div className="card activity-card"><header className="activity-card-head"><div><span className="eyebrow">Histórico de entradas</span><h2>Entradas organizadas por dia</h2></div><small>{visibleSessions.length} sessões no período</small></header><div className="activity-session-list">{sessionGroups.map((group) => <div key={group.key}><div className="activity-day-heading">{group.label}</div>{group.items.map((session) => <details className="activity-session" key={session.id}><summary><span className={`activity-dot ${session.active ? "online" : ""}`} /><strong>{session.userName}</strong><time>Entrada: {formatActivityDate(session.startedAt, true)}</time><em>{session.active ? "Online agora" : formatActivityDurationExact(session.durationSeconds)}</em></summary><div className="activity-session-details"><span>Entrada exata: {formatActivityDate(session.startedAt, true)}</span><span>{session.endedAt ? "Saída registrada" : "Último heartbeat"}: {formatActivityDate(session.endedAt ?? session.lastSeenAt, true)}</span><span>Duração desta sessão: {formatActivityDurationExact(session.durationSeconds)}</span><span>Página atual: {session.lastPage ? activityPageColumns.find((page) => page.key === session.lastPage)?.label ?? session.lastPage : "—"}</span>{session.pages.length ? <div>{session.pages.map((page) => <span className="activity-page-chip" key={`${session.id}-${page.page}-${page.startedAt}`}>{page.label}: {formatActivityDurationExact(page.seconds)}</span>)}</div> : <span className="activity-history-badge">Histórico importado · sem página registrada</span>}</div></details>)}</div>)}{!busy && !visibleSessions.length && <Empty text="Nenhuma sessão registrada neste período." />}</div><div className="activity-pagination"><button className="outline" disabled={currentSessionPage <= 1} onClick={() => setSessionPage((page) => Math.max(1, page - 1))}>Anterior</button><span>Página {currentSessionPage} de {totalSessionPages} · {visibleSessions.length ? `${(currentSessionPage - 1) * sessionsPerPage + 1}–${Math.min(currentSessionPage * sessionsPerPage, visibleSessions.length)} de ${visibleSessions.length}` : "0 sessões"}</span><button className="outline" disabled={currentSessionPage >= totalSessionPages} onClick={() => setSessionPage((page) => Math.min(totalSessionPages, page + 1))}>Próxima</button></div></div>
  </section>;
}

function accessRoleLabel(role: User["role"], isOwner?: boolean): string {
  if (isOwner) return "Administrador master";
  return role === "admin" ? "Administrador mestre" : role === "manager" ? "Subadministrador" : "Usuário da equipe";
}

function SettingsPage({ currentUser }: { currentUser: User }) {
  // Só o administrador principal liga/desliga páginas, ativa, muda função, convida, reenvia convite e exclui.
  const canManageUsers = Boolean(currentUser.isOwner);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceState | null>(null);
  const [zapiHealth, setZapiHealth] = useState<ZApiHealth | null>(null);
  const [zapiHealthError, setZapiHealthError] = useState("");
  const [modal, setModal] = useState<SettingsModal>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [profileImage, setProfileImage] = useState<{ url: string; alt: string } | null>(null);
  const [permissionDraft, setPermissionDraft] = useState<Permissions | null>(null);
  const [coverageDraft, setCoverageDraft] = useState(false);
  const [modulesDraft, setModulesDraft] = useState<string[]>([]);

  const loadUsers = useCallback(async () => {
    const data = await api<{ users: ManagedUser[] }>("/api/settings/users");
    setUsers(data.users);
  }, []);
  const loadMaintenance = useCallback(async () => {
    const data = await api<{ maintenance: MaintenanceState }>("/api/settings/maintenance");
    setMaintenance(data.maintenance);
  }, []);
  const loadZapiHealth = useCallback(async () => {
    try {
      const data = await api<ZApiHealth>("/api/settings/zapi-health");
      setZapiHealth({
        ok: data.ok === true,
        checkedAt: data.checkedAt ?? new Date().toISOString(),
        connected: data.connected === true,
        smartphoneConnected: data.smartphoneConnected === true,
        statusCode: typeof data.statusCode === "number" ? data.statusCode : null,
        errorCode: data.errorCode ?? null,
        last24h: data.last24h ?? { requests: 0, accepted: 0, failures: 0, timeouts: 0 },
        byOperation: data.byOperation ?? {},
      });
      setZapiHealthError("");
    } catch (reason) {
      setZapiHealth(null);
      setZapiHealthError(reason instanceof Error ? reason.message : "Não foi possível consultar a Z-API.");
    }
  }, []);
  useEffect(() => {
    void loadUsers();
    void loadMaintenance();
    void loadZapiHealth();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void loadUsers();
      void loadMaintenance();
      void loadZapiHealth();
    };
    const timer = window.setInterval(refresh, 2 * 60 * 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [loadMaintenance, loadUsers, loadZapiHealth]);
  useEffect(() => {
    if (!profileImage) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setProfileImage(null); };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [profileImage]);

  function open(next: SettingsModal) {
    setError("");
    setNotice("");
    setPermissionDraft(next?.kind === "profile" && next.user ? { ...next.user.permissions } : null);
    setCoverageDraft(Boolean(next?.user?.publicationsAll));
    setModulesDraft(next?.user?.apiHubModules ?? []);
    setModal(next);
  }
  async function updateAccess(user: ManagedUser, patch: { active?: boolean; permission?: keyof Permissions; role?: "manager" | "attendant" }) {
    if (!canManageUsers || user.id === currentUser.id) return;
    const next = { ...user, active: patch.active ?? user.active, role: patch.role ?? user.role, permissions: { ...user.permissions } };
    if (patch.permission) next.permissions[patch.permission] = !next.permissions[patch.permission];
    setUsers((current) => current.map((item) => item.id === user.id ? next : item));
    try {
      await api(`/api/settings/users/${user.id}/access`, { method: "PATCH", body: JSON.stringify({ active: next.active, role: next.role, permissions: next.permissions }) });
      setNotice("Acessos atualizados no banco.");
    } catch (reason) { await loadUsers(); setError(reason instanceof Error ? reason.message : "Não foi possível atualizar os acessos."); }
  }

  async function saveProfilePermissions() {
    if (!modal?.user || !permissionDraft || !canManageUsers || modal.user.id === currentUser.id) return;
    setBusy(true); setError("");
    try {
      await api(`/api/settings/users/${modal.user.id}/access`, {
        method: "PATCH",
        body: JSON.stringify({ active: modal.user.active, role: modal.user.role, permissions: permissionDraft, publicationsAll: coverageDraft, apiHubModules: modulesDraft }),
      });
      const updatedUser = { ...modal.user, permissions: { ...permissionDraft }, publicationsAll: coverageDraft, apiHubModules: [...modulesDraft] };
      setUsers((current) => current.map((item) => item.id === updatedUser.id ? updatedUser : item));
      setModal({ kind: "profile", user: updatedUser });
      setNotice(`Permissões de ${updatedUser.name} atualizadas no banco.`);
    } catch (reason) {
      await loadUsers();
      setError(reason instanceof Error ? reason.message : "Não foi possível salvar as permissões.");
    } finally { setBusy(false); }
  }

  async function changeOwnPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    if (data.get("newPassword") !== data.get("confirmation")) { setError("As senhas não coincidem."); setBusy(false); return; }
    try {
      await api("/api/settings/change-password", { method: "POST", body: JSON.stringify({ currentPassword: data.get("currentPassword"), newPassword: data.get("newPassword") }) });
      setModal(null); setNotice("Sua senha foi alterada com segurança.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível alterar a senha."); }
    finally { setBusy(false); }
  }

  async function removeUser() {
    if (!modal?.user) return; setBusy(true); setError("");
    try { await api(`/api/settings/users/${modal.user.id}`, { method: "DELETE" }); await loadUsers(); setModal(null); setNotice("Usuário excluído."); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível excluir o usuário."); }
    finally { setBusy(false); }
  }

  async function resendUserInvite() {
    if (!modal?.user) return; setBusy(true); setError("");
    try { await api(`/api/settings/users/${modal.user.id}/resend-invite`, { method: "POST" }); setNotice(`Convite reenviado para ${modal.user.email}.`); setModal(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível reenviar o convite."); }
    finally { setBusy(false); }
  }
  async function createManagedUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const access = Object.fromEntries(pagePermissions.map(({ key }) => [key, form.get(`perm-${key}`) === "on"]));
    setBusy(true); setError("");
    try {
      await api("/api/settings/users", { method: "POST", body: JSON.stringify({ name: String(form.get("name") ?? "").trim(), email: String(form.get("email") ?? "").trim(), permissions: access }) });
      await loadUsers(); setModal(null); setNotice(`Convite enviado para ${String(form.get("email") ?? "").trim()}.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível convidar o usuário."); }
    finally { setBusy(false); }
  }
  async function updateFromModal(patch: { active?: boolean; role?: "manager" | "attendant" }) {
    if (!modal?.user) return;
    const target = modal.user;
    await updateAccess(target, patch);
    setModal({ kind: "profile", user: { ...target, active: patch.active ?? target.active, role: patch.role ?? target.role } });
  }
  async function emailReset() {
    if (!modal?.user) return; setBusy(true); setError("");
    try { await api(`/api/settings/users/${modal.user.id}/send-password-reset`, { method: "POST" }); setModal(null); setNotice("Link de redefinição enviado por e-mail."); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível enviar o e-mail."); }
    finally { setBusy(false); }
  }

  async function updateMaintenance(active: boolean) {
    if (!canManageUsers) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await api<{ maintenance: MaintenanceState }>("/api/settings/maintenance", {
        method: "PATCH",
        body: JSON.stringify({ active }),
      });
      setMaintenance(data.maintenance);
      setNotice(active ? "Modo de manutenção ativado. Somente o administrador mestre pode acessar o CRM." : "Modo de manutenção desativado. O acesso da equipe voltou ao normal.");
    } catch (reason) {
      await loadMaintenance();
      setError(reason instanceof Error ? reason.message : "Não foi possível atualizar o modo de manutenção.");
    } finally { setBusy(false); }
  }

  return <section className="page settings-page">
    <div className="settings-hero">
      <div className="page-heading settings-heading"><div><span className="eyebrow">Administração</span><h1>Configurações</h1><p>{canManageUsers ? "Gerencie segurança, funções, usuários, presença e acessos por área." : "Consulte a equipe e os acessos cadastrados. Alterações ficam protegidas pelo administrador mestre."}</p></div></div>
      <div className="settings-hero-note"><span><ShieldCheck size={16} /> {canManageUsers ? "Ambiente protegido" : "Modo consulta"}</span><small>{canManageUsers ? "As alterações são validadas pela API e registradas no sistema." : "As alterações ficam disponíveis somente para o administrador mestre."}</small></div>
    </div>
    {notice && <SaveToast key={notice} tone="success" message={notice} onDone={() => setNotice("")} />}{error && !modal && <SaveToast key={error} tone="error" message={error} onDone={() => setError("")} />}
    <div className="settings-overview">
      <div className="card security-card"><Avatar name={currentUser.name} imageUrl={currentUser.avatarUrl} /><div><span className="eyebrow">Minha conta</span><h2>{currentUser.name}</h2><p>{currentUser.email} · {accessRoleLabel(currentUser.role, currentUser.isOwner)}</p></div><button className="outline" onClick={() => open({ kind: "password" })}><KeyRound size={16} /> Alterar minha senha</button></div>
      <div className="card access-summary"><span className="eyebrow">Equipe</span><strong>{users.filter((user) => user.active).length}</strong><p>usuários ativos</p><small>{users.length} contas cadastradas</small></div>
    </div>
    <div className={`card maintenance-control-card${maintenance?.active ? " is-active" : ""}`}>
      <div className="maintenance-control-copy"><span className="eyebrow">Controle de acesso</span><h2>Modo manutenção</h2><p>{maintenance?.active ? "Ativo: somente o administrador mestre pode fazer login e usar o CRM." : "Desativado: a equipe pode usar o CRM conforme suas permissões habituais."}</p><small>O estado é persistido no banco, auditado e aplicado no servidor, inclusive para sessões já abertas.</small></div>
      <div className="maintenance-control-action"><span className={`maintenance-state-pill${maintenance?.active ? " active" : ""}`}><i />{maintenance?.active ? "Ativo" : "Desativado"}</span><Toggle checked={Boolean(maintenance?.active)} disabled={!canManageUsers || maintenance === null || busy} label={maintenance?.active ? "Desativar modo manutenção" : "Ativar modo manutenção"} ariaLabel="Modo manutenção" onChange={(checked) => void updateMaintenance(checked)} /></div>
    </div>
    <ZApiHealthCard health={zapiHealth} error={zapiHealthError} />
    <div className="card online-team"><header><div><span className="eyebrow">Presença agora</span><h2>Equipe online</h2></div><strong>{users.filter((user) => user.online).length}</strong></header><div className="online-team-list">{users.filter((user) => user.online).map((user) => <button type="button" key={user.id} onClick={() => open({ kind: "profile", user })}><Avatar name={user.name} imageUrl={user.avatarUrl} size="sm" online /><span><strong>{user.name}</strong><small>{user.professionalRole ?? "Equipe Karrer"}{user.instagram ? ` · ${user.instagram}` : ""}</small></span></button>)}{!users.some((user) => user.online) && <p>Nenhum usuário online neste momento.</p>}</div></div>
    <div className="card users-card um-central"><div className="um-head"><div><span className="eyebrow">Central do administrador</span><h2>Usuários e permissões</h2><p>{canManageUsers ? "Só você, administrador principal, liga e desliga páginas, ativa, muda a função, convida, reenvia convite e exclui. O bloqueio vale na hora no servidor; o menu da pessoa atualiza quando ela recarrega." : "Modo de consulta: só o administrador principal altera acessos."}</p></div>{canManageUsers && <button type="button" className="primary um-invite" onClick={() => open({ kind: "create" })}><UmUserPlus size={16} /> Convidar usuário</button>}</div>
      <div className="um-grid">{users.map((user) => {
        const master = Boolean(user.isOwner);
        const self = user.id === currentUser.id;
        const enabled = pagePermissions.filter(({ key }) => user.permissions[key]);
        const percent = master ? 100 : Math.round((enabled.length / pagePermissions.length) * 100);
        return <article className={`um-card${user.active ? "" : " is-off"}${master ? " is-master" : ""}`} key={user.id} data-user={user.email}>
          <button type="button" className="um-photo" onClick={() => open({ kind: "profile", user })} aria-label={`Ver informações de ${user.name}`}>
            {user.avatarUrl ? <img src={user.avatarUrl} alt={`Foto de ${user.name}`} loading="lazy" /> : <span>{personInitials(user.name)}</span>}
            <i className={`um-dot${user.online ? " online" : ""}`} aria-hidden="true" />
          </button>
          <div className="um-info">
            <div className="um-name"><strong>{user.name}</strong>{self && <em>Você</em>}{!user.emailVerified && <em className="pending">Convite pendente</em>}</div>
            <small className="um-mail">{user.email}</small>
            <small>{user.professionalRole ?? "Equipe Karrer"}{user.instagram ? ` · ${user.instagram}` : ""}</small>
            <div className="um-badges"><span className={`um-role ${master ? "owner" : user.role}`}>{master ? "Master" : user.role === "admin" ? "Mestre" : user.role === "manager" ? "Subadministrador" : "Equipe"}</span><span className={`um-presence${user.online ? " online" : ""}`}><i />{user.online ? "Online" : user.lastSeenAt ? `Visto ${formatLastSeen(user.lastSeenAt)}` : "Offline"}</span>{!user.active && <span className="um-off">Desativado</span>}{!master && user.permissions.publications && <span className={`um-scope${user.publicationsAll ? " all" : ""}`}>{user.publicationsAll ? "Todas as intimações" : "Intimações com tarefa"}</span>}</div>
          </div>
          <div className="um-pages">
            <div className="um-pages-head"><span>Páginas liberadas</span><b>{master ? "Acesso total" : `${enabled.length} de ${pagePermissions.length}`}</b></div>
            <div className="um-meter" aria-hidden="true"><i style={{ width: `${percent}%` }} /></div>
            <div className="um-apihub"><span>API Hub</span><b>{master ? "Completo" : (user.apiHubModules?.length ?? 0) ? `${user.apiHubModules!.length} de ${API_HUB_MODULES.length} módulos` : "Sem acesso"}</b></div>
            <div className="um-chips">{master ? <span className="all">Todas as páginas</span> : enabled.length ? <>{enabled.slice(0, 5).map(({ key, label }) => <span key={key}>{label}</span>)}{enabled.length > 5 && <span className="more">+{enabled.length - 5}</span>}</> : <span className="none">Nenhuma página</span>}</div>
          </div>
          <div className="um-actions">
            <button type="button" className="um-manage" onClick={() => open({ kind: "profile", user })}><UmShield size={15} /> {canManageUsers && !master && !self ? "Gerenciar acesso" : "Ver acesso"}</button>
            {!user.emailVerified
              ? <button type="button" className="um-icon" title="Reenviar convite" aria-label={`Reenviar convite para ${user.name}`} disabled={!canManageUsers} onClick={() => open({ kind: "invite", user })}><UmSend size={15} /></button>
              : <button type="button" className="um-icon" title="Enviar redefinição de senha" aria-label={`Enviar redefinição de senha para ${user.name}`} disabled={!canManageUsers || !user.active} onClick={() => open({ kind: "email", user })}><UmKey size={15} /></button>}
            <button type="button" className="um-icon danger" title="Excluir usuário" aria-label={`Excluir ${user.name}`} disabled={!canManageUsers || self || master} onClick={() => open({ kind: "delete", user })}><Trash2 size={15} /></button>
          </div>
        </article>;
      })}</div>
      {!users.length && <Empty text="Nenhum usuário cadastrado." />}
    </div>

    {modal?.kind === "password" && <Modal title="Alterar minha senha" subtitle="As outras sessões abertas serão encerradas." onClose={() => setModal(null)}><form className="modal-form" onSubmit={changeOwnPassword}><Field label="Senha atual" name="currentPassword" type="password" required /><Field label="Nova senha" name="newPassword" type="password" minLength={10} required /><Field label="Confirmar nova senha" name="confirmation" type="password" minLength={10} required />{error && <p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" className="outline" onClick={() => setModal(null)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? "Salvando..." : "Alterar senha"}</button></div></form></Modal>}
    {modal?.kind === "delete" && modal.user && <Modal title="Excluir usuário?" subtitle={`O acesso de ${modal.user.name} será removido permanentemente.`} tone="danger" onClose={() => setModal(null)}>{error && <p className="form-error">{error}</p>}<div className="modal-actions"><button className="outline" onClick={() => setModal(null)}>Cancelar</button><button className="danger-button" disabled={busy} onClick={() => void removeUser()}>{busy ? "Excluindo..." : "Excluir usuário"}</button></div></Modal>}
    {modal?.kind === "invite" && modal.user && <Modal title="Reenviar convite?" subtitle={`Um novo código de ativação vai para ${modal.user.email}. O código expira em 30 minutos.`} onClose={() => setModal(null)}>{error && <p className="form-error">{error}</p>}<div className="modal-actions"><button className="outline" onClick={() => setModal(null)}>Cancelar</button><button className="primary" disabled={busy} onClick={() => void resendUserInvite()}>{busy ? "Enviando..." : "Reenviar convite"}</button></div></Modal>}
    {modal?.kind === "create" && <Modal className="user-permissions-modal" title="Convidar usuário" subtitle="A pessoa recebe um e-mail para ativar o acesso e criar a senha." onClose={() => setModal(null)}><form className="modal-form um-create" onSubmit={(event) => void createManagedUser(event)}>
      <div className="um-create-two"><Field label="Nome completo" name="name" required /><Field label="E-mail" name="email" type="email" required /></div>
      <div className="user-permissions-list">{(["operacao", "juridico", "inteligencia"] as const).map((group) => <div className="user-permissions-group" key={group}><h4>{permissionGroupLabel[group]}</h4><div className="user-permissions-group-items">{pagePermissions.filter((entry) => entry.group === group).map(({ key, label, description }) => <label className="user-permission-item um-create-item" key={key}><div><strong>{label}</strong><small>{description}</small></div><input type="checkbox" name={`perm-${key}`} aria-label={`Liberar ${label}`} /></label>)}</div></div>)}</div>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions"><button type="button" className="outline" onClick={() => setModal(null)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? "Enviando..." : "Enviar convite"}</button></div>
    </form></Modal>}
    {modal?.kind === "email" && modal.user && <Modal title="Enviar redefinição?" subtitle={`Enviaremos um link seguro para ${modal.user.email}. O link expira em 30 minutos.`} onClose={() => setModal(null)}>{error && <p className="form-error">{error}</p>}<div className="modal-actions"><button className="outline" onClick={() => setModal(null)}>Cancelar</button><button className="primary" disabled={busy} onClick={() => void emailReset()}>{busy ? "Enviando..." : "Enviar e-mail"}</button></div></Modal>}
    {modal?.kind === "profile" && modal.user && <Modal className="user-permissions-modal" title="Informações do usuário" subtitle="Perfil, presença e permissões do sistema." onClose={() => { setModal(null); setPermissionDraft(null); setProfileImage(null); }}><div className="user-profile-modal"><div className="user-profile-hero"><div className="user-profile-photo"><Avatar name={modal.user.name} imageUrl={modal.user.avatarUrl} online={modal.user.online} onClick={modal.user.avatarUrl ? () => setProfileImage({ url: modal.user!.avatarUrl!, alt: `Foto de ${modal.user!.name}` }) : undefined} />{modal.user.avatarUrl && <small>Clique para ampliar</small>}</div><div><h3>{modal.user.name}</h3><p>{modal.user.professionalRole ?? accessRoleLabel(modal.user.role, modal.user.isOwner)}</p><span className={`profile-state ${modal.user.online ? "online" : ""}`}><i />{modal.user.online ? "Online agora" : modal.user.lastSeenAt ? `Visto por último ${new Date(modal.user.lastSeenAt).toLocaleString("pt-BR")}` : "Offline"}</span></div></div><dl className="user-profile-details"><div><dt>E-mail</dt><dd>{modal.user.email}</dd></div><div><dt>Instagram</dt><dd>{modal.user.instagram || "Não informado"}</dd></div><div><dt>Tipo de acesso</dt><dd>{accessRoleLabel(modal.user.role, modal.user.isOwner)}</dd></div><div><dt>Conta</dt><dd>{modal.user.active ? "Ativa" : "Desativada"} · {modal.user.emailVerified ? "E-mail confirmado" : "E-mail pendente"}</dd></div><div><dt>Cadastrado em</dt><dd>{new Date(modal.user.createdAt).toLocaleString("pt-BR")}</dd></div></dl>{canManageUsers && !modal.user.isOwner && modal.user.id !== currentUser.id && <div className="um-modal-admin">
<div className="um-modal-cell"><span className="um-modal-label">Acesso ao sistema</span><div className={`um-modal-status${modal.user.active ? " on" : ""}`}><i /><strong>{modal.user.active ? "Ativo" : "Desativado"}</strong><Toggle checked={modal.user.active} disabled={busy} label={modal.user.active ? "Ativo" : "Desativado"} ariaLabel={`Usuário ${modal.user.name} ativo`} onChange={(checked) => void updateFromModal({ active: checked })} /></div></div>
<label className="um-modal-cell"><span className="um-modal-label">Função</span>{modal.user.role === "admin" ? <span className="um-modal-fixed" title="O Mestre continua Mestre; você controla o que ele acessa.">Mestre · acessos que você liberar</span> : <select aria-label={`Função de ${modal.user.name}`} value={modal.user.role} disabled={busy} onChange={(event) => void updateFromModal({ role: event.target.value as "manager" | "attendant" })}><option value="attendant">Equipe</option><option value="manager">Subadministrador</option></select>}</label>
<div className="um-modal-cell um-modal-actions"><span className="um-modal-label">Conta</span><div>{modal.user.emailVerified ? <button type="button" className="um-modal-btn" disabled={busy || !modal.user.active} onClick={() => open({ kind: "email", user: modal.user })}><UmKey size={14} /> Redefinir senha</button> : <button type="button" className="um-modal-btn" disabled={busy} onClick={() => open({ kind: "invite", user: modal.user })}><UmSend size={14} /> Reenviar convite</button>}<button type="button" className="um-modal-btn danger" disabled={busy} onClick={() => open({ kind: "delete", user: modal.user })}><Trash2 size={14} /> Excluir</button></div></div>
</div>}<div className="user-permissions-editor"><header><div><strong>Permissões do sistema</strong><small>Ative ou desative cada acesso para este usuário.</small></div><span className={`permission-mode ${canManageUsers && modal.user.id !== currentUser.id ? "editable" : "locked"}`}>{canManageUsers && modal.user.id !== currentUser.id ? "Edição protegida" : "Somente leitura"}</span></header><div className="user-permissions-list">{(["operacao", "juridico", "inteligencia", "administrativo"] as const).map((group) => { const entries = permissionCatalog.filter((entry) => entry.group === group); if (!entries.length) return null; return <div className="user-permissions-group" key={group}><h4>{permissionGroupLabel[group]}</h4><div className="user-permissions-group-items">{entries.map(({ key, label, description, protected: isProtected }) => { const draft = permissionDraft ?? modal.user!.permissions; const locked = !canManageUsers || modal.user!.id === currentUser.id || Boolean(isProtected); return <div className={`user-permission-item${draft[key] ? " enabled" : ""}${locked ? " locked" : ""}`} key={key}><div><strong>{label}</strong><small>{description}</small>{isProtected && <em>Exclusivo do administrador mestre</em>}</div><Toggle checked={draft[key]} disabled={locked || busy} label={`Acesso a ${label}`} ariaLabel={`Permissão ${label} de ${modal.user!.name}`} onChange={(checked) => setPermissionDraft((current) => ({ ...(current ?? draft), [key]: checked }))} /></div>; })}</div></div>; })}</div><div className="user-permissions-group um-extra"><h4>Intimações: o que a pessoa vê</h4><div className="user-permissions-group-items">{(() => { const locked = !canManageUsers || modal.user!.id === currentUser.id || Boolean(modal.user!.isOwner); const on = Boolean(modal.user!.isOwner) || coverageDraft; return <div className={`user-permission-item um-coverage${on ? " enabled" : ""}${locked ? " locked" : ""}`}><div><strong>Ver todas as intimações</strong><small>{on ? "Vê todas as intimações do escritório (cobertura)." : "Vê só as intimações com tarefa para a pessoa ou em que ela é a responsável."}</small></div><Toggle checked={on} disabled={locked || busy} label="Ver todas as intimações" ariaLabel={`Ver todas as intimações: ${modal.user!.name}`} onChange={(checked) => setCoverageDraft(checked)} /></div>; })()}</div></div>
<div className="user-permissions-group um-extra"><h4>API Hub · por módulo</h4><div className="user-permissions-group-items">{API_HUB_MODULES.map((item) => { const locked = !canManageUsers || modal.user!.id === currentUser.id || Boolean(modal.user!.isOwner); const on = Boolean(modal.user!.isOwner) || modulesDraft.includes(item.id); return <div className={`user-permission-item${on ? " enabled" : ""}${locked ? " locked" : ""}`} key={item.id}><div><strong>{item.label}</strong><small>{item.description}</small></div><Toggle checked={on} disabled={locked || busy} label={item.label} ariaLabel={`API Hub ${item.label} de ${modal.user!.name}`} onChange={(checked) => setModulesDraft((current) => checked ? [...new Set([...current, item.id])] : current.filter((module) => module !== item.id))} /></div>; })}</div></div>
<p className="user-permissions-note">Cada permissão libera uma área específica do sistema. Toda alteração é validada pela API e registrada no histórico.</p><small className="user-permissions-owner-note">{modal.user.isOwner ? "O administrador master tem acesso completo e protegido: ninguém altera os acessos dele." : modal.user.role === "admin" ? "Mestre: acessa somente o que o administrador master liberar." : "As permissões só podem ser alteradas pelo administrador master."}</small>{error && <p className="form-error">{error}</p>}{canManageUsers && modal.user.id !== currentUser.id && <div className="modal-actions"><button type="button" className="outline" onClick={() => setModal(null)}>Cancelar</button><button type="button" className="primary" disabled={busy} onClick={() => void saveProfilePermissions()}>{busy ? "Salvando..." : "Salvar permissões"}</button></div>}</div></div></Modal>}
    {profileImage && <div className="image-lightbox" role="dialog" aria-modal="true" aria-label="Foto do usuário em tamanho completo" onMouseDown={(event) => event.target === event.currentTarget && setProfileImage(null)}><button type="button" className="image-lightbox-close" aria-label="Fechar foto" onClick={() => setProfileImage(null)}><X size={22} /></button><img src={profileImage.url} alt={profileImage.alt} /></div>}
  </section>;
}

function Toggle({ checked, defaultChecked, disabled, label, ariaLabel, name, onChange }: { checked?: boolean; defaultChecked?: boolean; disabled?: boolean; label: string; ariaLabel?: string; name?: string; onChange?: (checked: boolean) => void }) {
  const state = checked === undefined ? { defaultChecked } : { checked };
  return <label className="toggle" title={label}><input type="checkbox" name={name} aria-label={ariaLabel ?? label} {...state} disabled={disabled} onChange={(event) => onChange?.(event.target.checked)} /><span /></label>;
}

function formatAudioDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

function AudioPreview({ src, recordedDuration }: { src: string; recordedDuration?: number }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(recordedDuration ?? 0);

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play(); else audio.pause();
  }

  function seek(value: number) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = value;
    setCurrentTime(value);
  }

  return <div className="audio-preview-player">
    <audio ref={audioRef} src={src} preload="metadata" onLoadedMetadata={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : recordedDuration ?? 0)} onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
    <button type="button" className="audio-preview-play" onClick={togglePlayback} aria-label={playing ? "Pausar prévia do áudio" : "Ouvir prévia do áudio"}>{playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
    <span className="audio-preview-mic"><Mic size={18} /></span>
    <div className="audio-preview-body"><span><strong>Prévia do áudio</strong><small>Ouça antes de enviar</small></span><div className="audio-preview-track"><input type="range" min={0} max={Math.max(duration, 0.1)} step="0.01" value={Math.min(currentTime, Math.max(duration, 0.1))} onChange={(event) => seek(Number(event.target.value))} aria-label="Posição da prévia do áudio" style={{ "--audio-progress": `${duration ? (currentTime / duration) * 100 : 0}%` } as React.CSSProperties} /><time>{formatAudioDuration(currentTime)} / {formatAudioDuration(duration)}</time></div></div>
  </div>;
}

function Modal({ title, subtitle, tone, className, onClose, children }: { title: string; subtitle: string; tone?: "danger"; className?: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => { const close = (event: KeyboardEvent) => event.key === "Escape" && onClose(); addEventListener("keydown", close); return () => removeEventListener("keydown", close); }, [onClose]);
  return <ModalShell title={title} subtitle={subtitle} tone={tone} className={className} icon={tone === "danger" ? <Trash2 /> : <ShieldCheck />} onClose={onClose}>{children}</ModalShell>;
}

function formatWaitingTime(waitingSince: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - new Date(waitingSince).getTime()) / 60_000));
  if (minutes < 1) return "menos de 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}min` : `${hours}h`;
}

const lastMessageTypeLabel: Record<string, string> = { audio: "🎤 Áudio", image: "📷 Imagem", video: "🎬 Vídeo", document: "📎 Documento" };

/** Linha de prévia da conversa: texto da última mensagem; mídia sem legenda mostra o tipo; sem mensagens, avisa. */
function conversationPreview(conversation: Conversation): string {
  if (conversation.lastMessage) return conversation.lastMessage;
  if (conversation.lastMessageType && lastMessageTypeLabel[conversation.lastMessageType]) return lastMessageTypeLabel[conversation.lastMessageType];
  return "Cadastrado · ainda sem conversa no WhatsApp";
}

function ConversationRow({ conversation, channelLabel, active, now, onClick }: { conversation: Conversation; channelLabel: string; active: boolean; now: number; onClick: () => void }) {
  const displayName = conversationDisplayName(conversation);
  const stage = leadStageValue(conversation.stage);
  const channelClass = conversation.instanceRef === "env-default" ? "channel-trafego" : "channel-managed";
  return <button className={`conversation-row ${active ? "active" : ""}`} onClick={onClick}><Avatar name={displayName} imageUrl={conversation.avatarUrl} online={conversation.online} size="sm" /><span><strong>{displayName.replace(/ · \(\d{2}\).*$/, "")}</strong>{!conversation.isGroup && !/@lid$/i.test(conversation.phone) && <span className="conversation-phone">{formatBrazilianPhone(conversation.phone)}</span>}<small>{conversationPreview(conversation)}</small><span className="conversation-meta">{conversation.isGroup && <em className="conversation-channel channel-group"><Users size={11} /> Grupo</em>}<em className={`conversation-channel ${channelClass}`}>{channelLabel}</em>{conversation.archived && <em className="conversation-archived"><Archive size={11} />Arquivada</em>}{stage ? <em className="conversation-lead-stage stage-badge" style={{ "--stage-color": leadStageColor(stage) } as React.CSSProperties}>{leadStageLabel(stage)}</em> : <em className={`conversation-service-status ${conversation.serviceStatus}`}>{serviceStatusLabel[conversation.serviceStatus]}</em>}{conversation.lunaAutonomousEnabled && <em className="conversation-luna"><Bot size={11} />Luna ativa</em>}{conversation.waitingSince && <em className="conversation-waiting"><Clock3 size={11} />Aguardando há {formatWaitingTime(conversation.waitingSince, now)}</em>}{conversation.assigneeName && <em className="conversation-assignee"><i />{conversation.assigneeName} atendendo</em>}</span></span><time>{formatTime(conversation.lastMessageAt)}{conversation.unreadCount > 0 && <b aria-label={`${conversation.unreadCount} ${conversation.unreadCount === 1 ? "mensagem não lida" : "mensagens não lidas"}`}>{conversation.unreadCount}</b>}</time></button>;
}
function Brand() { return <div className="brand"><img src="/karrer-logo.png" alt="Karrer & Advogados" /></div>; }
function Avatar({ name, imageUrl, online, size = "md", onClick }: { name: string | null; imageUrl?: string | null; online?: boolean; size?: "xs" | "sm" | "md"; onClick?: () => void }) { const [failed, setFailed] = useState(false); useEffect(() => setFailed(false), [imageUrl]); const content = <>{imageUrl && !failed ? <img src={imageUrl} alt={`Foto de ${name ?? "usuário"}`} loading="lazy" onError={() => setFailed(true)} /> : initials(name)}{online && <i />}</>; return onClick ? <button type="button" className={`avatar avatar-button ${size}`} aria-label={`Abrir foto de ${name ?? "usuário"}`} onClick={onClick}>{content}</button> : <div className={`avatar ${size}`}>{content}</div>; }
function formatLastSeen(value: string): string {
  const date = new Date(value);
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return `hoje às ${time}`;
  if (days === 1) return `ontem às ${time}`;
  return `${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} às ${time}`;
}
/** Presença em tempo real: digitando/gravando > online agora > visto por último. */
function PresenceText({ conversation }: { conversation: Conversation }) {
  if (conversation.isGroup) return null;
  if (conversation.presenceStatus === "composing") return <em className="presence-live">digitando…</em>;
  if (conversation.presenceStatus === "recording") return <em className="presence-live">gravando áudio…</em>;
  if (conversation.online) return <em className="presence-online">Online agora</em>;
  return <span>{conversation.lastSeenAt ? `Visto por último ${formatLastSeen(conversation.lastSeenAt)}` : "Visto por último indisponível"}</span>;
}
function ClassificationBadge({ value }: { value: Classification }) { return <span className={`badge ${value}`}>Lead {classificationLabel[value].toLowerCase()}</span>; }
function CompactSelect({ className, label, value, options, disabled, icon, onChange }: { className: string; label: string; value: string; options: Array<{ value: string; label: string }>; disabled?: boolean; icon?: React.ReactNode; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => option.value === value) ?? options[0];
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => { document.removeEventListener("pointerdown", closeOutside); document.removeEventListener("keydown", closeOnEscape); };
  }, [open]);
  return <div ref={rootRef} className={`compact-select ${className} ${open ? "open" : ""}`}>
    <button type="button" className="compact-select-trigger" aria-label={label} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={() => setOpen((current) => !current)}>
      {icon && <span className="compact-select-icon">{icon}</span>}
      <span className="compact-select-copy"><small>{label === "Direcionar atendimento" ? "Atendente" : label === "Canal" ? "Canal" : label === "Ordenar" ? "Ordenar por" : "Status"}</small><strong>{selected?.label ?? "Selecione"}</strong></span>
      <ChevronDown className="compact-select-chevron" size={15} />
    </button>
    {open && <div className="compact-select-menu" role="listbox" aria-label={`${label} — opções`}>{options.map((option) => <button type="button" role="option" aria-selected={option.value === value} className={option.value === value ? "selected" : ""} key={option.value || "empty"} onClick={() => { onChange(option.value); setOpen(false); }}><span>{option.label}</span><Check size={15} /></button>)}</div>}
  </div>;
}
function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) { return <label className="search-box"><Search size={16} /><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />{value && <button type="button" className="search-box-clear" aria-label="Limpar busca" onClick={(event) => { event.preventDefault(); onChange(""); }}><X size={14} /></button>}</label>; }
/** Etapa → tipo de contrato que ela registra na página Contratos ("Aguardando contrato" = contrato enviado, aguardando assinatura). */
function contractKindOfStage(stage: string | null | undefined): "sent" | "signed" | null {
  if (stage === "contract_sent" || stage === "awaiting_contract") return "sent";
  return stage === "contract_signed" ? "signed" : null;
}

/** Reabre um lead perdido (só pela página Clientes): volta para o chat e o histórico fica registrado. */
async function reopenLostLead(conversationId: string, refresh: () => Promise<void>): Promise<void> {
  if (!window.confirm("Reabrir este lead? Ele volta para o chat de atendimento.")) return;
  try { await api("/api/conversations/" + conversationId + "/lead-loss", { method: "DELETE" }); await refresh(); }
  catch (reason) { window.alert(reason instanceof Error ? reason.message : "Não foi possível reabrir o lead."); }
}
function leadLossLabel(code: string | null | undefined): string { return LEAD_LOSS_REASONS.find(([value]) => value === code)?.[1] ?? "Motivo não informado"; }

/** Selo do estado do lead, colorido pela operação (verde = contrato assinado, laranja = contrato enviado, amarelo = aguardando…). */
function LeadStageBadge({ stage, lost = false }: { stage: string | null | undefined; lost?: boolean }) {
  const value = leadStageValue(stage);
  if (lost) return <span className="stage-badge" style={{ "--stage-color": "#9b2c2c" } as React.CSSProperties}><i />Lead perdido</span>;
  return <span className="stage-badge" style={{ "--stage-color": leadStageColor(stage) } as React.CSSProperties}><i />{value ? leadStageLabel(value) : "Novo contato"}</span>;
}
function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) { return <button className={`chip ${active ? "active" : ""}`} onClick={onClick}>{children}</button>; }
/** "agora", "há 12 min", "há 3 h", "ontem", "há 4 dias"; acima de 30 dias devolve null (usa a data). */
/** Mesmo nome que o selo do card mostra (etapa vazia ou desconhecida = Novo contato). */
function funnelStageLabel(stage: string | null | undefined): string { const value = leadStageValue(stage); return value ? leadStageLabel(value) : "Novo contato"; }
/** Dia e hora curtos: "18/12 às 07h06". Sem ano, que ocupa espaço e raramente importa aqui. */
function shortDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const day = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit" }).format(date);
  const time = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date).replace(":", "h");
  return `${day} às ${time}`;
}

interface AttendantAccess { online: boolean; lastLoginAt: string | null; lastSeenAt: string | null; lastExitAt: string | null; lastPage: string | null }

const pageLabel: Record<string, string> = { chat: "Chat", leads: "Leads", clients: "Clientes", tasks: "Tarefas", processes: "Processos", publications: "Intimações", dashboard: "Painel", settings: "Configurações", agents: "Agentes", accessory: "Assessoria", controladoria: "Controladoria", contracts: "Contratos" };

/**
 * Uma linha só sobre o acesso. Quem está online mostra a atividade; quem não está mostra quando foi visto
 * pela última vez. "Saiu" só aparece quando a pessoa realmente saiu por último — fechar a aba não conta,
 * e o servidor já devolve `lastExitAt` em branco nesse caso.
 */
function accessLabel(person: AttendantAccess): string {
  if (person.online) {
    const page = person.lastPage ? pageLabel[person.lastPage] ?? person.lastPage : null;
    const seen = relativeContact(person.lastSeenAt);
    return page ? `Em ${page}${seen && seen !== "agora" ? ` · ${seen}` : ""}` : seen ? `Ativo ${seen}` : "Ativo agora";
  }
  if (person.lastExitAt) return `Saiu ${shortDateTime(person.lastExitAt) ?? ""}`.trim();
  const seen = shortDateTime(person.lastSeenAt);
  return seen ? `Visto ${seen}` : "Nunca entrou";
}

/** Tudo o que se sabe do acesso, no title: entrada, atividade e saída. */
function accessTitle(person: AttendantAccess): string {
  const parts = [
    person.lastLoginAt ? `Último login: ${shortDateTime(person.lastLoginAt)}` : "Nunca fez login",
    person.lastSeenAt ? `Última atividade: ${shortDateTime(person.lastSeenAt)}` : null,
    person.lastExitAt ? `Saída: ${shortDateTime(person.lastExitAt)}` : null,
    person.lastPage ? `Última página: ${pageLabel[person.lastPage] ?? person.lastPage}` : null,
  ].filter(Boolean);
  return parts.join("\n");
}

function relativeContact(value: string | null | undefined): string | null {
  if (!value) return null;
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days === 1) return "ontem";
  return days <= 30 ? `há ${days} dias` : null;
}
/** Aviso flutuante de confirmação (por cima de modais): verde ao salvar, vermelho em erro; some sozinho. */
function SaveToast({ tone, message, onDone }: { tone: "success" | "error"; message: string; onDone: () => void }) {
  useEffect(() => { const timer = window.setTimeout(onDone, tone === "success" ? 4500 : 8000); return () => window.clearTimeout(timer); }, []);
  return createPortal(<div className={`cp-toast ${tone}`} role={tone === "error" ? "alert" : "status"} aria-live="polite">
    <i aria-hidden="true">{tone === "success" ? <UmShield size={18} /> : <X size={18} />}</i>
    <div><strong>{tone === "success" ? "Configurações salvas" : "Não foi possível salvar"}</strong><span>{message}</span></div>
    <button type="button" aria-label="Dispensar aviso" onClick={onDone}><X size={15} /></button>
  </div>, document.body);
}
function LeadKpi({ label, value, detail, icon, tone, active, share, onClick }: { label: string; value: number; detail: string; icon: React.ReactNode; tone: string; active: boolean; share?: number; onClick: () => void }) {
  return <button type="button" className={`kpi cp-kpi ${tone}${active ? " active" : ""}`} aria-pressed={active} onClick={onClick} title={active ? "Clique para tirar o filtro" : `Filtrar: ${label}`}>
    <span className="cp-kpi-head"><i>{icon}</i>{label}</span><strong>{value.toLocaleString("pt-BR")}</strong><small>{detail}{share !== undefined && share > 0 ? ` · ${Math.round(share * 100)}%` : ""}</small>
    {share !== undefined && <span className="cp-kpi-bar" aria-hidden="true"><em style={{ width: `${Math.round(share * 100)}%` }} /></span>}
  </button>;
}
function Kpi({ label, value, detail, dark, tone }: { label: string; value: string | number; detail: string; dark?: boolean; tone?: Classification }) { return <div className={`kpi ${dark ? "dark" : ""} ${tone ?? ""}`}><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>; }
function ClientTypeChoiceModal({ onClose, onChoose }: { onClose: () => void; onChoose: (type: ClientType) => void }) {
  return <Modal title="Novo cadastro" subtitle="Antes de preencher, informe de onde vem este cliente. Isso fica gravado no banco." onClose={onClose}>
    <div className="client-type-choice" role="group" aria-label="Tipo de cliente">
      <button type="button" className="client-type-option new" onClick={() => onChoose("new")}><Sparkles size={22} /><strong>Cliente novo</strong><span>Está fechando conosco agora, normalmente chegou pelo tráfego. Continua contando no funil de leads.</span></button>
      <button type="button" className="client-type-option existing" onClick={() => onChoose("existing")}><ShieldCheck size={22} /><strong>Cliente antigo da Karrer</strong><span>Já é cliente da casa. Fica identificado como cliente Karrer e não entra nas métricas de novos leads.</span></button>
    </div>
  </Modal>;
}

/**
 * Campo da ficha. Com `validate`, confere o que foi digitado ao sair do campo e mostra o aviso
 * embaixo dele — antes isso só aparecia depois de salvar, numa mensagem no topo da ficha.
 * O aviso some assim que a pessoa começa a corrigir, para não ficar brigando com quem digita.
 */
function Field({ label, validate, onBlur, onInput, ...input }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; validate?: (value: string) => string | null }) {
  const [erro, setErro] = useState<string | null>(null);
  return <label className={erro ? "field-invalid" : undefined}>{label}
    <input
      {...input}
      aria-invalid={erro ? true : undefined}
      onBlur={(event) => { if (validate) setErro(validate(event.currentTarget.value)); onBlur?.(event); }}
      onInput={(event) => { if (erro) setErro(null); onInput?.(event); }}
    />
    {erro && <small className="field-error" role="alert">{erro}</small>}
  </label>;
}

function ServiceAreaSection({ defaultArea, defaultDetails, defaultBank, defaultCcb, defaultClassification, defaultLeadStage }: { defaultArea: string; defaultDetails: Record<string, string>; defaultBank: string; defaultCcb: string; defaultClassification: Classification | null; defaultLeadStage: string }) {
  const initialArea = serviceAreaOptions.some((option) => option.value === defaultArea) ? defaultArea as ServiceAreaValue : "financial";
  const [area, setArea] = useState<ServiceAreaValue>(initialArea);
  const [bank, setBank] = useState(defaultBank);
  const [ccb, setCcb] = useState(defaultCcb);
  const extraFields = serviceAreaExtraFields[area];
  return <div className="service-area-block">
    <div className="service-area-head">
      <label className="service-area-picker">Área principal<select name="serviceArea" value={area} onChange={(event) => setArea(event.target.value as ServiceAreaValue)}>{serviceAreaOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>
      <div className="service-area-summary"><strong>{serviceAreaLabel(area)}</strong><span>{area === "financial" ? "Dados comerciais e de crédito" : "Dados iniciais para direcionar o atendimento"}</span></div>
    </div>
    {area === "financial" ? <div className="form-grid service-area-fields financial-fields"><BankField key={area} defaultValue={bank} onValueChange={setBank} /><Field label="CCB" name="ccb" value={ccb} onChange={(event) => setCcb(event.target.value)} /></div> : <div className="form-grid service-area-fields">{extraFields.map((field) => <label key={field.key}>{field.label}<input name={`sad_${field.key}`} type={field.type === "date" ? "date" : "text"} defaultValue={defaultDetails[field.key] ?? ""} placeholder={field.placeholder} /></label>)}</div>}
    {area !== "financial" && <><input type="hidden" name="bank" value={bank} /><input type="hidden" name="ccb" value={ccb} /></>}
    <div className="form-grid service-area-common"><label>Classificação<select name="classification" defaultValue={defaultClassification ?? "warm"}><option value="hot">Quente</option><option value="warm">Morno</option><option value="cold">Frio</option></select></label><label>Etapa do lead<select name="leadStage" defaultValue={defaultLeadStage}><option value="">Não classificado</option>{leadStageOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label></div>
    <p className="service-area-note">Os campos desta área são salvos junto ao cadastro e continuam disponíveis quando o cliente for editado.</p>
  </div>;
}

function FormSection({ icon, title, subtitle, children }: { icon: React.ReactNode; title: string; subtitle?: string; children: React.ReactNode }) {
  return <section className="form-section">
    <header className="form-section-header">{icon}<div><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</div></header>
    {children}
  </section>;
}

function BankField({ defaultValue, onValueChange }: { defaultValue: string; onValueChange?: (value: string) => void }) {
  const known = (bankOptions as readonly string[]).includes(defaultValue);
  const [choice, setChoice] = useState(defaultValue === "" ? "" : known ? defaultValue : "custom");
  const [custom, setCustom] = useState(known ? "" : defaultValue);
  useEffect(() => { onValueChange?.(choice === "custom" ? custom : choice); }, [choice, custom, onValueChange]);
  return <div className="field bank-field">
    <label>Banco / Financeira
      <select value={choice} onChange={(event) => setChoice(event.target.value)}>
        <option value="">Selecione...</option>
        {bankOptions.map((bank) => <option key={bank} value={bank}>{bank}</option>)}
        <option value="custom">Outro (digitar)</option>
      </select>
    </label>
    {choice === "custom"
      ? <input className="bank-custom-input" name="bank" placeholder="Nome do banco ou financeira" value={custom} onChange={(event) => setCustom(event.target.value)} />
      : <input type="hidden" name="bank" value={choice} />}
  </div>;
}

function ClientOriginField({ defaultOrigin, defaultReferrerName }: { defaultOrigin: Contact["origin"] | ""; defaultReferrerName: string }) {
  const [origin, setOrigin] = useState(defaultOrigin);
  const isReferral = origin === "referral";
  return <div className="client-origin-field">
    <label>Como conheceu a Karrer?
      <select name="origin" value={origin ?? ""} onChange={(event) => setOrigin(event.target.value as Contact["origin"] | "")}>
        <option value="">Não informado</option>
        <option value="instagram">Instagram</option>
        <option value="traffic">Tráfego</option>
        <option value="referral">Indicação</option>
      </select>
    </label>
    {isReferral && <label className="referrer-field">Nome de quem indicou *
      <input name="referrerName" defaultValue={defaultReferrerName} placeholder="Digite o nome da pessoa" required />
    </label>}
    <small className="client-origin-hint">Essa informação ajuda a identificar quais canais trazem novos clientes.</small>
  </div>;
}

function ProcessTypeSection({ defaultType, defaultDetails }: { defaultType: string; defaultDetails: Record<string, string> }) {
  const [type, setType] = useState(defaultType);
  const extraFields = processTypeExtraFields[type as keyof typeof processTypeExtraFields] ?? [];
  return <div className="process-type-block">
    <label className="process-type-select">Tipo de processo
      <select name="processType" value={type} onChange={(event) => setType(event.target.value)}>
        <option value="">Não definido</option>
        {processTypeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
    {extraFields.length > 0 && <div className="process-type-extra-fields">
      {extraFields.map((extraField) => <label key={extraField.key}>{extraField.label}
        <input type={extraField.type === "date" ? "date" : "text"} name={`ptd_${extraField.key}`} defaultValue={defaultDetails[extraField.key] ?? ""} placeholder={extraField.placeholder} />
      </label>)}
    </div>}
  </div>;
}
function Empty({ text, large, dark }: { text: string; large?: boolean; dark?: boolean }) { return <div className={`empty ${large ? "large" : ""} ${dark ? "dark" : ""}`}><MessageCircle /><p>{text}</p></div>; }

export default App;
