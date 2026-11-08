import {
  AlertTriangle,
  BookOpen,
  Cable,
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  MonitorCog,
  Plus,
  QrCode,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  Webhook,
  XCircle,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { ModalActions, ModalShell } from "./ui";
import type { ApiHubEvent, ApiHubInstance, ApiHubSecretStatus, ApiHubSummary, User } from "./types";

type ApiHubTab = "diagnostic" | "monitor" | "secrets" | "mcp" | "webhooks" | "docs";

const emptySummary: ApiHubSummary = {
  instances: [],
  metrics: { total: 0, success: 0, errors: 0 },
  events: [],
  secrets: [],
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
  const [tab, setTab] = useState<ApiHubTab>("diagnostic");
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
  const [formBusy, setFormBusy] = useState(false);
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
      if (document.visibilityState === "visible") void loadSummary();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadSummary, tab]);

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
      if (data.connected && data.smartphoneConnected) {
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

  const visibleEvents = useMemo(() => summary.events.filter((event) => eventSource === "all" || event.source === eventSource), [eventSource, summary.events]);
  const configuredSecrets = summary.secrets.filter((secret) => secret.configured).length;
  const criticalMissing = summary.secrets.filter((secret) => secret.critical && !secret.configured).length;

  if (currentUser.role !== "admin") return null;

  return <section className="page api-hub-page">
    <div className="page-heading api-hub-heading">
      <div><span className="eyebrow">Administração</span><h1>API Hub</h1><p>Central de integrações, webhooks e eventos externos.</p></div>
      <div className="heading-actions"><button className="outline" type="button" onClick={() => void loadSummary(true)} disabled={refreshing}><RefreshCw size={15} className={refreshing ? "spin" : undefined} /> Atualizar</button><button className="primary" type="button" onClick={() => setFormOpen(true)}><Plus size={16} /> Nova instância</button></div>
    </div>

    <nav className="api-hub-tabs" aria-label="Seções do API Hub">
      {([["diagnostic", "Diagnóstico", ShieldCheck], ["monitor", "Monitor", MonitorCog], ["secrets", "Secrets", KeyRound], ["webhooks", "Webhooks", Webhook], ["docs", "Docs", BookOpen]] as const).map(([key, label, Icon]) => <button key={key} type="button" className={tab === key ? "active" : ""} onClick={() => setTab(key)}><Icon size={16} />{label}</button>)}
      <button type="button" className={tab === "mcp" ? "active" : ""} onClick={() => setTab("mcp")}><Code2 size={16} />MCP</button>
    </nav>

    {error && <div className="api-hub-alert error"><AlertTriangle size={17} /><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="Fechar aviso">×</button></div>}
    {notice && <div className="api-hub-alert success"><CheckCircle2 size={17} /><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Fechar aviso">×</button></div>}

    {loading ? <div className="api-hub-loading"><LoaderCircle className="spin" size={21} /> Carregando diagnóstico...</div> : <>
      {tab === "diagnostic" && <DiagnosticTab summary={summary} configuredSecrets={configuredSecrets} criticalMissing={criticalMissing} statusBusy={statusBusy} onCheck={checkInstance} onQr={openQr} />}
      {tab === "monitor" && <MonitorTab summary={summary} events={visibleEvents} eventSource={eventSource} onEventSource={setEventSource} statusBusy={statusBusy} onCheck={checkInstance} onQr={openQr} />}
      {tab === "secrets" && <SecretsTab summary={summary} onNew={() => setSecretFormOpen(true)} onImport={importEnvSecrets} importBusy={importBusy} onSave={saveSecret} onDelete={deleteSecret} busyName={secretBusy} />}
      {tab === "mcp" && <McpTab />}
      {tab === "webhooks" && <WebhooksTab instances={summary.instances} onCopy={copyText} />}
      {tab === "docs" && <DocsTab />}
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

    {secretFormOpen && <ModalShell eyebrow="API Hub" title="Cadastrar novo secret" subtitle="O valor será cifrado no banco e não será exibido novamente em texto aberto." icon={<KeyRound size={20} />} onClose={() => setSecretFormOpen(false)}>
      <form className="api-hub-form" onSubmit={saveNewSecret}>
        <label>Integracao<input name="secretIntegration" placeholder="Ex.: Stripe, Google, Resend" maxLength={80} /></label>
        <label>Nome técnico<input name="secretName" placeholder="Ex.: ZAPI_INSTANCE_2_ID" required pattern="[A-Za-z][A-Za-z0-9_]{1,79}" maxLength={80} /></label>
        <label>Nome exibido<input name="secretLabel" placeholder="Ex.: Instance 2 ID" maxLength={120} /></label>
        <label>Descrição<textarea name="secretDescription" placeholder="Para que este secret será usado?" maxLength={500} rows={3} /></label>
        <label>Valor<input name="secretValue" type="password" placeholder="Cole o valor do secret" required maxLength={32000} autoComplete="new-password" /></label>
        <p className="api-hub-form-note"><ShieldCheck size={16} /> O valor permanece cifrado no D1, não aparece no monitor e pode ser removido para voltar ao binding do Worker, quando existir.</p>
        <ModalActions><button className="outline" type="button" onClick={() => setSecretFormOpen(false)}>Cancelar</button><button className="primary" type="submit" disabled={Boolean(secretBusy)}>{secretBusy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} {secretBusy ? "Salvando..." : "Salvar secret"}</button></ModalActions>
      </form>
    </ModalShell>}

    {qrInstance && <ModalShell eyebrow="Conexão Z-API" title={`Conectar ${qrInstance.name}`} subtitle="Abra o WhatsApp no celular, entre em Dispositivos conectados e leia este QR Code." icon={<QrCode size={20} />} onClose={() => { setQrInstance(null); setQrExpiresAt(null); }} className="api-hub-qr-modal">
      <div className="api-hub-qr-content">{qrBusy && !qrCode ? <div className="api-hub-qr-placeholder"><LoaderCircle className="spin" size={28} /><span>Solicitando QR Code...</span></div> : qrCode ? <img src={qrCode} alt={`QR Code para conectar ${qrInstance.name}`} /> : <div className="api-hub-qr-placeholder"><QrCode size={44} /><span>QR Code indisponível.</span></div>}<p>{qrSecondsRemaining > 0 ? `Este QR Code expira em aproximadamente ${qrSecondsRemaining} segundos.` : "Este QR Code expirou. Gere outro para continuar."} O status da conexão é verificado automaticamente.</p><p>Atualizações automáticas: {Math.max(0, QR_AUTO_REFRESH_LIMIT - qrRefreshes)} restantes. Depois disso, use Atualizar QR para continuar.</p></div>
      <ModalActions><button className="outline" type="button" onClick={() => void loadQr(qrInstance.id, "manual")} disabled={qrBusy}><RefreshCw size={15} /> Atualizar QR</button><button className="primary" type="button" onClick={() => { setQrInstance(null); setQrExpiresAt(null); }}>Fechar</button></ModalActions>
    </ModalShell>}
  </section>;
}

function DiagnosticTab({ summary, configuredSecrets, criticalMissing, statusBusy, onCheck, onQr }: { summary: ApiHubSummary; configuredSecrets: number; criticalMissing: number; statusBusy: string | null; onCheck: (instance: ApiHubInstance) => void; onQr: (instance: ApiHubInstance) => void }) {
  return <div className="api-hub-content">
    <div className="api-hub-overview-grid"><div className="api-hub-overview-card"><span>Instâncias</span><strong>{summary.instances.length}</strong><small>registradas no hub</small></div><div className="api-hub-overview-card"><span>Eventos (24h)</span><strong>{summary.metrics.total}</strong><small>{summary.metrics.errors} com erro</small></div><div className={`api-hub-overview-card ${criticalMissing ? "warning" : ""}`}><span>Secrets</span><strong>{configuredSecrets}/{summary.secrets.length}</strong><small>{criticalMissing ? `${criticalMissing} crítico(s) faltando` : "configuração verificada"}</small></div></div>
    <section className="api-hub-panel"><header><div><span className="eyebrow">Z-API</span><h2>Instâncias conectadas</h2><p>Verifique status e abra a conexão por QR Code quando necessário.</p></div><Server size={24} /></header><div className="api-hub-instance-grid">{summary.instances.length ? summary.instances.map((instance) => <InstanceCard key={instance.id} instance={instance} statusBusy={statusBusy === instance.id} onCheck={onCheck} onQr={onQr} />) : <div className="api-hub-empty"><Server size={28} /><span>Nenhuma instância cadastrada.</span><small>Use “Nova instância” para conectar uma instância já criada na Z-API.</small></div>}</div></section>
    <section className="api-hub-panel api-hub-health"><header><div><span className="eyebrow">Diagnóstico</span><h2>Últimos eventos</h2><p>Operações do hub registradas sem expor credenciais.</p></div><ActivityIcon /></header><div className="api-hub-event-list">{summary.events.slice(0, 8).map((event) => <EventRow key={event.id} event={event} />)}{!summary.events.length && <div className="api-hub-empty"><Clipboard size={27} /><span>Ainda não há eventos registrados.</span></div>}</div></section>
  </div>;
}

function ActivityIcon() { return <MonitorCog size={24} />; }

function InstanceCard({ instance, statusBusy, onCheck, onQr }: { instance: ApiHubInstance; statusBusy: boolean; onCheck: (instance: ApiHubInstance) => void; onQr: (instance: ApiHubInstance) => void }) {
  const status = instanceStatus(instance);
  const reconnectLabel = status.tone === "unknown" ? "Conectar" : "Reconectar";
  return <article className={`api-hub-instance-card ${status.tone}`}><header><div className={`api-hub-instance-icon ${status.tone}`}><Wifi size={19} /></div><div><h3>{instance.name}</h3><p>{instance.instanceId}{!instance.managed && <span className="api-hub-legacy"> legado</span>}</p></div><span className={`api-hub-status ${status.tone}`} role="status"><i />{status.label}</span></header><dl><div><dt>Celular</dt><dd>{instance.phone ?? "Não informado"}</dd></div><div><dt>Última verificação</dt><dd>{formatManausDate(instance.lastCheckedAt)}</dd></div></dl>{instance.lastError && <p className="api-hub-instance-error"><XCircle size={14} /> {instance.lastError}</p>}<footer><button className="outline" type="button" onClick={() => onCheck(instance)} disabled={statusBusy}>{statusBusy ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />} Verificar</button>{status.tone !== "online" && <button className="primary" type="button" onClick={() => onQr(instance)}><QrCode size={14} /> {reconnectLabel}</button>}</footer></article>;
}


function MonitorTab({ summary, events, eventSource, onEventSource, statusBusy, onCheck, onQr }: {
  summary: ApiHubSummary;
  events: ApiHubEvent[];
  eventSource: string;
  onEventSource: (value: string) => void;
  statusBusy: string | null;
  onCheck: (instance: ApiHubInstance) => void;
  onQr: (instance: ApiHubInstance) => void;
}) {
  return <div className="api-hub-content">
    <div className="api-hub-monitor-toolbar"><div><span className="eyebrow">Monitoramento</span><h2>Eventos em tempo real</h2><p>Atualização automática a cada 15 segundos enquanto esta aba estiver aberta.</p></div><div className="api-hub-toolbar-controls"><label>Fonte<select value={eventSource} onChange={(event) => onEventSource(event.target.value)}><option value="all">Todas</option><option value="zapi">Z-API</option><option value="api-hub">API Hub</option></select></label></div></div>
    <div className="api-hub-monitor-stats"><div><Cable size={17} /><strong>{summary.metrics.total}</strong><span>eventos</span></div><div><CheckCircle2 size={17} /><strong>{summary.metrics.success}</strong><span>sucessos</span></div><div><AlertTriangle size={17} /><strong>{summary.metrics.errors}</strong><span>erros</span></div><div><Server size={17} /><strong>{summary.instances.length}</strong><span>instâncias</span></div></div>
    <section className="api-hub-panel api-hub-monitor-instances"><header><div><span className="eyebrow">Z-API</span><h2>Instâncias conectadas</h2><p>O status da conexão é verificado ao abrir ou atualizar esta aba.</p></div><Server size={24} /></header><div className="api-hub-instance-grid">{summary.instances.length ? summary.instances.map((instance) => <InstanceCard key={instance.id} instance={instance} statusBusy={statusBusy === instance.id} onCheck={onCheck} onQr={onQr} />) : <div className="api-hub-empty"><Server size={28} /><span>Nenhuma instância cadastrada.</span></div>}</div></section>
    <section className="api-hub-panel"><header><div><span className="eyebrow">Eventos</span><h2>Atividade recente</h2><p>Eventos recebidos e operações do API Hub.</p></div><MonitorCog size={24} /></header><div className="api-hub-event-list">{events.map((event) => <EventRow key={event.id} event={event} />)}{!events.length && <div className="api-hub-empty"><MonitorCog size={28} /><span>Nenhum evento para este filtro.</span></div>}</div></section>
  </div>;
}

function EventRow({ event }: { event: ApiHubEvent }) {
  return <div className="api-hub-event-row"><span className={`api-hub-event-dot ${event.status}`} /> <div><strong>{eventLabel(event)}</strong><small>{event.source}{event.instanceRef ? ` · ${event.instanceRef.slice(0, 12)}` : ""}{event.detail ? ` · ${event.detail}` : ""}</small></div><time>{formatManausDate(event.createdAt)}</time></div>;
}

function SecretsTab({ summary, onNew, onImport, importBusy, onSave, onDelete, busyName }: {
  summary: ApiHubSummary;
  onNew: () => void;
  onImport: () => void;
  importBusy: boolean;
  onSave: (name: string, value: string, integration?: string, label?: string, description?: string) => Promise<boolean>;
  onDelete: (secret: ApiHubSecretStatus) => void;
  busyName: string | null;
}) {
  return <div className="api-hub-content"><section className="api-hub-panel"><header><div><span className="eyebrow">Proteção</span><h2>API Hub</h2><p>Gerencie chaves e tokens das integrações. Os valores são cifrados no banco e aplicados em tempo real.</p></div><button className="primary" type="button" onClick={onNew}><Plus size={15} /> Novo secret</button></header><div className="api-hub-secret-grid">{summary.secrets.map((secret, index) => <SecretCard key={secret.name} secret={secret} onSave={onSave} onDelete={onDelete} onImport={onImport} showImport={index === 0} importBusy={importBusy} busy={busyName === secret.name} />)}{!summary.secrets.length && <div className="api-hub-empty"><KeyRound size={28} /><span>Nenhum secret foi reportado pelo backend.</span></div>}</div></section><p className="api-hub-security-note"><ShieldCheck size={17} /> Valores nunca aparecem em texto aberto. A chave <code>API_HUB_ENCRYPTION_KEY</code> continua sendo provisionada somente no ambiente do Worker, pois protege a cifra dos demais secrets.</p></div>;
}

function SecretCard({ secret, onSave, onDelete, onImport, showImport, importBusy, busy }: {
  secret: ApiHubSecretStatus;
  onSave: (name: string, value: string, integration?: string, label?: string, description?: string) => Promise<boolean>;
  onDelete: (secret: ApiHubSecretStatus) => void;
  onImport: () => void;
  showImport: boolean;
  importBusy: boolean;
  busy: boolean;
}) {
  const [value, setValue] = useState("");
  const [visible, setVisible] = useState(false);
  const sourceLabel = secret.source === "database" ? "salvo no banco" : secret.source === "env" ? "do env, não salvo no banco ainda" : "pendente";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.trim()) return;
    if (await onSave(secret.name, value, secret.integration, secret.label, secret.description)) setValue("");
  }
  return <form className={`api-hub-secret-card ${secret.configured ? "configured" : "missing"}`} onSubmit={submit}>
    <div className="api-hub-secret-heading"><div><KeyRound size={17} /><strong>{secret.label}</strong><code>{secret.name}</code><small className="api-hub-secret-integration">{secret.integration} Â· {secret.databaseVerified ? "Banco verificado" : secret.source === "env" ? "Binding do Worker" : "Pendente"}</small></div>{showImport && <button className="outline api-hub-secret-import" type="button" onClick={onImport} disabled={importBusy}>{importBusy ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />} Importar</button>}<span>{secret.configured ? <><CheckCircle2 size={15} /> Configurado</> : <><XCircle size={15} /> Pendente</>}</span></div>
    <p className="api-hub-secret-description">{secret.description}</p>
    {secret.configured && <div className="api-hub-secret-current">Valor atual: <code>{secret.maskedValue}</code> <small>({sourceLabel})</small></div>}
    {secret.editable ? <div className="api-hub-secret-editor"><div className="api-hub-secret-input"><input type={visible ? "text" : "password"} value={value} onChange={(event) => setValue(event.target.value)} placeholder="Deixe em branco para manter" autoComplete="new-password" /><button type="button" onClick={() => setVisible((current) => !current)} aria-label={visible ? "Ocultar secret" : "Mostrar secret"}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button></div><button className="primary" type="submit" disabled={busy || !value.trim()}>{busy ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />} Salvar</button><button className="api-hub-icon-button" type="button" onClick={() => onDelete(secret)} disabled={busy} aria-label={`Remover ${secret.label}`}><Trash2 size={15} /></button></div> : <small className="api-hub-secret-readonly">Somente leitura: altere este valor nos secrets do Worker.</small>}
  </form>;
}

