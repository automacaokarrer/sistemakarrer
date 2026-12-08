import { HttpError, cleanText, json, readJson } from "./http";
import { guideFor, type ApiHubSecretGuide } from "./api-hub-secret-guides";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

type ApiHubSecretRow = {
  name: string;
  integration: string;
  label: string;
  description: string | null;
  valueCiphertext: string;
  createdBy: string | null;
  updatedBy: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

type ApiHubSecretDefinition = {
  integration: string;
  label: string;
  description: string;
  critical: boolean;
  editable: boolean;
  showWhenMissing?: boolean;
  whereToGet?: string;
  usedFor?: string;
};

export type ApiHubSecretStatus = ApiHubSecretDefinition & {
  name: string;
  guide: ApiHubSecretGuide;
  configured: boolean;
  source: "env" | "database" | "missing";
  maskedValue: string | null;
  databaseVerified: boolean;
  verifiedAt: string | null;
};

export const SECRET_DEFINITIONS: Record<string, ApiHubSecretDefinition> = {
  ZAPI_INSTANCE_ID: {
    integration: "Z-API · Instância Tráfego",
    label: "Instance ID (Tráfego)",
    description: "Identificador da instância Z-API principal (Tráfego).",
    critical: false,
    editable: true,
    showWhenMissing: true,
    whereToGet: "Painel app.z-api.io → Instâncias → (sua instância Tráfego) → campo \"Instance ID\" ou \"ID\"",
    usedFor: "Receber e enviar mensagens WhatsApp pelo número principal (Tráfego). Instâncias adicionais (Karrer etc.) se cadastram em Diagnóstico → Nova instância.",
  },
  ZAPI_INSTANCE_TOKEN: {
    integration: "Z-API · Instância Tráfego",
    label: "Instance Token (Tráfego)",
    description: "Token da instância Z-API principal (Tráfego).",
    critical: false,
    editable: true,
    showWhenMissing: true,
    whereToGet: "Painel app.z-api.io → Instâncias → (sua instância Tráfego) → campo \"Token\" ou \"Instance Token\"",
    usedFor: "Autenticar as chamadas à API Z-API da instância Tráfego. Para corrigir o token de outra instância, use Diagnóstico → cartão da instância → Editar.",
  },
  ZAPI_CLIENT_TOKEN: {
    integration: "Z-API · Conta",
    label: "Client Token (conta Z-API)",
    description: "Token de segurança da conta Z-API, compartilhado por todas as instâncias da mesma conta.",
    critical: true,
    editable: true,
    showWhenMissing: true,
    whereToGet: "Painel app.z-api.io → topo da página → ícone de cadeado / \"Client Token\" (não é o Instance Token)",
    usedFor: "Autenticar todas as chamadas feitas pelo CRM à Z-API, válido para qualquer instância da conta.",
  },
  ZAPI_WEBHOOK_TOKEN: {
    integration: "Z-API · Instância Tráfego",
    label: "Webhook Secret (Tráfego)",
    description: "Segredo usado para autenticar os callbacks da instância principal (Tráfego).",
    critical: true,
    editable: true,
    showWhenMissing: true,
    whereToGet: "Você define — é uma senha longa aleatória. Coloque o mesmo valor em app.z-api.io → Webhooks → campo de verificação.",
    usedFor: "Validar que os eventos recebidos em /api/webhooks/zapi vieram mesmo da Z-API. Instâncias adicionais já usam chave individual gerada no cadastro.",
  },
  GITHUB_TOKEN: {
    integration: "GitHub",
    label: "Token de acesso (repositório do sistema)",
    description: "Token pessoal fine-grained do GitHub com acesso ao repositório do sistema.",
    critical: false,
    editable: true,
    showWhenMissing: true,
    whereToGet: "github.com → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token",
    usedFor: "Conferir pelo API Hub se o token abre o repositório do sistema com permissão de escrita (botão Testar acesso).",
  },
  RESEND_API_KEY: {
    integration: "Resend",
    label: "API Key",
    description: "Chave usada para enviar e-mails transacionais pelo Resend.",
    critical: true,
    editable: true,
    whereToGet: "Painel resend.com → API Keys → Create API Key",
    usedFor: "Envio de convites de acesso, redefinição de senha e e-mails automáticos do sistema.",
  },
  EMAIL_FROM: {
    integration: "Resend",
    label: "Remetente",
    description: "Remetente verificado usado nos e-mails do sistema.",
    critical: true,
    editable: true,
    whereToGet: "Precisa ser um domínio verificado em resend.com → Domains. Ex.: Karrer Atendimento <acesso@crmkarrer.com.br>",
    usedFor: "Nome e endereço que aparecem no \"De:\" dos e-mails enviados pelo sistema.",
  },
  OPENAI_API_KEY: {
    integration: "OpenAI",
    label: "API Key",
    description: "Chave usada pelos recursos de IA do sistema.",
    critical: true,
    editable: true,
    whereToGet: "platform.openai.com → API Keys → Create new secret key",
    usedFor: "Transcrição de áudios, classificação automática de leads, Luna autônoma e demais recursos de IA.",
  },
  OPENAI_LUNA_AGENT_ID: {
    integration: "OpenAI",
    label: "Luna Agent ID",
    description: "Identificador do agente usado pela Luna.",
    critical: false,
    editable: true,
    whereToGet: "platform.openai.com → Agents → agente da Luna → ID (começa com \"agt_\")",
    usedFor: "Direcionar as mensagens da Luna autônoma ao agente treinado específico.",
  },
  OPENAI_TRANSCRIPTION_MODEL: {
    integration: "OpenAI",
    label: "Modelo de transcrição",
    description: "Modelo padrão usado para transcrição de áudio.",
    critical: false,
    editable: true,
    whereToGet: "Nome exato do modelo da OpenAI. Padrão atual: gpt-4o-mini-transcribe",
    usedFor: "Transcrever os áudios de WhatsApp recebidos pelo Chat.",
  },
  GOOGLE_SERVICE_ACCOUNT_EMAIL: {
    integration: "Google",
    label: "Service Account",
    description: "E-mail da conta de serviço usada pelo Google Drive.",
    critical: false,
    editable: true,
    whereToGet: "Google Cloud Console → IAM → Service Accounts → (conta) → campo \"Email\" (termina em iam.gserviceaccount.com)",
    usedFor: "Acesso programático ao Google Drive da Karrer para listar, baixar e enviar documentos.",
  },
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: {
    integration: "Google",
    label: "Private Key",
    description: "Chave privada da conta de serviço do Google.",
    critical: false,
    editable: true,
    whereToGet: "Google Cloud Console → Service Accounts → Keys → Create key (JSON) → campo \"private_key\" do JSON",
    usedFor: "Assinar as requisições da conta de serviço ao Google Drive.",
  },
  GOOGLE_DRIVE_FOLDER_ID: {
    integration: "Google",
    label: "Pasta raiz",
    description: "Pasta raiz usada para arquivos do Google Drive.",
    critical: false,
    editable: true,
    whereToGet: "Abra a pasta no drive.google.com — o ID é a sequência depois de /folders/ na URL.",
    usedFor: "Local onde o sistema cria subpastas de clientes/processos e armazena anexos.",
  },
  GOOGLE_OAUTH_CLIENT_ID: {
    integration: "Google",
    label: "OAuth Client ID",
    description: "Client ID usado na autorização OAuth do Google.",
    critical: false,
    editable: true,
    whereToGet: "Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client IDs → (cliente Web) → Client ID",
    usedFor: "Autorizar o usuário a conectar seu Google Drive/Calendar pessoal ao CRM.",
  },
  GOOGLE_OAUTH_CLIENT_SECRET: {
    integration: "Google",
    label: "OAuth Client Secret",
    description: "Client secret usado na autorização OAuth do Google.",
    critical: false,
    editable: true,
    whereToGet: "Mesmo cliente do Client ID → campo \"Client secret\". É um valor que começa com GOCSPX-",
    usedFor: "Complementar o Client ID para concluir o fluxo OAuth do Google.",
  },
  GOOGLE_OAUTH_REFRESH_TOKEN: {
    integration: "Google",
    label: "OAuth Refresh Token",
    description: "Token de longa duração usado pelo Google Drive.",
    critical: false,
    editable: true,
    whereToGet: "Gerado automaticamente ao clicar em \"Conectar Google Drive\" nas Configurações. Não precisa colar aqui — só se for forçar reconexão.",
    usedFor: "Renovar o acesso ao Google Drive/Calendar sem exigir novo login.",
  },
  WEBSHARE_USER: {
    integration: "Webshare",
    label: "Usuário",
    description: "Usuário do proxy Webshare (Rotating Residential) para consultas autorizadas. Sem o sufixo -br-rotate — o sistema adiciona automaticamente.",
    critical: true,
    editable: true,
    showWhenMissing: true,
    whereToGet: "webshare.io → Rotating Residential → Proxy Settings → Proxy Username",
    usedFor: "Permitir que o sistema faça consultas externas (ex.: sincronização DJEN) por IP rotativo brasileiro.",
  },
  WEBSHARE_PASS: {
    integration: "Webshare",
    label: "Senha",
    description: "Senha do proxy Webshare (Rotating Residential).",
    critical: true,
    editable: true,
    showWhenMissing: true,
    whereToGet: "webshare.io → Rotating Residential → Proxy Settings → Proxy Password",
    usedFor: "Autenticar o par usuário/senha no proxy Webshare. Rotacione esta senha se ela vazar em log, print ou mensagem.",
  },
  BOOTSTRAP_ADMIN_TOKEN: {
    integration: "Sistema",
    label: "Bootstrap Admin Token",
    description: "Token usado somente para a configuração inicial do administrador.",
    critical: true,
    editable: true,
    whereToGet: "Valor definido manualmente na primeira instalação. Pode ser rotacionado se já existe admin cadastrado.",
    usedFor: "Permitir criar o primeiro usuário administrador antes de qualquer login real existir.",
  },
  KARINY_WHATSAPP_PHONE: {
    integration: "WhatsApp",
    label: "WhatsApp Kariny",
    description: "Telefone operacional usado nos relatórios diários.",
    critical: false,
    editable: true,
    whereToGet: "Formato internacional, só dígitos. Ex.: 55 92 99XXX XXXX → 5592999XXXXXX",
    usedFor: "Destino do relatório diário das 17h (Manaus: intimações do dia, processos, movimentações, atendimentos e prazos), do relatório de contratos das 16h e do resumo semanal de sexta.",
  },
  THIAGO_WHATSAPP_PHONE: {
    integration: "WhatsApp",
    label: "WhatsApp Thiago",
    description: "Telefone operacional usado nos relatórios diários.",
    critical: false,
    editable: true,
    whereToGet: "Mesmo formato internacional só dígitos.",
    usedFor: "Segundo destinatário do relatório diário automático.",
  },
  ADMIN_WHATSAPP_PHONE: {
    integration: "WhatsApp",
    label: "WhatsApp do Administrador",
    description: "Telefone do administrador para receber o relatório das 8h com as intimações que chegaram.",
    critical: false,
    editable: true,
    showWhenMissing: true,
    whereToGet: "Formato internacional, só dígitos. Ex.: 55 92 99XXX XXXX → 5592999XXXXXX",
    usedFor: "Destino (junto com a Dra. Kariny e o Dr. Alysson) do relatório das 8h (Manaus): intimações que chegaram, processos e prazos.",
  },
  ALYSSON_WHATSAPP_PHONE: {
    integration: "WhatsApp",
    label: "WhatsApp Dr. Alysson",
    description: "Telefone do Dr. Alysson para relatórios diários e alertas criminais imediatos.",
    critical: false,
    editable: true,
    showWhenMissing: true,
    whereToGet: "Formato internacional, só dígitos. Ex.: 55 92 99125 9399 → 5592991259399",
    usedFor: "Destino do relatório diário das 17h, do relatório de contratos das 16h (e resumo semanal de sexta) + alerta imediato toda vez que uma intimação criminal nova é capturada no DJEN.",
  },
  API_HUB_ENCRYPTION_KEY: {
    integration: "Sistema",
    label: "Chave de criptografia do API Hub",
    description: "Chave provisionada no Worker para cifrar os secrets persistidos.",
    critical: true,
    editable: false,
    showWhenMissing: true,
  },
};

const RESERVED_NAMES = new Set(["API_HUB_ENCRYPTION_KEY"]);
const SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]{1,79}$/;

