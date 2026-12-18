import { ClaudeTaskCard } from "./ClaudeTaskCard";
import { GenerationCreditsTab } from "./GenerationCreditsTab";
import { SecretGuide } from "./ApiHubGuide";
import { IntegrationsSection } from "./ApiHubIntegrations";
import { DocsTab, WebhooksTab } from "./ApiHubDocs";
import {
  AlertTriangle,
  BookOpen,
  Cable,
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Clock3,
  Gauge,
  Globe,
  Link2,
  Radio,
  Smartphone,
  KeyRound,
  Layers,
  LoaderCircle,
  Mail,
  MessageCircle,
  MonitorCog,
  Network,
  Search,
  Settings,
  Sparkles,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  Webhook,
  XCircle,
  GitBranch,
  Activity,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useRef, useState, createContext, useContext } from "react";
import { api, ApiError } from "./api";
import { ModalActions, ModalShell } from "./ui";
import { McpTab } from "./McpTab";
import "./api-hub-cards.css";
import type { ApiHubEvent, ApiHubInstance, ApiHubSecretStatus, ApiHubSummary, User } from "./types";

type ApiHubTab = "diagnostic" | "connections" | "monitor" | "secrets" | "mcp" | "credits" | "webhooks" | "docs";
/** Se a pessoa pode gerenciar instâncias (editar, desconectar, importar); sem isso os cartões ficam só com status e QR Code. */
const InstanceManageContext = createContext(true);

const emptySummary: ApiHubSummary = {
  instances: [],
  metrics: { total: 0, success: 0, errors: 0 },
  events: [],
  secrets: [],
};

