import { AlertTriangle, CheckCircle2, Clock3, Copy, Eye, EyeOff, Globe, LoaderCircle, Pencil, Plus, PlugZap, RefreshCw, Trash2, XCircle } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "./api";
import { GuideBox } from "./ApiHubGuide";
import { ModalShell } from "./ui";

type AuthType = "bearer" | "header" | "query" | "basic" | "none";
interface Integration {
  id: string; slug: string; name: string; baseUrl: string; authType: AuthType; authName: string | null; testPath: string | null; notes: string | null; extras: string[]; tokenConfigured: boolean;
  lastTest: { status: string | null; code: number | null; ms: number | null; at: string; detail: string | null } | null;
}
const AUTH_LABEL: Record<AuthType, string> = { bearer: "Bearer (Authorization)", header: "Chave em cabeçalho", query: "Chave na URL (parâmetro)", basic: "Usuário e senha (Basic)", none: "Sem autenticação" };
const AUTH_HELP: Record<AuthType, string> = {
  bearer: "O serviço pede o token no cabeçalho Authorization (“Bearer seu_token”). É o formato mais comum em APIs modernas.",
  header: "O serviço pede a chave em um cabeçalho próprio (ex.: X-API-Key). Informe o nome do cabeçalho que a documentação indica.",
  query: "O serviço pede a chave na própria URL (ex.: ?api_key=…). Informe o nome do parâmetro que a documentação indica.",
  basic: "O serviço pede usuário e senha. Informe no formato usuario:senha.",
  none: "O serviço é público e não pede credencial.",
};
const isList = (value: unknown): value is { integrations: Integration[] } => Boolean(value && typeof value === "object" && Array.isArray((value as { integrations?: unknown }).integrations));

function when(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", { timeZone: "America/Manaus", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function tone(item: Integration): { key: "ok" | "warn" | "bad" | "idle"; label: string } {
  const status = item.lastTest?.status;
  if (!item.lastTest) return { key: "idle", label: "Não testada" };
  if (status === "ok") return { key: "ok", label: "Conectada" };
  if (status === "warn") return { key: "warn", label: "Conectada · conferir caminho" };
  if (status === "auth") return { key: "bad", label: "Credencial recusada" };
  return { key: "bad", label: "Falhou" };
}