function envValue(env: AppEnv, name: string): string | undefined {
  const bindings = env as unknown as Record<string, unknown>;
  const value = bindings[name];
  return typeof value === "string" && value.length ? value : undefined;
}

function encodeBase64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

async function encryptionKey(env: AppEnv): Promise<CryptoKey> {
  const secret = env.API_HUB_ENCRYPTION_KEY;
  if (!secret) throw new HttpError("Configure o secret API_HUB_ENCRYPTION_KEY antes de salvar secrets.", 503);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptApiHubValue(env: AppEnv, value: string): Promise<string> {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return `v1.${encodeBase64Url(iv)}.${encodeBase64Url(new Uint8Array(encrypted))}`;
}

export async function decryptApiHubValue(env: AppEnv, value: string): Promise<string> {
  const [version, ivValue, encryptedValue] = value.split(".");
  if (version !== "v1" || !ivValue || !encryptedValue) throw new HttpError("Secret cifrado inválido.", 500);
  const key = await encryptionKey(env);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decodeBase64Url(ivValue) }, key, decodeBase64Url(encryptedValue));
  return new TextDecoder().decode(decrypted);
}

function maskSecret(value: string | undefined): string | null {
  if (!value) return null;
  const suffix = value.slice(-4);
  return `${"•".repeat(Math.max(8, Math.min(12, value.length)))}${suffix}`;
}

