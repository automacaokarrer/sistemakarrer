import { HttpError } from "./http";
import { getApiHubSecret } from "./api-hub-secrets";
import type { AppEnv } from "./types";

export interface ResolvedZApiCredentials {
  instanceRef: string;
  name: string;
  instanceId: string;
  instanceToken: string;
  clientToken: string;
  managed: boolean;
}

function decodeBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

async function encryptionKey(env: AppEnv): Promise<CryptoKey> {
  const raw = env.API_HUB_ENCRYPTION_KEY?.trim();
  if (!raw) throw new HttpError("API_HUB_ENCRYPTION_KEY não configurada.", 503);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["decrypt"]);
}

async function decryptValue(env: AppEnv, value: string): Promise<string> {
  const [version, ivValue, encryptedValue] = value.split(".");
  if (version !== "v1" || !ivValue || !encryptedValue) throw new HttpError("Credencial criptografada inválida.", 500);
  const key = await encryptionKey(env);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decodeBase64Url(ivValue) },
    key,
    decodeBase64Url(encryptedValue),
  );
  return new TextDecoder().decode(decrypted);
}

async function resolveLegacyCredentials(env: AppEnv): Promise<ResolvedZApiCredentials> {
  const [instanceId, instanceToken, clientToken] = await Promise.all([
    getApiHubSecret(env, "ZAPI_INSTANCE_ID"),
    getApiHubSecret(env, "ZAPI_INSTANCE_TOKEN"),
    getApiHubSecret(env, "ZAPI_CLIENT_TOKEN"),
  ]);
  if (!instanceId || !instanceToken || !clientToken) throw new HttpError("A instância principal ainda não foi configurada.", 503);
  return { instanceRef: "env-default", name: "Tráfego", instanceId, instanceToken, clientToken, managed: false };
}

export async function resolveZApiCredentials(env: AppEnv, instanceRef = "env-default"): Promise<ResolvedZApiCredentials> {
  if (instanceRef === "env-default") return resolveLegacyCredentials(env);
  const row = await env.DB.prepare(`SELECT id, name, instance_id AS instanceId,
      token_ciphertext AS tokenCiphertext
    FROM api_hub_zapi_instances WHERE id = ?1 AND enabled = 1`).bind(instanceRef).first<{
      id: string;
      name: string;
      instanceId: string;
      tokenCiphertext: string;
    }>();
  if (!row) throw new HttpError("Instância Z-API não encontrada ou desativada.", 404);
  const [instanceToken, clientToken] = await Promise.all([
    decryptValue(env, row.tokenCiphertext),
    getApiHubSecret(env, "ZAPI_CLIENT_TOKEN"),
  ]);
  if (!clientToken) throw new HttpError("Configure o secret ZAPI_CLIENT_TOKEN antes de usar esta instância.", 503);
  return { instanceRef: row.id, name: row.name, instanceId: row.instanceId, instanceToken, clientToken, managed: true };
}

export function instanceUrl(credentials: Pick<ResolvedZApiCredentials, "instanceId" | "instanceToken">, path: string): string {
  return `https://api.z-api.io/instances/${encodeURIComponent(credentials.instanceId)}/token/${encodeURIComponent(credentials.instanceToken)}/${path.replace(/^\//, "")}`;
}