function McpTab() {
  return <div className="api-hub-content"><section className="api-hub-panel api-hub-docs"><header><div><span className="eyebrow">Extensibilidade</span><h2>MCP</h2><p>Área reservada para ferramentas e fontes que o Karrer disponibilizará para agentes autorizados.</p></div><Code2 size={24} /></header><div className="api-hub-mcp-state"><div className="api-hub-mcp-icon"><Code2 size={24} /></div><div><strong>Nenhum servidor MCP publicado</strong><p>Esta primeira entrega não cria ferramentas externas nem expõe dados. Quando houver um servidor aprovado, ele deverá ser cadastrado com escopo, autenticação, auditoria e teste de rollback definidos.</p></div><span className="api-hub-badge warning">Somente informativo</span></div></section></div>;
}

function WebhooksTab({ instances, onCopy }: { instances: ApiHubInstance[]; onCopy: (value: string, label: string) => void }) {
  return <div className="api-hub-content"><section className="api-hub-panel"><header><div><span className="eyebrow">Entrada de eventos</span><h2>Webhooks por instância</h2><p>Use a URL correspondente ao aparelho que enviará os eventos para o Karrer.</p></div><Webhook size={24} /></header><div className="api-hub-webhook-list">{instances.filter((instance) => instance.managed).map((instance) => <div className="api-hub-webhook-row" key={instance.id}><div><strong>{instance.name}</strong><small>{instance.webhookUrl ? "URL protegida por chave individual" : "URL indisponível até provisionar a chave de cifragem"}</small></div>{instance.webhookUrl ? <button className="outline" type="button" onClick={() => onCopy(instance.webhookUrl!, "Webhook URL")}><Copy size={15} /> Copiar URL</button> : <span className="api-hub-badge warning">Indisponível</span>}</div>)}{!instances.some((instance) => instance.managed) && <div className="api-hub-empty"><Webhook size={28} /><span>Nenhum webhook gerenciado pelo API Hub.</span><small>A instância principal antiga continua usando o endpoint legado configurado no Worker.</small></div>}</div></section></div>;
}