function normalizeSecretName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!SECRET_NAME_PATTERN.test(name)) throw new HttpError("Nome de secret inválido. Use somente A-Z, números e _.", 422);
  if (RESERVED_NAMES.has(name)) throw new HttpError("API_HUB_ENCRYPTION_KEY deve continuar provisionado somente no Worker.", 422);
  return name;
}

function normalizeIntegration(value: unknown, fallback = "Outra integracao"): string {
  return cleanText(value, 80) ?? fallback;
}

function rowSelect(): string {
  return `SELECT name, integration, label, description, value_ciphertext AS valueCiphertext,
    created_by AS createdBy, updated_by AS updatedBy, verified_at AS verifiedAt, verified_by AS verifiedBy,
    created_at AS createdAt, updated_at AS updatedAt FROM api_hub_secrets`;
}

async function listStoredRows(env: AppEnv): Promise<ApiHubSecretRow[]> {
  try {
    const result = await env.DB.prepare(`${rowSelect()} ORDER BY name COLLATE NOCASE`).all<ApiHubSecretRow>();
    return result.results;
  } catch {
    // Permite que versões anteriores ao migration continuem usando somente bindings do Worker.
    return [];
  }
}

async function storedRow(env: AppEnv, name: string): Promise<ApiHubSecretRow | null> {
  try {
    return await env.DB.prepare(`${rowSelect()} WHERE name = ?1`).bind(name).first<ApiHubSecretRow>();
  } catch {
    return null;
  }
}