export function IntegrationsSection({ onCopy }: { onCopy: (value: string, label: string) => void }) {
  const [items, setItems] = useState<Integration[] | null>(null);
  const [editing, setEditing] = useState<Integration | "new" | null>(null);
  const [busyId, setBusyId] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try { const result = await api<unknown>("/api/api-hub/integrations"); if (isList(result)) setItems(result.integrations); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível carregar as integrações."); setItems([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(id: string, action: () => Promise<unknown>, done: string) {
    setBusyId(id); setMessage("");
    try { await action(); setMessage(done); await load(); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível concluir."); }
    finally { setBusyId(""); }
  }

  return <div className="api-hub-secret-section">
    <div className="api-hub-secret-section-heading">
      <div><h3>Integrações</h3><small>Cadastre qualquer serviço com nome, URL e credencial. O sistema guarda cifrado e testa a conexão ao salvar.</small></div>
      <button className="primary" type="button" onClick={() => setEditing("new")}><Plus size={15} /> Nova integração</button>
    </div>
    {message && <p className="api-hub-int-message" role="status">{message}</p>}
    {items === null ? <p className="api-hub-int-message"><LoaderCircle className="spin" size={14} /> Carregando…</p> : items.length === 0 ? <div className="api-hub-empty"><PlugZap size={28} /><span>Nenhuma integração cadastrada.</span><small>Clique em “Nova integração” para conectar um serviço sem precisar de deploy.</small></div> :
      <div className="api-hub-secret-grid">{items.map((item) => {
        const state = tone(item);
        return <article key={item.id} className={`api-hub-secret-card api-hub-int-card tone-${state.key === "ok" ? "ok" : state.key === "warn" ? "fallback" : state.key === "bad" ? "missing" : "idle"}`} aria-label={`Integração ${item.name}`}>
          <header className="api-hub-secret-top">
            <div className="api-hub-secret-top-main"><div className="api-hub-secret-top-icon"><Globe size={18} /></div><div className="api-hub-secret-top-text"><strong>{item.name}</strong><code>{item.slug}</code></div></div>
            <div className="api-hub-secret-top-tags"><span className={`api-hub-secret-status-pill ${state.key === "ok" ? "ok" : state.key === "warn" ? "fallback" : state.key === "bad" ? "missing" : ""}`} role="status">{state.key === "ok" ? <CheckCircle2 size={14} /> : state.key === "warn" ? <AlertTriangle size={14} /> : state.key === "bad" ? <XCircle size={14} /> : <Clock3 size={14} />} {state.label}</span></div>
          </header>
          <dl className="api-hub-int-facts">
            <div><dt>URL base</dt><dd><code>{item.baseUrl}</code></dd></div>
            <div><dt>Autenticação</dt><dd>{AUTH_LABEL[item.authType]}{item.authName ? ` · ${item.authName}` : ""}</dd></div>
            <div><dt>Credencial</dt><dd>{item.authType === "none" ? "Não usa" : item.tokenConfigured ? "Guardada cifrada" : "Falta cadastrar"}{item.extras.length ? ` · +${item.extras.length} campo(s) extra` : ""}</dd></div>
            <div><dt>Último teste</dt><dd>{item.lastTest ? `${when(item.lastTest.at)}${item.lastTest.code ? ` · HTTP ${item.lastTest.code}` : ""}${item.lastTest.ms !== null ? ` · ${item.lastTest.ms} ms` : ""}` : "—"}</dd></div>
          </dl>
          {item.lastTest?.detail && <p className="api-hub-secret-where-line">{state.key === "ok" ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}<span>{item.lastTest.detail}</span></p>}
          {item.notes && <p className="api-hub-secret-what">{item.notes}</p>}
          <GuideBox summary="Como trocar a credencial e usar" sections={[
            { icon: <Globe size={13} />, heading: "Como esta integração se conecta", text: AUTH_HELP[item.authType] },
            { icon: <Pencil size={13} />, heading: "Como trocar o token", steps: ["Gere ou copie o novo token no painel do serviço (procure “API Keys”, “Credenciais” ou “Tokens”).", "Clique em Editar neste cartão e cole o novo token. Deixe em branco para manter o atual.", "Clique em Salvar e testar. O valor antigo é substituído na hora."] },
            { icon: <CheckCircle2 size={13} />, heading: "Como conferir", text: "O cartão mostra “Conectada” quando o serviço aceita a credencial. “Credencial recusada” indica token errado ou vencido; “conferir caminho” indica que a URL existe, mas o caminho de teste não." },
            { icon: <PlugZap size={13} />, heading: "Como usar no código", text: `Quem for programar usa getIntegration(env, "${item.slug}"): o sistema entrega a URL e a credencial já aplicadas, sem copiar token para o código.` },
          ]} />
          <div className="api-hub-secret-editor-collapsed">
            <div className="api-hub-int-actions">
              <button className="outline" type="button" disabled={busyId === item.id} onClick={() => void run(item.id, () => api(`/api/api-hub/integrations/${encodeURIComponent(item.id)}/test`, { method: "POST", body: "{}" }), "Teste concluído.")}>{busyId === item.id ? <LoaderCircle className="spin" size={13} /> : <RefreshCw size={13} />} Testar</button>
              <button className="outline" type="button" onClick={() => setEditing(item)}><Pencil size={13} /> Editar</button>
              <button className="outline" type="button" onClick={() => onCopy(`getIntegration(env, "${item.slug}")`, "Uso no código")} title="Trecho para usar esta integração no código ou em um agente"><Copy size={13} /> Usar no código</button>
            </div>
            <button className="api-hub-icon-button danger" type="button" disabled={busyId === item.id} aria-label={`Remover ${item.name}`} title="Remover integração e credenciais" onClick={() => { if (window.confirm(`Remover a integração "${item.name}" e as credenciais guardadas?`)) void run(item.id, () => api(`/api/api-hub/integrations/${encodeURIComponent(item.id)}`, { method: "DELETE" }), "Integração removida."); }}><Trash2 size={14} /></button>
          </div>
        </article>;
      })}</div>}
    {editing && <IntegrationForm item={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setMessage(text); void load(); }} />}
  </div>;
}