function DocsTab() {
  return <div className="api-hub-content"><section className="api-hub-panel api-hub-docs"><header><div><span className="eyebrow">Operação</span><h2>Como funciona</h2><p>Fluxo seguro para conectar e acompanhar as integrações do Karrer.</p></div><BookOpen size={24} /></header><div className="api-hub-doc-grid"><article><QrCode size={20} /><h3>1. QR Code</h3><p>Cadastre uma instância existente e solicite o QR Code. A leitura é feita no WhatsApp do aparelho que será conectado.</p></article><article><ShieldCheck size={20} /><h3>2. Credenciais</h3><p>O token da instância é cifrado no banco. O monitor exibe apenas identificação, status e metadados operacionais.</p></article><article><Webhook size={20} /><h3>3. Webhook</h3><p>Cada instância recebe uma URL com chave individual. O endpoint valida a chave antes de processar mensagens e eventos.</p></article><article><Code2 size={20} /><h3>4. Compatibilidade</h3><p>A instância principal antiga permanece disponível como legado, preservando o chat e os envios existentes.</p></article></div></section><section className="api-hub-panel api-hub-docs"><header><div><span className="eyebrow">Fuso operacional</span><h2>Manaus / Brasil</h2><p>Os horários exibidos no API Hub seguem America/Manaus.</p></div><Cable size={24} /></header><p className="api-hub-doc-copy">A agenda, o Google Calendar e os relatórios existentes não são alterados por esta tela. A integração nova é isolada e só compartilha a infraestrutura já autenticada do Worker.</p></section></div>;
}