type PaginatedApiHubEvents = {
  events: ApiHubEvent[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

const emptyEventPage: PaginatedApiHubEvents = {
  events: [],
  page: 1,
  pageSize: 8,
  total: 0,
  totalPages: 0,
};

const QR_AUTO_REFRESH_LIMIT = 3;
const QR_REFRESH_INTERVAL_MS = 15_000;

function formatManausDate(value: string | null): string {
  if (!value) return "Ainda não verificado";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data inválida";
  return date.toLocaleString("pt-BR", { timeZone: "America/Manaus", dateStyle: "short", timeStyle: "short" });
}

function instanceStatus(instance: ApiHubInstance): { label: string; tone: "online" | "warning" | "offline" | "unknown" } {
  if (instance.connected && instance.smartphoneConnected) return { label: "Conectado", tone: "online" };
  if (!instance.lastCheckedAt && instance.lastStatusCode === null) return { label: "Não verificada", tone: "unknown" };
  if (!instance.connected) return { label: "Desconectado", tone: "offline" };
  return { label: "Atenção", tone: "warning" };
}

function eventLabel(event: ApiHubEvent): string {
  return event.eventType
    .replace(/^zapi\./, "")
    .replace(/^api-hub\./, "")
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (value) => value.toUpperCase());
}

export function ApiHubPage({ currentUser }: { currentUser: User }) {
  const [tab, setTab] = useState<ApiHubTab>(() => {
    // Abre na primeira aba que a pessoa pode ver (o principal e quem tem Diagnóstico abrem no Diagnóstico).
    const allowed = currentUser.apiHubModules ?? [];
    if (currentUser.isOwner || allowed.includes("diagnostico")) return "diagnostic";
    const order: Array<[ApiHubTab, string]> = [["connections", "conexoes"], ["monitor", "monitor"], ["secrets", "secrets"], ["webhooks", "webhooks"], ["docs", "docs"], ["credits", "creditos"], ["mcp", "mcp"]];
    return order.find(([, module]) => allowed.includes(module))?.[0] ?? "connections";
  });
  const [summary, setSummary] = useState<ApiHubSummary>(emptySummary);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [qrInstance, setQrInstance] = useState<ApiHubInstance | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrRefreshes, setQrRefreshes] = useState(0);
  const [qrConnected, setQrConnected] = useState(false);
  const [qrExpiresAt, setQrExpiresAt] = useState<number | null>(null);
  const [qrNow, setQrNow] = useState(() => Date.now());
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [eventSource, setEventSource] = useState("all");
  const [eventPage, setEventPage] = useState(1);
  const [eventPageSize, setEventPageSize] = useState(8);
  const [eventData, setEventData] = useState<PaginatedApiHubEvents>(emptyEventPage);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [editInstance, setEditInstance] = useState<ApiHubInstance | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [secretFormOpen, setSecretFormOpen] = useState(false);
  const [secretBusy, setSecretBusy] = useState<string | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const instancesRef = useRef<ApiHubInstance[]>([]);

  type InstanceStatusResponse = { ok: boolean; statusCode: number | null; connected: boolean; smartphoneConnected: boolean; phone: string | null; error?: string | null };

  const applyInstanceStatus = useCallback((instanceId: string, data: InstanceStatusResponse) => {
    setSummary((current) => ({
      ...current,
      instances: current.instances.map((item) => item.id === instanceId ? {
        ...item,
        connected: data.connected,
        smartphoneConnected: data.smartphoneConnected,
        phone: data.phone,
        lastStatusCode: data.statusCode,
        lastCheckedAt: new Date().toISOString(),
        lastError: data.error ?? null,
      } : item),
    }));
  }, []);

  const refreshInstanceStatuses = useCallback(async (instances: ApiHubInstance[], showNotice = false) => {
    const results = await Promise.all(instances.map(async (instance) => {
      try {
        const data = await api<InstanceStatusResponse>(`/api/api-hub/zapi/instances/${encodeURIComponent(instance.id)}/status`);
        return { id: instance.id, connected: data.connected, smartphoneConnected: data.smartphoneConnected, phone: data.phone, lastStatusCode: data.statusCode, lastCheckedAt: new Date().toISOString(), lastError: data.error ?? null };
      } catch (reason) {
        return { id: instance.id, connected: false, smartphoneConnected: false, phone: null, lastStatusCode: null, lastCheckedAt: new Date().toISOString(), lastError: reason instanceof ApiError ? reason.message : "Não foi possível consultar a instância." };
      }
    }));
    setSummary((current) => ({ ...current, instances: current.instances.map((instance) => { const result = results.find((candidate) => candidate.id === instance.id); return result ? { ...instance, ...result } : instance; }) }));
    if (showNotice) setNotice(`${results.length} instância(s): status atualizado.`);
  }, []);

  const loadSummary = useCallback(async (showLoader = false, verifyInstances = false) => {
    if (showLoader) setRefreshing(true);
    setError("");
    try {
      const data = await api<ApiHubSummary>("/api/api-hub/summary");
      setSummary(data);
      if ((verifyInstances || showLoader) && data.instances.length) await refreshInstanceStatuses(data.instances, showLoader);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível carregar o API Hub.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [refreshInstanceStatuses]);

  const loadEventPage = useCallback(async (page: number, pageSize: number, source: string) => {
    setEventsLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (source !== "all") params.set("source", source);
      const data = await api<PaginatedApiHubEvents>(`/api/api-hub/events?${params.toString()}`);
      setEventData(data);
      if (data.page !== page) setEventPage(data.page);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível carregar os eventos.");
    } finally {
      setEventsLoading(false);
    }
  }, []);

  useEffect(() => { void loadSummary(false, true); }, [loadSummary]);

  useEffect(() => {
    instancesRef.current = summary.instances;
  }, [summary.instances]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible" || qrInstance || !instancesRef.current.length) return;
      void refreshInstanceStatuses(instancesRef.current);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [qrInstance, refreshInstanceStatuses]);

  useEffect(() => {
    if (tab !== "monitor") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadSummary();
      void loadEventPage(eventPage, eventPageSize, eventSource);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [eventPage, eventPageSize, eventSource, loadEventPage, loadSummary, tab]);

  useEffect(() => {
    if (tab === "monitor") void loadEventPage(eventPage, eventPageSize, eventSource);
  }, [eventPage, eventPageSize, eventSource, loadEventPage, tab]);

  const backfillNames = useCallback(async (instance: ApiHubInstance) => {
    if (!window.confirm(`Buscar nomes atualizados na Z-API para todos os contatos de ${instance.name} que estão sem nome? O processo roda em segundo plano e você acompanha no Monitor.`)) return;
    setStatusBusy(instance.id);
    setError("");
    try {
      await api(`/api/api-hub/zapi/instances/${encodeURIComponent(instance.id)}/backfill-names`, { method: "POST" });
      setNotice(`${instance.name}: atualização de nomes iniciada. Acompanhe no Monitor.`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível iniciar a atualização de nomes.");
    } finally {
      setStatusBusy(null);
    }
  }, []);

  const importChats = useCallback(async (instance: ApiHubInstance) => {
    if (!window.confirm(`Importar todos os chats de ${instance.name} (grupos e conversas 1:1) com as últimas 100 mensagens de cada um? O processo roda em segundo plano e você acompanha o progresso no Monitor.`)) return;
    setStatusBusy(instance.id);
    setError("");
    try {
      await api(`/api/api-hub/zapi/instances/${encodeURIComponent(instance.id)}/import-chats`, { method: "POST" });
      setNotice(`${instance.name}: importação iniciada. Acompanhe no Monitor.`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível iniciar a importação.");
    } finally {
      setStatusBusy(null);
    }
  }, []);

  const disconnectInstance = useCallback(async (instance: ApiHubInstance) => {
    if (!window.confirm(`Desconectar o celular de ${instance.name}? O aparelho precisará ler o QR Code novamente para reconectar.`)) return;
    setStatusBusy(instance.id);
    setError("");
    try {
      await api(`/api/api-hub/zapi/instances/${encodeURIComponent(instance.id)}/disconnect`, { method: "POST" });
      setNotice(`${instance.name}: desconectado. Use "Reconectar" para gerar um novo QR Code.`);
      await loadSummary(true);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível desconectar a instância.");
    } finally {
      setStatusBusy(null);
    }
  }, [loadSummary]);

  const checkInstance = useCallback(async (instance: ApiHubInstance) => {
    setStatusBusy(instance.id);
    setError("");
    try {
      const data = await api<InstanceStatusResponse>(`/api/api-hub/zapi/instances/${encodeURIComponent(instance.id)}/status`);
      applyInstanceStatus(instance.id, data);
      if (!data.ok && data.error) setError(data.error);
      setNotice(`${instance.name}: verificação concluída.`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível consultar a instância.");
    } finally {
      setStatusBusy(null);
    }
  }, [applyInstanceStatus]);

  const loadQr = useCallback(async (instanceId: string, mode: "initial" | "auto" | "manual" = "initial") => {
    setQrBusy(true);
    setError("");
    try {
      const data = await api<{ ok: boolean; qrCode?: string; error?: string; expiresInSeconds?: number }>(`/api/api-hub/zapi/instances/${encodeURIComponent(instanceId)}/qr`);
      if (!data.ok || !data.qrCode) throw new Error(data.error ?? "A Z-API não retornou um QR Code.");
      setQrCode(data.qrCode);
      setQrExpiresAt(Date.now() + (data.expiresInSeconds ?? 20) * 1_000);
      setQrNow(Date.now());
      if (mode === "auto") setQrRefreshes((current) => current + 1);
      if (mode === "manual") setQrRefreshes(0);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : reason instanceof Error ? reason.message : "Não foi possível gerar o QR Code.");
    } finally {
      setQrBusy(false);
    }
  }, []);

  const refreshQrStatus = useCallback(async (instance: ApiHubInstance) => {
    try {
      const data = await api<InstanceStatusResponse>(`/api/api-hub/zapi/instances/${encodeURIComponent(instance.id)}/status`);
      applyInstanceStatus(instance.id, data);
      if (data.connected) {
        setQrConnected(true);
        setNotice(`${instance.name}: conexão estabelecida.`);
        setQrInstance(null);
        setQrCode(null);
        setQrRefreshes(0);
        setQrExpiresAt(null);
      }
    } catch {
      // Uma falha transitória de status não interrompe a leitura do QR Code.
    }
  }, [applyInstanceStatus]);

  useEffect(() => {
    if (!qrInstance) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshQrStatus(qrInstance);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [qrInstance, refreshQrStatus]);

  useEffect(() => {
    if (!qrInstance || qrConnected || qrRefreshes >= QR_AUTO_REFRESH_LIMIT) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadQr(qrInstance.id, "auto");
    }, QR_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [loadQr, qrConnected, qrInstance, qrRefreshes]);

  useEffect(() => {
    if (!qrExpiresAt) return;
    const update = () => setQrNow(Date.now());
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, [qrExpiresAt]);

  const qrSecondsRemaining = qrExpiresAt ? Math.max(0, Math.ceil((qrExpiresAt - qrNow) / 1_000)) : 0;

  function openQr(instance: ApiHubInstance) {
    setError("");
    setQrInstance(instance);
    setQrCode(null);
    setQrRefreshes(0);
    setQrConnected(false);
    setQrExpiresAt(null);
    void loadQr(instance.id, "initial");
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${label} copiado.`);
    } catch {
      setError("O navegador não permitiu copiar este valor.");
    }
  }

  async function saveEditedInstance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editInstance) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const instanceId = String(form.get("instanceId") ?? "").trim();
    const instanceToken = String(form.get("instanceToken") ?? "").trim();
    if (!name && !instanceId && !instanceToken) {
      setError("Preencha pelo menos um campo para atualizar a instância.");
      return;
    }
    setEditBusy(true);
    setError("");
    try {
      await api(`/api/api-hub/zapi/instances/${encodeURIComponent(editInstance.id)}`, {
        method: "PUT",
        body: JSON.stringify({
          name: name || undefined,
          instanceId: instanceId || undefined,
          instanceToken: instanceToken || undefined,
        }),
      });
      setEditInstance(null);
      setNotice("Credenciais atualizadas. Faça a verificação ou gere o QR Code novamente.");
      await loadSummary(true);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível atualizar a instância.");
    } finally {
      setEditBusy(false);
    }
  }

  async function createInstance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setFormBusy(true);
    setError("");
    try {
      await api("/api/api-hub/zapi/instances", {
        method: "POST",
        body: JSON.stringify({
          name: form.get("name"),
          instanceId: form.get("instanceId"),
          instanceToken: form.get("instanceToken"),
        }),
      });
      setFormOpen(false);
      setNotice("Instância cadastrada. O token foi armazenado cifrado.");
      await loadSummary(true);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível cadastrar a instância.");
    } finally {
      setFormBusy(false);
    }
  }

  async function saveSecret(name: string, value: string, integration?: string, label?: string, description?: string): Promise<boolean> {
    setSecretBusy(name);
    setError("");
    try {
      await api("/api/api-hub/secrets", {
        method: "POST",
        body: JSON.stringify({ name, value, integration, label, description }),
      });
      setNotice(`${label ?? name}: secret salvo com segurança.`);
      await loadSummary(false);
      return true;
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível salvar o secret.");
      return false;
    } finally {
      setSecretBusy(null);
    }
  }

  async function saveNewSecret(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("secretName") ?? "").trim().toUpperCase();
    if (await saveSecret(name, String(form.get("secretValue") ?? ""), String(form.get("secretIntegration") ?? "").trim(), String(form.get("secretLabel") ?? "").trim(), String(form.get("secretDescription") ?? "").trim())) setSecretFormOpen(false);
  }

  async function importEnvSecrets() {
    setImportBusy(true);
    setError("");
    try {
      const result = await api<{ imported: number; verified: number }>("/api/api-hub/secrets/import-env", { method: "POST" });
      setNotice(`${result.imported} secret(s) importado(s) e ${result.verified} registro(s) verificado(s) no banco.`);
      await loadSummary(false);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "NÃ£o foi possÃ­vel importar os secrets do Worker.");
    } finally {
      setImportBusy(false);
    }
  }

  async function deleteSecret(secret: ApiHubSecretStatus) {
    if (!window.confirm(`Remover o valor salvo de ${secret.label}?${secret.source === "env" ? " O valor do Worker continuará disponível como fallback." : ""}`)) return;
    setSecretBusy(secret.name);
    setError("");
    try {
      await api(`/api/api-hub/secrets/${encodeURIComponent(secret.name)}`, { method: "DELETE" });
      setNotice(`${secret.label}: valor salvo removido.`);
      await loadSummary(false);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Não foi possível remover o secret.");
    } finally {
      setSecretBusy(null);
    }
  }

  const configuredSecrets = summary.secrets.filter((secret) => secret.configured).length;
  const criticalMissing = summary.secrets.filter((secret) => secret.critical && !secret.configured).length;

  const owner = Boolean(currentUser.isOwner);
  // API Hub por módulo: o principal vê tudo; os demais, só os módulos liberados na central de usuários.
  const modules = currentUser.apiHubModules ?? [];
  const canModule = (module: string) => owner || modules.includes(module);
  const allTabs: Array<[ApiHubTab, string, typeof ShieldCheck, string]> = [["diagnostic", "Diagnóstico", ShieldCheck, "diagnostico"], ["connections", "Conexões", Server, "conexoes"], ["monitor", "Monitor", MonitorCog, "monitor"], ["secrets", "Secrets", KeyRound, "secrets"], ["webhooks", "Webhooks", Webhook, "webhooks"], ["docs", "Docs", BookOpen, "docs"], ["credits", "Créditos", Gauge, "creditos"], ["mcp", "MCP", Code2, "mcp"]];
  // "Conexões" é a visão enxuta de reconectar; quem tem Diagnóstico (ou é o principal) já tem as instâncias completas lá.
  const tabs = allTabs.filter(([key, , , module]) => key === "connections" ? !owner && canModule("conexoes") && !canModule("diagnostico") : canModule(module));
  const activeTab: ApiHubTab = tabs.some(([key]) => key === tab) ? tab : (tabs[0]?.[0] ?? "connections");
  const onlyConnections = !owner && tabs.length === 1 && tabs[0][0] === "connections";
  if (!owner && !tabs.length) return null;

  return <InstanceManageContext.Provider value={canModule("instancias")}><section className={`page api-hub-page${onlyConnections ? " api-hub-limited" : ""}`}>
    <div className="page-heading api-hub-heading">
      <div className="api-hub-hero-main"><span className="api-hub-hero-icon" aria-hidden="true"><Cable size={26} /></span><div><span className="eyebrow">{!onlyConnections ? "Administração" : "Conexão dos números"}</span><h1>API Hub</h1><p>{!onlyConnections ? "Central de integrações: números do WhatsApp, chaves, webhooks, eventos e conexões do Claude." : "Se um número cair, verifique o status e reconecte por QR Code."}</p>
        {!loading && <div className="api-hub-hero-stats">
          <span className={summary.instances.every((item) => item.connected && item.smartphoneConnected) ? "ok" : "warn"}><Wifi size={14} /><b>{summary.instances.filter((item) => item.connected && item.smartphoneConnected).length}/{summary.instances.length}</b> números conectados</span>
          {!onlyConnections && summary.secrets.length > 0 && <span className={summary.secrets.every((item) => item.configured) ? "ok" : "warn"}><KeyRound size={14} /><b>{summary.secrets.filter((item) => item.configured).length}/{summary.secrets.length}</b> secrets prontos</span>}
          {!onlyConnections && typeof summary.metrics?.total === "number" && summary.metrics.total > 0 && <span className={summary.metrics.errors ? "warn" : "ok"}><Activity size={14} /><b>{summary.metrics.total.toLocaleString("pt-BR")}</b> eventos · {summary.metrics.errors ?? 0} com erro</span>}
        </div>}
      </div></div>
      <div className="heading-actions"><button className="outline" type="button" onClick={() => void loadSummary(true)} disabled={refreshing}><RefreshCw size={15} className={refreshing ? "spin" : undefined} /> Atualizar</button>{canModule("instancias") && <button className="primary" type="button" onClick={() => setFormOpen(true)}><Plus size={16} /> Nova instância</button>}</div>
    </div>

    {!onlyConnections && <nav className="api-hub-tabs" aria-label="Seções do API Hub">
      {tabs.map(([key, label, Icon]) => <button key={key} type="button" className={activeTab === key ? "active" : ""} onClick={() => setTab(key)}><Icon size={16} />{label}</button>)}
    </nav>}

    {error && <div className="api-hub-alert error"><AlertTriangle size={17} /><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="Fechar aviso">×</button></div>}
    {notice && <div className="api-hub-alert success"><CheckCircle2 size={17} /><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Fechar aviso">×</button></div>}

    {loading ? <div className="api-hub-loading"><LoaderCircle className="spin" size={21} /> Carregando diagnóstico...</div> : activeTab === "connections" ? <div className="api-hub-content">
      <section className="api-hub-panel"><header><div><span className="eyebrow">Z-API</span><h2>Instâncias conectadas</h2><p>Verifique o status e, se o número caiu, abra a conexão por QR Code e leia no WhatsApp do aparelho.</p></div><Server size={24} /></header>
        <div className="api-hub-instance-grid">{summary.instances.length ? summary.instances.map((instance) => <InstanceCard key={instance.id} limited instance={instance} statusBusy={statusBusy === instance.id} onCheck={checkInstance} onQr={openQr} onEdit={setEditInstance} onDisconnect={disconnectInstance} onImportChats={importChats} onBackfillNames={backfillNames} />) : <div className="api-hub-empty"><Server size={28} /><span>Nenhuma instância cadastrada.</span></div>}</div></section>
    </div> : <>
      {activeTab === "diagnostic" && <DiagnosticTab summary={summary} configuredSecrets={configuredSecrets} criticalMissing={criticalMissing} statusBusy={statusBusy} onCheck={checkInstance} onQr={openQr} onEdit={setEditInstance} onDisconnect={disconnectInstance} onImportChats={importChats} onBackfillNames={backfillNames} />}
      {activeTab === "monitor" && <MonitorTab summary={summary} events={eventData.events} eventSource={eventSource} onEventSource={(value) => { setEventSource(value); setEventPage(1); }} page={eventData.page} pageSize={eventData.pageSize} total={eventData.total} totalPages={eventData.totalPages} eventsLoading={eventsLoading} onPage={setEventPage} onPageSize={(value) => { setEventPageSize(value); setEventPage(1); }} statusBusy={statusBusy} onCheck={checkInstance} onQr={openQr} onEdit={setEditInstance} onDisconnect={disconnectInstance} onImportChats={importChats} onBackfillNames={backfillNames} />}
      {activeTab === "secrets" && <SecretsTab onCopy={copyText} summary={summary} onNew={() => setSecretFormOpen(true)} onImport={importEnvSecrets} importBusy={importBusy} onSave={saveSecret} onDelete={deleteSecret} busyName={secretBusy} onGoToDiagnostic={() => setTab("diagnostic")} onEditInstance={setEditInstance} />}
      {activeTab === "credits" && <GenerationCreditsTab />}
      {activeTab === "mcp" && <McpTab onCopy={copyText} />}
      {activeTab === "webhooks" && <WebhooksTab instances={summary.instances} onCopy={copyText} />}
      {activeTab === "docs" && <DocsTab />}
    </>}

    {formOpen && <ModalShell eyebrow="API Hub" title="Cadastrar instância Z-API" subtitle="Conecte uma instância já criada na Z-API sem alterar a instância principal atual." icon={<Cable size={20} />} onClose={() => setFormOpen(false)}>
      <form className="api-hub-form" onSubmit={createInstance}>
        <label>Nome de identificação<input name="name" placeholder="Ex.: WhatsApp Atendimento" required maxLength={120} /></label>
        <label>ID da instância<input name="instanceId" placeholder="ID fornecido pela Z-API" required maxLength={160} /></label>
        <label>Token da instância<input name="instanceToken" type="password" placeholder="Cole o token da instância" required maxLength={240} autoComplete="new-password" /></label>
        <p className="api-hub-form-note"><ShieldCheck size={16} /> O token é enviado somente ao backend autenticado e armazenado cifrado. Ele não aparece no monitor, nos logs ou na documentação.</p>
        <ModalActions><button className="outline" type="button" onClick={() => setFormOpen(false)}>Cancelar</button><button className="primary" type="submit" disabled={formBusy}>{formBusy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} {formBusy ? "Salvando..." : "Cadastrar"}</button></ModalActions>
      </form>
    </ModalShell>}

    {editInstance && <ModalShell eyebrow="API Hub" title={`Editar ${editInstance.name}`} subtitle="Atualize somente o que precisa corrigir. Deixe em branco o que deve ser mantido." icon={<Pencil size={20} />} onClose={() => setEditInstance(null)}>
      <form className="api-hub-form" onSubmit={saveEditedInstance}>
        <label>Nome de identificação<input name="name" defaultValue={editInstance.name} placeholder="Deixe em branco para manter" maxLength={120} /></label>
        <label>ID da instância<input name="instanceId" defaultValue={editInstance.instanceId} placeholder="Deixe em branco para manter" maxLength={160} /></label>
        <label>Novo token da instância<input name="instanceToken" type="password" placeholder="Deixe em branco para manter o token atual" maxLength={240} autoComplete="new-password" /></label>
        <p className="api-hub-form-note"><ShieldCheck size={16} /> O token é enviado cifrado e sobrescreve o anterior apenas se preenchido. Nada do valor anterior aparece aqui.</p>
        <ModalActions><button className="outline" type="button" onClick={() => setEditInstance(null)}>Cancelar</button><button className="primary" type="submit" disabled={editBusy}>{editBusy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} {editBusy ? "Salvando..." : "Salvar alterações"}</button></ModalActions>
      </form>
    </ModalShell>}

    {secretFormOpen && <ModalShell eyebrow="API Hub" title="Cadastrar novo secret" subtitle="O valor será cifrado no banco e não será exibido novamente em texto aberto." icon={<KeyRound size={20} />} onClose={() => setSecretFormOpen(false)}>
      <form className="api-hub-form" onSubmit={saveNewSecret}>
        <p className="api-hub-form-note"><Sparkles size={16} /> Use “Novo secret” para guardar um valor avulso (uma chave, um token, um telefone). Para conectar um serviço inteiro, com URL e teste de conexão, use a categoria <strong>Integrações</strong>.</p>
        <label>Integração <small>Grupo em que o cartão aparece. Ex.: Stripe, Google, Resend.</small><input name="secretIntegration" placeholder="Ex.: Stripe, Google, Resend" maxLength={80} /></label>
        <label>Nome técnico <small>Como o sistema chama o valor: letras maiúsculas, números e _ (sem espaços).</small><input name="secretName" placeholder="Ex.: RESEND_API_KEY" required pattern="[A-Za-z][A-Za-z0-9_]{1,79}" maxLength={80} /></label>
        <label>Nome exibido <small>O título que aparece no cartão.</small><input name="secretLabel" placeholder="Ex.: Instance 2 ID" maxLength={120} /></label>
        <label>Descrição <small>Explique para que serve e onde foi conseguido: ajuda quem for trocar depois.</small><textarea name="secretDescription" placeholder="Para que este secret será usado?" maxLength={500} rows={3} /></label>
        <label>Valor <small>Cole exatamente como o serviço mostrou, sem espaços no começo ou no fim.</small><input name="secretValue" type="password" placeholder="Cole o valor do secret" required maxLength={32000} autoComplete="new-password" /></label>
        <p className="api-hub-form-note"><ShieldCheck size={16} /> O valor permanece cifrado no D1, não aparece no monitor e pode ser removido para voltar ao binding do Worker, quando existir.</p>
        <ModalActions><button className="outline" type="button" onClick={() => setSecretFormOpen(false)}>Cancelar</button><button className="primary" type="submit" disabled={Boolean(secretBusy)}>{secretBusy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} {secretBusy ? "Salvando..." : "Salvar secret"}</button></ModalActions>
      </form>
    </ModalShell>}

    {qrInstance && <ModalShell eyebrow="Conexão Z-API" title={`Conectar ${qrInstance.name}`} subtitle="Abra o WhatsApp no celular, entre em Dispositivos conectados e leia este QR Code." icon={<QrCode size={20} />} onClose={() => { setQrInstance(null); setQrExpiresAt(null); }} className="api-hub-qr-modal">
      <div className="api-hub-qr-content">{qrBusy && !qrCode ? <div className="api-hub-qr-placeholder"><LoaderCircle className="spin" size={28} /><span>Solicitando QR Code...</span></div> : qrCode ? <img src={qrCode} alt={`QR Code para conectar ${qrInstance.name}`} /> : <div className="api-hub-qr-placeholder"><QrCode size={44} /><span>QR Code indisponível.</span></div>}<p>{qrSecondsRemaining > 0 ? `Este QR Code expira em aproximadamente ${qrSecondsRemaining} segundos.` : "Este QR Code expirou. Gere outro para continuar."} O status da conexão é verificado automaticamente.</p><p>Atualizações automáticas: {Math.max(0, QR_AUTO_REFRESH_LIMIT - qrRefreshes)} restantes. Depois disso, use Atualizar QR para continuar.</p></div>
      <ModalActions><button className="outline" type="button" onClick={() => void loadQr(qrInstance.id, "manual")} disabled={qrBusy}><RefreshCw size={15} /> Atualizar QR</button><button className="primary" type="button" onClick={() => { setQrInstance(null); setQrExpiresAt(null); }}>Fechar</button></ModalActions>
    </ModalShell>}
  </section></InstanceManageContext.Provider>;
}

function DiagnosticTab({ summary, configuredSecrets, criticalMissing, statusBusy, onCheck, onQr, onEdit, onDisconnect, onImportChats, onBackfillNames }: { summary: ApiHubSummary; configuredSecrets: number; criticalMissing: number; statusBusy: string | null; onCheck: (instance: ApiHubInstance) => void; onQr: (instance: ApiHubInstance) => void; onEdit: (instance: ApiHubInstance) => void; onDisconnect: (instance: ApiHubInstance) => void; onImportChats: (instance: ApiHubInstance) => void; onBackfillNames: (instance: ApiHubInstance) => void }) {
  return <div className="api-hub-content">
    <div className="api-hub-overview-grid"><div className="api-hub-overview-card"><span>Instâncias</span><strong>{summary.instances.length}</strong><small>registradas no hub</small></div><div className="api-hub-overview-card"><span>Eventos (24h)</span><strong>{summary.metrics.total}</strong><small>{summary.metrics.errors} com erro</small></div><div className={`api-hub-overview-card ${criticalMissing ? "warning" : ""}`}><span>Secrets</span><strong>{configuredSecrets}/{summary.secrets.length}</strong><small>{criticalMissing ? `${criticalMissing} crítico(s) faltando` : "configuração verificada"}</small></div></div>
    <section className="api-hub-panel"><header><div><span className="eyebrow">Z-API</span><h2>Instâncias conectadas</h2><p>Verifique status e abra a conexão por QR Code quando necessário.</p></div><Server size={24} /></header><div className="api-hub-instance-grid">{summary.instances.length ? summary.instances.map((instance) => <InstanceCard key={instance.id} instance={instance} statusBusy={statusBusy === instance.id} onCheck={onCheck} onQr={onQr} onEdit={onEdit} onDisconnect={onDisconnect} onImportChats={onImportChats} onBackfillNames={onBackfillNames} />) : <div className="api-hub-empty"><Server size={28} /><span>Nenhuma instância cadastrada.</span><small>Use “Nova instância” para conectar uma instância já criada na Z-API.</small></div>}</div></section>
    <section className="api-hub-panel api-hub-health"><header><div><span className="eyebrow">Diagnóstico</span><h2>Últimos eventos</h2><p>Operações do hub registradas sem expor credenciais.</p></div><ActivityIcon /></header><div className="api-hub-event-list">{summary.events.slice(0, 8).map((event) => <EventCard key={event.id} event={event} instances={summary.instances} />)}{!summary.events.length && <div className="api-hub-empty"><Clipboard size={27} /><span>Ainda não há eventos registrados.</span></div>}</div></section>
  </div>;
}

function ActivityIcon() { return <MonitorCog size={24} />; }

function InstanceCard({ instance, statusBusy, onCheck, onQr, onEdit, onDisconnect, onImportChats, onBackfillNames, limited: limitedProp = false }: { limited?: boolean; instance: ApiHubInstance; statusBusy: boolean; onCheck: (instance: ApiHubInstance) => void; onQr: (instance: ApiHubInstance) => void; onEdit: (instance: ApiHubInstance) => void; onDisconnect: (instance: ApiHubInstance) => void; onImportChats: (instance: ApiHubInstance) => void; onBackfillNames: (instance: ApiHubInstance) => void }) {
  const limited = limitedProp || !useContext(InstanceManageContext);
  const status = instanceStatus(instance);
  const reconnectLabel = status.tone === "unknown" ? "Conectar" : "Reconectar";
  const webhookConfigured = instance.managed ? Boolean(instance.webhookUrl) : true;
  return <article className={`api-hub-instance-card ${status.tone} enriched`}>
    <header>
      <div className={`api-hub-instance-icon ${status.tone}`}><Wifi size={19} /></div>
      <div>
        <h3>{instance.name}</h3>
        <p title={limited ? undefined : instance.instanceId}>{limited ? null : <>ID: <code>{instance.instanceId}</code></>}{!instance.managed && <span className="api-hub-legacy"> legado</span>}</p>
      </div>
      <span className={`api-hub-status ${status.tone}`} role="status"><i />{status.label}</span>
    </header>
    <dl>
      <div><dt><Smartphone size={12} /> Celular</dt><dd>{instance.phone ?? <span style={{ color: "#8a4a09" }}>Ainda não pareado</span>}</dd></div>
      <div><dt><Clock3 size={12} /> Última verificação</dt><dd>{formatManausDate(instance.lastCheckedAt)}</dd></div>
      <div><dt><Link2 size={12} /> Tipo</dt><dd>{instance.managed ? "Gerenciada (API Hub)" : "Principal (legada)"}</dd></div>
      {!limited && <div><dt><Radio size={12} /> Webhook</dt><dd>{webhookConfigured ? <span style={{ color: "#255f1a" }}>Configurado</span> : <span style={{ color: "#8f1818" }}>Pendente</span>}</dd></div>}
    </dl>
    {instance.lastError && <p className="api-hub-instance-error"><XCircle size={14} /> {instance.lastError}</p>}
    <footer>
      <button className="outline" type="button" onClick={() => onCheck(instance)} disabled={statusBusy}>{statusBusy ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />} Verificar</button>
      {!limited && instance.managed && <button className="outline" type="button" onClick={() => onEdit(instance)}><Pencil size={14} /> Editar</button>}
      {!limited && instance.managed && status.tone === "online" && <button className="outline" type="button" onClick={() => onImportChats(instance)} title="Importa todos os chats (grupos e 1:1) com as últimas 100 mensagens de cada"><Download size={14} /> Importar histórico</button>}
      {!limited && instance.managed && status.tone === "online" && <button className="outline" type="button" onClick={() => onBackfillNames(instance)} title="Consulta a Z-API para preencher nomes de contatos que estão sem nome real"><RefreshCw size={14} /> Atualizar nomes</button>}
      {!limited && status.tone === "online" && <button className="outline api-hub-danger-outline" type="button" onClick={() => onDisconnect(instance)}><XCircle size={14} /> Desconectar</button>}
      {status.tone !== "online" && <button className="primary" type="button" onClick={() => onQr(instance)}><QrCode size={14} /> {reconnectLabel}</button>}
    </footer>
  </article>;
}


function MonitorTab({ summary, events, eventSource, onEventSource, page, pageSize, total, totalPages, eventsLoading, onPage, onPageSize, statusBusy, onCheck, onQr, onEdit, onDisconnect, onImportChats, onBackfillNames }: {
  summary: ApiHubSummary;
  events: ApiHubEvent[];
  eventSource: string;
  onEventSource: (value: string) => void;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  eventsLoading: boolean;
  onPage: (page: number) => void;
  onPageSize: (pageSize: number) => void;
  statusBusy: string | null;
  onCheck: (instance: ApiHubInstance) => void;
  onQr: (instance: ApiHubInstance) => void;
  onEdit: (instance: ApiHubInstance) => void;
  onDisconnect: (instance: ApiHubInstance) => void;
  onImportChats: (instance: ApiHubInstance) => void;
  onBackfillNames: (instance: ApiHubInstance) => void;
}) {
  return <div className="api-hub-content">
    <div className="api-hub-monitor-toolbar"><div><span className="eyebrow">Monitoramento</span><h2>Eventos em tempo real</h2><p>Atualização automática a cada 15 segundos enquanto esta aba estiver aberta.</p></div><div className="api-hub-toolbar-controls"><label>Fonte<select value={eventSource} onChange={(event) => onEventSource(event.target.value)}><option value="all">Todas</option><option value="zapi">Z-API</option><option value="api-hub">API Hub</option></select></label></div></div>
    <div className="api-hub-monitor-stats"><div><Cable size={17} /><strong>{summary.metrics.total}</strong><span>eventos</span></div><div><CheckCircle2 size={17} /><strong>{summary.metrics.success}</strong><span>sucessos</span></div><div><AlertTriangle size={17} /><strong>{summary.metrics.errors}</strong><span>erros</span></div><div><Server size={17} /><strong>{summary.instances.length}</strong><span>instâncias</span></div></div>
    <section className="api-hub-panel api-hub-monitor-instances"><header><div><span className="eyebrow">Z-API</span><h2>Instâncias conectadas</h2><p>O status da conexão é verificado ao abrir ou atualizar esta aba.</p></div><Server size={24} /></header><div className="api-hub-instance-grid">{summary.instances.length ? summary.instances.map((instance) => <InstanceCard key={instance.id} instance={instance} statusBusy={statusBusy === instance.id} onCheck={onCheck} onQr={onQr} onEdit={onEdit} onDisconnect={onDisconnect} onImportChats={onImportChats} onBackfillNames={onBackfillNames} />) : <div className="api-hub-empty"><Server size={28} /><span>Nenhuma instância cadastrada.</span></div>}</div></section>
    <section className="api-hub-panel"><header><div><span className="eyebrow">Eventos</span><h2>Atividade recente</h2><p>Eventos recebidos e operações do API Hub.</p></div><MonitorCog size={24} /></header><div className="api-hub-event-list">{events.map((event) => <EventCard key={event.id} event={event} instances={summary.instances} />)}{!events.length && <div className="api-hub-empty"><MonitorCog size={28} /><span>{eventsLoading ? "Carregando eventos..." : "Nenhum evento para este filtro."}</span></div>}</div><EventPagination page={page} pageSize={pageSize} total={total} totalPages={totalPages} loading={eventsLoading} onPage={onPage} onPageSize={onPageSize} /></section>
  </div>;
}

function EventCard({ event, instances }: { event: ApiHubEvent; instances: ApiHubInstance[] }) {
  const instance = event.instanceRef === "env-default"
    ? "Tráfego"
    : instances.find((candidate) => candidate.id === event.instanceRef)?.name ?? event.instanceRef?.slice(0, 12) ?? "Sem instância";
  const StatusIcon = event.status === "success" ? CheckCircle2 : event.status === "error" ? XCircle : AlertTriangle;
  const statusLabel = event.status === "success" ? "Sucesso" : event.status === "error" ? "Erro" : "Informação";
  return <article className={`api-hub-event-card ${event.status}`}>
    <div className="api-hub-event-card-icon"><StatusIcon size={17} /></div>
    <div className="api-hub-event-card-content">
      <div className="api-hub-event-card-heading"><div><span className={`api-hub-event-status ${event.status}`}>{statusLabel}</span><strong>{eventLabel(event)}</strong></div><time>{formatManausDate(event.createdAt)}</time></div>
      <div className="api-hub-event-card-meta"><span>{event.source}</span><span>{instance}</span></div>
      {event.detail && <p>{event.detail}</p>}
    </div>
  </article>;
}

function EventPagination({ page, pageSize, total, totalPages, loading, onPage, onPageSize }: { page: number; pageSize: number; total: number; totalPages: number; loading: boolean; onPage: (page: number) => void; onPageSize: (pageSize: number) => void }) {
  if (!total) return null;
  return <footer className="api-hub-event-pagination">
    <span>{total} evento(s) · Página {page} de {totalPages}</span>
    <label>Por página<select value={pageSize} onChange={(event) => onPageSize(Number(event.target.value))} disabled={loading}><option value={6}>6</option><option value={8}>8</option><option value={12}>12</option></select></label>
    <div><button className="outline" type="button" onClick={() => onPage(Math.max(1, page - 1))} disabled={loading || page <= 1}>Anterior</button><button className="primary" type="button" onClick={() => onPage(Math.min(totalPages, page + 1))} disabled={loading || page >= totalPages}>Próxima</button></div>
  </footer>;
}

function SecretsTab({ summary, onNew, onImport, importBusy, onSave, onDelete, busyName, onGoToDiagnostic, onEditInstance, onCopy }: {
  onCopy: (value: string, label: string) => void;
  summary: ApiHubSummary;
  onNew: () => void;
  onImport: () => void;
  importBusy: boolean;
  onSave: (name: string, value: string, integration?: string, label?: string, description?: string) => Promise<boolean>;
  onDelete: (secret: ApiHubSecretStatus) => void;
  busyName: string | null;
  onGoToDiagnostic: () => void;
  onEditInstance: (instance: ApiHubInstance) => void;
}) {
  const integrationOrder = ["Z-API · Instância Tráfego", "Z-API · Conta", "Z-API", "Google", "OpenAI", "Resend", "GitHub", "WhatsApp", "Webshare", "Sistema"];
  const groups = new Map<string, ApiHubSecretStatus[]>();
  summary.secrets.forEach((secret) => {
    const key = secret.integration || "Outras integrações";
    const existing = groups.get(key) ?? [];
    existing.push(secret);
    groups.set(key, existing);
  });
  const orderedKeys = Array.from(groups.keys()).sort((left, right) => {
    const leftRank = integrationOrder.findIndex((candidate) => left.startsWith(candidate));
    const rightRank = integrationOrder.findIndex((candidate) => right.startsWith(candidate));
    const leftWeight = leftRank === -1 ? integrationOrder.length : leftRank;
    const rightWeight = rightRank === -1 ? integrationOrder.length : rightRank;
    return leftWeight - rightWeight || left.localeCompare(right);
  });
  const legacyInstance = summary.instances.find((instance) => !instance.managed) ?? null;
  const managedInstances = summary.instances.filter((instance) => instance.managed);
  const managedKey = "Z-API · Outras instâncias";
  const firstPending = orderedKeys.find((key) => (groups.get(key) ?? []).some((item) => !item.configured));
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyPending, setOnlyPending] = useState(false);
  const active = selected ?? firstPending ?? "all";
  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;
  const matches = (secret: ApiHubSecretStatus) => (!onlyPending || !secret.configured) && (!searching || [secret.label, secret.name, secret.integration, secret.usedFor].some((text) => String(text ?? "").toLowerCase().includes(needle)));
  const visibleKeys = orderedKeys.filter((key) => (searching || onlyPending || active === "all" || active === key) && (groups.get(key) ?? []).some(matches));
  const visibleManaged = managedInstances.filter((instance) => !onlyPending && (searching ? `${instance.name} ${instance.instanceId} z-api instância`.toLowerCase().includes(needle) : active === "all" || active === managedKey));
  const pendingTotal = summary.secrets.filter((secret) => !secret.configured).length;
  const claudeKey = "Claude · Tarefas";
  const showClaude = !onlyPending && (searching ? "claude tarefa fire url token contestação inicial".includes(needle) || needle.includes("claude") : active === "all" || active === claudeKey);
  const integrationsKey = "Integrações";
  const showIntegrations = !onlyPending && (searching ? "integração integrações api url token serviço".includes(needle) || needle.includes("integra") : active === "all" || active === integrationsKey);
  const nothingFound = !visibleKeys.length && !visibleManaged.length && !showClaude && !showIntegrations;
  return <div className="api-hub-content"><section className="api-hub-panel"><header><div><span className="eyebrow">Proteção</span><h2>Secrets por integração</h2><p>Escolha uma categoria abaixo ou busque pelo nome. Os valores são cifrados no banco e aplicados em tempo real.</p></div><div style={{ display: "flex", gap: 8 }}><button className="outline" type="button" onClick={onImport} disabled={importBusy}>{importBusy ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />} Importar do Worker</button><button className="primary" type="button" onClick={onNew}><Plus size={15} /> Novo secret</button></div></header>
    <div className="api-hub-cats" role="tablist" aria-label="Categorias de secrets">
      <button type="button" role="tab" aria-selected={!searching && !onlyPending && active === "all"} className={`api-hub-cat${!searching && !onlyPending && active === "all" ? " active" : ""}`} onClick={() => { setSelected("all"); setQuery(""); setOnlyPending(false); }}>
        <span className="api-hub-cat-icon"><Layers size={18} /></span>
        <span className="api-hub-cat-text"><strong>Todas</strong><small>{summary.secrets.length - pendingTotal} de {summary.secrets.length} prontos</small></span>
        {pendingTotal > 0 && <em className="api-hub-cat-count warn" title="Pendentes">{pendingTotal}</em>}
      </button>
      {orderedKeys.map((key) => {
        const bucket = groups.get(key) ?? [];
        const pending = bucket.filter((item) => !item.configured).length;
        const Icon = integrationIcon(key);
        const on = !searching && !onlyPending && active === key;
        return <button key={key} type="button" role="tab" aria-selected={on} className={`api-hub-cat${on ? " active" : ""}`} onClick={() => { setSelected(key); setQuery(""); setOnlyPending(false); }}>
          <span className="api-hub-cat-icon"><Icon size={18} /></span>
          <span className="api-hub-cat-text"><strong>{key}</strong><small>{bucket.length - pending} de {bucket.length} configurado(s)</small></span>
          {pending > 0 ? <em className="api-hub-cat-count warn" title="Pendentes">{pending}</em> : <CheckCircle2 className="api-hub-cat-ok" size={16} />}
        </button>;
      })}
      {managedInstances.length > 0 && <button type="button" role="tab" aria-selected={!searching && !onlyPending && active === managedKey} className={`api-hub-cat${!searching && !onlyPending && active === managedKey ? " active" : ""}`} onClick={() => { setSelected(managedKey); setQuery(""); setOnlyPending(false); }}>
        <span className="api-hub-cat-icon"><Wifi size={18} /></span>
        <span className="api-hub-cat-text"><strong>{managedKey}</strong><small>{managedInstances.length} cadastrada(s)</small></span>
      </button>}
      <button type="button" role="tab" aria-selected={!searching && !onlyPending && active === integrationsKey} className={`api-hub-cat${!searching && !onlyPending && active === integrationsKey ? " active" : ""}`} onClick={() => { setSelected(integrationsKey); setQuery(""); setOnlyPending(false); }}>
        <span className="api-hub-cat-icon"><Globe size={18} /></span>
        <span className="api-hub-cat-text"><strong>{integrationsKey}</strong><small>Cadastre qualquer API</small></span>
      </button>
      <button type="button" role="tab" aria-selected={!searching && !onlyPending && active === claudeKey} className={`api-hub-cat${!searching && !onlyPending && active === claudeKey ? " active" : ""}`} onClick={() => { setSelected(claudeKey); setQuery(""); setOnlyPending(false); }}>
        <span className="api-hub-cat-icon"><Sparkles size={18} /></span>
        <span className="api-hub-cat-text"><strong>{claudeKey}</strong><small>Contestação e Inicial</small></span>
      </button>
    </div>
    <div className="api-hub-secret-toolbar">
      <label className="api-hub-search"><Search size={15} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar secret, integração ou nome técnico…" aria-label="Buscar secret" /></label>
      <button type="button" className={`api-hub-chip${onlyPending ? " active" : ""}`} aria-pressed={onlyPending} onClick={() => setOnlyPending((current) => !current)}><AlertTriangle size={14} /> Só pendentes{pendingTotal > 0 && <b>{pendingTotal}</b>}</button>
    </div>
    <p className="api-hub-security-note"><AlertTriangle size={17} /><span> Os cartões <strong>Z-API · Instância Tráfego</strong> são da <strong>instância principal legada</strong>. Para corrigir ID/token de outras instâncias (ex.: Karrer), vá em <strong>Diagnóstico</strong> → cartão da instância → botão <strong>Editar</strong>. <strong>Não cadastre instâncias adicionais aqui como secrets.</strong></span></p>
    {nothingFound && <div className="api-hub-empty"><Search size={28} /><span>{onlyPending && !searching ? "Nenhum secret pendente. Tudo configurado." : "Nada encontrado para essa busca."}</span></div>}
    {visibleKeys.map((integration) => {
      const bucket = (groups.get(integration) ?? []).filter(matches);
      const allBucket = groups.get(integration) ?? [];
      const configured = allBucket.filter((item) => item.configured).length;
      const linkedInstance = integration.startsWith("Z-API · Instância Tráfego") ? legacyInstance : null;
      return <div key={integration} className="api-hub-secret-section">
        <div className="api-hub-secret-section-heading">
          <div>
            <h3>{integration}</h3>
            <small>{configured} de {allBucket.length} configurado(s){linkedInstance && <> · Aparelho: <strong>{linkedInstance.name}</strong>{linkedInstance.phone && <> · {linkedInstance.phone}</>}{linkedInstance.instanceId && <> · ID <code>{linkedInstance.instanceId.slice(0, 10)}…</code></>}</>}</small>
          </div>
          <span className={`api-hub-badge ${configured === allBucket.length ? "success" : "warning"}`}>{configured === allBucket.length ? "Completo" : "Pendente"}</span>
        </div>
        <div className="api-hub-secret-grid">{bucket.map((secret) => <SecretCard key={secret.name} secret={secret} onSave={onSave} onDelete={onDelete} busy={busyName === secret.name} />)}</div>
      </div>;
    })}
    {showIntegrations && <IntegrationsSection onCopy={onCopy} />}
    {showClaude && <div className="api-hub-secret-section">
      <div className="api-hub-secret-section-heading">
        <div><h3>{claudeKey}</h3><small>Cada agente dispara a própria tarefa do Claude, na sua assinatura</small></div>
      </div>
      <div className="api-hub-secret-grid">
        <ClaudeTaskCard endpoint="/api/contestation-claude" label="Claude · Contestação" usedFor="Tarefa que o botão Gerar da Contestação dispara. Usa o conector Karrer Contestação e a skill contestacao-karrer." />
        <ClaudeTaskCard endpoint="/api/initial-claude" label="Claude · Inicial de venda casada" usedFor="Tarefa que o botão Gerar da Inicial de venda casada dispara. Usa o conector Karrer Inicial e a skill inicial-venda-casada-karrer." />
        <ClaudeTaskCard endpoint="/api/accessory-claude" label="Claude · Assessoria (análise de documentos)" usedFor="Tarefa que o SISTEMA dispara sozinho quando o cliente termina de enviar documentos pela página da Assessoria. Lê tudo pelo conector Karrer Assessoria, identifica os dados e arquiva no Drive na pasta da cliente. Ninguém clica em nada." />
      </div>
    </div>}
    {!summary.secrets.length && <div className="api-hub-empty"><KeyRound size={28} /><span>Nenhum secret foi reportado pelo backend.</span></div>}

    {visibleManaged.length > 0 && <div className="api-hub-secret-section">
      <div className="api-hub-secret-section-heading">
        <div><h3>Z-API · Outras instâncias gerenciadas</h3><small>{managedInstances.length} instância(s) cadastrada(s) · credenciais individuais por instância</small></div>
        <span className="api-hub-badge success">{managedInstances.length} vinculada(s)</span>
      </div>
      <p className="api-hub-secret-what" style={{ marginBottom: 2 }}>Cada instância abaixo tem o próprio Instance ID e Token armazenados cifrados (não aparecem como secrets globais). Para corrigir, use os botões "Editar" ou abra o Diagnóstico.</p>
      <div className="api-hub-secret-grid">{visibleManaged.map((instance) => {
        const status = instance.connected && instance.smartphoneConnected ? "ok" : instance.lastError ? "missing" : "fallback";
        const statusLabel = instance.connected && instance.smartphoneConnected ? "Conectado" : instance.lastError ? "Com erro" : "Desconectado";
        return <div key={instance.id} className={`api-hub-secret-card tone-${status}`}>
          <header className="api-hub-secret-top">
            <div className="api-hub-secret-top-main">
              <div className="api-hub-secret-top-icon"><Wifi size={18} /></div>
              <div className="api-hub-secret-top-text">
                <strong>{instance.name}</strong>
                <code title={instance.instanceId}>ID: {instance.instanceId}</code>
              </div>
            </div>
            <span className={`api-hub-secret-status-pill ${status}`}>{instance.connected && instance.smartphoneConnected ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {statusLabel}</span>
          </header>
          <p className="api-hub-secret-what"><strong>Aparelho:</strong> {instance.phone ?? "Ainda não pareado"} {instance.lastError && <><br/><span style={{ color: "#8f1818" }}>⚠ {instance.lastError}</span></>}</p>
          <div className="api-hub-secret-editor">
            <button className="primary" type="button" onClick={() => onEditInstance(instance)}>Editar credenciais</button>
            <button className="outline" type="button" onClick={onGoToDiagnostic}>Abrir no Diagnóstico</button>
          </div>
        </div>;
      })}</div>
    </div>}
  </section><p className="api-hub-security-note"><ShieldCheck size={17} /><span> Valores nunca aparecem em texto aberto. A chave <code>API_HUB_ENCRYPTION_KEY</code> continua sendo provisionada somente no ambiente do Worker, pois protege a cifra dos demais secrets.</span></p></div>;
}

function integrationIcon(name: string) {
  const key = name.toLowerCase();
  if (key.startsWith("z-api")) return Wifi;
  if (key.startsWith("google")) return Globe;
  if (key.startsWith("openai")) return Sparkles;
  if (key.startsWith("resend")) return Mail;
  if (key.startsWith("whatsapp")) return MessageCircle;
  if (key.startsWith("webshare")) return Network;
  if (key.startsWith("sistema")) return Settings;
  if (key.startsWith("github")) return GitBranch;
  return KeyRound;
}

/** Testa o token do GitHub salvo: dono do token, repositório e permissão de escrita. */
function GitHubTest() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; login?: string | null; repository?: string; private?: boolean; defaultBranch?: string | null; canPush?: boolean; reason?: string | null } | null>(null);
  const [error, setError] = useState("");
  async function run() {
    setBusy(true); setError("");
    try { setResult(await api("/api/api-hub/secrets/GITHUB_TOKEN/test", { method: "POST" })); }
    catch (reason) { setResult(null); setError(reason instanceof Error ? reason.message : "Não foi possível testar o token."); }
    finally { setBusy(false); }
  }
  return <div className={`api-hub-github-test${result ? (result.ok ? " ok" : " bad") : ""}`}>
    <button type="button" className="outline" onClick={() => void run()} disabled={busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <GitBranch size={14} />} Testar acesso ao repositório</button>
    {result && <div role="status">{result.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}<span>{result.ok ? <>Acesso de escrita a <b>{result.repository}</b>{result.login ? <> · token de <b>{result.login}</b></> : null}{result.defaultBranch ? <> · branch principal <b>{result.defaultBranch}</b></> : null}</> : result.reason}</span></div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}

/** Envio automático ao GitHub (npm run push:github): máquinas com chave ativa, último uso e revogação. Nenhum valor de chave aparece. */
function GitHubAutomation() {
  const [keys, setKeys] = useState<Array<{ id: string; label: string; createdAt: string; lastUsedAt: string | null; useCount: number }> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const data = await api<{ keys?: unknown }>("/api/api-hub/secrets/GITHUB_TOKEN/automation"); setKeys(Array.isArray(data.keys) ? data.keys as never : []); }
    catch { setKeys([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function revoke(id: string) {
    setBusy(id); setError("");
    try { await api(`/api/api-hub/secrets/GITHUB_TOKEN/automation/${encodeURIComponent(id)}/revoke`, { method: "POST" }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível revogar."); }
    finally { setBusy(null); }
  }
  const when = (value: string | null) => value ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca";
  return <div className="api-hub-github-auto">
    <strong><Cable size={14} /> Envio automático do código</strong>
    {keys === null ? <small>Carregando…</small> : keys.length ? keys.map((item) => <div key={item.id} className="api-hub-github-auto-row">
      <span><b>{item.label}</b><small>Ativa desde {when(item.createdAt)} · último envio {when(item.lastUsedAt)} · {item.useCount} uso(s)</small></span>
      <button type="button" className="api-hub-icon-button danger" disabled={busy === item.id} onClick={() => void revoke(item.id)} aria-label={`Revogar a chave de ${item.label}`} title="Revogar: o próximo envio desta máquina é recusado">{busy === item.id ? <LoaderCircle className="spin" size={14} /> : <XCircle size={14} />}</button>
    </div>) : <small>Nenhuma máquina autorizada. O comando npm run push:github fica recusado até uma chave ser criada.</small>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}

function SecretCard({ secret, onSave, onDelete, busy }: {
  secret: ApiHubSecretStatus;
  onSave: (name: string, value: string, integration?: string, label?: string, description?: string) => Promise<boolean>;
  onDelete: (secret: ApiHubSecretStatus) => void;
  busy: boolean;
}) {
  const [value, setValue] = useState("");
  const [visible, setVisible] = useState(false);
  const [editing, setEditing] = useState(!secret.configured);
  const [revealedValue, setRevealedValue] = useState<string | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<"idle" | "ok" | "err">("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.trim()) return;
    if (await onSave(secret.name, value, secret.integration, secret.label, secret.description)) {
      setValue("");
      setVisible(false);
      setEditing(false);
      setRevealedValue(null);
    }
  }

  async function reveal() {
    if (revealedValue !== null) { setRevealedValue(null); return; }
    setRevealBusy(true);
    try {
      const result = await api<{ value: string }>(`/api/api-hub/secrets/${encodeURIComponent(secret.name)}/reveal`, { method: "POST" });
      setRevealedValue(result.value);
    } catch { /* silencia erro aqui — toast global do onSave já cobre; se precisar, adicionar notice */ }
    finally { setRevealBusy(false); }
  }

  async function copy() {
    const toCopy = revealedValue;
    if (!toCopy) {
      // se não revelou ainda, revela e copia num fluxo só
      setRevealBusy(true);
      try {
        const result = await api<{ value: string }>(`/api/api-hub/secrets/${encodeURIComponent(secret.name)}/reveal`, { method: "POST" });
        await navigator.clipboard.writeText(result.value);
        setCopyFeedback("ok");
      } catch { setCopyFeedback("err"); }
      finally { setRevealBusy(false); setTimeout(() => setCopyFeedback("idle"), 1800); }
      return;
    }
    try { await navigator.clipboard.writeText(toCopy); setCopyFeedback("ok"); } catch { setCopyFeedback("err"); }
    setTimeout(() => setCopyFeedback("idle"), 1800);
  }

  const statusTone = secret.configured ? (secret.source === "database" ? "ok" : "fallback") : "missing";
  const statusLabel = secret.configured ? (secret.source === "database" ? "Configurado" : "Herdado do Worker") : "Falta configurar";

  return <form className={`api-hub-secret-card tone-${statusTone} ${secret.critical ? "critical" : ""}`} onSubmit={submit}>
    <header className="api-hub-secret-top">
      <div className="api-hub-secret-top-main">
        <div className="api-hub-secret-top-icon">{(() => { const Icon = integrationIcon(secret.integration ?? ""); return <Icon size={20} />; })()}</div>
        <div className="api-hub-secret-top-text">
          <strong>{secret.label}</strong>
          <code title={secret.name}>{secret.name}</code>
        </div>
      </div>
      <div className="api-hub-secret-top-tags">
        {secret.critical && <span className="api-hub-tag critical" title="Secret crítico para o funcionamento">Crítico</span>}
        <span className={`api-hub-secret-status-pill ${statusTone}`} role="status">{secret.configured ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {statusLabel}</span>
      </div>
    </header>

    {secret.usedFor && <p className="api-hub-secret-what">{secret.usedFor}</p>}
    {secret.whereToGet && <p className="api-hub-secret-where-line"><ShieldCheck size={13} /> <span>{secret.whereToGet}</span></p>}

    {secret.guide && <SecretGuide guide={secret.guide} editable={secret.editable} />}
    {secret.name === "GITHUB_TOKEN" && secret.configured && <GitHubTest />}
    {secret.name === "GITHUB_TOKEN" && <GitHubAutomation />}

    {secret.configured && <div className="api-hub-secret-current">
      <div className="api-hub-secret-current-value">
        <small>Valor atual</small>
        <code>{revealedValue ?? secret.maskedValue}</code>
      </div>
      <div className="api-hub-secret-current-actions">
        <button type="button" className="api-hub-icon-button" onClick={reveal} disabled={revealBusy} aria-label={revealedValue ? "Ocultar valor" : "Revelar valor"} title={revealedValue ? "Ocultar" : "Revelar valor"}>
          {revealBusy ? <LoaderCircle className="spin" size={15} /> : (revealedValue ? <EyeOff size={15} /> : <Eye size={15} />)}
        </button>
        <button type="button" className="api-hub-icon-button" onClick={copy} disabled={revealBusy} aria-label="Copiar valor" title={copyFeedback === "ok" ? "Copiado!" : copyFeedback === "err" ? "Falhou — tente de novo" : "Copiar"}>
          {copyFeedback === "ok" ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </div>
    </div>}

    {secret.editable ? (editing ? <div className="api-hub-secret-editor">
      <div className="api-hub-secret-input">
        <input type={visible ? "text" : "password"} value={value} onChange={(event) => setValue(event.target.value)} placeholder={secret.configured ? "Novo valor (substitui o atual)" : "Cole o valor aqui"} autoComplete="new-password" autoFocus />
        <button type="button" onClick={() => setVisible((current) => !current)} aria-label={visible ? "Ocultar o que estou digitando" : "Mostrar o que estou digitando"} title={visible ? "Ocultar" : "Mostrar"}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      </div>
      <div className="api-hub-secret-editor-actions">
        <button className="primary" type="submit" disabled={busy || !value.trim()}>{busy ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />} Salvar</button>
        {secret.configured && <button className="outline" type="button" onClick={() => { setEditing(false); setValue(""); setVisible(false); }} disabled={busy}>Cancelar</button>}
      </div>
    </div> : <div className="api-hub-secret-editor-collapsed">
      <button className="outline" type="button" onClick={() => setEditing(true)}><Pencil size={13} /> Alterar valor</button>
      {secret.source === "database" && <button className="api-hub-icon-button danger" type="button" onClick={() => onDelete(secret)} disabled={busy} aria-label={`Remover ${secret.label}`} title="Remover valor salvo (volta ao fallback do Worker se existir)"><Trash2 size={14} /></button>}
    </div>) : <small className="api-hub-secret-readonly">Somente leitura — altere este valor nos secrets do Worker.</small>}
  </form>;
}