async function decryptStoredRow(env: AppEnv, row: ApiHubSecretRow): Promise<string> {
  return decryptApiHubValue(env, row.valueCiphertext);
}

export async function getApiHubSecret(env: AppEnv, name: string): Promise<string | undefined> {
  if (name === "API_HUB_ENCRYPTION_KEY") return env.API_HUB_ENCRYPTION_KEY;
  if (!env.API_HUB_ENCRYPTION_KEY) return envValue(env, name);
  const row = await storedRow(env, name);
  if (row && typeof row.valueCiphertext === "string" && row.valueCiphertext) return decryptApiHubValue(env, row.valueCiphertext);
  return envValue(env, name);
}

export async function listApiHubSecretStatuses(env: AppEnv): Promise<ApiHubSecretStatus[]> {
  const rows = await listStoredRows(env);
  const byName = new Map(rows.map((row) => [row.name, row]));
  const names = [...Object.keys(SECRET_DEFINITIONS), ...rows.map((row) => row.name).filter((name) => !SECRET_DEFINITIONS[name])]
    .filter((name, index, all) => all.indexOf(name) === index && (byName.has(name) || SECRET_DEFINITIONS[name]?.showWhenMissing || envValue(env, name)));
  const statuses: ApiHubSecretStatus[] = [];
  for (const name of names) {
    const row = byName.get(name);
    const definition = SECRET_DEFINITIONS[name] ?? {
      integration: row?.integration ?? "Outra integracao",
      label: row?.label ?? name,
      description: row?.description ?? "Secret adicional cadastrado no API Hub.",
      critical: false,
      editable: true,
    };
    const value = row ? await decryptStoredRow(env, row) : envValue(env, name);
    statuses.push({
      name,
      guide: guideFor(name),
      ...definition,
      configured: Boolean(value),
      source: row ? "database" : value ? "env" : "missing",
      maskedValue: maskSecret(value),
      databaseVerified: Boolean(row?.verifiedAt),
      verifiedAt: row?.verifiedAt ?? null,
    });
  }
  return statuses;
}

async function restoreRow(env: AppEnv, row: ApiHubSecretRow | null, name: string): Promise<void> {
  if (!row) {
    await env.DB.prepare("DELETE FROM api_hub_secrets WHERE name = ?1").bind(name).run();
    return;
  }
  await env.DB.prepare(`UPDATE api_hub_secrets SET integration = ?1, label = ?2, description = ?3, value_ciphertext = ?4,
    created_by = ?5, updated_by = ?6, verified_at = ?7, verified_by = ?8, created_at = ?9, updated_at = ?10 WHERE name = ?11`)
    .bind(row.integration, row.label, row.description, row.valueCiphertext, row.createdBy, row.updatedBy, row.verifiedAt, row.verifiedBy, row.createdAt, row.updatedAt, name).run();
}