function IntegrationForm({ item, onClose, onSaved }: { item: Integration | null; onClose: () => void; onSaved: (message: string) => void }) {
  const [name, setName] = useState(item?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(item?.baseUrl ?? "");
  const [authType, setAuthType] = useState<AuthType>(item?.authType ?? "bearer");
  const [authName, setAuthName] = useState(item?.authName ?? "");
  const [token, setToken] = useState("");
  const [show, setShow] = useState(false);
  const [testPath, setTestPath] = useState(item?.testPath ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [extras, setExtras] = useState<Array<{ key: string; value: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const payload = { name, baseUrl, authType, authName, token, testPath, notes, extras: extras.filter((extra) => extra.key.trim() && extra.value.trim()) };
      const result = await api<{ test?: { status: string; detail: string } }>(item ? `/api/api-hub/integrations/${encodeURIComponent(item.id)}` : "/api/api-hub/integrations", { method: item ? "PUT" : "POST", body: JSON.stringify(payload) });
      const test = result?.test;
      onSaved(test ? `${name}: ${test.status === "ok" ? "salva e conectada." : `salva. ${test.detail}`}` : "Integração salva.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }

  return <ModalShell eyebrow="API Hub" title={item ? `Editar ${item.name}` : "Nova integração"} subtitle="Ao salvar, o sistema guarda a credencial cifrada e testa a conexão." icon={<PlugZap size={20} />} onClose={onClose}>
    <form className="api-hub-form api-hub-int-form" onSubmit={submit}>
      <label>Nome da integração<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Infinite Pay" required maxLength={80} disabled={Boolean(item)} /></label>
      <label>URL base da API<input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.servico.com.br/v1" required inputMode="url" autoComplete="off" /></label>
      <label>Tipo de autenticação<select value={authType} onChange={(event) => setAuthType(event.target.value as AuthType)}>{(Object.keys(AUTH_LABEL) as AuthType[]).map((key) => <option key={key} value={key}>{AUTH_LABEL[key]}</option>)}</select></label>
      <p className="api-hub-form-note api-hub-int-help">{AUTH_HELP[authType]} A credencial é guardada cifrada e nunca aparece de novo em texto aberto.</p>
      {(authType === "header" || authType === "query" || authType === "bearer") && <label>{authType === "query" ? "Nome do parâmetro" : "Nome do cabeçalho"} <small>(opcional)</small><input value={authName} onChange={(event) => setAuthName(event.target.value)} placeholder={authType === "query" ? "api_key" : authType === "header" ? "X-API-Key" : "Authorization"} /></label>}
      {authType !== "none" && <label>{authType === "basic" ? "Usuário:senha" : "Token ou chave da API"}{item?.tokenConfigured && <small> (deixe em branco para manter o atual)</small>}
        <span className="api-hub-secret-input"><input type={show ? "text" : "password"} value={token} onChange={(event) => setToken(event.target.value)} placeholder={item?.tokenConfigured ? "•••••••• (guardado)" : "Cole aqui"} autoComplete="new-password" /><button type="button" onClick={() => setShow((current) => !current)} aria-label={show ? "Ocultar" : "Mostrar"}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>}
      <label>Caminho para testar a conexão <small>(opcional, ex.: /me)</small><input value={testPath} onChange={(event) => setTestPath(event.target.value)} placeholder="/status" autoComplete="off" /></label>
      <fieldset className="api-hub-int-extras"><legend>Campos extras <small>(Client ID, segredo do webhook…)</small></legend>
        {item && item.extras.length > 0 && <p className="api-hub-form-note">Já guardados: {item.extras.join(", ")}. Informe o mesmo nome para substituir.</p>}
        {extras.map((extra, index) => <div key={index} className="api-hub-int-extra-row">
          <input aria-label="Nome do campo" value={extra.key} onChange={(event) => setExtras((current) => current.map((entry, position) => position === index ? { ...entry, key: event.target.value } : entry))} placeholder="Nome (ex.: client_id)" />
          <input aria-label="Valor do campo" type="password" value={extra.value} onChange={(event) => setExtras((current) => current.map((entry, position) => position === index ? { ...entry, value: event.target.value } : entry))} placeholder="Valor" autoComplete="new-password" />
          <button type="button" className="api-hub-icon-button danger" aria-label="Remover campo" onClick={() => setExtras((current) => current.filter((_, position) => position !== index))}><Trash2 size={14} /></button>
        </div>)}
        {extras.length < 8 && <button type="button" className="outline" onClick={() => setExtras((current) => [...current, { key: "", value: "" }])}><Plus size={14} /> Adicionar campo</button>}
      </fieldset>
      <label>Observações <small>(opcional)</small><input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Para que serve, quem é o contato…" maxLength={500} /></label>
      {error && <p className="api-hub-int-error" role="alert">{error}</p>}
      <div className="api-hub-int-form-actions"><button type="button" className="outline" onClick={onClose}>Cancelar</button><button type="submit" className="primary" disabled={busy || !name.trim() || !baseUrl.trim()}>{busy ? <LoaderCircle className="spin" size={15} /> : <CheckCircle2 size={15} />} Salvar e testar</button></div>
    </form>
  </ModalShell>;
}