export async function persistApiHubSecret(env: AppEnv, user: SessionUser | null, input: {
  name: string;
  integration: string;
  label: string;
  description: string;
  value: string;
}): Promise<ApiHubSecretRow> {
  const previous = await storedRow(env, input.name);
  const valueCiphertext = await encryptApiHubValue(env, input.value);
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO api_hub_secrets
    (name, integration, label, description, value_ciphertext, created_by, updated_by, verified_at, verified_by, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, NULL, NULL, ?7, ?7)
    ON CONFLICT(name) DO UPDATE SET integration = excluded.integration, label = excluded.label, description = excluded.description,
      value_ciphertext = excluded.value_ciphertext, updated_by = excluded.updated_by, verified_at = NULL, verified_by = NULL, updated_at = excluded.updated_at`)
    .bind(input.name, input.integration, input.label, input.description, valueCiphertext, user?.id ?? null, now).run();
  try {
    const saved = await storedRow(env, input.name);
    if (!saved) throw new HttpError("O secret foi salvo, mas nÃ£o pÃ´de ser relido do banco.", 503);
    const decrypted = await decryptStoredRow(env, saved);
    if (decrypted !== input.value) throw new HttpError("A validaÃ§Ã£o do secret no banco falhou.", 503);
    const verifiedAt = new Date().toISOString();
    await env.DB.prepare("UPDATE api_hub_secrets SET verified_at = ?1, verified_by = ?2 WHERE name = ?3")
      .bind(verifiedAt, user?.id ?? null, input.name).run();
    return { ...saved, verifiedAt, verifiedBy: user?.id ?? null };
  } catch (reason) {
    await restoreRow(env, previous, input.name);
    throw reason;
  }
}

export async function saveApiHubSecret(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ name?: unknown; integration?: unknown; label?: unknown; description?: unknown; value?: unknown }>(request, 40_000);
  const name = normalizeSecretName(input.name);
  const value = cleanText(input.value, 32_000, true)!;
  const definition = SECRET_DEFINITIONS[name];
  const integration = normalizeIntegration(input.integration, definition?.integration);
  if (definition && !definition.editable) throw new HttpError("Este secret só pode ser alterado no ambiente do Worker.", 422);
  const label = cleanText(input.label, 120) ?? definition?.label ?? name;
  const description = cleanText(input.description, 500) ?? definition?.description ?? "Secret adicional cadastrado no API Hub.";
  await persistApiHubSecret(env, user, { name, integration, label, description, value });
  return json({ ok: true, name, databaseVerified: true, status: (await listApiHubSecretStatuses(env)).find((secret) => secret.name === name) ?? null }, { status: 201 });
}

export async function importApiHubEnvSecrets(env: AppEnv, user: SessionUser): Promise<Response> {
  const existing = new Map((await listStoredRows(env)).map((row) => [row.name, row]));
  let imported = 0;
  let verified = 0;
  for (const [name, definition] of Object.entries(SECRET_DEFINITIONS)) {
    if (RESERVED_NAMES.has(name)) continue;
    const current = existing.get(name);
    if (current) {
      const value = await decryptStoredRow(env, current);
      if (!current.verifiedAt) {
        await persistApiHubSecret(env, user, { name, integration: current.integration || definition.integration, label: current.label || definition.label, description: current.description || definition.description, value });
        verified += 1;
      }
      continue;
    }
    const value = envValue(env, name);
    if (!value) continue;
    await persistApiHubSecret(env, user, { name, integration: definition.integration, label: definition.label, description: definition.description, value });
    imported += 1;
  }
  return json({ ok: true, imported, verified, statuses: await listApiHubSecretStatuses(env) });
}

export async function revealApiHubSecret(env: AppEnv, user: SessionUser, nameValue: string): Promise<Response> {
  const name = normalizeSecretName(nameValue);
  const row = await storedRow(env, name);
  let value: string | undefined;
  let source: "database" | "env" | "missing" = "missing";
  if (row && row.valueCiphertext) {
    value = await decryptApiHubValue(env, row.valueCiphertext);
    source = "database";
  } else {
    const fallback = envValue(env, name);
    if (fallback) { value = fallback; source = "env"; }
  }
  if (!value) throw new HttpError("Secret não configurado.", 404);
  await audit(env, user, "api_hub.secret.reveal", "api_hub_secret", name, { source });
  return json({ ok: true, name, value, source });
}

export async function deleteApiHubSecret(env: AppEnv, nameValue: string): Promise<Response> {
  const name = normalizeSecretName(nameValue);
  const result = await env.DB.prepare("DELETE FROM api_hub_secrets WHERE name = ?1").bind(name).run();
  return json({ ok: true, name, deleted: Number(result.meta.changes ?? 0) > 0, fallsBackToEnvironment: Boolean(envValue(env, name)) });
}
